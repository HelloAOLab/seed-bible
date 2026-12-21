import { publishedChapterKeys } from "../../../packages/seed-bible/seed-bible/managers/customContent/chapterIndex";
import {
  audienceFields,
  importItemInputSchema,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import {
  MAX_CONTENT_DESCRIPTION_LENGTH,
  MAX_CONTENT_TITLE_LENGTH,
  MAX_CONTENT_URL_LENGTH,
  CONTENT_ITEM_MARKER,
  contentItemAddress,
  contentItemSchema,
  type ContentItem,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  CasualOSError,
  createCasualOSClient,
  isTransientError,
  type CasualOSClient,
} from "./casualos";
import { writeImportStatus } from "./importStatus";
import {
  MAX_ITEM_ATTEMPTS,
  claimNextItem,
  countQueued,
  finishIfComplete,
  getJob,
  gaveUpReason,
  jobProgress,
  releaseItem,
  setJobStatus,
  settleItem,
  type ItemRow,
  type JobRow,
} from "./jobs";
import { ArchiveError, fetchArchivedPage } from "./commonCrawl/warc";
import { trimSiteName } from "../../../packages/seed-bible/seed-bible/managers/customContent/titles";
import { extractPage } from "./commonCrawl/extract";
import {
  normalizeContentLanguage,
  parseLanguage,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/language";
import { findPageReferences } from "../../../packages/seed-bible/seed-bible/managers/customContent/explicitReferences";
import type {
  Env,
  ImportItemMessage,
  ImportMessage,
  MessageBatch,
} from "./platform";
import { processLookupDeadLetter, processLookupMessage } from "./siteImports";
import { finishFeedImport, processFeedMessage } from "./feeds/feeds";
import { pauseFeedForSignIn } from "./feeds/feedStore";
import {
  credentialFailure,
  credentialSessionKey,
  hasCredential,
  keyForFinishing,
} from "./serviceAccounts";
import type { WorkerDeps } from "./deps";

export type MessageOutcome =
  /** Finished with, one way or another. */
  | { kind: "ack" }
  /** Failed for a passing reason: try again later, counting towards the retry limit. */
  | { kind: "retry"; delaySeconds: number }
  /**
   * Finished with, and the import has more to do: send a fresh message for
   * it after `delaySeconds`, which doesn't count as a failure.
   */
  | { kind: "later"; delaySeconds: number };

const ACK: MessageOutcome = { kind: "ack" };

function retryDelay(attempts: number): number {
  return Math.min(30 * 2 ** Math.max(attempts - 1, 0), 15 * 60);
}

function clip(value: string | undefined, max: number): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function safeImageUrl(value: string | undefined): string | undefined {
  if (!value || value.length > MAX_CONTENT_URL_LENGTH) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fills in one link and saves it to the library as an item for the owner to
 * review. What the owner supplied (a CSV's title, categories, passages)
 * wins over the page's own details. An item that already exists, because an
 * earlier attempt saved it or the owner has since edited it, is left alone
 * (and null is returned). A feed's entry that names a passage is saved
 * published when its feed says to.
 */
async function importOne(
  client: CasualOSClient,
  fetchImpl: typeof fetch,
  job: JobRow,
  row: ItemRow,
  now: number
): Promise<ContentItem | null> {
  const input = importItemInputSchema.parse(JSON.parse(row.input));
  const record = job.content_record_name;
  const address = contentItemAddress(row.item_id);

  const existing = await client.store.getData(record, address);
  if (existing.success) {
    return null;
  }
  if (existing.errorCode !== "data_not_found") {
    throw new CasualOSError(existing.errorCode, "Couldn't check the item.");
  }

  let details: {
    title?: string;
    siteName?: string;
    description?: string;
    image?: string;
    author?: string;
    mediaUrl?: string;
    language?: string;
  } | null;
  let references = input.references;
  let classification: ContentItem["classification"];
  if (input.site) {
    const page = extractPage(
      (await fetchArchivedPage(fetchImpl, input.site)).html,
      input.url
    );
    details = {
      title: page.title,
      siteName: page.siteName,
      description: page.description,
      image: page.image,
      author: page.author,
      mediaUrl: page.mediaUrl,
      language: page.language,
    };
    // The full text names passages the short description doesn't. It's
    // read here and thrown away; only the passages are kept, as step 1's
    // result, so the editor doesn't redo it from the shorter description.
    if (!references) {
      references = findPageReferences(page);
      classification = { status: "done", at: now };
    }
  } else if (input.feed) {
    details = {
      title: input.title,
      description: input.description,
      image: input.image,
      author: input.author,
    };
    // The passages were found in the entry's full text when the feed was
    // read; the editor won't have that text later to redo them.
    classification = { status: "done", at: now };
  } else if (input.playlist) {
    details = {
      title: input.title,
      description: input.description,
      image: input.image,
      author: input.author,
    };
    // Passages found from the playlist's titles can depend on the
    // playlist's own title, and those from a description on the part of it
    // past what's kept; the editor won't have either later to redo them.
    if (references?.length) {
      classification = { status: "done", at: now };
    }
  } else {
    const preview = await client.getLinkPreview(input.url);
    details = preview && { ...preview, image: preview.imageUrl };
  }
  const author = clip(
    input.author ?? details?.author ?? job.default_author ?? undefined,
    200
  );
  // Common Crawl's reading of the text comes before the page's own tag,
  // which is often a theme's `lang="en"` whatever the page is written in.
  const language =
    (input.language ? parseLanguage(input.language) : null) ??
    normalizeContentLanguage(input.site?.languages) ??
    (details?.language ? parseLanguage(details.language) : null);
  const audience = audienceFields({
    filter: input.filter ?? (input.translation ? "translation" : undefined),
    translation: input.translation,
  });
  // Only a playlist's videos come with their length.
  const durationSeconds = input.playlist ? input.durationSeconds : undefined;
  const image = safeImageUrl(details?.image);
  const mediaUrl = safeImageUrl(details?.mediaUrl);
  const item: ContentItem = contentItemSchema.parse({
    id: row.item_id,
    url: input.url,
    status:
      input.feed?.publishWithPassage && references?.length
        ? "published"
        : "needs_review",
    // A title the owner gave is kept as it is; one found on the page loses
    // the site's name, which the author and link already show.
    title:
      clip(
        input.title ??
          (details?.title &&
            trimSiteName(
              details.title,
              [details.siteName, job.default_author],
              input.url
            )),
        MAX_CONTENT_TITLE_LENGTH
      ) ?? "",
    description:
      clip(
        input.description ?? details?.description,
        MAX_CONTENT_DESCRIPTION_LENGTH
      ) ?? "",
    ...(image ? { image } : {}),
    ...(author ? { author } : {}),
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(language || audience.translation || durationSeconds
      ? {
          metadata: {
            ...(language ? { language } : {}),
            ...(audience.translation
              ? { translation: audience.translation }
              : {}),
            ...(durationSeconds ? { durationSeconds } : {}),
          },
        }
      : {}),
    ...(audience.filter ? { filter: audience.filter } : {}),
    categoryIds: input.categoryIds ?? [],
    references: references ?? [],
    ...(input.playlist
      ? {
          origin: {
            kind: "playlist",
            playlistId: input.playlist.playlistId,
          },
        }
      : {}),
    ...(input.feed
      ? { origin: { kind: "feed", feedId: input.feed.feedId } }
      : {}),
    ...(input.site
      ? {
          origin: {
            kind: "site",
            sourceId: input.site.sourceId,
            crawlId: input.site.crawlId,
            capturedAt: input.site.capturedAt,
          },
        }
      : {}),
    ...(classification ? { classification } : {}),
    createdAt: now,
    updatedAt: now,
  });

  const saved = await client.store.recordData(
    record,
    address,
    item,
    CONTENT_ITEM_MARKER
  );
  if (!saved.success) {
    throw new CasualOSError(saved.errorCode, "Couldn't save the item.");
  }
  return item;
}

/** How long a link waits when CasualOS can't give its studio a session. */
const SESSION_WAIT_SECONDS = 60;

async function finishJob(
  env: Env,
  deps: WorkerDeps,
  sessionKey: string | null,
  job: JobRow,
  now: number
): Promise<void> {
  // A last link that failed before it had a key leaves finding one to here.
  const key = sessionKey ?? (await keyForFinishing(env, deps, job));
  if (key === "later" || !(await finishIfComplete(env.DB, job.id, now))) {
    return;
  }
  if (job.feed_id) {
    // A feed's imports aren't the owner's: they leave the library's
    // import summary alone, and report on the feed instead.
    await finishFeedImport(env, key, job.id, now);
    return;
  }
  const finished = await getJob(env.DB, job.id);
  if (finished && key) {
    await writeImportStatus(
      createCasualOSClient(env, key, deps.fetch).store,
      await jobProgress(env.DB, finished),
      now
    );
  }
}

/**
 * Works on an import's next link that's ready, then hands on to a fresh
 * message for the link after it. An import keeps one message per slot this
 * way, however many links it has. A message that finds every slot taken is
 * dropped: the links running will each hand on when they finish.
 *
 * Retries are counted on the link's row rather than by the queue, because
 * the next message may well take a different link. Never throws: every
 * failure becomes an outcome.
 */
export async function processImportMessage(
  env: Env,
  deps: WorkerDeps,
  message: ImportItemMessage
): Promise<MessageOutcome> {
  const now = deps.now();
  const job = await getJob(env.DB, message.jobId);
  // Paused imports start new messages when they resume; cancelled and
  // expired ones are over. Either way this message has nothing to do.
  if (!job || job.status !== "running" || !hasCredential(job)) {
    return ACK;
  }
  const claim = await claimNextItem(env.DB, job.id, now);
  if (claim.kind === "waiting") {
    return {
      kind: "later",
      delaySeconds: Math.max(1, Math.ceil((claim.retryAt - now) / 1000)),
    };
  }
  if (claim.kind !== "claimed") {
    return ACK;
  }
  const row = claim.item;

  let sessionKey: string | null = null;
  try {
    try {
      sessionKey = await credentialSessionKey(env, deps, job);
    } catch (error) {
      if (error instanceof CasualOSError && isTransientError(error.code)) {
        // The link was never tried, so waiting for a session doesn't use
        // up its tries.
        await releaseItem(env.DB, job.id, row.item_id, {
          notATry: true,
          lastError: error.code,
          retryAt: now + SESSION_WAIT_SECONDS * 1000,
        });
        return { kind: "later", delaySeconds: SESSION_WAIT_SECONDS };
      }
      throw error;
    }
    if (!sessionKey) {
      // It ended or paused since it was read; the link waits for it.
      await releaseItem(env.DB, job.id, row.item_id, { notATry: true });
      return ACK;
    }
    const client = createCasualOSClient(env, sessionKey, deps.fetch);
    const item = await importOne(client, deps.fetch, job, row, now);
    await settleItem(env.DB, job.id, row.item_id, {
      state: "done",
      publishKeys: [...publishedChapterKeys(item ?? undefined)],
    });
  } catch (error) {
    const code =
      error instanceof CasualOSError || error instanceof ArchiveError
        ? error.code
        : error instanceof SyntaxError || (error as Error)?.name === "ZodError"
          ? "invalid_item"
          : "server_error";
    const failure = await credentialFailure(env, deps, job, code, sessionKey);
    if (failure === "retry") {
      await releaseItem(env.DB, job.id, row.item_id, { notATry: true });
      return { kind: "later", delaySeconds: 0 };
    }
    if (failure === "pause") {
      // Never retry with a dead key: pause, and let the owner sign in again.
      await releaseItem(env.DB, job.id, row.item_id, { notATry: true });
      await setJobStatus(env.DB, job.id, ["running"], "paused_signin", now, {
        forgetSessionKey: true,
      });
      if (job.feed_id) {
        await pauseFeedForSignIn(env.DB, job.feed_id, now);
      }
      return ACK;
    }
    // An archive failure keeps what the archive answered, so the row says
    // why without the logs.
    const reason =
      error instanceof ArchiveError
        ? `${code}: ${error.message}`.slice(0, 1000)
        : code;
    if (isTransientError(code) && row.attempts < MAX_ITEM_ATTEMPTS) {
      await releaseItem(env.DB, job.id, row.item_id, {
        lastError: reason,
        retryAt: now + retryDelay(row.attempts) * 1000,
      });
    } else {
      await settleItem(env.DB, job.id, row.item_id, {
        state: "failed",
        error: isTransientError(code) ? gaveUpReason(reason) : reason,
      });
    }
  }

  await finishJob(env, deps, sessionKey, job, now);
  return (await countQueued(env.DB, job.id)) > 0
    ? { kind: "later", delaySeconds: 0 }
    : ACK;
}

/**
 * The queue handler: links and lookups from the import queue, or from its
 * dead-letter queue. A link's message only gets there after failing
 * unexpectedly five times over; its links are still on their rows, and
 * cleanup restarts the import if no other message carries it on.
 */
export async function handleQueueBatch(
  batch: MessageBatch<ImportMessage>,
  env: Env,
  deps: WorkerDeps
): Promise<void> {
  const deadLetters = batch.queue === (env.DEAD_LETTER_QUEUE ?? "");
  await Promise.all(
    batch.messages.map(async (message) => {
      try {
        const body = message.body;
        if (deadLetters) {
          if (body.kind === "lookup") {
            await processLookupDeadLetter(env, deps, body);
          }
          message.ack();
          return;
        }
        const outcome =
          body.kind === "lookup"
            ? await processLookupMessage(
                env,
                deps,
                body,
                retryDelay(message.attempts)
              )
            : body.kind === "feed"
              ? await processFeedMessage(env, deps, body)
              : await processImportMessage(env, deps, body);
        if (outcome.kind === "retry") {
          message.retry({ delaySeconds: outcome.delaySeconds });
        } else if (outcome.kind === "later") {
          // A fresh message, so carrying on doesn't use up retries.
          await env.IMPORT_QUEUE.send(message.body, {
            delaySeconds: outcome.delaySeconds,
          });
          message.ack();
        } else {
          message.ack();
        }
      } catch (error) {
        console.error("Content import message failed:", error);
        message.retry({ delaySeconds: retryDelay(message.attempts) });
      }
    })
  );
}
