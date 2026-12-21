import {
  audienceFields,
  type ContentFeed,
  type FeedAutoPublish,
  type ImportAudience,
} from "../../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import type { D1Database, D1PreparedStatement } from "../platform";

/** How often a feed is checked when its checks work. */
export const FEED_CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** The longest a failing feed waits between checks. */
export const MAX_FEED_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/**
 * Feeds the scheduled job sends to be checked per run (every 15 minutes),
 * so up to 2,000 feeds an hour.
 */
export const FEEDS_PER_RUN = 500;

export interface FeedRow {
  id: string;
  user_id: string;
  content_record_name: string;
  url: string;
  title: string;
  auto_publish: FeedAutoPublish;
  category_id: string | null;
  /** An item filter other than the default, or null. */
  audience_filter: string | null;
  audience_translation: string | null;
  status: "active" | "paused_signin";
  session_key_enc: string | null;
  /** Set when the key is the studio's service account's (`serviceAccounts.ts`). */
  studio_id: string | null;
  etag: string | null;
  last_modified: string | null;
  created_at: number;
  updated_at: number;
  last_checked_at: number | null;
  next_check_at: number;
  failures: number;
  last_error: string | null;
  last_import_at: number | null;
  last_added: number | null;
  last_published: number | null;
  last_failed: number | null;
  pending_publish: string | null;
}

/** When to check a feed next, spacing checks out while they keep failing. */
export function nextCheckAt(now: number, failures: number): number {
  return (
    now +
    Math.min(
      FEED_CHECK_INTERVAL_MS * 2 ** Math.min(failures, 10),
      MAX_FEED_CHECK_INTERVAL_MS
    )
  );
}

export function toContentFeed(
  row: FeedRow,
  callerId: string,
  importing: boolean
): ContentFeed {
  return {
    id: row.id,
    contentRecordName: row.content_record_name,
    url: row.url,
    title: row.title,
    autoPublish: row.auto_publish,
    categoryId: row.category_id,
    ...(feedAudience(row).filter ? { audience: feedAudience(row) } : {}),
    status: row.status,
    mine: row.user_id === callerId,
    createdAt: row.created_at,
    lastCheckedAt: row.last_checked_at,
    nextCheckAt: row.status === "active" ? row.next_check_at : null,
    lastError: row.last_error,
    lastImport:
      row.last_import_at !== null
        ? {
            at: row.last_import_at,
            added: row.last_added ?? 0,
            published: row.last_published ?? 0,
            failed: row.last_failed ?? 0,
          }
        : null,
    importing,
  };
}

/** Who sees a feed's entries, as an import's audience. */
export function feedAudience(
  row: Pick<FeedRow, "audience_filter" | "audience_translation">
): ImportAudience {
  return audienceFields({
    filter:
      row.audience_filter === "always" || row.audience_filter === "translation"
        ? row.audience_filter
        : undefined,
    translation: row.audience_translation ?? undefined,
  });
}

/** Whether an error is SQLite refusing a second feed with the same address in a library. */
export function isDuplicateFeed(error: unknown): boolean {
  return /UNIQUE constraint failed/i.test(String(error));
}

export async function insertFeed(
  db: D1Database,
  feed: Pick<
    FeedRow,
    | "id"
    | "user_id"
    | "content_record_name"
    | "url"
    | "title"
    | "auto_publish"
    | "category_id"
    | "audience_filter"
    | "audience_translation"
    | "session_key_enc"
    | "studio_id"
    | "created_at"
  >
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO feeds (id, user_id, content_record_name, url, title, auto_publish,
         category_id, audience_filter, audience_translation, status, session_key_enc,
         studio_id, created_at, updated_at, next_check_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`
    )
    .bind(
      feed.id,
      feed.user_id,
      feed.content_record_name,
      feed.url,
      feed.title,
      feed.auto_publish,
      feed.category_id,
      feed.audience_filter,
      feed.audience_translation,
      feed.session_key_enc,
      feed.studio_id,
      feed.created_at,
      feed.created_at,
      feed.created_at
    )
    .run();
}

export function getFeed(db: D1Database, id: string): Promise<FeedRow | null> {
  return db
    .prepare("SELECT * FROM feeds WHERE id = ?")
    .bind(id)
    .first<FeedRow>();
}

export async function listFeeds(
  db: D1Database,
  contentRecordName: string
): Promise<FeedRow[]> {
  const { results } = await db
    .prepare(
      "SELECT * FROM feeds WHERE content_record_name = ? ORDER BY created_at"
    )
    .bind(contentRecordName)
    .all<FeedRow>();
  return results;
}

/** Feeds of a library with an import of new entries under way. */
export async function importingFeedIds(
  db: D1Database,
  contentRecordName: string
): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      `SELECT feed_id FROM import_jobs
       WHERE content_record_name = ? AND feed_id IS NOT NULL
         AND status IN ('running', 'paused_signin')`
    )
    .bind(contentRecordName)
    .all<{ feed_id: string }>();
  return new Set(results.map((row) => row.feed_id));
}

export async function hasActiveFeedImport(
  db: D1Database,
  feedId: string
): Promise<boolean> {
  return !!(await db
    .prepare(
      `SELECT 1 AS found FROM import_jobs
       WHERE feed_id = ? AND status IN ('running', 'paused_signin')`
    )
    .bind(feedId)
    .first());
}

export async function updateFeedSettings(
  db: D1Database,
  id: string,
  settings: {
    autoPublish: FeedAutoPublish;
    categoryId: string | null;
    audience?: ImportAudience;
  },
  now: number
): Promise<void> {
  const audience = audienceFields(settings.audience);
  await db
    .prepare(
      `UPDATE feeds SET auto_publish = ?, category_id = ?, audience_filter = ?,
         audience_translation = ?, updated_at = ? WHERE id = ?`
    )
    .bind(
      settings.autoPublish,
      settings.categoryId,
      audience.filter ?? null,
      audience.translation ?? null,
      now,
      id
    )
    .run();
}

/** Forgets a feed, its entries, and the session key it held. */
export async function deleteFeed(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM feed_entries WHERE feed_id = ?").bind(id),
    db.prepare("DELETE FROM feeds WHERE id = ?").bind(id),
  ]);
}

/**
 * Feeds due for a check, moved to their next check time in the same step so
 * a slow run can't send one twice.
 */
export async function takeDueFeeds(
  db: D1Database,
  now: number
): Promise<string[]> {
  const { results } = await db
    .prepare(
      `UPDATE feeds SET next_check_at = ?
       WHERE id IN (SELECT id FROM feeds
                    WHERE status = 'active'
                      AND (session_key_enc IS NOT NULL OR studio_id IS NOT NULL)
                      AND next_check_at <= ?
                    ORDER BY next_check_at LIMIT ?)
       RETURNING id`
    )
    .bind(now + FEED_CHECK_INTERVAL_MS, now, FEEDS_PER_RUN)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/** A check that worked. `etag` and `lastModified` are null to forget them. */
export async function recordCheck(
  db: D1Database,
  id: string,
  check: {
    title?: string;
    etag: string | null;
    lastModified: string | null;
    now: number;
  }
): Promise<void> {
  await db
    .prepare(
      `UPDATE feeds SET title = COALESCE(?, title), etag = ?, last_modified = ?,
         last_checked_at = ?, next_check_at = ?, failures = 0, last_error = NULL,
         updated_at = ?
       WHERE id = ?`
    )
    .bind(
      check.title || null,
      check.etag,
      check.lastModified,
      check.now,
      nextCheckAt(check.now, 0),
      check.now,
      id
    )
    .run();
}

export async function recordCheckFailure(
  db: D1Database,
  feed: FeedRow,
  error: string,
  now: number
): Promise<void> {
  await db
    .prepare(
      `UPDATE feeds SET failures = failures + 1, last_error = ?, last_checked_at = ?,
         next_check_at = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(
      error.slice(0, 500),
      now,
      nextCheckAt(now, feed.failures + 1),
      now,
      feed.id
    )
    .run();
}

/**
 * The feed's sign-in has ended: stop checking until the owner signs in
 * again. A studio feed keeps its studio, so putting the studio's account
 * back carries it on too.
 */
export async function pauseFeedForSignIn(
  db: D1Database,
  id: string,
  now: number
): Promise<void> {
  await db
    .prepare(
      `UPDATE feeds SET status = 'paused_signin', session_key_enc = NULL, updated_at = ?
       WHERE id = ?`
    )
    .bind(now, id)
    .run();
}

/**
 * Gives every feed a user added their newest session key, so the worker
 * keeps checking after their app replaces the old one. Paused feeds start
 * again, with a check straight away. Feeds that run as their studio's
 * service account keep it, unless it stopped working: then the user's key
 * takes over.
 */
export async function setUserFeedSession(
  db: D1Database,
  userId: string,
  sessionKeyEnc: string,
  now: number
): Promise<FeedRow[]> {
  const { results } = await db
    .prepare(
      `UPDATE feeds SET session_key_enc = ?, updated_at = ?, studio_id = NULL,
         next_check_at = CASE WHEN status = 'paused_signin' THEN ? ELSE next_check_at END,
         status = 'active'
       WHERE user_id = ? AND (studio_id IS NULL OR status = 'paused_signin')
       RETURNING *`
    )
    .bind(sessionKeyEnc, now, now, userId)
    .all<FeedRow>();
  return results;
}

export async function seenEntryKeys(
  db: D1Database,
  feedId: string
): Promise<Set<string>> {
  const { results } = await db
    .prepare("SELECT entry_key FROM feed_entries WHERE feed_id = ?")
    .bind(feedId)
    .all<{ entry_key: string }>();
  return new Set(results.map((row) => row.entry_key));
}

const ENTRIES_PER_INSERT = 25;

export async function addSeenEntries(
  db: D1Database,
  feedId: string,
  entries: readonly { key: string; itemId: string | null }[],
  now: number
): Promise<void> {
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < entries.length; i += ENTRIES_PER_INSERT) {
    const chunk = entries.slice(i, i + ENTRIES_PER_INSERT);
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO feed_entries (feed_id, entry_key, item_id, seen_at)
           VALUES ${chunk.map(() => "(?, ?, ?, ?)").join(", ")}`
        )
        .bind(
          ...chunk.flatMap((entry) => [feedId, entry.key, entry.itemId, now])
        )
    );
  }
  if (statements.length > 0) {
    await db.batch(statements);
  }
}

/**
 * Forgets the entries of an import that ended before they were imported
 * (it expired, or the queue never took it), so the next check offers them
 * again.
 */
export async function forgetUnimportedEntries(
  db: D1Database,
  feedId: string,
  jobId: string
): Promise<void> {
  await db
    .prepare(
      `DELETE FROM feed_entries WHERE feed_id = ? AND item_id IN
         (SELECT item_id FROM import_items WHERE job_id = ? AND state != 'done')`
    )
    .bind(feedId, jobId)
    .run();
}

/** The chapters a finished feed import published items on, and how many items it published. */
export async function jobPublishKeys(
  db: D1Database,
  jobId: string
): Promise<{ keys: Set<string>; published: number }> {
  const { results } = await db
    .prepare(
      `SELECT publish_keys FROM import_items
       WHERE job_id = ? AND publish_keys IS NOT NULL`
    )
    .bind(jobId)
    .all<{ publish_keys: string }>();
  const keys = new Set<string>();
  for (const row of results) {
    for (const key of JSON.parse(row.publish_keys) as string[]) {
      keys.add(key);
    }
  }
  return { keys, published: results.length };
}

export async function recordFeedImport(
  db: D1Database,
  feedId: string,
  result: { at: number; added: number; published: number; failed: number },
  pendingPublish: readonly string[]
): Promise<void> {
  await db
    .prepare(
      `UPDATE feeds SET last_import_at = ?, last_added = ?, last_published = ?,
         last_failed = ?, pending_publish = ?
       WHERE id = ?`
    )
    .bind(
      result.at,
      result.added,
      result.published,
      result.failed,
      pendingPublish.length ? JSON.stringify(pendingPublish) : null,
      feedId
    )
    .run();
}

export async function setPendingPublish(
  db: D1Database,
  feedId: string,
  keys: readonly string[]
): Promise<void> {
  await db
    .prepare("UPDATE feeds SET pending_publish = ? WHERE id = ?")
    .bind(keys.length ? JSON.stringify(keys) : null, feedId)
    .run();
}

export function pendingPublishKeys(feed: FeedRow | null): string[] {
  if (!feed?.pending_publish) {
    return [];
  }
  try {
    return JSON.parse(feed.pending_publish) as string[];
  } catch {
    return [];
  }
}
