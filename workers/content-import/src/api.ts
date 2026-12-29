import {
  ACTIVE_IMPORT_STATUSES,
  publishRequestSchema,
  startImportRequestSchema,
  type ImportItemInput,
  type StudioImporter,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import { normalizeContentUrl } from "../../../packages/seed-bible/seed-bible/managers/customContent/normalizeUrl";
import { isPlaylistId } from "../../../packages/seed-bible/seed-bible/managers/customContent/youtubePlaylist";
import { createCasualOSClient, isFatalSessionError } from "./casualos";
import type { WorkerDeps } from "./deps";
import {
  HttpError,
  checkLibraryAccess,
  queueUnavailable,
  readBody,
  type Caller,
} from "./http";
import { writeImportStatus } from "./importStatus";
import {
  JOB_LIFETIME_MS,
  createJob,
  findActiveJob,
  getJob,
  isActiveImportConflict,
  jobProgress,
  countQueued,
  setJobStatus,
  type JobRow,
} from "./jobs";
import type { Env } from "./platform";
import { startLinks } from "./queue";
import { getSiteImport, pickSitePages, startSiteImport } from "./siteImports";
import { deleteCandidates } from "./siteJobs";
import {
  importCredential,
  restoreStudioImporter,
  studioImporterStatus,
} from "./serviceAccounts";
import { sessionKeyFingerprint, sessionKeyUserId } from "./sessionKeys";
import { lookUpPlaylist } from "./youtube";
import {
  completeSampleClaim,
  forgetSample,
  registerSample,
  startSampleClaim,
} from "./samples";
import {
  createShowcase,
  getShowcase,
  getStudioShowcase,
  removeShowcase,
  updateShowcase,
} from "./showcases";
import { routeFeeds } from "./feeds/feeds";

/** How long a checked session key is trusted before asking CasualOS again. */
const AUTH_CACHE_MS = 60 * 1000;

const authCache = new Map<string, { userId: string; until: number }>();

function allowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) {
    return null;
  }
  const allowed = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim());
  return allowed.includes(origin) ? origin : null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  return origin
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(origin) },
  });
}

/**
 * Who is calling, checked with CasualOS: the user id is read from the
 * session key, and `getUserInfo` with that key only succeeds for a live
 * session belonging to that user.
 */
async function authenticate(
  request: Request,
  env: Env,
  deps: WorkerDeps
): Promise<Caller> {
  const header = request.headers.get("Authorization") ?? "";
  const sessionKey = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : "";
  const userId = sessionKey ? sessionKeyUserId(sessionKey) : null;
  if (!sessionKey || !userId) {
    throw new HttpError(401, "not_logged_in", "Sign in to import content.");
  }
  const client = createCasualOSClient(env, sessionKey, deps.fetch);

  const fingerprint = await sessionKeyFingerprint(sessionKey);
  const cached = authCache.get(fingerprint);
  if (cached && cached.until > deps.now() && cached.userId === userId) {
    return { userId, sessionKey, client };
  }
  const info = await client.getUserInfo(userId);
  if (!info.success) {
    authCache.delete(fingerprint);
    if (
      isFatalSessionError(info.errorCode) ||
      info.errorCode === "not_logged_in" ||
      info.errorCode === "not_authorized"
    ) {
      throw new HttpError(401, "session_invalid", "Sign in again to continue.");
    }
    console.error("CasualOS refused getUserInfo:", info.errorCode);
    if (info.errorCode === "invalid_origin") {
      // A setup problem, not the caller's: CasualOS doesn't accept the
      // origin this worker calls it as.
      throw new HttpError(
        500,
        "worker_misconfigured",
        `CasualOS refused calls from ${env.CASUALOS_ORIGIN}. Check the worker's CASUALOS_ORIGIN.`
      );
    }
    throw new HttpError(
      502,
      "casualos_unavailable",
      "CasualOS couldn't confirm who you are.",
      { casualosError: info.errorCode }
    );
  }
  authCache.set(fingerprint, { userId, until: deps.now() + AUTH_CACHE_MS });
  return { userId, sessionKey, client };
}

export async function ownJob(
  env: Env,
  caller: Caller,
  id: string
): Promise<JobRow> {
  const job = await getJob(env.DB, id);
  // Someone else's import reads as missing, not forbidden.
  if (!job || job.user_id !== caller.userId) {
    throw new HttpError(404, "import_not_found");
  }
  return job;
}

async function startImport(
  request: Request,
  env: Env,
  deps: WorkerDeps,
  caller: Caller
): Promise<{ body: unknown; status: number }> {
  const parsed = startImportRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", parsed.error.message);
  }
  const { contentRecordName } = parsed.data;
  const now = deps.now();

  const { defaultAuthor } = await checkLibraryAccess(
    caller,
    contentRecordName,
    now
  );

  const seen = new Set<string>();
  const items: { itemId: string; input: ImportItemInput }[] = [];
  let skipped = 0;
  for (const input of parsed.data.items) {
    const key = normalizeContentUrl(input.url);
    if (!key || seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    items.push({ itemId: `item_${crypto.randomUUID()}`, input });
  }
  if (items.length === 0) {
    throw new HttpError(
      400,
      "nothing_to_import",
      "None of the links can be imported."
    );
  }

  const credential = await importCredential(
    env,
    deps,
    caller,
    contentRecordName,
    parsed.data.studioId
  );
  const jobId = `import_${crypto.randomUUID()}`;
  try {
    await createJob(
      env.DB,
      {
        id: jobId,
        user_id: caller.userId,
        content_record_name: contentRecordName,
        session_key_enc: credential.sessionKeyEnc,
        studio_id: credential.studioId,
        default_author: defaultAuthor,
        total: items.length,
        skipped,
        created_at: now,
        expires_at: now + JOB_LIFETIME_MS,
      },
      items
    );
  } catch (error) {
    if (isActiveImportConflict(error)) {
      const running = await findActiveJob(env.DB, contentRecordName);
      throw new HttpError(
        409,
        "import_running",
        "This library already has an import running.",
        {
          jobId: running?.id,
        }
      );
    }
    throw error;
  }
  try {
    await startLinks(env, jobId, items.length);
  } catch (error) {
    // Nothing would ever run its links: end it now, so it doesn't hold the
    // library's one import slot.
    await setJobStatus(env.DB, jobId, ["running"], "cancelled", deps.now(), {
      clearKey: true,
    });
    throw queueUnavailable(error);
  }
  const job = await getJob(env.DB, jobId);
  return { body: await jobProgress(env.DB, job!), status: 201 };
}

async function route(
  request: Request,
  env: Env,
  deps: WorkerDeps
): Promise<{ body: unknown; status: number }> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");

  // Claiming a sample is done signed out: the claim signs the person in.
  if (request.method === "POST" && path === "/samples/claims") {
    return { body: await startSampleClaim(request, env, deps), status: 201 };
  }
  const claimMatch = path.match(/^\/samples\/claims\/([^/]+)\/complete$/);
  if (request.method === "POST" && claimMatch) {
    return {
      body: await completeSampleClaim(
        request,
        env,
        deps,
        decodeURIComponent(claimMatch[1]!)
      ),
      status: 200,
    };
  }

  // A showcase is seen, and its sample turned down, signed out: its link
  // goes to a ministry that has no account.
  const showcaseMatch = path.match(/^\/showcases\/([^/]+)(\/remove)?$/);
  if (showcaseMatch) {
    const token = decodeURIComponent(showcaseMatch[1]!);
    if (request.method === "GET" && !showcaseMatch[2]) {
      return { body: await getShowcase(env, token), status: 200 };
    }
    if (request.method === "POST" && showcaseMatch[2]) {
      return { body: await removeShowcase(env, deps, token), status: 200 };
    }
  }

  const caller = await authenticate(request, env, deps);
  const now = deps.now();

  if (request.method === "POST" && path === "/imports") {
    return startImport(request, env, deps, caller);
  }

  if (request.method === "GET" && path === "/imports") {
    const record = url.searchParams.get("contentRecordName");
    if (!record) {
      throw new HttpError(
        400,
        "invalid_request",
        "contentRecordName is required."
      );
    }
    const job = await findActiveJob(env.DB, record);
    return {
      body:
        job && job.user_id === caller.userId
          ? await jobProgress(env.DB, job)
          : null,
      status: 200,
    };
  }

  const match = path.match(/^\/imports\/([^/]+)(?:\/(cancel|resume))?$/);
  if (match) {
    const job = await ownJob(env, caller, decodeURIComponent(match[1]!));
    const action = match[2];
    if (request.method === "GET" && !action) {
      return { body: await jobProgress(env.DB, job), status: 200 };
    }
    if (request.method === "POST" && action === "cancel") {
      if (
        await setJobStatus(
          env.DB,
          job.id,
          ACTIVE_IMPORT_STATUSES,
          "cancelled",
          now,
          {
            clearKey: true,
          }
        )
      ) {
        if (job.kind === "site") {
          await deleteCandidates(env.DB, job.id);
        }
        const cancelled = (await getJob(env.DB, job.id))!;
        await writeImportStatus(
          caller.client.store,
          await jobProgress(env.DB, cancelled),
          now
        );
      }
      return {
        body: await jobProgress(env.DB, (await getJob(env.DB, job.id))!),
        status: 200,
      };
    }
    if (request.method === "POST" && action === "resume") {
      if (job.status !== "paused_signin") {
        throw new HttpError(409, "not_paused", "This import isn't paused.");
      }
      const resumed = await setJobStatus(
        env.DB,
        job.id,
        ["paused_signin"],
        "running",
        now,
        {
          credential: await importCredential(
            env,
            deps,
            caller,
            job.content_record_name,
            job.studio_id
          ),
        }
      );
      if (resumed) {
        await startLinks(env, job.id, await countQueued(env.DB, job.id));
      }
      return {
        body: await jobProgress(env.DB, (await getJob(env.DB, job.id))!),
        status: 200,
      };
    }
  }

  if (request.method === "POST" && path === "/site-imports") {
    return startSiteImport(request, env, deps, caller);
  }
  const siteMatch = path.match(/^\/site-imports\/([^/]+)(?:\/(pick))?$/);
  if (siteMatch) {
    const job = await ownJob(env, caller, decodeURIComponent(siteMatch[1]!));
    if (request.method === "GET" && !siteMatch[2]) {
      return { body: await getSiteImport(env, job), status: 200 };
    }
    if (request.method === "POST" && siteMatch[2] === "pick") {
      return pickSitePages(request, env, deps, caller, job);
    }
  }

  const playlistMatch = path.match(/^\/playlists\/([^/]+)$/);
  if (request.method === "GET" && playlistMatch) {
    // The editor reads the id out of whatever the owner pasted; here it
    // only needs to look like one. YouTube says whether it can list it.
    const id = decodeURIComponent(playlistMatch[1]!);
    if (!isPlaylistId(id)) {
      throw new HttpError(400, "invalid_playlist", "That isn't a playlist.");
    }
    return { body: await lookUpPlaylist(env, deps, id), status: 200 };
  }

  const importerMatch = path.match(/^\/studios\/([^/]+)\/importer$/);
  if (importerMatch) {
    const studioId = decodeURIComponent(importerMatch[1]!);
    if (request.method === "POST") {
      const restored = await restoreStudioImporter(env, deps, caller, studioId);
      if (restored === "not_admin") {
        throw new HttpError(
          403,
          "not_authorized",
          "Only a Manager of this team can add the importer."
        );
      }
      if (restored === "not_configured") {
        throw new HttpError(
          409,
          "importer_not_configured",
          "This import service isn't set up with a service key."
        );
      }
      if (restored === "failed") {
        throw new HttpError(
          502,
          "importer_not_restored",
          "The importer couldn't be added to this team. Please try again."
        );
      }
    }
    const importer = await studioImporterStatus(env, deps, caller, studioId);
    if (importer === null) {
      throw new HttpError(403, "not_authorized");
    }
    return {
      body: importer satisfies StudioImporter,
      status: 200,
    };
  }

  if (request.method === "POST" && path === "/samples") {
    return {
      body: await registerSample(request, env, deps, caller),
      status: 201,
    };
  }
  const studioShowcaseMatch = path.match(/^\/samples\/([^/]+)\/showcase$/);
  if (studioShowcaseMatch) {
    const studioId = decodeURIComponent(studioShowcaseMatch[1]!);
    if (request.method === "GET") {
      return {
        body: await getStudioShowcase(env, caller, studioId),
        status: 200,
      };
    }
    if (request.method === "POST") {
      return {
        body: await createShowcase(request, env, deps, caller, studioId),
        status: 201,
      };
    }
    if (request.method === "PATCH") {
      return {
        body: await updateShowcase(request, env, deps, caller, studioId),
        status: 200,
      };
    }
  }
  const sampleMatch = path.match(/^\/samples\/([^/]+)$/);
  if (request.method === "DELETE" && sampleMatch) {
    return {
      body: await forgetSample(
        env,
        caller,
        decodeURIComponent(sampleMatch[1]!)
      ),
      status: 200,
    };
  }

  const feedRoute = await routeFeeds(request, env, deps, caller, url, path);
  if (feedRoute) {
    return feedRoute;
  }

  if (request.method === "POST" && path === "/publish") {
    const parsed = publishRequestSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      throw new HttpError(400, "invalid_request", parsed.error.message);
    }
    const writer = env.LIBRARY_WRITER.get(
      env.LIBRARY_WRITER.idFromName(parsed.data.contentRecordName)
    );
    const response = await writer.fetch(
      new Request("https://library-writer/publish", {
        method: "POST",
        body: JSON.stringify({
          ...parsed.data,
          sessionKey: caller.sessionKey,
        }),
      })
    );
    return { body: await response.json(), status: response.status };
  }

  throw new HttpError(404, "not_found");
}

/**
 * The worker's HTTP API. Every route acts as the caller, checked with
 * CasualOS first, except claiming a sample, which signs the claimer in.
 */
export async function handleRequest(
  request: Request,
  env: Env,
  deps: WorkerDeps
): Promise<Response> {
  const origin = allowedOrigin(request, env);
  // Calls from a page carry an Origin; only the app's own may use the API.
  if (request.headers.get("Origin") && !origin) {
    return json({ error: "origin_not_allowed" }, 403, null);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  try {
    const { body, status } = await route(request, env, deps);
    return json(body, status, origin);
  } catch (error) {
    if (error instanceof HttpError) {
      return json(
        { error: error.code, message: error.message, ...error.extra },
        error.status,
        origin
      );
    }
    console.error("Content import API failed:", error);
    return json({ error: "server_error" }, 500, origin);
  }
}
