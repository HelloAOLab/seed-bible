import {
  MAX_FEED_ENTRIES,
  MAX_LIBRARY_FEEDS,
  addFeedRequestSchema,
  audienceFields,
  updateFeedRequestSchema,
  type ContentFeed,
  type FeedLookup,
  type ImportItemInput,
} from "../../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import { findPageReferences } from "../../../../packages/seed-bible/seed-bible/managers/customContent/explicitReferences";
import { normalizeContentUrl } from "../../../../packages/seed-bible/seed-bible/managers/customContent/normalizeUrl";
import {
  ContentLibraryError,
  readLibraryManifest,
} from "../../../../packages/seed-bible/seed-bible/managers/customContent/publish";
import {
  MAX_CONTENT_DESCRIPTION_LENGTH,
  MAX_CONTENT_TITLE_LENGTH,
  MAX_CONTENT_URL_LENGTH,
} from "../../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import { trimSiteName } from "../../../../packages/seed-bible/seed-bible/managers/customContent/titles";
import { CasualOSError, createCasualOSClient } from "../casualos";
import type { MessageOutcome } from "../consumer";
import type { WorkerDeps } from "../deps";
import { HttpError, checkLibraryAccess, readBody, type Caller } from "../http";
import {
  JOB_LIFETIME_MS,
  countQueued,
  createJob,
  getJob,
  isActiveImportConflict,
  jobProgress,
  setJobStatus,
  type JobRow,
} from "../jobs";
import type { Env, FeedCheckMessage, ImportMessage } from "../platform";
import { sendAll, startLinks } from "../queue";
import {
  credentialFailure,
  credentialSessionKey,
  hasCredential,
  importCredential,
} from "../serviceAccounts";
import { encryptSessionKey } from "../sessionKeys";
import {
  addSeenEntries,
  deleteFeed,
  forgetUnimportedEntries,
  getFeed,
  hasActiveFeedImport,
  importingFeedIds,
  insertFeed,
  isDuplicateFeed,
  jobPublishKeys,
  listFeeds,
  pauseFeedForSignIn,
  pendingPublishKeys,
  recordCheck,
  recordCheckFailure,
  recordFeedImport,
  seenEntryKeys,
  setPendingPublish,
  setUserFeedSession,
  takeDueFeeds,
  toContentFeed,
  updateFeedSettings,
  type FeedRow,
  feedAudience,
} from "./feedStore";
import { FeedFetchError, fetchFeed, parseFeedUrl } from "./fetchFeed";
import type { FeedEntry } from "./parse";

/**
 * Feeds a library follows (design doc §5.7.2). A feed is checked about
 * hourly by the scheduled job; entries it hasn't handed over before go
 * through the usual link import as a "feed import", which runs beside the
 * owner's own imports. Entries come with their details, so nothing is
 * previewed; the passages their text names are found here, which is what
 * lets a feed publish entries by itself while no editor is open.
 */

const ACK: MessageOutcome = { kind: "ack" };

/** What identifies an entry across checks: its link, or its id when it has none. */
export function feedEntryKey(entry: {
  url: string;
  guid?: string;
}): string | null {
  return (
    normalizeContentUrl(entry.url) ?? (entry.guid ? `guid:${entry.guid}` : null)
  );
}

function clip(value: string | undefined, max: number): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/** An entry as a link to import, with its details and the passages its text names. */
function entryInput(
  entry: FeedEntry,
  feed: Pick<
    FeedRow,
    | "id"
    | "title"
    | "auto_publish"
    | "category_id"
    | "audience_filter"
    | "audience_translation"
  >,
  defaultAuthor: string | null
): ImportItemInput | null {
  if (entry.url.length > MAX_CONTENT_URL_LENGTH) {
    return null;
  }
  const title = clip(
    entry.title &&
      trimSiteName(entry.title, [feed.title, defaultAuthor], entry.url),
    MAX_CONTENT_TITLE_LENGTH
  );
  const description = clip(entry.description, MAX_CONTENT_DESCRIPTION_LENGTH);
  const author = clip(entry.author, 200);
  const language = clip(entry.language, 40);
  const image =
    entry.image && entry.image.length <= MAX_CONTENT_URL_LENGTH
      ? entry.image
      : undefined;
  const references = findPageReferences({
    title: entry.title,
    description: entry.description,
    text: entry.text,
  }).slice(0, 50);
  return {
    url: entry.url,
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(image ? { image } : {}),
    ...(language ? { language } : {}),
    ...(feed.category_id ? { categoryIds: [feed.category_id] } : {}),
    ...feedAudience(feed),
    references,
    feed: {
      feedId: feed.id,
      ...(feed.auto_publish === "with_passage"
        ? { publishWithPassage: true }
        : {}),
    },
  };
}

function feedFetchHttpError(error: FeedFetchError): HttpError {
  const status =
    error.code === "invalid_feed_url" || error.code === "not_a_feed"
      ? 400
      : error.code === "feed_not_found"
        ? 404
        : 502;
  return new HttpError(status, error.code, error.message);
}

async function lookUpFeed(
  deps: WorkerDeps,
  url: string
): Promise<{ lookup: FeedLookup; entries: FeedEntry[] }> {
  try {
    const result = await fetchFeed(deps, url);
    if (result.kind !== "feed") {
      throw new FeedFetchError("feed_unreachable", "The feed didn't answer.");
    }
    const entries = result.feed.entries.slice(0, MAX_FEED_ENTRIES);
    return {
      entries,
      lookup: {
        url: result.url,
        title: result.feed.title || new URL(result.url).hostname,
        ...(result.feed.siteUrl ? { siteUrl: result.feed.siteUrl } : {}),
        entries: entries.map((entry) => ({
          url: entry.url,
          title: entry.title,
          ...(entry.publishedAt !== undefined
            ? { publishedAt: entry.publishedAt }
            : {}),
        })),
      },
    };
  } catch (error) {
    if (error instanceof FeedFetchError) {
      throw feedFetchHttpError(error);
    }
    throw error;
  }
}

/** Sends a feed to be checked; a refused send leaves it to the scheduled job. */
async function sendCheck(env: Env, feedId: string): Promise<void> {
  try {
    await env.IMPORT_QUEUE.send({ kind: "feed", feedIds: [feedId] });
  } catch (error) {
    console.warn(`Couldn't send feed ${feedId} to be checked:`, error);
  }
}

async function ownFeed(
  env: Env,
  caller: Caller,
  id: string,
  now: number
): Promise<FeedRow> {
  const feed = await getFeed(env.DB, id);
  if (!feed) {
    throw new HttpError(404, "feed_not_found");
  }
  // Anyone who may change the library may manage its feeds; anyone else
  // is told it isn't there.
  try {
    await checkLibraryAccess(caller, feed.content_record_name, now);
  } catch (error) {
    if (
      error instanceof HttpError &&
      (error.status === 403 || error.status === 404)
    ) {
      throw new HttpError(404, "feed_not_found");
    }
    throw error;
  }
  return feed;
}

async function feedResponse(
  env: Env,
  caller: Caller,
  id: string
): Promise<ContentFeed> {
  const feed = await getFeed(env.DB, id);
  if (!feed) {
    throw new HttpError(404, "feed_not_found");
  }
  return toContentFeed(
    feed,
    caller.userId,
    await hasActiveFeedImport(env.DB, id)
  );
}

/** Rebuilds chapters through the library's one writer, as `sessionKey`'s owner. */
async function publishKeys(
  env: Env,
  contentRecordName: string,
  keys: readonly string[],
  sessionKey: string
): Promise<boolean> {
  const writer = env.LIBRARY_WRITER.get(
    env.LIBRARY_WRITER.idFromName(contentRecordName)
  );
  try {
    const response = await writer.fetch(
      new Request("https://library-writer/publish", {
        method: "POST",
        body: JSON.stringify({ contentRecordName, keys, sessionKey }),
      })
    );
    if (!response.ok) {
      console.warn(
        "Couldn't publish a feed's entries:",
        response.status,
        await response.text().catch(() => "")
      );
    }
    return response.ok;
  } catch (error) {
    console.warn("Couldn't publish a feed's entries:", error);
    return false;
  }
}

/**
 * The owner's app hands over its newest session key: every feed they
 * added keeps checking with it, paused feeds and their imports start
 * again, and chapters an earlier auto-publish couldn't rebuild are.
 */
async function updateSession(
  env: Env,
  deps: WorkerDeps,
  caller: Caller
): Promise<{ updated: number }> {
  const now = deps.now();
  const sessionKeyEnc = await encryptSessionKey(
    caller.sessionKey,
    env.SESSION_KEY_SECRET
  );
  const feeds = await setUserFeedSession(
    env.DB,
    caller.userId,
    sessionKeyEnc,
    now
  );
  const { results: paused } = await env.DB.prepare(
    `SELECT * FROM import_jobs
     WHERE user_id = ? AND feed_id IS NOT NULL AND status = 'paused_signin'`
  )
    .bind(caller.userId)
    .all<JobRow>();
  for (const job of paused) {
    if (
      await setJobStatus(env.DB, job.id, ["paused_signin"], "running", now, {
        credential: { sessionKeyEnc, studioId: null },
      })
    ) {
      try {
        await startLinks(env, job.id, await countQueued(env.DB, job.id));
      } catch (error) {
        // Cleanup restarts an import whose messages were lost.
        console.warn(`Couldn't restart feed import ${job.id}:`, error);
      }
    }
  }
  for (const feed of feeds) {
    const pending = pendingPublishKeys(feed);
    if (
      pending.length &&
      (await publishKeys(
        env,
        feed.content_record_name,
        pending,
        caller.sessionKey
      ))
    ) {
      await setPendingPublish(env.DB, feed.id, []);
    }
  }
  for (const feed of feeds) {
    if (feed.next_check_at <= now) {
      await sendCheck(env, feed.id);
    }
  }
  return { updated: feeds.length };
}

async function addFeed(
  request: Request,
  env: Env,
  deps: WorkerDeps,
  caller: Caller
): Promise<{ body: unknown; status: number }> {
  const parsed = addFeedRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", parsed.error.message);
  }
  const { contentRecordName, autoPublish } = parsed.data;
  const url = parseFeedUrl(parsed.data.url);
  if (!url) {
    throw new HttpError(
      400,
      "invalid_feed_url",
      "Feeds must be http(s) links."
    );
  }
  const now = deps.now();
  await checkLibraryAccess(caller, contentRecordName, now);
  if (
    (await listFeeds(env.DB, contentRecordName)).length >= MAX_LIBRARY_FEEDS
  ) {
    throw new HttpError(
      409,
      "too_many_feeds",
      `A library can follow up to ${MAX_LIBRARY_FEEDS} feeds.`
    );
  }
  const { lookup } = await lookUpFeed(deps, url);
  const credential = await importCredential(
    env,
    deps,
    caller,
    contentRecordName,
    parsed.data.studioId
  );
  const audience = audienceFields(parsed.data.audience);
  const id = `feed_${crypto.randomUUID()}`;
  try {
    await insertFeed(env.DB, {
      id,
      user_id: caller.userId,
      content_record_name: contentRecordName,
      url: lookup.url,
      title: lookup.title.slice(0, 300),
      auto_publish: autoPublish,
      category_id: parsed.data.categoryId ?? null,
      audience_filter: audience.filter ?? null,
      audience_translation: audience.translation ?? null,
      session_key_enc: credential.sessionKeyEnc,
      studio_id: credential.studioId,
      created_at: now,
    });
  } catch (error) {
    if (isDuplicateFeed(error)) {
      throw new HttpError(
        409,
        "feed_exists",
        "This library already follows that feed."
      );
    }
    throw error;
  }
  const skip = new Set(
    (parsed.data.skipUrls ?? [])
      .map((link) => normalizeContentUrl(link))
      .filter((key): key is string => !!key)
  );
  await addSeenEntries(
    env.DB,
    id,
    [...skip].map((key) => ({ key, itemId: null })),
    now
  );
  await sendCheck(env, id);
  return { body: await feedResponse(env, caller, id), status: 201 };
}

/** The feed routes, or null when the path isn't one of them. */
export async function routeFeeds(
  request: Request,
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  url: URL,
  path: string
): Promise<{ body: unknown; status: number } | null> {
  const now = deps.now();
  if (request.method === "GET" && path === "/feeds/lookup") {
    const feedUrl = parseFeedUrl(url.searchParams.get("url") ?? "");
    if (!feedUrl) {
      throw new HttpError(
        400,
        "invalid_feed_url",
        "Feeds must be http(s) links."
      );
    }
    return { body: (await lookUpFeed(deps, feedUrl)).lookup, status: 200 };
  }
  if (request.method === "GET" && path === "/feeds") {
    const record = url.searchParams.get("contentRecordName");
    if (!record) {
      throw new HttpError(
        400,
        "invalid_request",
        "contentRecordName is required."
      );
    }
    await checkLibraryAccess(caller, record, now);
    const importing = await importingFeedIds(env.DB, record);
    return {
      body: (await listFeeds(env.DB, record)).map((feed) =>
        toContentFeed(feed, caller.userId, importing.has(feed.id))
      ),
      status: 200,
    };
  }
  if (request.method === "POST" && path === "/feeds") {
    return addFeed(request, env, deps, caller);
  }
  if (request.method === "POST" && path === "/feeds/session") {
    return { body: await updateSession(env, deps, caller), status: 200 };
  }
  const match = path.match(/^\/feeds\/(feed_[^/]+)(?:\/(check|remove))?$/);
  if (!match || request.method !== "POST") {
    return null;
  }
  const feed = await ownFeed(env, caller, decodeURIComponent(match[1]!), now);
  const action = match[2];
  if (!action) {
    const parsed = updateFeedRequestSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      throw new HttpError(400, "invalid_request", parsed.error.message);
    }
    await updateFeedSettings(
      env.DB,
      feed.id,
      {
        autoPublish: parsed.data.autoPublish,
        categoryId: parsed.data.categoryId ?? null,
        audience: parsed.data.audience,
      },
      now
    );
    return { body: await feedResponse(env, caller, feed.id), status: 200 };
  }
  if (action === "check") {
    if (feed.status !== "active") {
      throw new HttpError(
        409,
        "feed_paused",
        "This feed is paused until the person who added it signs in again."
      );
    }
    await sendCheck(env, feed.id);
    return { body: await feedResponse(env, caller, feed.id), status: 200 };
  }
  // Remove: stop its import too, so no key outlives the feed.
  const { results: active } = await env.DB.prepare(
    `SELECT id FROM import_jobs
     WHERE feed_id = ? AND status IN ('running', 'paused_signin')`
  )
    .bind(feed.id)
    .all<{ id: string }>();
  for (const job of active) {
    await setJobStatus(
      env.DB,
      job.id,
      ["running", "paused_signin"],
      "cancelled",
      now,
      { clearKey: true }
    );
  }
  await deleteFeed(env.DB, feed.id);
  return { body: { removed: true }, status: 200 };
}

/** Feeds one queue message checks. */
export const FEEDS_PER_MESSAGE = 10;

/**
 * Sends every feed that's due a check, {@link FEEDS_PER_MESSAGE} to a
 * message. Run by the scheduled job.
 */
export async function scheduleDueFeeds(env: Env, now: number): Promise<void> {
  const due = await takeDueFeeds(env.DB, now);
  const batches: ImportMessage[] = [];
  for (let i = 0; i < due.length; i += FEEDS_PER_MESSAGE) {
    batches.push({
      kind: "feed",
      feedIds: due.slice(i, i + FEEDS_PER_MESSAGE),
    });
  }
  try {
    await sendAll<ImportMessage>(env.IMPORT_QUEUE, batches);
  } catch (error) {
    // They're due again at the next check time.
    console.warn("Couldn't send feeds to be checked:", error);
  }
}

/**
 * Checks one feed: downloads it (or learns it hasn't changed), and starts
 * an import of the entries it hasn't handed over before. A feed whose
 * previous import is still going waits for the next check. Returns whether
 * it started an import.
 */
async function checkFeed(
  env: Env,
  deps: WorkerDeps,
  feedId: string
): Promise<boolean> {
  const now = deps.now();
  const feed = await getFeed(env.DB, feedId);
  if (
    !feed ||
    feed.status !== "active" ||
    !hasCredential(feed) ||
    (await hasActiveFeedImport(env.DB, feed.id))
  ) {
    return false;
  }

  let result;
  try {
    result = await fetchFeed(deps, feed.url, {
      etag: feed.etag,
      lastModified: feed.last_modified,
    });
  } catch (error) {
    if (error instanceof FeedFetchError) {
      await recordCheckFailure(
        env.DB,
        feed,
        `${error.code}: ${error.message}`,
        now
      );
      return false;
    }
    throw error;
  }
  if (result.kind === "unchanged") {
    await recordCheck(env.DB, feed.id, {
      etag: feed.etag,
      lastModified: feed.last_modified,
      now,
    });
    return false;
  }

  const seen = await seenEntryKeys(env.DB, feed.id);
  const fresh: { key: string; entry: FeedEntry }[] = [];
  for (const entry of result.feed.entries) {
    const key = feedEntryKey(entry);
    if (key && !seen.has(key)) {
      seen.add(key);
      fresh.push({ key, entry });
    }
  }
  const taken = fresh.slice(0, MAX_FEED_ENTRIES);
  // With entries left for the next check, the feed must be downloaded
  // again then even if it hasn't changed, so its validators are dropped.
  const complete = taken.length === fresh.length;
  const recordSuccess = () =>
    recordCheck(env.DB, feed.id, {
      title: result.feed.title.slice(0, 300),
      etag: complete ? (result.etag ?? null) : null,
      lastModified: complete ? (result.lastModified ?? null) : null,
      now,
    });
  if (taken.length === 0) {
    await recordSuccess();
    return false;
  }

  let defaultAuthor: string | null = null;
  // A second try is for a studio account whose session CasualOS ended early.
  for (let attempt = 1; ; attempt++) {
    let sessionKey: string | null = null;
    try {
      sessionKey = (await credentialSessionKey(env, deps, feed))!;
      const client = createCasualOSClient(env, sessionKey, deps.fetch);
      defaultAuthor =
        (await readLibraryManifest(client.store, feed.content_record_name))
          .defaultAuthor ?? null;
      break;
    } catch (error) {
      const code =
        error instanceof ContentLibraryError || error instanceof CasualOSError
          ? error.code
          : "";
      const failure = await credentialFailure(
        env,
        deps,
        feed,
        code,
        sessionKey
      );
      if (failure === "retry" && attempt === 1) {
        continue;
      }
      if (failure) {
        await pauseFeedForSignIn(env.DB, feed.id, now);
        return false;
      }
      await recordCheckFailure(
        env.DB,
        feed,
        code === "library_not_found"
          ? "library_not_found: The library this feed imports into is gone."
          : `casualos_unavailable: ${String(error)}`,
        now
      );
      return false;
    }
  }

  const items = taken.flatMap(({ key, entry }) => {
    const input = entryInput(entry, feed, defaultAuthor);
    return input ? [{ key, itemId: `item_${crypto.randomUUID()}`, input }] : [];
  });
  await recordSuccess();
  if (items.length === 0) {
    return false;
  }

  const jobId = `import_${crypto.randomUUID()}`;
  try {
    await createJob(
      env.DB,
      {
        id: jobId,
        user_id: feed.user_id,
        content_record_name: feed.content_record_name,
        session_key_enc: feed.session_key_enc,
        studio_id: feed.studio_id,
        default_author: defaultAuthor,
        total: items.length,
        skipped: 0,
        created_at: now,
        expires_at: now + JOB_LIFETIME_MS,
        feed_id: feed.id,
      },
      items
    );
  } catch (error) {
    if (isActiveImportConflict(error)) {
      // Another check of this feed got there first.
      return false;
    }
    throw error;
  }
  await addSeenEntries(
    env.DB,
    feed.id,
    items.map(({ key, itemId }) => ({ key, itemId })),
    now
  );
  try {
    await startLinks(env, jobId, items.length);
  } catch (error) {
    // Nothing would run it: end it, and let the next check offer its
    // entries again.
    await setJobStatus(env.DB, jobId, ["running"], "cancelled", deps.now(), {
      clearKey: true,
    });
    await forgetUnimportedEntries(env.DB, feed.id, jobId);
    throw error;
  }
  return true;
}

/**
 * Checks a batch of feeds, one after another. Most checks are a single
 * small request that finds nothing new, so batching them keeps a feed's
 * hourly check to a fraction of a queue message. Starting an import is the
 * heavy part (dozens of database writes), so after a feed starts one, the
 * feeds left are handed to a fresh message, keeping each run well inside
 * the worker's per-run limits. One feed's failure never stops the others:
 * it's logged, and that feed is checked again at its next check time.
 */
export async function processFeedMessage(
  env: Env,
  deps: WorkerDeps,
  message: FeedCheckMessage
): Promise<MessageOutcome> {
  const ids = message.feedIds ?? (message.feedId ? [message.feedId] : []);
  for (let i = 0; i < ids.length; i++) {
    let imported = false;
    try {
      imported = await checkFeed(env, deps, ids[i]!);
    } catch (error) {
      console.error(`Checking feed ${ids[i]} failed:`, error);
    }
    const rest = ids.slice(i + 1);
    if (imported && rest.length > 0) {
      try {
        await env.IMPORT_QUEUE.send({ kind: "feed", feedIds: rest });
      } catch (error) {
        // They're due again at their next check time.
        console.warn("Couldn't hand on the rest of a batch of feeds:", error);
      }
      break;
    }
  }
  return ACK;
}

/**
 * A feed import has ended: rebuild the chapters its published entries
 * landed on (with any an earlier run couldn't), and note how it went on
 * the feed. Entries it didn't get to come back at the next check.
 * `sessionKey` is null when the import ended without one (it expired).
 */
export async function finishFeedImport(
  env: Env,
  sessionKey: string | null,
  jobId: string,
  now: number
): Promise<void> {
  const job = await getJob(env.DB, jobId);
  if (!job?.feed_id) {
    return;
  }
  const feed = await getFeed(env.DB, job.feed_id);
  if (!feed) {
    return;
  }
  if (job.status !== "done") {
    await forgetUnimportedEntries(env.DB, feed.id, job.id);
  }
  const progress = await jobProgress(env.DB, job);
  const { keys, published } = await jobPublishKeys(env.DB, job.id);
  for (const key of pendingPublishKeys(feed)) {
    keys.add(key);
  }
  const wanted = [...keys];
  const done =
    wanted.length === 0 ||
    (!!sessionKey &&
      (await publishKeys(env, job.content_record_name, wanted, sessionKey)));
  await recordFeedImport(
    env.DB,
    feed.id,
    {
      at: now,
      added: progress.done,
      published,
      failed: progress.failed,
    },
    done ? [] : wanted
  );
}
