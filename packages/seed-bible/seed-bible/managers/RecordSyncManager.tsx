/**
 * Pushes locally-recorded changes to the server, and asks the user what to do
 * when a record changed in both places.
 *
 * ## Why conflicts have to be handled here at all
 *
 * CasualOS data records have no version or etag, and `recordData` is a blind
 * overwrite. So the only way to avoid silently destroying somebody's writing is
 * to read the server's copy first and check it is still the one the local edit
 * was based on. Each stored row keeps that "base" pointer (see
 * `StoredRecord.base`), which is why this compares against a remembered
 * version rather than asking whose timestamp is larger — timestamps are
 * written by whichever device made the edit, and two devices' clocks do not
 * have to agree.
 *
 * ## What it does not do
 *
 * The check is read-then-write, not compare-and-set. A write from another device
 * that lands in the gap between our read and our write is still last-write-wins.
 * Closing that would need the server to support conditional writes.
 */

import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import type { LoginManager } from "./LoginManager";
import type { CasualOSManager } from "./OsManager";
import { FATAL_SESSION_ERROR_CODES } from "./SessionGuard";
import {
  holdsUnacceptedChange,
  LOCAL_OWNER,
  MAX_SYNC_ATTEMPTS,
  syncedRow,
  type OfflineRecordStore,
  type StoredRecord,
  type SyncDomain,
} from "./OfflineRecordStore";

/**
 * Server failures that a later attempt could plausibly succeed at.
 *
 * Everything else is treated as permanent, because retrying a request the
 * server has already refused on its merits just burns battery on every
 * reconnect. The codes meaning "this session is over" are handled separately
 * again — see {@link SESSION_ENDED_ERROR_CODES}.
 */
const RETRYABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  "server_error",
  "rate_limit_exceeded",
  "not_logged_in",
]);

/**
 * Failures that mean the session is over rather than that the change is bad.
 *
 * These need their own outcome, not "permanent". `SessionGuard` spots them with
 * `.then`, so it fires a sign-out as a side effect but still *resolves* the
 * original `{success: false}` object — the request does not reject. Folding them
 * into "permanent" therefore cleared `pendingOp` and destroyed the queued edit,
 * which is the opposite of what an expired session should cost: the change is
 * perfectly valid and simply needs a live session to land.
 */
const SESSION_ENDED_ERROR_CODES: ReadonlySet<string> = new Set(
  FATAL_SESSION_ERROR_CODES
);

/** How a sync pass ended. */
type PassResult =
  | "completed"
  /** A request failed to reach the server. */
  | "network"
  /** The server answered with an error worth trying again. */
  | "server_error"
  /** The session ended, or the account changed mid-pass. */
  | "stopped";

/**
 * How long to wait before trying again after a pass failed to reach the
 * server, doubling on each failure up to {@link RETRY_MAX_MS}. Needed
 * because the browser can report a connection that can't reach the server (a
 * hotel or plane network before sign-in), and when the server becomes
 * reachable no `online` event fires.
 */
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;

/**
 * How long a change paused after repeated server errors waits before it is
 * tried again, when nothing else (a reconnect, a sign-in, another change
 * reaching the server) has resumed it sooner. A tab can stay open for days
 * without an `online` event, so without this a short outage could strand a
 * change until the app is restarted.
 */
const PAUSE_RESUME_MS = 15 * 60_000;

/** Why a local change and the server's copy can't both be kept as they are. */
export type ConflictKind =
  /** Edited here and also edited elsewhere. */
  | "edited_elsewhere"
  /** Edited here, but deleted elsewhere. */
  | "deleted_elsewhere"
  /** Deleted here, but edited elsewhere. */
  | "deleted_locally_edited_elsewhere";

export interface RecordConflict<T> {
  /** Stable id, so the modal can address one conflict out of several. */
  id: string;

  kind: ConflictKind;

  /** The account whose record this is. */
  owner: string;

  /** What this device has. Null when the local change was a deletion. */
  local: T | null;

  /** What the server has. Null when the server's copy is gone. */
  server: T | null;

  /** When this device last changed the record. */
  localUpdatedAtMs: number;
}

/**
 * What to do about one conflict.
 *
 * - `keep_mine` — overwrite the server with the local version (or carry out the
 *   local deletion).
 * - `keep_theirs` — discard the local change and take the server's version.
 * - `keep_both` — save the local version as a *new* record alongside the
 *   server's, so no writing is lost. Not offered where it would be meaningless
 *   (see {@link conflictResolutions}).
 */
export type ConflictResolution = "keep_mine" | "keep_theirs" | "keep_both";

/**
 * The choices worth offering for a conflict.
 *
 * "Keep both" only makes sense when there are two versions to keep. If the
 * record was deleted elsewhere there is nothing of theirs to preserve, and if
 * the local change was a deletion there is nothing of ours — so both of those
 * offer two choices rather than three.
 */
export function conflictResolutions(kind: ConflictKind): ConflictResolution[] {
  return kind === "edited_elsewhere"
    ? ["keep_mine", "keep_theirs", "keep_both"]
    : ["keep_mine", "keep_theirs"];
}

export interface RecordSyncManager<T> {
  /** Whether the browser currently reports a network connection. */
  isOnline: ReadonlySignal<boolean>;

  /** True while a sync pass is running. */
  isSyncing: ReadonlySignal<boolean>;

  /** How many local changes are still waiting to reach the server. */
  pendingCount: ReadonlySignal<number>;

  /**
   * How many of those local changes belong to one collection.
   *
   * `pendingCount` is account-wide, so a change left unsynced in one
   * collection would otherwise still show up as "waiting to sync" everywhere
   * else — this is what a collection-scoped display should read instead.
   */
  pendingCountForCollection: (collection: string) => number;

  /**
   * Conflicts waiting on the user. Nothing is written to the server, and no
   * local change is discarded, until each one is resolved.
   */
  conflicts: ReadonlySignal<RecordConflict<T>[]>;

  /** The most recent failure per record address. */
  syncErrors: ReadonlySignal<Map<string, string>>;

  /**
   * Goes up each time signed-out records are added to the account that just
   * signed in, or discarded; a sign-in with nothing written signed out leaves
   * it alone. Adoption waits on the "add to your account?"
   * prompt, so it finishes well after `userId` changes; a screen listing
   * everything the user has reloads on this to show the combined list.
   */
  adoptions: ReadonlySignal<number>;

  /**
   * How many changes the server has refused this session, counting a second
   * refusal of the same record again. Goes up by one per refusal, so a screen
   * can tell the user each time. Server errors don't count: those changes stay
   * queued and are sent later.
   */
  refusals: ReadonlySignal<number>;

  /**
   * True from when a change is paused after repeated server errors until
   * every queued change has been sent (or the account changes). A pause
   * repeated while the server is still failing doesn't turn it off and on
   * again, so a screen can tell the user once per outage.
   */
  stalled: ReadonlySignal<boolean>;

  /**
   * Runs a sync pass.
   *
   * Resolves when the pass finishes. Does nothing while offline, while signed
   * out, or when a pass is already running — in which case it resolves with the
   * running pass, so callers can await it without starting a second one.
   */
  sync: () => Promise<void>;

  /** Applies the user's choice for one conflict. */
  resolveConflict: (
    conflictId: string,
    resolution: ConflictResolution
  ) => Promise<void>;

  /** Notes that local state changed, and syncs if there's a connection. */
  notifyLocalChange: () => void;

  /** Recomputes {@link pendingCount} from the store. */
  refreshPendingCount: () => Promise<void>;

  /** Removes the `online`/`offline` listeners. Mainly for tests. */
  dispose: () => void;
}

/** What to do with records written while signed out, once someone signs in. */
export type AdoptionChoice = "add" | "discard" | "keep";

export interface CreateRecordSyncManagerOptions<T> {
  os: CasualOSManager;
  login: LoginManager;
  /** Where local changes are recorded. Null disables syncing entirely. */
  store: OfflineRecordStore<T> | null;
  domain: SyncDomain<T>;
  /** Called so caches can be refreshed after the server changed, or when a resolution queues a row that should already be visible. */
  onSynced?: (address: string, payload: T, owner: string) => void;
  /** Called when a resolution removes a record, so caches can drop it. */
  onRemoved?: (address: string, owner: string) => void;
  /**
   * Asked before signed-out records are moved onto the account that just
   * signed in, and only when there are some. Absent, they are adopted without
   * asking. `keep` leaves them where they are; they are asked about again on
   * the next sign-in.
   */
  confirmAdoption?: (owner: string) => Promise<AdoptionChoice>;
  /**
   * Called once signed-out records have been moved onto `owner`, before the
   * sync pass that follows, so caches can show them even when that pass can't
   * reach the server.
   */
  onAdopted?: (owner: string) => void;
}

/** What the server currently holds for one record. */
type ServerState<T> = { present: true; payload: T } | { present: false };

/** Distinguishes "the server said no" from "we couldn't reach the server". */
type PushOutcome<T> =
  | { status: "done" }
  | { status: "conflict"; conflict: RecordConflict<T> }
  | { status: "retry"; message: string }
  | { status: "permanent"; message: string }
  /** The session ended. Nothing about the row changes; a new sign-in retries it. */
  | { status: "session_ended"; message: string };

export function createRecordSyncManager<T>(
  options: CreateRecordSyncManagerOptions<T>
): RecordSyncManager<T> {
  const {
    os,
    login,
    store,
    domain,
    onSynced,
    onRemoved,
    confirmAdoption,
    onAdopted,
  } = options;

  const isOnline = signal<boolean>(
    typeof navigator === "undefined" ? true : navigator.onLine !== false
  );
  const isSyncing = signal(false);
  const pendingRows = signal<StoredRecord<T>[]>([]);
  const conflicts = signal<RecordConflict<T>[]>([]);
  const syncErrors = signal<Map<string, string>>(new Map());
  const adoptions = signal(0);
  const refusals = signal(0);
  const stalled = signal(false);

  const pendingCount = computed(() => pendingRows.value.length);

  const pendingCountForCollection = (collection: string): number =>
    pendingRows.value.filter((row) => row.collection === collection).length;

  // Rows already raised as a conflict, so a repeated pass doesn't queue the
  // same question twice while the user is still looking at the first one.
  const awaitingUser = new Map<string, RecordConflict<T>>();

  // Rows the server failed on {@link MAX_SYNC_ATTEMPTS} times in a row, by key,
  // as they were when paused. Still queued, but skipped until something
  // suggests the server has recovered (see `resumePaused`), so an outage
  // doesn't cost a request on every pass. Only that version is skipped: a
  // newer edit to the same record is tried as usual.
  const paused = new Map<string, StoredRecord<T>>();
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;

  const isPaused = (row: StoredRecord<T>): boolean => {
    const pausedRow = paused.get(row.key);
    if (!pausedRow) {
      return false;
    }
    if (isUnchangedSince(pausedRow, row)) {
      return true;
    }
    paused.delete(row.key);
    return false;
  };

  const cancelResume = (): void => {
    if (resumeTimer !== null) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  };

  /** Lets every paused row be tried again on the next pass. */
  const resumePaused = (): void => {
    paused.clear();
    cancelResume();
  };

  const scheduleResume = (): void => {
    if (disposed || resumeTimer !== null || paused.size === 0) {
      return;
    }
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      // A pass already running has skipped the paused rows, and may stop
      // early rather than go round again, so a fresh pass starts once it ends.
      // The rows are unpaused only then: a pass ending with nothing paused
      // reads as the outage being over (see `stalled`).
      void (running ?? Promise.resolve()).then(() => {
        paused.clear();
        return sync();
      });
    }, PAUSE_RESUME_MS);
  };

  let running: Promise<void> | null = null;
  let disposed = false;
  // Set only when *new* local work arrives mid-pass. One extra pass afterwards
  // is what lets this converge without a polling timer. Deliberately not set by
  // every `sync()` call: a second caller wanting "make sure a pass happens" is
  // already satisfied by the one in flight, and treating that as new work would
  // re-run the whole queue for nothing.
  let dirty = false;

  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = RETRY_BASE_MS;
  const cancelRetry = (): void => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    retryDelayMs = RETRY_BASE_MS;
  };
  const scheduleRetry = (): void => {
    if (disposed || retryTimer !== null) {
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void sync();
    }, retryDelayMs);
    retryDelayMs = Math.min(retryDelayMs * 2, RETRY_MAX_MS);
  };

  const setError = (address: string, message: string) => {
    const next = new Map(syncErrors.value);
    next.set(address, message);
    syncErrors.value = next;
  };

  const clearError = (address: string) => {
    if (!syncErrors.value.has(address)) {
      return;
    }
    const next = new Map(syncErrors.value);
    next.delete(address);
    syncErrors.value = next;
  };

  const refreshPendingCount = async (): Promise<void> => {
    const owner = currentOwner();
    if (!store || !owner) {
      pendingRows.value = [];
      return;
    }
    try {
      const rows = await store.listPending(owner);
      // Signing out mid-read already emptied the list; a stale result would
      // put the old account's rows back.
      if (currentOwner() !== owner) {
        return;
      }
      pendingRows.value = rows;
      if (rows.length === 0) {
        // Everything has been sent, so whatever outage stalled a change is
        // over as far as this account is concerned.
        stalled.value = false;
      }
    } catch (error) {
      console.warn("Failed to read pending record changes.", error);
    }
  };

  /** The account rows belong to right now, or the signed-out bucket. */
  const currentOwner = (): string => login.userId.peek() ?? LOCAL_OWNER;

  /** Reads the server's copy, or reports that it isn't there. */
  const readServer = async (
    owner: string,
    address: string
  ): Promise<ServerState<T> | { failure: PushOutcome<T> }> => {
    const result = await os.getData(owner, address);

    if (result.success) {
      // Found but empty holds nothing to protect, so it is absent even for a
      // domain that keeps unreadable records — as `readRecord` reads it too.
      if (result.data === null || result.data === undefined) {
        return { present: false };
      }
      const parsed = domain.parse(result.data);
      if (!parsed) {
        if (domain.keepUnreadable) {
          return {
            failure: { status: "permanent", message: "unreadable_record" },
          };
        }
        // The address holds something that isn't one of ours. Overwriting it
        // is the least surprising thing to do — it can't be shown or edited.
        return { present: false };
      }
      return { present: true, payload: parsed };
    }

    if (result.errorCode === "data_not_found") {
      return { present: false };
    }

    return { failure: classifyFailure(result.errorCode, result.errorMessage) };
  };

  /** Whether the server still holds the version the local row was based on. */
  const serverMatchesBase = (
    server: ServerState<T>,
    row: StoredRecord<T>
  ): boolean => {
    if (!server.present) {
      return row.base === null;
    }
    if (row.base === null) {
      return false;
    }
    return domain.sameVersion(server.payload, row.base);
  };

  const toConflict = (
    row: StoredRecord<T>,
    server: ServerState<T>,
    kind: ConflictKind
  ): RecordConflict<T> => ({
    id: `${row.owner}/${row.address}`,
    kind,
    owner: row.owner,
    local: row.payload,
    server: server.present ? server.payload : null,
    localUpdatedAtMs: row.updatedAtMs,
  });

  /**
   * Whether a row is still the one a push started from.
   *
   * A push is a network round trip, and the user can save the same record
   * again while it is in the air. The local change stamp plus the pending
   * operation is enough to spot that: any later save rewrites both.
   */
  const isUnchangedSince = (
    started: StoredRecord<T>,
    current: StoredRecord<T> | null
  ): boolean =>
    current !== null &&
    current.updatedAtMs === started.updatedAtMs &&
    current.pendingOp === started.pendingOp;

  /**
   * Records the outcome of a successful push in the local mirror.
   *
   * Deliberately re-reads the row instead of trusting the snapshot the push
   * started from. Two things can happen during a round trip, and writing the
   * snapshot back would quietly undo either of them:
   *
   * - The user saves the same record again. Marking the row synced with the
   *   older content would revert the newer edit *and* drop it from the queue,
   *   losing writing with nothing reported.
   * - The account signs out. Writing a synced (readable) row back afterwards
   *   would leave the departed account's record on a possibly shared device,
   *   which is exactly what `clearSynced` exists to prevent.
   *
   * `base` is what the server now holds, so a newer local change can be rebased
   * onto it — otherwise the next pass would compare against a stale base and
   * report our own push as somebody else's edit.
   *
   * Except when the push was `merged`: then the server holds more than the row
   * the newer change was built from (the other device's changes), and pairing
   * that change with the merged base would read those as removed here. The
   * newer change keeps its old base, and the next pass merges again.
   */
  const recordPushed = async (
    owner: string,
    started: StoredRecord<T>,
    base: T | null,
    merged = false
  ): Promise<void> => {
    if (!store) {
      return;
    }

    // One atomic read-and-write: a save landing between a separate read and
    // write would be overwritten by the synced row decided from the older read.
    let outcome = null as "synced" | "removed" | null;
    await store.update(owner, started.address, (current) => {
      const unchanged = isUnchangedSince(started, current);

      if (login.userId.peek() !== owner) {
        // Signed out mid-push. The content is safely on the server, so the
        // local copy is now a synced row for an account that has left — drop
        // it. A newer unsent edit is kept, matching sign-out's "keep unsent
        // writing" rule.
        return unchanged ? null : undefined;
      }

      if (!current) {
        // Removed outright while we pushed (a create-then-delete collapse);
        // there is nothing left to record against.
        return undefined;
      }

      if (!unchanged) {
        return merged ? undefined : { ...current, base };
      }

      if (!base) {
        outcome = "removed";
        return null;
      }

      outcome = "synced";
      return syncedRow(owner, started.address, started.collection, base);
    });

    if (outcome === "removed") {
      onRemoved?.(started.address, owner);
    } else if (outcome === "synced" && base) {
      onSynced?.(started.address, base, owner);
    }
  };

  /** Writes a record to the server and mirrors the result locally. */
  const writeToServer = async (
    owner: string,
    row: StoredRecord<T>,
    payload: T,
    merged = false
  ): Promise<PushOutcome<T>> => {
    const result = await os.recordData(owner, row.address, payload, {
      marker: domain.marker(row.address, payload),
    });

    if (!result.success) {
      return classifyFailure(result.errorCode, result.errorMessage);
    }

    await recordPushed(owner, row, payload, merged);
    return { status: "done" };
  };

  /** Erases a record on the server and drops its local row. */
  const eraseOnServer = async (
    owner: string,
    row: StoredRecord<T>,
    merged = false
  ): Promise<PushOutcome<T>> => {
    const result = await os.eraseData(owner, row.address);

    // Already gone is the outcome we wanted, not a failure.
    if (!result.success && result.errorCode !== "data_not_found") {
      return classifyFailure(result.errorCode, result.errorMessage);
    }

    // Null base: the server now holds nothing, so a record re-saved during the
    // erase becomes a fresh create rather than an update to something gone.
    await recordPushed(owner, row, null, merged);
    return { status: "done" };
  };

  /**
   * Resolves a row whose base no longer matches the server: hands it to the
   * domain's merge when there is one, or raises a conflict for the user.
   */
  const mergeOrConflict = async (
    owner: string,
    row: StoredRecord<T>,
    server: ServerState<T>
  ): Promise<PushOutcome<T>> => {
    if (domain.merge) {
      const merged = domain.merge(
        row.base,
        row.deleted ? null : row.payload,
        server.present ? server.payload : null
      );
      return merged === null
        ? eraseOnServer(owner, row, true)
        : writeToServer(owner, row, merged, true);
    }
    const kind: ConflictKind =
      row.pendingOp === "delete"
        ? "deleted_locally_edited_elsewhere"
        : server.present
          ? "edited_elsewhere"
          : "deleted_elsewhere";
    return { status: "conflict", conflict: toConflict(row, server, kind) };
  };

  /**
   * Pushes one row, or reports that the user has to decide.
   *
   * Rejections are left to the caller: a rejected request means the network
   * failed, which says nothing about whether the change is valid, so the row
   * must stay pending.
   */
  const pushRow = async (
    owner: string,
    row: StoredRecord<T>
  ): Promise<PushOutcome<T>> => {
    const server = await readServer(owner, row.address);
    if ("failure" in server) {
      return server.failure;
    }

    const matchesBase = serverMatchesBase(server, row);

    if (row.pendingOp === "delete") {
      if (!server.present) {
        // Already gone. Routed through `recordPushed` for the same reason a real
        // push is: `readServer` was a round trip, so a save may have landed since.
        await recordPushed(owner, row, null);
        return { status: "done" };
      }
      if (!matchesBase) {
        return mergeOrConflict(owner, row, server);
      }
      return eraseOnServer(owner, row);
    }

    if (!row.payload) {
      // An upsert with nothing to write can only be a corrupt row; drop it
      // rather than retrying it forever — unless a real save replaced it while
      // we were reading the server, in which case that save is the truth.
      await store?.update(owner, row.address, (current) =>
        current && isUnchangedSince(row, current) ? null : undefined
      );
      return { status: "done" };
    }

    if (!matchesBase) {
      return mergeOrConflict(owner, row, server);
    }

    return writeToServer(owner, row, row.payload);
  };

  /**
   * Records a failed attempt. A refusal takes the row off the queue; a server
   * error only counts towards pausing it (see {@link paused}).
   */
  const recordFailure = async (
    owner: string,
    row: StoredRecord<T>,
    outcome: Extract<PushOutcome<T>, { status: "retry" | "permanent" }>
  ): Promise<void> => {
    setError(row.address, outcome.message);
    if (!store) {
      return;
    }

    // Built from a re-read rather than the snapshot the push started from: this
    // bookkeeping write is a blind overwrite by key, so spreading a stale row
    // would revert content the user saved during the failed round trip. A newer
    // edit deserves its own attempt count anyway.
    // Decided inside the update but acted on only once it has been saved, so
    // memory never disagrees with a write that failed.
    let refused = false;
    let toPause: StoredRecord<T> | null = null;
    await store.update(owner, row.address, (current) => {
      if (!current || !isUnchangedSince(row, current)) {
        return undefined;
      }
      if (outcome.status === "permanent") {
        refused = true;
        // Attempts reset so a refusal never looks like a change the old code
        // gave up on after server errors (see `requeueGivenUp`).
        return { ...current, pendingOp: null, attempts: 0 };
      }
      const attempts = Math.min(current.attempts + 1, MAX_SYNC_ATTEMPTS);
      if (attempts >= MAX_SYNC_ATTEMPTS) {
        // Left at the cap until a push succeeds, so once resumed a change the
        // server still fails on is paused again after one try rather than
        // five, instead of holding up newer edits queued behind it.
        toPause = current;
      }
      return { ...current, attempts };
    });
    const pausedRow = toPause as StoredRecord<T> | null;
    if (pausedRow) {
      paused.set(pausedRow.key, pausedRow);
      stalled.value = true;
    }
    // Only when the refused edit was still the latest: a newer one saved
    // during the round trip stays queued and may well go through, so telling
    // the user it couldn't be saved would be wrong.
    if (refused) {
      refusals.value += 1;
    }
  };

  /**
   * Puts back in the queue changes that older versions of the app stopped
   * sending after {@link MAX_SYNC_ATTEMPTS} server errors in a row. Those
   * versions cleared `pendingOp`, so the rows look like refused changes and
   * would never be sent again. They are told apart by their attempt count:
   * this version resets it on a refusal and never leaves a row at the cap
   * without `pendingOp`.
   */
  const requeueGivenUp = async (owner: string): Promise<void> => {
    if (!store) {
      return;
    }
    await store.requeue(
      owner,
      (row) =>
        row.pendingOp === null &&
        row.attempts >= MAX_SYNC_ATTEMPTS &&
        // A deletion has no content to compare, but a tombstone left unsent
        // is just as much an unsent change.
        (row.deleted || holdsUnacceptedChange(row, domain.sameVersion))
    );
  };

  /**
   * The server just answered a push on its merits (accepted it, or found a
   * conflict), so it has recovered: paused rows get another pass now rather
   * than waiting for the timer.
   */
  const resumeAfterServerAnswered = (): void => {
    if (paused.size > 0) {
      resumePaused();
      dirty = true;
    }
  };

  /**
   * Pushes everything currently pending.
   *
   * Says whether it got through, or why it stopped: `network` when a request
   * failed to reach the server, `server_error` when the server answered with
   * an error worth trying again, `stopped` when the session ended. Either way
   * the caller shouldn't immediately try again.
   */
  const runPass = async (): Promise<PassResult> => {
    if (!store) {
      return "completed";
    }

    // Captured once, and re-checked before every write. If the account changes
    // mid-pass, the rest of this pass belongs to an account that is no longer
    // signed in, and pushing it would write one account's records under
    // another's id.
    const owner = login.userId.peek();
    if (!owner || !isOnline.peek()) {
      return "completed";
    }

    const rows = await store.listPending(owner);

    for (const row of rows) {
      if (login.userId.peek() !== owner) {
        return "completed";
      }
      if (awaitingUser.has(`${owner}/${row.address}`)) {
        continue;
      }
      if (isPaused(row)) {
        continue;
      }

      let outcome: PushOutcome<T>;
      try {
        outcome = await pushRow(owner, row);
      } catch (error) {
        // A rejection is the network, not the change. Stop the pass and leave
        // every remaining row pending for the next trigger; carrying on would
        // just produce the same failure once per row.
        console.warn("Record sync stopped: the request failed.", error);
        return "network";
      }

      if (outcome.status === "conflict") {
        awaitingUser.set(outcome.conflict.id, outcome.conflict);
        conflicts.value = [...conflicts.value, outcome.conflict];
        resumeAfterServerAnswered();
        continue;
      }

      if (outcome.status === "done") {
        clearError(row.address);
        resumeAfterServerAnswered();
        continue;
      }

      if (outcome.status === "session_ended") {
        // The change is fine; there is just no live session to land it in. Leave
        // the row exactly as it is — `recordFailure` would count it towards
        // pausing the row, which a session ending says nothing about.
        console.warn(
          "Record sync stopped: the session ended.",
          outcome.message
        );
        return "stopped";
      }

      await recordFailure(owner, row, outcome);
      if (outcome.status === "retry") {
        // Retryable means the server is unwell, not that this row is special,
        // so stop rather than marching the whole queue into the same wall.
        return "server_error";
      }
    }

    return "completed";
  };

  const sync = (): Promise<void> => {
    // A pass is already covering this; joining it is enough.
    if (running) {
      return running;
    }
    if (disposed || !store || !isOnline.peek() || !login.userId.peek()) {
      return Promise.resolve();
    }

    isSyncing.value = true;
    running = (async () => {
      let result: PassResult = "stopped";
      try {
        do {
          dirty = false;
          result = await runPass();
          // Only loop for work that arrived while we were busy, and only when
          // the last pass actually got through — repeating a pass that just
          // failed on the network would fail the same way.
        } while (dirty && result === "completed");
      } catch (error) {
        console.warn("Record sync pass failed.", error);
      } finally {
        running = null;
        isSyncing.value = false;
        await refreshPendingCount();
        if (result === "completed" && paused.size === 0) {
          // Got through with nothing held back, so the outage is over even if
          // something else (an unanswered conflict) is still queued.
          stalled.value = false;
        }
        if (isOnline.peek() && login.userId.peek()) {
          scheduleResume();
        }
        if (result === "completed") {
          cancelRetry();
        } else if (
          // Not after the session ended: a new sign-in syncs anyway. A server
          // error is retried too, so a change saved during an outage is tried
          // on its own until it is sent or paused (and the user told), rather
          // than waiting for the next edit. Rows already paused are left to
          // their own timer.
          (result === "network" || result === "server_error") &&
          pendingRows.peek().some((row) => !isPaused(row)) &&
          isOnline.peek() &&
          login.userId.peek()
        ) {
          scheduleRetry();
        }
      }
    })();

    return running;
  };

  /**
   * Syncs after the pending queue has changed.
   *
   * A plain `sync()` joins an in-flight pass, and that pass read the queue
   * before this change existed — so it would never see the new row. Marking the
   * pass dirty is what makes it look again, and means awaiting the returned
   * promise really does cover the new work.
   */
  const syncNewWork = (): Promise<void> => {
    dirty = true;
    return sync();
  };

  const notifyLocalChange = (): void => {
    void refreshPendingCount();
    if (!isOnline.peek() || !login.userId.peek()) {
      return;
    }
    void syncNewWork();
  };

  const dropConflict = (conflictId: string): void => {
    awaitingUser.delete(conflictId);
    conflicts.value = conflicts.value.filter((c) => c.id !== conflictId);
  };

  const resolveConflict = async (
    conflictId: string,
    resolution: ConflictResolution
  ): Promise<void> => {
    const conflict = awaitingUser.get(conflictId);
    if (!conflict || !store) {
      return;
    }

    const { owner } = conflict;
    // The conflict was raised for a specific account; applying it under a
    // different one would write the wrong person's record.
    if (login.userId.peek() !== owner) {
      dropConflict(conflictId);
      return;
    }

    const row = await store.get(owner, conflictId.slice(owner.length + 1));
    if (!row) {
      dropConflict(conflictId);
      return;
    }

    try {
      await applyResolution(owner, row, conflict, resolution);
      clearError(row.address);
      dropConflict(conflictId);
    } catch (error) {
      console.warn("Failed to apply a conflict resolution.", error);
      setError(row.address, "resolve_failed");
      // Left in `awaitingUser` on purpose: the question is still open, and
      // dropping it would silently abandon the user's decision.
      return;
    }

    await refreshPendingCount();
    // Awaited so the choice has actually been carried out by the time this
    // resolves — the modal keeps its buttons disabled until then, and a caller
    // that checks the result isn't racing the push.
    //
    // `syncNewWork`, not `sync`: a pass can still be running (the loop keeps
    // going through the other rows after raising a conflict, so the prompt can
    // be answered mid-pass), and that pass read the queue before this row was
    // unblocked. Without the dirty flag it would finish without ever pushing it.
    await syncNewWork();
  };

  const applyResolution = async (
    owner: string,
    row: StoredRecord<T>,
    conflict: RecordConflict<T>,
    resolution: ConflictResolution
  ): Promise<void> => {
    if (!store) {
      return;
    }

    if (resolution === "keep_theirs") {
      if (conflict.server) {
        await store.put(
          syncedRow(owner, row.address, row.collection, conflict.server)
        );
        onSynced?.(row.address, conflict.server, owner);
      } else {
        // They deleted it and we're deferring to that, so the local copy goes
        // too.
        await store.delete(owner, row.address);
        onRemoved?.(row.address, owner);
      }
      return;
    }

    if (
      resolution === "keep_both" &&
      row.payload &&
      conflict.server &&
      domain.duplicate
    ) {
      // Ours becomes a new record so theirs survives untouched. A fresh address
      // makes it a create, which can't conflict with anything.
      const copy = domain.duplicate(row.payload);
      await store.put({
        ...syncedRow(
          owner,
          copy.address,
          domain.collection(copy.address, copy.payload),
          copy.payload
        ),
        base: null,
        pendingOp: "upsert",
        updatedAtMs: row.updatedAtMs,
      });
      // Reported right away, the same as any other newly-created offline
      // record — otherwise this copy sits invisible in the store until its
      // first push succeeds and fires this same callback.
      onSynced?.(copy.address, copy.payload, owner);
      // Replaces the pending row in place: `conflict.server` carries the same
      // address as `row`, so this leaves the original entry holding the
      // server's version with nothing left to push. Deleting it afterwards
      // would remove the very record this choice exists to preserve.
      await store.put(
        syncedRow(owner, row.address, row.collection, conflict.server)
      );
      onSynced?.(row.address, conflict.server, owner);
      return;
    }

    // keep_mine (also where "keep both" was asked of a domain that can't
    // duplicate): take the server's current version as the new base so the push is
    // no longer stale, then let the next pass write ours over it.
    await store.put({
      ...row,
      attempts: 0,
      base: conflict.server,
      pendingOp: row.pendingOp ?? "upsert",
    });
  };

  const handleOnline = () => {
    isOnline.value = true;
    if (paused.size > 0) {
      resumePaused();
      // A pass already running skipped them, and would otherwise end as if
      // the outage were over without ever trying them.
      dirty = true;
    }
    void sync();
  };
  const handleOffline = () => {
    isOnline.value = false;
    // Coming back online syncs right away, so there is nothing to retry.
    cancelRetry();
    cancelResume();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
  }

  /**
   * Silent when there is no prompt or nothing to prompt about. Deleted rows
   * are excluded from the count because adoption drops them anyway.
   */
  const decideAdoption = async (owner: string): Promise<AdoptionChoice> => {
    if (!confirmAdoption || !store) {
      return "add";
    }
    const local = await store.listPending(LOCAL_OWNER);
    if (!local.some((row) => !row.deleted)) {
      return "add";
    }
    return confirmAdoption(owner);
  };

  // Adopt anything written while signed out, then sync. Runs on the first
  // resolution of `userId` (app start with a stored session) and on every later
  // sign-in.
  let lastOwner: string | null | undefined;
  effect(() => {
    const owner = login.userId.value;
    if (owner === lastOwner) {
      return;
    }
    const previous = lastOwner;
    lastOwner = owner;
    resumePaused();
    stalled.value = false;
    // On any change of account, signing out or straight to another, so one
    // account's errors are never shown as the next one's.
    if (syncErrors.peek().size > 0) {
      syncErrors.value = new Map();
    }

    if (!store) {
      return;
    }

    if (!owner) {
      // Signing out: keep unsynced writing, drop the rest so a shared device
      // isn't left holding readable records. A change the server refused is
      // no longer queued but is still the user's writing, and the next chapter
      // refresh keeps it on screen, so it stays too.
      if (previous) {
        void store
          .clearSynced(previous, (row) =>
            holdsUnacceptedChange(row, domain.sameVersion)
          )
          .catch((error: unknown) => {
            console.warn("Failed to clear synced records.", error);
          });
      }
      pendingRows.value = [];
      conflicts.value = [];
      awaitingUser.clear();
      cancelRetry();
      return;
    }

    void (async () => {
      try {
        const choice = await decideAdoption(owner);
        // The prompt can outlive the session that opened it.
        if (login.userId.peek() !== owner) {
          return;
        }
        if (choice === "add") {
          // With no base, the domain's merge is a union in which the
          // signed-out edit wins over the account's unsent one per item.
          const { merge } = domain;
          const adopted = await store.adoptLocalRows(
            owner,
            merge ? (account, local) => merge(null, local, account) : undefined
          );
          // Still called with nothing to adopt, to clear leftover signed-out
          // tombstones; but with no row moved, no list has anything to reread.
          if (adopted.length > 0) {
            adoptions.value++;
            onAdopted?.(owner);
          }
        } else if (choice === "discard") {
          await store.discardLocalRows();
          adoptions.value++;
        }
      } catch (error) {
        console.warn("Failed to adopt locally-saved records.", error);
      }
      try {
        await requeueGivenUp(owner);
      } catch (error) {
        console.warn("Failed to re-queue unsent record changes.", error);
      }
      await refreshPendingCount();
      void sync();
    })();
  });

  const dispose = () => {
    // A resume timer that already fired may still be waiting on a pass, and
    // would otherwise start another one after this.
    disposed = true;
    cancelRetry();
    cancelResume();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    }
  };

  return {
    isOnline,
    isSyncing,
    pendingCount,
    pendingCountForCollection,
    conflicts,
    syncErrors,
    adoptions: computed(() => adoptions.value),
    refusals,
    stalled,
    sync,
    resolveConflict,
    notifyLocalChange,
    refreshPendingCount,
    dispose,
  };
}

/** Turns a server error code into a retry decision. */
function classifyFailure(
  errorCode: string | undefined,
  errorMessage: string | undefined
):
  | { status: "retry"; message: string }
  | { status: "permanent"; message: string }
  | { status: "session_ended"; message: string } {
  const message = errorMessage ?? errorCode ?? "unknown_error";
  if (SESSION_ENDED_ERROR_CODES.has(errorCode ?? "")) {
    return { status: "session_ended", message };
  }
  return RETRYABLE_ERROR_CODES.has(errorCode ?? "")
    ? { status: "retry", message }
    : { status: "permanent", message };
}
