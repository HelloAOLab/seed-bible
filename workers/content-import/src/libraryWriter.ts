import { publishRequestSchema } from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import {
  ContentLibraryError,
  publishChapters,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/publish";
import { z } from "zod";
import { createCasualOSClient, isFatalSessionError } from "./casualos";
import { defaultDeps, type WorkerDeps } from "./deps";
import type { Env } from "./platform";

const writerRequestSchema = publishRequestSchema.extend({
  sessionKey: z.string().min(1),
});

function statusFor(code: string): number {
  if (isFatalSessionError(code) || code === "not_logged_in") {
    return 401;
  }
  if (code === "not_authorized") {
    return 403;
  }
  if (code === "library_not_found") {
    return 404;
  }
  return 502;
}

type WriterRequest = z.infer<typeof writerRequestSchema>;

/** Publishes waiting their turn that one run can do together. */
interface PendingPublish {
  contentRecordName: string;
  sessionKey: string;
  keys: Set<string>;
  full: boolean;
  waiters: ((response: Response) => void)[];
}

/**
 * The one place a library's chapter records and chapter index are written
 * (a Durable Object per content record, so there's exactly one per library).
 *
 * A Durable Object handles one request at a time only until it awaits a
 * `fetch`; publishing awaits CasualOS on every chapter, so publishes are
 * queued here to make sure two never interleave. While one runs, the
 * requests that arrive wait and are then rebuilt together, in one run
 * covering all their chapters, so many small edits don't each wait for a
 * rebuild of their own. Each run reads the items when it starts, after every
 * request it covers had saved its items, so none is left out.
 *
 * Only requests with the same session key are combined: each run acts as
 * one caller, and a caller must hear CasualOS's answer for itself, e.g. that
 * it may not write this library.
 *
 * Nothing is kept between requests: a publish cut short by a restart fails
 * back to its callers, and publishing again (or the editor's "Rebuild
 * index") repairs it, because chapters are always rebuilt from the items.
 */
export class LibraryWriter {
  private readonly pending = new Map<string, PendingPublish>();
  private running = false;
  private readonly deps: WorkerDeps;

  constructor(
    _state: unknown,
    private readonly env: Env,
    deps: WorkerDeps = defaultDeps
  ) {
    this.deps = deps;
  }

  async fetch(request: Request): Promise<Response> {
    const parsed = writerRequestSchema.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const { contentRecordName, sessionKey } = parsed.data;
    const id = `${contentRecordName}\n${sessionKey}`;
    const batch = this.pending.get(id) ?? {
      contentRecordName,
      sessionKey,
      keys: new Set<string>(),
      full: false,
      waiters: [],
    };
    this.pending.set(id, batch);
    for (const key of parsed.data.keys ?? []) {
      batch.keys.add(key);
    }
    batch.full ||= parsed.data.full === true;
    const response = new Promise<Response>((resolve) => {
      batch.waiters.push(resolve);
    });
    if (!this.running) {
      void this.drain();
    }
    return response;
  }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      for (;;) {
        const next = this.pending.entries().next();
        if (next.done) {
          return;
        }
        const [id, batch] = next.value;
        this.pending.delete(id);
        let response: { body: unknown; status: number };
        try {
          response = await this.publish({
            contentRecordName: batch.contentRecordName,
            sessionKey: batch.sessionKey,
            keys: [...batch.keys],
            full: batch.full,
          });
        } catch (error) {
          // publish() answers its own errors; this is so that if anything
          // still escapes, its callers get an error rather than waiting
          // forever, and the requests queued behind them still run.
          console.error("Publishing failed:", error);
          response = { body: { error: "server_error" }, status: 500 };
        }
        for (const resolve of batch.waiters) {
          resolve(Response.json(response.body, { status: response.status }));
        }
      }
    } finally {
      // Cleared in the same step the queue was found empty, so a request
      // arriving from here on starts a new run.
      this.running = false;
    }
  }

  private async publish(
    request: WriterRequest
  ): Promise<{ body: unknown; status: number }> {
    try {
      const client = createCasualOSClient(
        this.env,
        request.sessionKey,
        this.deps.fetch
      );
      const index = await publishChapters(
        client.store,
        request.contentRecordName,
        {
          keys: request.keys,
          full: request.full,
          now: this.deps.now(),
        }
      );
      return { body: index, status: 200 };
    } catch (error) {
      const code =
        error instanceof ContentLibraryError ? error.code : "server_error";
      if (!(error instanceof ContentLibraryError)) {
        console.error("Publishing failed:", error);
      }
      return {
        body: {
          error: code,
          message: error instanceof Error ? error.message : String(error),
        },
        status: statusFor(code),
      };
    }
  }
}
