import {
  batch,
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
} from "@preact/signals";
import {
  createBibleReadingState,
  type BibleReadingState,
  type InitialBibleReadingOptions,
  type VerseDecoration,
  type VerseDecorationInput,
  type VisibleVerseRange,
} from "../managers/BibleReadingManager";
import type { HighlightsManager } from "../managers/HighlightsManager";
import type { BibleReadingExtensionManager } from "../managers/BibleReadingExtensionManager";
import type { BibleDataManager } from "../managers/BibleDataManager";
import type { LoginManager, UserProfile } from "../managers/LoginManager";
import type { CasualOSManager } from "./OsManager";
import type {
  SharedDocument,
  SharedMap,
} from "@casual-simulation/aux-common/documents/SharedDocument";
import { v4 as uuid } from "uuid";
import type { I18nManager } from "../i18n/I18nManager";
import type { AnnotationsManager } from "./AnnotationsManager";
import {
  canFollowParticipant,
  DEFAULT_FOLLOW_MODE,
  FOLLOW_DETACH_MS,
  FOLLOW_SCROLL_IGNORE_MS,
  followAfterUserScroll,
  followAnchorForLeader,
  followChain,
  leaderVerseSpan,
  loopMemberThatLetsGo,
  parseFollowMode,
  type FollowMode,
  type LeaderReadingPosition,
} from "./followReading";
import { catalogContainsPassage } from "./bookChapters";
import type { DiscoverManager } from "./DiscoverManager";
import type { SettingsManager } from "./SettingsManager";
import { toShareableUrl } from "../app/publicLinks";
import { trimmedOrNull } from "./Utils";
import {
  type ConnectionSessionUserVisual,
  getUserAnimalVisual,
  getConnectedUserVisualKey,
} from "./UserVisual";
import { createServerClock, type ServerClock } from "./ServerClock";

// Re-export for callers that import these from SessionsManager.
export type { ConnectionSessionUserVisual };
export { getUserAnimalVisual, getConnectedUserVisualKey };

export interface ConnectedSessionUser extends SessionConnectionInfo {
  /**
   * The user's profile information. Null if the user is not logged in or if the profile information could not be loaded.
   */
  profile: UserProfile | null;

  /** The visual representation of the user, including icon and color. */
  visual: ConnectionSessionUserVisual;

  /**
   * Whether this user is currently connected to the session.
   */
  isActive: boolean;

  /**
   * The `Date.now()` timestamp when this user first broadcast their profile
   * into the session, i.e. when they joined. Null if the user has not
   * broadcast a join time (e.g. legacy entries written before this existed).
   */
  joinedAtMs: number | null;
}

export interface SessionConnectionInfo {
  /**
   * The ID of the user in the session connection.
   */
  userId: string | null;

  /**
   * The ID of the connection.
   */
  connectionId: string;

  /**
   * Whether this event is for the current client.
   * This will be true when `client.connectionId` is the same as the `configBot.id` and false otherwise.
   */
  isSelf: boolean;
}

interface SessionData {
  translationId: string | null;
  bookId: string | null;
  chapterNumber: number | null;
  scrollToVerse: number | null;
}

export type SessionGroupPosition = Readonly<SessionData>;

/** A host asking one participant to come back to where the group is reading. */
export interface ComeBackRequest {
  /** Fresh per request, so asking the same person again reads as new. */
  id: string;
  fromConnectionId: string;
  fromUserId: string | null;
  sentAtMs: number;
}

/** How long after asking someone to come back a host can ask them again. */
export const COME_BACK_REQUEST_COOLDOWN_MS = 30_000;

/**
 * How long after the group moves that someone still on a chapter it just left
 * counts as with the group. Their reader has to load the new chapter and
 * broadcast it back before their position catches up, and without this every
 * follower would flash as away on each page turn.
 */
export const GROUP_MOVE_GRACE_MS = 5_000;

function parseComeBackRequest(value: unknown): ComeBackRequest | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.fromConnectionId !== "string" ||
    typeof record.sentAtMs !== "number" ||
    !Number.isFinite(record.sentAtMs)
  ) {
    return null;
  }
  return {
    id: record.id,
    fromConnectionId: record.fromConnectionId,
    fromUserId:
      typeof record.fromUserId === "string" ? record.fromUserId : null,
    sentAtMs: record.sentAtMs,
  };
}

/**
 * Where a new session should begin reading.
 *
 * Seeded into the session's reading state at construction rather than
 * navigated to afterwards, so the reader never loads the default book first —
 * see `addTab`'s `initialReadingOptions` for the same reasoning.
 *
 * Chapter-level deliberately: a `scrollToVerse` seeded here does not survive
 * to the rendered session tab, which opens at the top of the chapter either
 * way, so it is left out rather than carried as a setting that does nothing.
 */
export type SessionStartPosition = Pick<
  InitialBibleReadingOptions,
  "initialTranslationId" | "initialBookId" | "initialChapterNumber"
>;
export type VerseSelectionEffectVisibility = "hosts-only" | "everyone" | "none";

export type { FollowMode, LeaderReadingPosition };

/**
 * How a jump to a participant ended: `unavailable` when this reader's
 * translation doesn't have their chapter, `failed` when it couldn't be opened,
 * and `cancelled` when the reader went elsewhere first or there was nowhere
 * to go.
 */
export type GoToParticipantResult =
  | "arrived"
  | "unavailable"
  | "failed"
  | "cancelled";

interface ChapterRef {
  bookId: string | null;
  chapterNumber: number | null;
}

function isSameChapter(left: ChapterRef | null, right: ChapterRef): boolean {
  return (
    left !== null &&
    left.bookId === right.bookId &&
    left.chapterNumber === right.chapterNumber
  );
}

/** A verse to bring to the top of the reader, once its chapter is showing. */
export interface FollowScrollRequest {
  verse: number;
  bookId: string;
  chapterNumber: number;
  token: number;
}

/**
 * Local decision to track one participant's reading position. Not shared:
 * each reader chooses who they follow, and a pause is just this reader
 * having scrolled away.
 */
export interface SessionFollow {
  connectionId: string;
  status: "active" | "paused";
}

/**
 * Whose viewing-area bars a shared session draws beside the chapter.
 *
 * "auto" is the default: everyone while fewer than
 * `VIEWING_AREA_HOSTS_ONLY_MIN_USERS` people are connected, and only hosts
 * from that many on. A host can set "everyone" or "hosts-only" instead.
 */
export type ViewingAreaVisibility = "auto" | "everyone" | "hosts-only";

/**
 * A person's own choice of whose bars they see. "default" follows the
 * session. "hosts-only" hides other people's bars on this screen, including
 * when the session is set to everyone. "everyone" cannot widen a session
 * the host has set to hosts only.
 */
export type ViewingAreaPreference = "default" | "everyone" | "hosts-only";

/**
 * Connected people at which "auto" switches from everyone's bars to hosts
 * only. Past this the gutter starts to crowd.
 */
export const VIEWING_AREA_HOSTS_ONLY_MIN_USERS = 4;

/**
 * Whose bars to draw. Hosts only from either the session or this person
 * hides other bars. A personal "everyone" applies on automatic and when the
 * session is showing everyone, and does not widen a hosts-only session.
 * "auto" with no personal choice follows `connectedUserCount`. Hosts-only
 * falls back to everyone when no host is connected, so the margin is not
 * left blank.
 */
export function resolveViewingAreaVisibility(
  sessionVisibility: ViewingAreaVisibility | null | undefined,
  connectedUserCount: number,
  preference: ViewingAreaPreference | null | undefined = "default",
  hostConnected = true
): "everyone" | "hosts-only" {
  let mode: "everyone" | "hosts-only";
  if (sessionVisibility === "hosts-only" || preference === "hosts-only") {
    mode = "hosts-only";
  } else if (sessionVisibility === "everyone" || preference === "everyone") {
    mode = "everyone";
  } else {
    mode =
      connectedUserCount >= VIEWING_AREA_HOSTS_ONLY_MIN_USERS
        ? "hosts-only"
        : "everyone";
  }
  if (mode === "hosts-only" && !hostConnected) {
    return "everyone";
  }
  return mode;
}

export interface SessionOptions {
  allowedNavigators: string[] | null;
  allowedDecorators: string[] | null;
  /**
   * The user id (or connection id for anonymous hosts) of the session
   * creator. Set once at creation and never changes; used by the session
   * settings UI to show host-only controls to the right user.
   */
  hostUserId: string | null;
  /**
   * How long a navigation highlight from another user should stay visible
   * locally, in seconds. `null` means "forever until dismissed". Matches
   * develop's "Highlight For" picker (8 / 16 / 20 / ∞).
   */
  highlightDurationSeconds: number | null;
  /**
   * Epoch ms when the host ended the session. Non-null signals participants
   * to close their tabs. Set via `updateOptions` before the host disposes
   * so the CRDT update propagates to other clients.
   */
  endedAt: number | null;
  /**
   * Whether the reading translation is shared across the session. When
   * `false` (the default) each participant keeps their own translation and
   * only book/chapter/scroll navigation is synced — changing your
   * translation never affects other participants. When `true`, translation
   * changes propagate to everyone.
   */
  shareTranslation: boolean;
  /**
   * Additional user ids (or connection ids) that share the host's powers:
   * they can change session settings and always navigate/decorate even when
   * those actions are host-restricted. Used by the "appoint a co-host" flow
   * so a leaving host can hand the session off instead of ending it.
   */
  coHostUserIds: string[];
  verseSelectionEffectVisibility: VerseSelectionEffectVisibility;
  /**
   * Who can follow another participant's exact reading position, and whether
   * joiners start out following the host. Chapter sync is separate and is
   * still controlled by `allowedNavigators`.
   */
  followMode: FollowMode;
  /**
   * Whose viewing-area bars are drawn beside the chapter. See
   * `ViewingAreaVisibility`. Each person can still choose hosts only for
   * their own screen. They cannot widen a hosts-only session.
   */
  viewingAreaVisibility: ViewingAreaVisibility;
}

/**
 * True when `sessionId` (a userId or connectionId) is the host or a co-host
 * of the session described by `options`.
 */
export function isSessionHost(
  options: SessionOptions,
  sessionId: string | null
): boolean {
  if (!sessionId) {
    return false;
  }
  return (
    options.hostUserId === sessionId ||
    (options.coHostUserIds ?? []).includes(sessionId)
  );
}

/**
 * What the host (or a co-host) wants the session to hear.
 *
 * `position` is seconds for a recording and a verse index for speech, in the
 * leader's own narration. A follower on that same translation, with the same
 * kind of audio, seeks to `position`. Anyone on a different translation, or
 * hearing read-aloud instead of a recording, seeks to `verseNumber` instead —
 * narrators don't share a clock.
 */
export interface SharedAudioPlaybackCommand {
  playing: boolean;
  bookId: string;
  chapterNumber: number;
  /** The translation the leader was reading. Not a command to switch. */
  translationId: string;
  position: number;
  unit: "seconds" | "verses";
  /**
   * The verse the leader was in, when their player could say. Null before
   * verse timings have loaded.
   */
  verseNumber: number | null;
}

/**
 * A {@link SharedAudioPlaybackCommand} as stored in the session, with enough
 * extra to tell a repeat from a new press and to catch a late joiner up.
 */
export interface SharedAudioPlayback extends SharedAudioPlaybackCommand {
  /**
   * When playback is at `position`, on the clock `clock` names. Usually when
   * it was sampled; for a scheduled start, a moment in the future that
   * playback holds at `position` until.
   */
  updatedAtMs: number;
  /**
   * Unique per write. Counters collide when two leaders press together, and
   * a counter that restarts at 1 after a stop looks like a command a follower
   * already applied.
   */
  id: string;
  /**
   * Connection that wrote it, so listeners can be told who is playing.
   * Absent from writes made before this was recorded.
   */
  fromConnectionId?: string | null;
  /**
   * "server" when `updatedAtMs` is the CasualOS server's time (see
   * `ServerClock`), so devices whose clocks disagree still agree where the
   * audio is. Absent when it's the writer's own device time: the writer's
   * clock hadn't synced yet, or it predates this field.
   */
  clock?: "server";
}

export interface SharedAudioPublishOptions {
  /**
   * The server time `position` is reached at, when that isn't now. A playing
   * command stamped a moment ahead tells every device when to start, so they
   * all start together instead of each as soon as it hears. Ignored until
   * this device's server clock has synced.
   */
  atServerMs?: number;
}

/**
 * "Now" on the clock `playback` was stamped with, for working out how far it
 * has played since. Falls back to this device's clock while its server clock
 * hasn't synced, which is the best guess there is.
 */
export function sharedAudioClockNow(
  playback: SharedAudioPlayback,
  serverNow: number | null
): number {
  return playback.clock === "server" && serverNow !== null
    ? serverNow
    : Date.now();
}

/**
 * What a host or co-host decided their play button does in a session:
 * plays for everyone, or only on their own device. Asked each time they
 * start listening afresh, rather than resume.
 */
export type SharedAudioShareChoice = "everyone" | "this-device";

/**
 * How long, in milliseconds, shared audio whose writer has left stays before
 * a host or co-host clears it.
 */
export const ABANDONED_AUDIO_GRACE_MS = 5000;

/** How close a new playing position must be to "where playback should be now" to count as the same command. */
const SHARED_AUDIO_REPEAT_SECONDS = 0.35;

function createSharedAudioId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `audio-${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

const AUDIO_PLAYBACK_KEY = "current";

function parseSharedAudioPlayback(value: unknown): SharedAudioPlayback | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const bookId = toStringOrNull(record.bookId);
  const chapterNumber = toPositiveIntOrNull(record.chapterNumber);
  const translationId = toStringOrNull(record.translationId);
  const position = record.position;
  const updatedAtMs = record.updatedAtMs;
  const id = toStringOrNull(record.id);
  const verseNumber = record.verseNumber;
  if (
    typeof record.playing !== "boolean" ||
    !bookId ||
    chapterNumber === null ||
    translationId === null ||
    (record.unit !== "seconds" && record.unit !== "verses") ||
    typeof position !== "number" ||
    !Number.isFinite(position) ||
    position < 0 ||
    typeof updatedAtMs !== "number" ||
    !Number.isFinite(updatedAtMs) ||
    !id ||
    (verseNumber !== null &&
      verseNumber !== undefined &&
      (typeof verseNumber !== "number" ||
        !Number.isInteger(verseNumber) ||
        verseNumber <= 0))
  ) {
    return null;
  }
  return {
    playing: record.playing,
    bookId,
    chapterNumber,
    translationId,
    position,
    unit: record.unit,
    verseNumber:
      typeof verseNumber === "number" && verseNumber > 0 ? verseNumber : null,
    updatedAtMs,
    id,
    fromConnectionId: toStringOrNull(record.fromConnectionId),
    ...(record.clock === "server" ? { clock: "server" as const } : {}),
  };
}

/**
 * Where a playing command has got to by `now`, estimated from the position
 * it was sampled at. A seek back to that original position is a new command;
 * a sample taken a moment later, still on the same trajectory, is not.
 */
function expectedSharedAudioPosition(
  current: SharedAudioPlayback,
  now: number
): number {
  if (!current.playing || current.unit !== "seconds") return current.position;
  const elapsedSeconds = (now - current.updatedAtMs) / 1000;
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) {
    return current.position;
  }
  return current.position + elapsedSeconds;
}

function sharedAudioCommandsMatch(
  current: SharedAudioPlayback | null,
  next: SharedAudioPlaybackCommand,
  now: number
): boolean {
  if (!current) return false;
  if (
    current.playing !== next.playing ||
    current.bookId !== next.bookId ||
    current.chapterNumber !== next.chapterNumber ||
    current.translationId !== next.translationId ||
    current.unit !== next.unit ||
    current.verseNumber !== next.verseNumber
  ) {
    return false;
  }
  if (!next.playing || next.unit !== "seconds") {
    return current.position === next.position;
  }
  return (
    Math.abs(expectedSharedAudioPosition(current, now) - next.position) <=
    SHARED_AUDIO_REPEAT_SECONDS
  );
}

/**
 * True when this connected user is the host or a co-host. Checks both ids
 * because a signed-in host is stored by user id and an anonymous one by
 * connection id.
 */
export function isConnectedUserHost(
  options: SessionOptions,
  user: { userId?: string | null; connectionId?: string | null }
): boolean {
  return (
    isSessionHost(options, user.userId ?? null) ||
    isSessionHost(options, user.connectionId ?? null)
  );
}

type SessionOptionValue = SessionOptions[keyof SessionOptions];
type SessionDecorationValue = VerseDecoration;

/**
 * The shape each enabled reading extension publishes into the session's
 * `reading_extensions` map, keyed by extension id: whether it is enabled plus
 * the extension's custom (JSON-serializable) data.
 */
interface SessionExtensionValue {
  enabled: boolean;
  data: unknown;
}

/** Structural equality for reading-extension data (JSON-serializable values). */
function extensionDataMatches(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/**
 * The shape each client publishes into the session's `user_profiles` map
 * to broadcast their current identity. The connection's `userId` is
 * frozen on the wire at connect time and never re-emitted on login/logout,
 * so this map is how peers learn each other's *current* userId + profile
 * mid-session.
 */
interface SharedUserProfileEntry {
  userId: string | null;
  profile: UserProfile | null;
  /**
   * The `Date.now()` timestamp captured by the user the first time they
   * broadcast their profile into the session, i.e. when they joined.
   * Preserved across subsequent re-broadcasts. `null` for entries written
   * before this field existed.
   */
  joinedAtMs: number | null;
}

function parseSharedUserProfileEntry(
  value: unknown
): SharedUserProfileEntry | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const userId =
    typeof record.userId === "string" || record.userId === null
      ? (record.userId as string | null)
      : null;
  const rawProfile = record.profile;
  const profile =
    rawProfile && typeof rawProfile === "object"
      ? (rawProfile as UserProfile)
      : null;
  const joinedAtMs =
    typeof record.joinedAtMs === "number" && Number.isFinite(record.joinedAtMs)
      ? record.joinedAtMs
      : null;
  return { userId, profile, joinedAtMs };
}

function sharedUserProfileEntriesMatch(
  left: SharedUserProfileEntry,
  right: SharedUserProfileEntry
): boolean {
  return (
    left.userId === right.userId &&
    left.joinedAtMs === right.joinedAtMs &&
    JSON.stringify(left.profile) === JSON.stringify(right.profile)
  );
}

/**
 * Where one participant's own reader is, as published into the session's
 * `reading_positions` map.
 *
 * Broadcast per connection because `reading_state` holds a single position for
 * the whole session, which cannot answer "where is each participant": someone
 * outside `allowedNavigators` moves their own reader without ever publishing,
 * and everyone else trails a navigation by the publish debounce. Reading the
 * session position instead reports every peer wherever the *local* reader is.
 */
export interface ParticipantReadingPosition {
  bookId: string;
  chapterNumber: number;
  /**
   * The lowest and highest verse numbers on screen in that participant's
   * reader, when they have reported them. Absent for a participant whose
   * reader hasn't measured a range yet (and for entries written before this
   * existed), so callers must treat the position as chapter-only.
   */
  firstVerse?: number;
  lastVerse?: number;
  /**
   * What else that participant has on screen, by area (see
   * `BibleReadingState.visibleAreas`): the first and last unit of each.
   * Absent when there's nothing else, and in entries from older clients.
   */
  areas?: Record<string, { first: number; last: number }>;
  /**
   * The connection this participant is following (active or paused), so
   * others can refuse to follow them back. Absent when they follow no one,
   * and in entries from older clients.
   */
  following?: string;
  /**
   * Set while that participant has broken off from the group (see
   * `isAwayFromGroup`), even when they happen to be on the group's chapter.
   * Absent in entries from older clients.
   */
  leftGroup?: true;
}

function parseAreas(
  value: unknown
): Record<string, { first: number; last: number }> | null {
  if (!value || typeof value !== "object") return null;
  const areas: Record<string, { first: number; last: number }> = {};
  for (const [key, range] of Object.entries(value)) {
    if (!range || typeof range !== "object") continue;
    const first = toPositiveIntOrNull((range as Record<string, unknown>).first);
    const last = toPositiveIntOrNull((range as Record<string, unknown>).last);
    if (first !== null && last !== null && last >= first) {
      areas[key] = { first, last };
    }
  }
  return Object.keys(areas).length > 0 ? areas : null;
}

function parseParticipantReadingPosition(
  value: unknown
): ParticipantReadingPosition | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const bookId = toStringOrNull(record.bookId);
  const chapterNumber = toPositiveIntOrNull(record.chapterNumber);
  if (!bookId || chapterNumber === null) return null;
  const firstVerse = toPositiveIntOrNull(record.firstVerse);
  const lastVerse = toPositiveIntOrNull(record.lastVerse);
  // A half-written range says nothing, so both ends have to be there and in
  // order before it is reported.
  const areas = parseAreas(record.areas);
  const following = toStringOrNull(record.following);
  const extras = {
    ...(areas ? { areas } : {}),
    ...(following ? { following } : {}),
    ...(record.leftGroup === true ? { leftGroup: true as const } : {}),
  };
  if (firstVerse === null || lastVerse === null || lastVerse < firstVerse) {
    return { bookId, chapterNumber, ...extras };
  }
  return { bookId, chapterNumber, firstVerse, lastVerse, ...extras };
}

/** The longest answer to a question step the session keeps, in characters. */
export const MAX_QUESTION_ANSWER_LENGTH = 4000;

/**
 * One participant's answer to a playlist's question step, as kept in the
 * session's `question_answers` map. Who wrote it is copied in when it's
 * written, so it still reads right after they leave.
 */
export interface SessionQuestionAnswer {
  /** Which question, as the caller names it (see `questionAnswerStepKey`). */
  stepKey: string;
  /** The author's user id, or their connection id when signed out. */
  authorId: string;
  text: string;
  updatedAtMs: number;
  name: string;
  pictureUrl: string | null;
  visual: ConnectionSessionUserVisual;
}

/**
 * Names a playlist's question step for its answers: everyone in a session
 * plays the same queue, so its place there (with the playlist, in case the
 * session plays another) means the same question for all of them.
 */
export function questionAnswerStepKey(
  playlistId: string | null | undefined,
  index: number
): string {
  return `${playlistId ?? "queue"}#${index}`;
}

function parseQuestionAnswer(value: unknown): SessionQuestionAnswer | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const stepKey = toStringOrNull(record.stepKey);
  const authorId = toStringOrNull(record.authorId);
  const text =
    typeof record.text === "string"
      ? record.text.slice(0, MAX_QUESTION_ANSWER_LENGTH)
      : null;
  const name = toStringOrNull(record.name);
  const visual = record.visual as Record<string, unknown> | undefined;
  const color = toStringOrNull(visual?.color);
  const defaultIcon = toStringOrNull(visual?.defaultIcon);
  if (!stepKey || !authorId || !text?.trim() || !color) return null;
  if (!defaultIcon) return null;
  const pictureUrl = toStringOrNull(record.pictureUrl);
  return {
    stepKey,
    authorId,
    text,
    updatedAtMs:
      typeof record.updatedAtMs === "number" ? record.updatedAtMs : 0,
    name: name ?? "",
    // Shown as an <img>, so only a web address is taken from a peer.
    pictureUrl:
      pictureUrl && /^https?:\/\//.test(pictureUrl) ? pictureUrl : null,
    visual: {
      color,
      defaultIcon,
      colorName: toStringOrNull(visual?.colorName) ?? "",
    },
  };
}

function questionAnswerKey(stepKey: string, authorId: string): string {
  return `${stepKey}|${authorId}`;
}

/**
 * How long to wait after a local navigation before publishing it to peers.
 *
 * Navigation is instant and unthrottled, so skimming ten chapters fires ten
 * position changes in about a second. Publishing each one would put ten
 * transactions into the shared document — which never shrinks — and hand every
 * peer ten chapters to load, nine of which are already obsolete on arrival.
 * A trailing debounce turns the whole gesture into a single write of where the
 * reader actually landed. Short enough that a normal one-chapter step still
 * feels immediate to everyone else.
 */
const PUBLISH_DEBOUNCE_MS = 150;

/**
 * How long to wait after the visible verse range settles before publishing it.
 *
 * Longer than the navigation debounce because scrolling changes the range
 * continuously: a flick through a chapter would otherwise write an entry for
 * every verse it passed into a document that never shrinks. Half a second
 * turns a scroll gesture into one write of where the reader stopped, which is
 * all a presence marker needs.
 */
const RANGE_PUBLISH_DEBOUNCE_MS = 500;

const DEFAULT_SESSION_OPTIONS: SessionOptions = {
  allowedNavigators: null,
  allowedDecorators: null,
  hostUserId: null,
  highlightDurationSeconds: 16,
  endedAt: null,
  shareTranslation: false,
  coHostUserIds: [],
  verseSelectionEffectVisibility: "hosts-only",
  followMode: DEFAULT_FOLLOW_MODE,
  viewingAreaVisibility: "auto",
};

function parseViewingAreaVisibility(value: unknown): ViewingAreaVisibility {
  return value === "auto" || value === "everyone" || value === "hosts-only"
    ? value
    : DEFAULT_SESSION_OPTIONS.viewingAreaVisibility;
}

function getSessionDataSnapshot(
  readingState: Pick<
    BibleReadingState,
    "translationId" | "bookId" | "chapterNumber" | "scrollToVerse"
  >
): SessionData {
  return {
    translationId: readingState.translationId.value,
    bookId: readingState.bookId.value,
    chapterNumber: readingState.chapterNumber.value,
    scrollToVerse: readingState.scrollToVerse.value,
  };
}

function getSessionDataFromMap(
  stateMap: SharedMap<SessionData[keyof SessionData]>
): SessionData {
  return {
    translationId: toStringOrNull(stateMap.get("translationId")),
    bookId: toStringOrNull(stateMap.get("bookId")),
    chapterNumber: toPositiveIntOrNull(stateMap.get("chapterNumber")),
    scrollToVerse: toPositiveIntOrNull(stateMap.get("scrollToVerse")),
  };
}

function toStringArrayOrNull(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const stringValues = value.filter((item) => typeof item === "string");
  return stringValues.length === value.length ? stringValues : null;
}

function getSessionOptionsFromMap(
  optionsMap: SharedMap<SessionOptionValue>
): SessionOptions {
  const rawDuration = optionsMap.get("highlightDurationSeconds");
  const rawVerseSelectionEffectVisibility = optionsMap.get(
    "verseSelectionEffectVisibility"
  );
  const rawEndedAt = optionsMap.get("endedAt");
  const rawShareTranslation = optionsMap.get("shareTranslation");
  return {
    allowedNavigators: toStringArrayOrNull(optionsMap.get("allowedNavigators")),
    allowedDecorators: toStringArrayOrNull(optionsMap.get("allowedDecorators")),
    hostUserId: toStringOrNull(optionsMap.get("hostUserId")),
    highlightDurationSeconds:
      typeof rawDuration === "number" &&
      Number.isFinite(rawDuration) &&
      rawDuration > 0
        ? rawDuration
        : rawDuration === null
          ? null
          : DEFAULT_SESSION_OPTIONS.highlightDurationSeconds,
    verseSelectionEffectVisibility:
      rawVerseSelectionEffectVisibility === "hosts-only" ||
      rawVerseSelectionEffectVisibility === "everyone" ||
      rawVerseSelectionEffectVisibility === "none"
        ? rawVerseSelectionEffectVisibility
        : DEFAULT_SESSION_OPTIONS.verseSelectionEffectVisibility,
    viewingAreaVisibility: parseViewingAreaVisibility(
      optionsMap.get("viewingAreaVisibility")
    ),
    endedAt:
      typeof rawEndedAt === "number" && Number.isFinite(rawEndedAt)
        ? rawEndedAt
        : null,
    shareTranslation:
      typeof rawShareTranslation === "boolean"
        ? rawShareTranslation
        : DEFAULT_SESSION_OPTIONS.shareTranslation,
    coHostUserIds: toStringArrayOrNull(optionsMap.get("coHostUserIds")) ?? [],
    followMode: parseFollowMode(optionsMap.get("followMode")),
  };
}

function stringArraysMatch(
  left: string[] | null,
  right: string[] | null
): boolean {
  if (left === right) {
    return true;
  }

  if (!left || !right || left.length !== right.length) {
    return false;
  }

  return left.every((value, index) => value === right[index]);
}

function sessionOptionsMatch(
  left: SessionOptions,
  right: SessionOptions
): boolean {
  return (
    stringArraysMatch(left.allowedNavigators, right.allowedNavigators) &&
    stringArraysMatch(left.allowedDecorators, right.allowedDecorators) &&
    left.hostUserId === right.hostUserId &&
    left.highlightDurationSeconds === right.highlightDurationSeconds &&
    left.verseSelectionEffectVisibility ===
      right.verseSelectionEffectVisibility &&
    left.viewingAreaVisibility === right.viewingAreaVisibility &&
    left.endedAt === right.endedAt &&
    left.shareTranslation === right.shareTranslation &&
    stringArraysMatch(left.coHostUserIds, right.coHostUserIds) &&
    left.followMode === right.followMode
  );
}

function createSessionDecorationKey(
  connectionId: string,
  decorationId: string
): string {
  return JSON.stringify([connectionId, decorationId]);
}

function parseSessionDecorationKey(key: string): {
  connectionId: string;
  decorationId: string;
} | null {
  try {
    const value = JSON.parse(key);
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      typeof value[1] === "string"
    ) {
      return {
        connectionId: value[0],
        decorationId: value[1],
      };
    }
  } catch {
    return null;
  }

  return null;
}

function toSessionDecorationInput(
  decoration: VerseDecoration
): VerseDecorationInput {
  return {
    targetContent: decoration.targetContent,
    startIndex: decoration.startIndex,
    endIndex: decoration.endIndex,
    className: decoration.className,
    style: decoration.style,
    highlight: decoration.highlight,
    removeAfterMs: decoration.removeAfterMs,
    preserveOnChapterChange: decoration.preserveOnChapterChange,
    translationId: decoration.translationId,
  };
}

function decorationsMatch(
  left: VerseDecoration,
  right: VerseDecoration
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sessionDataMatches(left: SessionData, right: SessionData): boolean {
  return (
    left.translationId === right.translationId &&
    left.bookId === right.bookId &&
    left.chapterNumber === right.chapterNumber
  );
}

function applySessionDataToReadingState(
  readingState: Pick<
    BibleReadingState,
    "translationId" | "bookId" | "chapterNumber" | "scrollToVerse"
  >,
  sessionData: SessionData
) {
  // Batched because the reading state's content loader watches all three
  // position signals. Written one at a time, an incomplete remote update runs
  // the loader up to three times for a single change — briefly asking for
  // combinations like the new translation with the old book and chapter, and
  // starting and cancelling a request for each.
  batch(() => {
    if (readingState.translationId.value !== sessionData.translationId) {
      readingState.translationId.value =
        sessionData.translationId ?? readingState.translationId.peek();
    }
    if (readingState.bookId.value !== sessionData.bookId) {
      readingState.bookId.value =
        sessionData.bookId ?? readingState.bookId.peek();
    }
    if (
      sessionData.chapterNumber !== null &&
      readingState.chapterNumber.value !== sessionData.chapterNumber
    ) {
      readingState.chapterNumber.value = sessionData.chapterNumber;
    }
    if (readingState.scrollToVerse.value !== sessionData.scrollToVerse) {
      readingState.scrollToVerse.value = sessionData.scrollToVerse;
    }
  });
}

function canLoadSessionData(sessionData: SessionData): sessionData is {
  translationId: string;
  bookId: string;
  chapterNumber: number;
  scrollToVerse: number | null;
} {
  return (
    typeof sessionData.translationId === "string" &&
    !!sessionData.translationId &&
    typeof sessionData.bookId === "string" &&
    !!sessionData.bookId &&
    typeof sessionData.chapterNumber === "number" &&
    Number.isFinite(sessionData.chapterNumber) &&
    sessionData.chapterNumber > 0
  );
}

/**
 * Distinct people in a session. One person with the session open in two
 * tabs counts once. A signed-out guest has no user id, so each of their
 * connections still counts as its own person.
 */
export function countSessionPeople(
  users: readonly {
    userId?: string | null;
    connectionId?: string | null;
  }[]
): number {
  return new Set(users.map((user) => getConnectedUserVisualKey(user))).size;
}

export interface BibleReadingSession {
  id: string;
  document: SharedDocument;
  options: ReadonlySignal<SessionOptions>;
  updateOptions: (newOptions: Partial<SessionOptions>) => void;
  readingState: BibleReadingState;
  allUsers: ReadonlySignal<ConnectedSessionUser[]>;
  connectedUsers: ReadonlySignal<ConnectedSessionUser[]>;
  currentUser: ReadonlySignal<ConnectedSessionUser | null>;
  getDecorationOwner: (decorationId: string) => string | undefined;

  /**
   * Each still-connected participant's own reading position, keyed by
   * connectionId. A peer who hasn't broadcast one yet is absent rather than
   * guessed at, so callers that must show something should fall back to
   * `readingState` themselves.
   */
  participantPositions: ReadonlySignal<
    ReadonlyMap<string, ParticipantReadingPosition>
  >;

  /**
   * Everyone's answers to the playlist's question steps, oldest first. Kept
   * for as long as the session is, so someone joining late sees them too.
   */
  questionAnswers: ReadonlySignal<readonly SessionQuestionAnswer[]>;

  /**
   * Shares this participant's answer to a question step, replacing the one
   * they shared before. Blank text takes their answer back.
   */
  setQuestionAnswer: (stepKey: string, text: string) => void;

  /**
   * Where the group is: the session-wide position that navigators publish
   * and everyone else follows. Null book/chapter until one has been set.
   */
  groupPosition: ReadonlySignal<SessionGroupPosition>;

  /**
   * True when this reader isn't allowed to move the group and has broken off
   * from it by turning to another chapter themselves. Once set it stays set —
   * even if they wander back to the group's chapter, and while the hosts keep
   * moving the group, which no longer carries them along (a shared
   * translation still applies). It ends when they `rejoinGroup`, or when
   * they're allowed to move the group, which first takes them back to it so
   * they don't publish the chapter they broke off to. Stays false while a
   * move to the group's position is still loading, so it doesn't flicker on
   * every chapter the hosts turn to.
   */
  isAwayFromGroup: ReadonlySignal<boolean>;

  /**
   * Moves this reader back to the group's current position, and has them
   * follow the hosts' moves again.
   */
  rejoinGroup: () => Promise<void>;

  /**
   * The connectionIds of everyone, this reader included, who isn't allowed
   * to move the group and is reading a different chapter from it or has
   * broken off from it (see `ParticipantReadingPosition.leftGroup`). Someone
   * still on a chapter the group only just left isn't counted while their
   * reader catches up (see `GROUP_MOVE_GRACE_MS`), and someone whose position
   * isn't known yet isn't guessed away.
   */
  participantsAwayFromGroup: ReadonlySignal<ReadonlySet<string>>;

  /**
   * The latest request to come back sent to each participant, keyed by the
   * connectionId asked. Kept after it's answered, so hosts can tell when they
   * last asked someone (see `COME_BACK_REQUEST_COOLDOWN_MS`).
   */
  comeBackRequests: ReadonlySignal<ReadonlyMap<string, ComeBackRequest>>;

  /**
   * How long until hosts may ask `connectionId` to come back again. Timed
   * from when this device first saw the latest request rather than from its
   * `sentAtMs`, which comes from the sender's clock and may run ahead or
   * behind ours. A request already waiting when this reader joined is
   * treated as long past.
   */
  comeBackCooldownRemainingMs: (connectionId: string) => number;

  /**
   * A host's request for this reader to come back, while it's still waiting
   * for an answer: they're away from the group and haven't dismissed it or
   * rejoined. Requests from anyone who isn't a host are ignored.
   */
  incomingComeBackRequest: ReadonlySignal<ComeBackRequest | null>;

  /**
   * Asks the participant on `connectionId` to come back to the group. Does
   * nothing unless this reader is a host or co-host.
   */
  askToComeBack: (connectionId: string) => void;

  /** Answers the incoming request with "not now". */
  dismissComeBackRequest: () => void;

  /**
   * Whether this client's own connection to the shared document is
   * currently synced. False while resyncing (e.g. right after a mobile
   * device resumes from the background) — during that window, this
   * client's own view of `connectedUsers` can't be trusted to reflect who
   * is actually still connected.
   */
  isSynced: ReadonlySignal<boolean>;

  /**
   * Whether the given user is the session host, based on the session's current options.
   * @param user The user to check.
   */
  isHost(user: ConnectedSessionUser | null): boolean;

  /**
   * Removes a decoration by id from the session's shared CRDT map. Use
   * this instead of `readingState.removeDecoration` when you need the
   * removal to propagate globally — otherwise the sync effect re-seeds
   * the decoration from the still-present map entry and the removal is
   * undone locally.
   */
  removeSharedDecoration: (decorationId: string) => void;

  /**
   * The connectionId of the participant who added a decoration, or null when
   * the decoration isn't part of this session.
   */
  decorationOwner: (decorationId: string) => string | null;
  dispose: () => void;

  localSessionId: ReadonlySignal<string>;

  /**
   * Returns true if the given session ID (userId or connectionId) is
   * permitted to navigate in this session. When `allowedNavigators` is
   * null or empty every participant may navigate.
   */
  userCanNavigate: (sessionId: string) => boolean;

  /**
   * Returns true if the given session ID (userId or connectionId) is
   * permitted to add decorations in this session. When `allowedDecorators`
   * is null or empty every participant may decorate.
   */
  userCanDecorate: (sessionId: string) => boolean;

  /**
   * Who this reader is following, or null. `paused` means they scrolled
   * away and can resume without picking the person again.
   */
  follow: ReadonlySignal<SessionFollow | null>;
  /**
   * The verse pinned to the top of this reader while following. Null until
   * the leader has reported a verse range.
   */
  followAnchor: ReadonlySignal<number | null>;
  /**
   * Asks the reader to put `verse` at the top of the screen. A new `token`
   * is a new request, including a request for a verse it already asked for
   * (resume jumps back even when the number has not changed).
   */
  followScroll: ReadonlySignal<FollowScrollRequest | null>;
  /** Whether this reader is allowed to follow `user` under the current mode. */
  canFollowUser: (user: ConnectedSessionUser) => boolean;
  /**
   * Follow `connectionId`. Returns false when the mode, a missing
   * participant, or following yourself rules it out.
   */
  followUser: (connectionId: string) => boolean;
  stopFollowing: () => void;
  /** Jump back to the person we scrolled away from and follow them again. */
  resumeFollowing: () => void;
  /**
   * Moves this reader, once, to where `connectionId` is reading now. Unlike
   * following, it doesn't keep up with them afterwards, and it's allowed in
   * every follow mode. The rest of the group isn't moved, even by a host.
   * Ends a follow of anyone else; for the person already followed, it catches
   * up with them and keeps following. Does nothing for this reader, or for
   * someone whose position isn't known. A jump that doesn't arrive keeps any
   * follow. If it got as far as their chapter but the text couldn't be
   * downloaded, an active follow takes the reader back to its person;
   * otherwise they stay there, with the reader's own error and Reload.
   */
  goToParticipant: (connectionId: string) => Promise<GoToParticipantResult>;
  /**
   * The reader is done with the `followScroll` request with this token. A
   * one-time jump is then forgotten, so coming back to this tab later doesn't
   * repeat it.
   */
  completeFollowScroll: (token: number) => void;
  /**
   * The reader calls this for a scroll the user made by hand. Moves the
   * anchor inside the leader's verses, or detaches once the view stays
   * outside them.
   */
  noteFollowScroll: () => void;
  /**
   * True while the user's finger, wheel, or keys are scrolling the reader,
   * so a follow alignment does not drag the page out from under them.
   */
  setFollowScrollGesture: (active: boolean) => void;

  /**
   * The chapter audio the host last told the session to play, or null when
   * nothing is shared (never started, or the host stopped it). Everyone
   * else's player follows this.
   */
  sharedAudio: ReadonlySignal<SharedAudioPlayback | null>;

  /**
   * Publishes the host's play, pause, or seek so the rest of the session
   * hears the same chapter. Returns the stored snapshot, null when playback
   * was cleared, or false when this client isn't the host or a co-host —
   * their listening stays on their own device.
   */
  publishAudioPlayback: (
    command: SharedAudioPlaybackCommand | null,
    publishOptions?: SharedAudioPublishOptions
  ) => SharedAudioPlayback | null | false;

  /**
   * Whether this host's own play button plays for everyone or only on this
   * device, for the listening they last started. They're asked each time
   * they start listening afresh. Kept on this device only.
   */
  audioShareChoice: ReadonlySignal<SharedAudioShareChoice | null>;

  setAudioShareChoice: (choice: SharedAudioShareChoice) => void;

  /**
   * True once this reader has agreed to hear the host's audio. Until then
   * their device stays silent when the host plays. Lasts until the host stops
   * the audio (which ends the audio session) or the reader stops it.
   */
  isListeningAlong: ReadonlySignal<boolean>;

  /** Agrees to hear the host's audio on this device. */
  listenAlong: () => void;

  /** Stops hearing the host's audio, without asking again for this chapter. */
  stopListeningAlong: () => void;

  /**
   * True while this reader is listening along but has paused or moved their
   * own player, so the host's play, pause, and seeks no longer move it.
   */
  isListeningOnOwn: ReadonlySignal<boolean>;

  /** Marks this reader's player as off on its own. No-op unless listening along. */
  listenOnOwn: () => void;

  /** Puts this reader's player back in step with the host's audio. */
  rejoinGroupAudio: () => void;

  /**
   * Audio someone else is sharing on the chapter this reader is on, playing
   * or paused, while this reader hasn't answered yet: what the "listen along"
   * banner offers.
   */
  audioOffer: ReadonlySignal<SharedAudioPlayback | null>;

  /** Answers the audio offer with "not now". */
  dismissAudioOffer: () => void;

  /** True while the shared audio is this client's own: they're leading it. */
  leadsSharedAudio: ReadonlySignal<boolean>;

  /** Other connected readers who have agreed to listen along. */
  audioListeners: ReadonlySignal<ConnectedSessionUser[]>;

  /**
   * The CasualOS server's time as this device estimates it, or null until
   * the estimate has settled. Pass it to `sharedAudioClockNow`.
   */
  serverNow: () => number | null;
}

/**
 * Builds the canonical URL for joining the given shared session — the
 * current page's URL with `sessionId` set and everything else stripped
 * (aside from `pattern`, which stays if present so a pattern-embedded
 * reader keeps working after a join).
 */
export function getSessionUrl(session: BibleReadingSession): URL {
  const url = new URL(window.location.href);
  const pattern = url.searchParams.get("pattern");
  url.search = "";
  url.searchParams.set("sessionId", session.id);
  if (pattern) {
    url.searchParams.set("pattern", pattern);
  }
  return toShareableUrl(url);
}

function createSessionId(): string {
  return `session-${uuid()}`;
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function toPositiveIntOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null;
}

async function createBibleReadingSession(
  os: CasualOSManager,
  dataManager: BibleDataManager,
  loginManager: LoginManager,
  highlightsManager: HighlightsManager,
  i18nManager: I18nManager,
  discoverManager: DiscoverManager,
  readingExtensionManager: BibleReadingExtensionManager | undefined,
  id: string,
  defaultOptions?: SessionOptions,
  startPosition?: SessionStartPosition,
  getAnnotationsManager?: () => AnnotationsManager | undefined,
  settingsManager?: SettingsManager,
  serverClock?: ServerClock
): Promise<BibleReadingSession> {
  const document = await os.getSharedDocument(null, id, "session_data", {
    timeoutMs: 10000,
  });
  const stateMap =
    document.getMap<SessionData[keyof SessionData]>("reading_state");

  const effectiveStartPosition = toStringOrNull(stateMap.get("bookId"))
    ? undefined
    : startPosition;
  const readingState = createBibleReadingState(
    dataManager,
    highlightsManager,
    i18nManager,
    // `isShared` last: a caller's start position must not be able to turn a
    // session's reading state back into an unshared one.
    { ...effectiveStartPosition, isShared: true },
    discoverManager,
    readingExtensionManager,
    getAnnotationsManager,
    settingsManager
  );
  const optionsMap = document.getMap<SessionOptionValue>("options");
  const decorationsMap = document.getMap<SessionDecorationValue>("decorations");
  // Enabled reading extensions and their custom data, keyed by extension id.
  // Enabling an extension (and editing its data) propagates to every
  // participant, who auto-enables it when the extension is registered locally.
  const extensionsMap =
    document.getMap<SessionExtensionValue>("reading_extensions");
  // Per-connection identity broadcast. The OS doesn't re-emit
  // remoteClients events when a peer logs in or out, so without this map
  // joiners would forever see the userId/profile each peer had at connect
  // time. Each client writes its own current {userId, profile} keyed by
  // its connectionId; everyone else reads from here when building
  // `connectedUsers`.
  const userProfilesMap =
    document.getMap<SharedUserProfileEntry>("user_profiles");
  // Per-connection reading position, written only by its own client. See
  // `ParticipantReadingPosition` for why the session-wide position can't stand
  // in for this.
  const readingPositionsMap =
    document.getMap<ParticipantReadingPosition>("reading_positions");
  // One shared play/pause for the whole session, written only by the host
  // (or a co-host). Participants follow `sharedAudio`; their own presses
  // never land here.
  const audioPlaybackMap =
    document.getMap<SharedAudioPlayback>("audio_playback");
  // Who has agreed to hear the shared audio, keyed by connection and written
  // only by that connection, so a host can see who is with them.
  const audioListenersMap = document.getMap<boolean>("audio_listeners");
  const audioListenerIds = signal<ReadonlySet<string>>(new Set());
  const syncAudioListeners = () => {
    const ids = new Set<string>();
    audioListenersMap.forEach((value, connectionId) => {
      if (value === true) ids.add(connectionId);
    });
    audioListenerIds.value = ids;
  };
  syncAudioListeners();
  const audioListenersSubscription =
    audioListenersMap.changes.subscribe(syncAudioListeners);
  const sharedAudio = signal<SharedAudioPlayback | null>(
    parseSharedAudioPlayback(audioPlaybackMap.get(AUDIO_PLAYBACK_KEY))
  );
  // Kept synced for as long as the session is open, so shared audio is
  // stamped and read in the server's time rather than each device's own.
  const releaseServerClock = serverClock?.acquire();
  const syncSharedAudio = () => {
    const raw = audioPlaybackMap.get(AUDIO_PLAYBACK_KEY);
    if (raw == null) {
      if (sharedAudio.peek() !== null) sharedAudio.value = null;
      return;
    }
    const next = parseSharedAudioPlayback(raw);
    // A value we can't read isn't a stop — leave whatever is already playing
    // rather than dropping it because one field arrived corrupt.
    if (!next) return;
    // Same id means this is our own write arriving back, already reflected
    // in the signal. Replacing it would look like a new command.
    if (sharedAudio.peek()?.id === next.id) return;
    sharedAudio.value = next;
  };
  // Answers to playlist question steps, keyed by question and author. Unlike
  // positions they outlive their author's connection, so a late joiner reads
  // the whole discussion.
  const questionAnswersMap =
    document.getMap<SessionQuestionAnswer>("question_answers");
  const questionAnswers = signal<readonly SessionQuestionAnswer[]>([]);
  // Keyed by the connection being asked, so asking someone again replaces the
  // previous request instead of piling them up.
  const comeBackRequestsMap =
    document.getMap<ComeBackRequest>("come_back_requests");
  const options = signal<SessionOptions>(DEFAULT_SESSION_OPTIONS);
  const allUsers = signal<ConnectedSessionUser[]>([]);
  const connectedUsers = signal<ConnectedSessionUser[]>([]);
  const participantPositions = signal<
    ReadonlyMap<string, ParticipantReadingPosition>
  >(new Map());
  const connectedClients = new Map<string, SessionConnectionInfo>();
  const profileCache = new Map<string, UserProfile>();
  const localConnectionId = os.connectionId;
  // (typeof configBot !== "undefined" ? toStringOrNull(configBot?.id) : null) ??
  // "local";
  const decorationOwners = new Map<string, string>();

  const currentUser = computed(
    () => connectedUsers.value.find((user) => user.isSelf) ?? null
  );
  const localSessionId = computed(
    () => loginManager.userId.value ?? localConnectionId
  );

  if (defaultOptions) {
    document.transact(() => {
      optionsMap.set("allowedNavigators", defaultOptions.allowedNavigators);
      optionsMap.set("allowedDecorators", defaultOptions.allowedDecorators);
      // Only claim host on first-time creation — never overwrite an
      // existing hostUserId written by a previous creator.
      if (!optionsMap.get("hostUserId") && defaultOptions.hostUserId) {
        optionsMap.set("hostUserId", defaultOptions.hostUserId);
      }
      if (optionsMap.get("highlightDurationSeconds") === undefined) {
        optionsMap.set(
          "highlightDurationSeconds",
          defaultOptions.highlightDurationSeconds
        );
      }
      if (optionsMap.get("shareTranslation") === undefined) {
        optionsMap.set("shareTranslation", defaultOptions.shareTranslation);
      }
      if (optionsMap.get("coHostUserIds") === undefined) {
        optionsMap.set("coHostUserIds", defaultOptions.coHostUserIds);
      }
      if (optionsMap.get("followMode") === undefined) {
        optionsMap.set("followMode", defaultOptions.followMode);
      }
      if (optionsMap.get("viewingAreaVisibility") === undefined) {
        optionsMap.set(
          "viewingAreaVisibility",
          defaultOptions.viewingAreaVisibility
        );
      }
    });
  }

  options.value = getSessionOptionsFromMap(optionsMap);

  let applyingRemoteState = false;
  let lastLocallyWrittenState: SessionData | null = null;
  /** The remote position currently being applied to the local reader. */
  let pendingRemoteTarget: SessionData | null = null;
  /** The newest remote position we have been told about but not applied yet. */
  let pendingRemoteSync: SessionData | null = null;
  /** Non-null while `queueRemoteSync`'s drain loop is running. */
  let remoteSyncDrain: Promise<void> | null = null;
  const isRemoteSyncRunning = signal(false);
  // Set once a follower turns to another chapter themselves, and cleared only
  // by `rejoinGroup`, or once they're allowed to move the group and have been
  // taken back to it. While set, the hosts' moves no longer carry them along.
  const hasLeftGroup = signal(false);
  const groupPosition = signal<SessionGroupPosition>(
    getSessionDataFromMap(stateMap)
  );
  // Chapters ("JHN:3") the group has moved off within the last
  // `GROUP_MOVE_GRACE_MS`. Every move restarts the window, so a host turning
  // several pages in a row doesn't strand followers who are a page behind.
  const recentlyLeftGroupChapters = signal<ReadonlySet<string>>(new Set());
  let groupMoveGraceTimer: ReturnType<typeof setTimeout> | null = null;
  const refreshGroupPosition = () => {
    const next = getSessionDataFromMap(stateMap);
    const previous = groupPosition.peek();
    if (sessionDataMatches(next, previous)) {
      return;
    }
    batch(() => {
      if (
        previous.bookId &&
        previous.chapterNumber &&
        (previous.bookId !== next.bookId ||
          previous.chapterNumber !== next.chapterNumber)
      ) {
        recentlyLeftGroupChapters.value = new Set([
          ...recentlyLeftGroupChapters.peek(),
          `${previous.bookId}:${previous.chapterNumber}`,
        ]);
        if (groupMoveGraceTimer !== null) {
          clearTimeout(groupMoveGraceTimer);
        }
        groupMoveGraceTimer = setTimeout(() => {
          groupMoveGraceTimer = null;
          recentlyLeftGroupChapters.value = new Set();
        }, GROUP_MOVE_GRACE_MS);
      }
      groupPosition.value = next;
    });
  };
  /** Armed while a local navigation is waiting to be published to peers. */
  let publishTimer: ReturnType<typeof setTimeout> | null = null;
  /** Armed while our own reading position is waiting to be broadcast. */
  let positionBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
  // The chapter the last broadcast actually went out for, so a chapter change
  // can be told apart from a scroll within the same chapter and given the
  // shorter window. Updated when the broadcast fires, not when a change is
  // noticed.
  let publishedBookId: string | null = null;
  let publishedChapter = 0;
  let publishedTabVisible = true;
  let publishedFollowing: string | null = null;
  let publishedLeftGroup = false;
  /**
   * Set while a change waiting to go out was (or followed) one that peers
   * should see promptly: a navigation, or the tab going into or out of the
   * background. A scroll on its own waits the longer window.
   */
  let pendingIsPrompt = false;
  // Whether this tab is in the foreground. Somebody whose tab is hidden isn't
  // looking at any verses, so their range is withheld while it is and peers
  // drop their bar. The chapter-only entry is kept, so they stay a participant
  // at their chapter rather than vanishing from the session.
  const browserDocument =
    typeof globalThis.document !== "undefined" ? globalThis.document : null;
  const tabVisible = signal(browserDocument?.visibilityState !== "hidden");
  const syncTabVisibility = () => {
    tabVisible.value = browserDocument?.visibilityState !== "hidden";
  };
  browserDocument?.addEventListener("visibilitychange", syncTabVisibility);
  let remoteClientsVersion = 0;
  let applyingRemoteDecorations = false;
  let applyingRemoteExtensions = false;

  const followState = signal<SessionFollow | null>(null);
  const followAnchor = signal<number | null>(null);
  const followScroll = signal<FollowScrollRequest | null>(null);
  const followRevision = signal(0);
  let followScrollToken = 0;
  let appliedPositionKey = "";
  let appliedBookId = "";
  let appliedChapter = 0;
  /**
   * A leader position whose chapter failed to load. Kept separate from
   * `appliedPositionKey` so a later signal change does not look like the
   * reader scrolled away, and so the same position is not requested again
   * on every signal change. A new position from the leader, or follow
   * starting over, clears it.
   */
  let failedPositionKey = "";
  /**
   * The chapter this reader is on when a follow or a jump put them there and
   * the group is elsewhere. Publishing it would drag the whole session along
   * behind one person, so it isn't published. Owned by
   * `stopTrackingPrivateChapter`, which drops it as soon as the reader is on
   * any other chapter, whatever moved them, so a later visit publishes
   * normally. Ending a follow drops it too.
   */
  let privateChapter: ChapterRef | null = null;
  /**
   * Where the follows and jumps still loading are headed. A set, since a
   * second can start before the first has finished.
   */
  const privateNavigations = new Set<ChapterRef>();
  let followSyncRunning = false;
  let followSyncQueued = false;
  /**
   * Set when this reader picks someone or stops on purpose, so auto-follow
   * does not immediately put them back on the host.
   */
  let suppressAutoFollow = false;
  let seenFollowMode: FollowMode | null = null;
  let userScrollActive = false;
  let ignoreFollowScrollUntil = 0;
  let followDetachTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by each jump to a participant, so only the newest one finishes. */
  let participantJumpVersion = 0;
  /** True while the newest jump is loading, which holds any follow still. */
  let isJumpPending = false;
  /** Bumped when the reader picks someone to follow, which outranks a jump. */
  let followChoiceVersion = 0;

  const userCanNavigate = (sessionId: string): boolean => {
    // Hosts and co-hosts may always navigate, even when restricted.
    if (isSessionHost(options.value, sessionId)) {
      return true;
    }
    const { allowedNavigators } = options.value;
    if (!allowedNavigators || allowedNavigators.length === 0) {
      return true;
    }
    return allowedNavigators.includes(sessionId);
  };

  const userCanDecorate = (sessionId: string): boolean => {
    // Hosts and co-hosts may always decorate, even when restricted.
    if (isSessionHost(options.value, sessionId)) {
      return true;
    }
    const { allowedDecorators } = options.value;
    if (!allowedDecorators || allowedDecorators.length === 0) {
      return true;
    }
    return allowedDecorators.includes(sessionId);
  };

  const getSharedDecorationEntries = () => {
    const entries = new Map<
      string,
      { key: string; connectionId: string; decoration: VerseDecoration }
    >();

    decorationsMap.forEach((value, key) => {
      const parsedKey = parseSessionDecorationKey(key);
      if (!parsedKey || !value || value.id !== parsedKey.decorationId) {
        return;
      }

      entries.set(parsedKey.decorationId, {
        key,
        connectionId: parsedKey.connectionId,
        decoration: value,
      });
    });

    return entries;
  };

  const syncDecorationsFromSession = () => {
    const sharedDecorationEntries = getSharedDecorationEntries();

    applyingRemoteDecorations = true;
    try {
      const currentDecorations = readingState.decorations.value;
      const currentDecorationIds = new Set(
        currentDecorations.map((decoration) => decoration.id)
      );

      for (const decoration of currentDecorations) {
        const nextSharedDecoration = sharedDecorationEntries.get(decoration.id);
        if (!nextSharedDecoration) {
          if (decorationOwners.has(decoration.id)) {
            readingState.removeDecoration(decoration.id);
            decorationOwners.delete(decoration.id);
          }
        }
      }

      for (const [decorationId, entry] of sharedDecorationEntries) {
        decorationOwners.set(decorationId, entry.connectionId);

        const existingDecoration = readingState.decorations.value.find(
          (decoration) => decoration.id === decorationId
        );

        if (
          existingDecoration &&
          decorationsMatch(existingDecoration, entry.decoration)
        ) {
          continue;
        }

        if (currentDecorationIds.has(decorationId)) {
          readingState.removeDecoration(decorationId);
        }
        readingState.decorateVerses(
          entry.decoration.bookId,
          entry.decoration.chapterNumber,
          entry.decoration.verses,
          toSessionDecorationInput(entry.decoration),
          entry.decoration.id
        );
      }
    } finally {
      applyingRemoteDecorations = false;
    }
  };

  const syncParticipantPositions = () => {
    const next = new Map<string, ParticipantReadingPosition>();
    readingPositionsMap.forEach((value, connectionId) => {
      if (typeof connectionId !== "string") {
        return;
      }
      // A client that vanished without disposing leaves its entry behind and
      // the document never shrinks, so connectivity — not the map — decides
      // who still counts as present.
      if (!connectedClients.has(connectionId)) {
        return;
      }
      const position = parseParticipantReadingPosition(value);
      if (position) {
        next.set(connectionId, position);
      }
    });
    participantPositions.value = next;
  };

  const syncConnectedUsers = async (version: number) => {
    const clients = Array.from(connectedClients.values());
    const nextUsers = await Promise.all(
      clients.map(async (client) => {
        // Prefer the broadcasted identity in `user_profiles` over the
        // connection's frozen userId — that's how we learn that a peer
        // logged in or out mid-session.
        const sharedEntry = parseSharedUserProfileEntry(
          userProfilesMap.get(client.connectionId)
        );
        const effectiveUserId = sharedEntry
          ? sharedEntry.userId
          : client.userId;

        let profile: UserProfile | null = null;
        if (sharedEntry) {
          // Trust the broadcast as the live source of truth — even if
          // `profile` is null (peer is anonymous now) we must use it
          // rather than a stale cache for the old userId.
          profile = sharedEntry.profile;
        } else if (effectiveUserId) {
          const cachedProfile = profileCache.get(effectiveUserId);
          if (cachedProfile) {
            profile = cachedProfile;
          } else {
            try {
              profile = await loginManager.getUserProfile(effectiveUserId);
              profileCache.set(effectiveUserId, profile);
            } catch {
              profile = null;
            }
          }
        }

        // Key the visual off the stable user ID when known — this keeps the
        // avatar and name consistent across reconnects and multiple tabs. Fall
        // back to connectionId for anonymous guests who have no user ID.
        const visual = getUserAnimalVisual(
          effectiveUserId ?? client.connectionId
        );

        return {
          isSelf: client.isSelf,
          connectionId: client.connectionId,
          // sessionId: client.sessionId,
          userId: effectiveUserId,
          profile,
          visual,
          isActive: true,
          joinedAtMs: sharedEntry?.joinedAtMs ?? null,
        };
      })
    );

    if (version !== remoteClientsVersion) {
      return;
    }

    connectedUsers.value = nextUsers;

    const previousUsersByConnectionId = new Map(
      allUsers.value.map((user) => [user.connectionId, user] as const)
    );
    const nextUsersByConnectionId = new Map<string, ConnectedSessionUser>();

    for (const previousUser of previousUsersByConnectionId.values()) {
      nextUsersByConnectionId.set(previousUser.connectionId, {
        ...previousUser,
        isActive: false,
      });
    }

    for (const nextUser of nextUsers) {
      nextUsersByConnectionId.set(nextUser.connectionId, nextUser);
    }

    userProfilesMap.forEach((value, connectionId) => {
      if (typeof connectionId !== "string") {
        return;
      }
      if (nextUsersByConnectionId.has(connectionId)) {
        return;
      }

      const sharedEntry = parseSharedUserProfileEntry(value);
      if (!sharedEntry) {
        return;
      }

      nextUsersByConnectionId.set(connectionId, {
        isSelf: connectionId === localConnectionId,
        connectionId,
        userId: sharedEntry.userId,
        profile: sharedEntry.profile,
        visual: getUserAnimalVisual(sharedEntry.userId ?? connectionId),
        isActive: false,
        joinedAtMs: sharedEntry.joinedAtMs,
      });
    });

    allUsers.value = Array.from(nextUsersByConnectionId.values());

    // Connectivity gates which position entries count, so the positions have
    // to be rebuilt whenever the connected set changes.
    syncParticipantPositions();
  };

  // When the translation isn't shared, keep the local reader on their own
  // translation while still following the shared book/chapter/scroll. This
  // substitutes the local translationId for whatever a peer navigated with.
  const toEffectiveSessionData = (sessionData: SessionData): SessionData => {
    if (options.value.shareTranslation) {
      return sessionData;
    }
    return {
      ...sessionData,
      translationId: readingState.translationId.value,
    };
  };

  /**
   * Moves the local reader to one remote position. Never runs concurrently with
   * itself — see `queueRemoteSync`, which owns the scheduling.
   */
  const applyRemoteSessionData = async (rawSessionData: SessionData) => {
    const sessionData = toEffectiveSessionData(rawSessionData);
    if (!canLoadSessionData(sessionData)) {
      applyingRemoteState = true;
      try {
        applySessionDataToReadingState(readingState, sessionData);
      } finally {
        applyingRemoteState = false;
      }
      return;
    }

    try {
      pendingRemoteTarget = sessionData;
      const options =
        typeof sessionData.scrollToVerse === "number"
          ? { scrollToVerse: sessionData.scrollToVerse }
          : undefined;
      await readingState.selectTranslationAndChapter(
        sessionData.translationId,
        sessionData.bookId,
        sessionData.chapterNumber,
        options
      );
    } catch (error) {
      // A newer target is already queued, so this failure is moot — reporting
      // it would show an error for a chapter we are no longer going to.
      if (pendingRemoteSync) {
        return;
      }
      readingState.error.value =
        error instanceof Error
          ? error.message
          : "Failed to sync shared reading session.";
    } finally {
      if (pendingRemoteTarget === sessionData) {
        pendingRemoteTarget = null;
      }
    }
  };

  /**
   * Points the reader at a remote position, coalescing anything that arrives
   * while an earlier one is still being applied.
   *
   * Only ever one application in flight, always toward the newest position we
   * know about: a peer skimming ten chapters costs us one chapter load, not
   * ten, and the chapters they passed through are never rendered or published.
   *
   * This replaced a version-counter scheme that ran one application per change
   * event and had each superseded one relaunch itself on completion. Two
   * overlapping events were enough to make that self-sustaining — each
   * completion invalidated the other and spawned a replacement — which froze
   * the tab and grew the heap until it crashed. There is deliberately no retry
   * here: the loop below continues only while genuinely newer data exists.
   */
  const queueRemoteSync = (sessionData: SessionData): Promise<void> => {
    pendingRemoteSync = sessionData;
    if (!remoteSyncDrain) {
      isRemoteSyncRunning.value = true;
      remoteSyncDrain = (async () => {
        try {
          while (pendingRemoteSync) {
            const next = pendingRemoteSync;
            pendingRemoteSync = null;
            await applyRemoteSessionData(next);
          }
        } finally {
          remoteSyncDrain = null;
          isRemoteSyncRunning.value = false;
        }
      })();
    }
    return remoteSyncDrain;
  };

  const initialSessionData = getSessionDataFromMap(stateMap);
  await queueRemoteSync(initialSessionData);

  // Publish where the session starts immediately, instead of leaving it to the
  // local publish debounce below: until the map holds a position there is
  // nothing for a joiner to load, so they settle on the default book and
  // publish *that* — pulling the host off the chapter they started from.
  //
  // Written after the initial sync above on purpose. Seeded any earlier, that
  // sync would read our own position back out of the map and re-navigate the
  // reader to the chapter it is already on, pushing a history entry for it.
  if (
    effectiveStartPosition?.initialBookId &&
    !toStringOrNull(stateMap.get("bookId"))
  ) {
    document.transact(() => {
      stateMap.set(
        "translationId",
        effectiveStartPosition.initialTranslationId ?? null
      );
      stateMap.set("bookId", effectiveStartPosition.initialBookId ?? null);
      stateMap.set(
        "chapterNumber",
        effectiveStartPosition.initialChapterNumber ?? null
      );
    });
  }

  refreshGroupPosition();
  syncDecorationsFromSession();

  const mapSubscription = stateMap.changes.subscribe(() => {
    // The "Group is on …" label, Rejoin, and the participants list all
    // read this. It has to move while following too, or they keep offering
    // the chapter the group has already left.
    refreshGroupPosition();

    // The group's chapter must not pull the reader off the person they
    // follow. When follow ends they stay where they are; Rejoin, now
    // pointing at the current group chapter, is the way back. A local echo
    // that arrives during the follow is dropped so the next real group
    // move is not mistaken for our own write.
    if (followState.peek()?.status === "active") {
      lastLocallyWrittenState = null;
      return;
    }

    const nextSessionData = getSessionDataFromMap(stateMap);

    // A navigator still flagged is being taken back to the group, so the
    // hosts' moves keep coalescing into that load.
    if (hasLeftGroup.peek() && !userCanNavigate(localSessionId.peek())) {
      // Broken off: they keep their own chapter, but a translation the
      // session shares is the group's, not where it is.
      if (
        options.peek().shareTranslation &&
        nextSessionData.translationId &&
        nextSessionData.translationId !== readingState.translationId.peek()
      ) {
        void queueRemoteSync({
          translationId: nextSessionData.translationId,
          bookId: readingState.bookId.peek(),
          chapterNumber: readingState.chapterNumber.peek(),
          scrollToVerse: null,
        });
      }
      return;
    }

    if (
      lastLocallyWrittenState &&
      sessionDataMatches(nextSessionData, lastLocallyWrittenState)
    ) {
      lastLocallyWrittenState = null;
      return;
    }

    void queueRemoteSync(nextSessionData);
  });

  const optionsSubscription = optionsMap.changes.subscribe(() => {
    const nextOptions = getSessionOptionsFromMap(optionsMap);
    if (!sessionOptionsMatch(options.value, nextOptions)) {
      options.value = nextOptions;
    }
  });

  const decorationsSubscription = decorationsMap.changes.subscribe(() => {
    syncDecorationsFromSession();
  });

  // When any peer publishes a new identity into `user_profiles`, rebuild
  // the connectedUsers list so their avatar reflects the change.
  const userProfilesSubscription = userProfilesMap.changes.subscribe(() => {
    const nextVersion = ++remoteClientsVersion;
    void syncConnectedUsers(nextVersion);
  });

  // Broadcast the local user's current identity into `user_profiles`
  // whenever it changes, so other peers can re-render our avatar without
  // depending on the OS to re-emit a remoteClients event.
  const stopBroadcastLocalIdentity = effect(() => {
    const userId = loginManager.userId.value;
    const profile = loginManager.profile.value;
    const currentEntry = parseSharedUserProfileEntry(
      userProfilesMap.get(localConnectionId)
    );
    // Stamp the join time on the first broadcast and preserve it across
    // subsequent re-broadcasts (login/logout, profile edits).
    const joinedAtMs = currentEntry?.joinedAtMs ?? Date.now();
    const nextEntry: SharedUserProfileEntry = { userId, profile, joinedAtMs };
    if (
      currentEntry &&
      sharedUserProfileEntriesMatch(currentEntry, nextEntry)
    ) {
      return;
    }
    try {
      document.transact(() => {
        userProfilesMap.set(localConnectionId, nextEntry);
      });
    } catch {
      // Best-effort — if the broadcast can't be written, peers will
      // still see whatever was last published (possibly stale).
    }
  });

  const broadcastLocalPosition = () => {
    const bookId = readingState.bookId.value;
    const chapterNumber = readingState.chapterNumber.value;
    if (!bookId || chapterNumber <= 0) {
      return;
    }
    const range = tabVisible.value
      ? readingState.visibleVerseRange.value
      : null;
    const visibleAreas = tabVisible.value
      ? readingState.visibleAreas.value
      : new Map<string, VisibleVerseRange>();
    const areas =
      visibleAreas.size > 0
        ? {
            areas: Object.fromEntries(
              Array.from(visibleAreas, ([key, area]) => [
                key,
                { first: area.first, last: area.last },
              ])
            ),
          }
        : {};
    const following = followState.value?.connectionId;
    const extras = {
      ...areas,
      ...(following ? { following } : {}),
      ...(hasLeftGroup.value ? { leftGroup: true as const } : {}),
    };
    const next: ParticipantReadingPosition = range
      ? {
          bookId,
          chapterNumber,
          firstVerse: range.first,
          lastVerse: range.last,
          ...extras,
        }
      : { bookId, chapterNumber, ...extras };
    const currentEntry = parseParticipantReadingPosition(
      readingPositionsMap.get(localConnectionId)
    );
    if (
      currentEntry &&
      currentEntry.bookId === next.bookId &&
      currentEntry.chapterNumber === next.chapterNumber &&
      currentEntry.firstVerse === next.firstVerse &&
      currentEntry.lastVerse === next.lastVerse &&
      currentEntry.following === next.following &&
      currentEntry.leftGroup === next.leftGroup &&
      JSON.stringify(currentEntry.areas ?? {}) ===
        JSON.stringify(next.areas ?? {})
    ) {
      return;
    }
    try {
      document.transact(() => {
        readingPositionsMap.set(localConnectionId, next);
      });
    } catch {
      // Best-effort — peers keep the last position we managed to publish.
    }
  };

  // Deliberately not gated on `userCanNavigate` the way `stopSync` is: this
  // says where we are, which a participant who may not move the session is
  // still entitled to report. Debounced so skimming chapters leaves one entry
  // rather than one per chapter in a document that never shrinks.
  //
  // A scroll gets the longer window: the visible verse range changes far more
  // often than the chapter does, and peers only need where the reader came to
  // rest. A navigation, or the tab being hidden or shown, gets the short one.
  const stopBroadcastLocalPosition = effect(() => {
    const bookId = readingState.bookId.value;
    const chapterNumber = readingState.chapterNumber.value;
    const visible = tabVisible.value;
    const following = followState.value?.connectionId ?? null;
    const leftGroup = hasLeftGroup.value;
    void readingState.visibleVerseRange.value;
    void readingState.visibleAreas.value;

    // A navigation is always chased by range changes — the old chapter's
    // verses leave the screen and the new one's are measured — so whether this
    // particular run was the navigation is the wrong question to ask. What
    // matters is whether anything still waiting to go out was one. Asking per
    // run, those follow-ups re-armed the timer on the scroll window and a
    // chapter change reached peers at the scroll cadence instead of the
    // navigation one.
    if (
      publishedBookId !== bookId ||
      publishedChapter !== chapterNumber ||
      publishedTabVisible !== visible ||
      publishedFollowing !== following ||
      publishedLeftGroup !== leftGroup
    ) {
      pendingIsPrompt = true;
    }
    if (positionBroadcastTimer !== null) {
      clearTimeout(positionBroadcastTimer);
    }
    positionBroadcastTimer = setTimeout(
      () => {
        positionBroadcastTimer = null;
        pendingIsPrompt = false;
        publishedBookId = readingState.bookId.peek();
        publishedChapter = readingState.chapterNumber.peek();
        publishedTabVisible = tabVisible.peek();
        publishedFollowing = followState.peek()?.connectionId ?? null;
        publishedLeftGroup = hasLeftGroup.peek();
        broadcastLocalPosition();
      },
      pendingIsPrompt ? PUBLISH_DEBOUNCE_MS : RANGE_PUBLISH_DEBOUNCE_MS
    );
  });

  const readingPositionsSubscription = readingPositionsMap.changes.subscribe(
    () => {
      syncParticipantPositions();
    }
  );

  const audioPlaybackSubscription =
    audioPlaybackMap.changes.subscribe(syncSharedAudio);
  // The subscription is attached only after the first chapter load. A
  // play, pause, or seek that landed during that wait is already in the
  // map and would otherwise sit there until the next press.
  syncSharedAudio();

  const publishAudioPlayback = (
    command: SharedAudioPlaybackCommand | null,
    publishOptions?: SharedAudioPublishOptions
  ): SharedAudioPlayback | null | false => {
    if (!isSessionHost(options.peek(), localSessionId.peek())) {
      return false;
    }

    if (command === null) {
      if (
        sharedAudio.peek() === null &&
        audioPlaybackMap.get(AUDIO_PLAYBACK_KEY) == null
      ) {
        return null;
      }
      try {
        document.transact(() => {
          audioPlaybackMap.delete(AUDIO_PLAYBACK_KEY);
        });
      } catch {
        return false;
      }
      sharedAudio.value = null;
      return null;
    }

    const current = sharedAudio.peek();
    // A repeat of the command already stored (the play button settling, or
    // our own player echoing a press) must not mint a new id — peers would
    // treat it as a new seek and jump.
    const serverNow = serverClock?.now() ?? null;
    if (
      current &&
      sharedAudioCommandsMatch(
        current,
        command,
        sharedAudioClockNow(current, serverNow)
      )
    ) {
      return current;
    }

    // A start time is only meaningful on the shared clock: without it,
    // devices can't agree when "a second from now" is.
    const stampedAt =
      serverNow !== null && publishOptions?.atServerMs !== undefined
        ? publishOptions.atServerMs
        : serverNow;
    const next: SharedAudioPlayback = {
      ...command,
      updatedAtMs: stampedAt ?? Date.now(),
      id: createSharedAudioId(),
      fromConnectionId: localConnectionId,
      ...(stampedAt !== null ? { clock: "server" as const } : {}),
    };
    try {
      document.transact(() => {
        audioPlaybackMap.set(AUDIO_PLAYBACK_KEY, next);
      });
    } catch {
      return false;
    }
    sharedAudio.value = next;
    return next;
  };

  const syncQuestionAnswers = () => {
    const answers: SessionQuestionAnswer[] = [];
    questionAnswersMap.forEach((value, key) => {
      const answer = parseQuestionAnswer(value);
      // An entry only counts under its own key, so nobody can write one in
      // someone else's name.
      if (
        answer &&
        key === questionAnswerKey(answer.stepKey, answer.authorId)
      ) {
        answers.push(answer);
      }
    });
    answers.sort((a, b) => a.updatedAtMs - b.updatedAtMs);
    questionAnswers.value = answers;
  };
  syncQuestionAnswers();
  const questionAnswersSubscription = questionAnswersMap.changes.subscribe(
    () => {
      syncQuestionAnswers();
    }
  );

  const setQuestionAnswer = (stepKey: string, text: string) => {
    const authorId = localSessionId.peek();
    const key = questionAnswerKey(stepKey, authorId);
    const trimmed = text.trim();
    if (!trimmed) {
      questionAnswersMap.delete(key);
      return;
    }
    const self = currentUser.peek();
    const visual = self?.visual ?? getUserAnimalVisual(authorId);
    const answer: SessionQuestionAnswer = {
      stepKey,
      authorId,
      text: trimmed.slice(0, MAX_QUESTION_ANSWER_LENGTH),
      updatedAtMs: Date.now(),
      // Brand-new accounts may not have a name yet. Store an empty string
      // rather than a fixed English fallback; each peer's display layer calls
      // visualAnonymousLabel(answer.visual, t) to get a translated label.
      name: trimmedOrNull(self?.profile?.name) ?? "",
      pictureUrl: self?.profile?.pictureUrl ?? null,
      visual,
    };
    questionAnswersMap.set(key, answer);
  };

  const subscribeToRemoteClients = () =>
    document.remoteClients.subscribe((event) => {
      if (event.type === "client_connected") {
        connectedClients.set(event.client.connectionId, {
          ...event.client,
          isSelf: event.isSelf,
        });
      } else {
        connectedClients.delete(event.client.connectionId);
      }

      const nextVersion = ++remoteClientsVersion;
      void syncConnectedUsers(nextVersion);
    });

  let remoteClientsSubscription = subscribeToRemoteClients();

  // Rebuilds the presence subscription from scratch. The OS reports every
  // peer as disconnected when our own connection drops, but on reconnect it
  // silently suppresses the re-sent peer list, so presence would otherwise
  // stay empty forever — including our own entry (see `clearBranchDeviceCache`).
  // Dropping the subscription resets the document's peer list, clearing the
  // OS cache lets the re-sent list through, and re-subscribing asks for it.
  const rebuildRemoteClientsSubscription = () => {
    remoteClientsSubscription.unsubscribe();
    os.clearBranchDeviceCache(null, id, "session_data");
    connectedClients.clear();
    remoteClientsSubscription = subscribeToRemoteClients();
    void syncConnectedUsers(++remoteClientsVersion);
  };

  // `getSharedDocument()` already awaited the first sync before returning,
  // so we start out synced. Keep listening for the life of the session —
  // unlike that initial await, this lets callers tell "my own connection
  // just dropped/is resyncing" apart from "the other client actually left".
  const isSynced = signal(true);
  const statusUpdatedSubscription = document.onStatusUpdated.subscribe(
    (status) => {
      if (status.type !== "sync") {
        return;
      }
      const wasSynced = isSynced.value;
      isSynced.value = status.synced;
      // Only a genuine drop-and-recover needs the presence rebuild — not the
      // initial sync, which already delivered a fresh peer list.
      if (status.synced && !wasSynced) {
        rebuildRemoteClientsSubscription();
      }
    }
  );

  void syncConnectedUsers(++remoteClientsVersion);

  /**
   * The local position that ought to be published, or null when the shared map
   * already agrees with us (or we aren't allowed to publish at all).
   *
   * Reads the position signals, so calling this inside `stopSync` is what makes
   * that effect track local navigation. It is also called again at flush time
   * so a debounced burst publishes where the reader actually ended up rather
   * than where they were when the timer was armed.
   */
  const resolveSessionDataToPublish = (): SessionData | null => {
    // Read every signal this decision depends on before any early return.
    // `effect` rebuilds its dependency list from whatever the run touched, so a
    // run that bailed out before reading anything would leave `stopSync` with
    // no dependencies at all — silently ending local sync for the rest of the
    // session. Reachable via the `applyingRemoteState` guard below, which is
    // held while a peer's partial position is written straight to the signals.
    const rawNextSessionData = getSessionDataSnapshot(readingState);
    const shareTranslation = options.value.shareTranslation;
    const canNavigate = userCanNavigate(localSessionId.value);
    // Someone just allowed to move the group is still on the chapter they
    // broke off to until they've been taken back; publishing it would pull
    // everyone there.
    const leftGroup = hasLeftGroup.value;

    if (
      applyingRemoteState ||
      privateNavigations.size > 0 ||
      !canNavigate ||
      leftGroup
    ) {
      return null;
    }

    const currentSessionData = getSessionDataFromMap(stateMap);

    // When the translation isn't shared, never publish our translationId —
    // mask it with whatever is already in the shared map so a local
    // translation change neither counts as a change nor gets written.
    const nextSessionData = shareTranslation
      ? rawNextSessionData
      : {
          ...rawNextSessionData,
          translationId: currentSessionData.translationId,
        };

    // Our own echo of the remote position we are in the middle of applying.
    if (
      pendingRemoteTarget &&
      sessionDataMatches(nextSessionData, pendingRemoteTarget)
    ) {
      return null;
    }

    if (
      isSameChapter(privateChapter, nextSessionData) ||
      sessionDataMatches(nextSessionData, currentSessionData)
    ) {
      return null;
    }

    return nextSessionData;
  };

  /** Keeps the chapter on screen from being published, unless it's the group's. */
  const markChapterPrivate = () => {
    const here = {
      bookId: readingState.bookId.peek(),
      chapterNumber: readingState.chapterNumber.peek(),
    };
    privateChapter = isSameChapter(here, getSessionDataFromMap(stateMap))
      ? null
      : here;
  };

  let trackedChapterKey = `${readingState.bookId.peek()}:${readingState.chapterNumber.peek()}`;
  const stopTrackingPrivateChapter = effect(() => {
    const here = {
      bookId: readingState.bookId.value,
      chapterNumber: readingState.chapterNumber.value,
    };
    const key = `${here.bookId}:${here.chapterNumber}`;
    if (key === trackedChapterKey) {
      return;
    }
    trackedChapterKey = key;
    privateChapter = null;
    if ([...privateNavigations].some((target) => isSameChapter(target, here))) {
      markChapterPrivate();
    }
  });

  const publishLocalSessionData = () => {
    const nextSessionData = resolveSessionDataToPublish();
    if (!nextSessionData) {
      return;
    }
    const currentSessionData = getSessionDataFromMap(stateMap);

    // Reaching here means a local navigation survived the debounce and every
    // guard, so it beats any remote position still waiting to be applied —
    // otherwise the drain would pull the reader straight back off the chapter
    // they just chose. Deliberately not done in `stopSync`: mid-navigation the
    // position signals pass through states that match nothing, and discarding
    // a peer's target on one of those would lose it for good.
    pendingRemoteSync = null;

    lastLocallyWrittenState = nextSessionData;
    document.transact(() => {
      if (currentSessionData.translationId !== nextSessionData.translationId) {
        stateMap.set("translationId", nextSessionData.translationId);
      }
      if (currentSessionData.bookId !== nextSessionData.bookId) {
        stateMap.set("bookId", nextSessionData.bookId);
      }
      if (currentSessionData.chapterNumber !== nextSessionData.chapterNumber) {
        stateMap.set("chapterNumber", nextSessionData.chapterNumber);
      }
      if (currentSessionData.scrollToVerse !== nextSessionData.scrollToVerse) {
        stateMap.set("scrollToVerse", nextSessionData.scrollToVerse);
      }
    });
    refreshGroupPosition();
  };

  const schedulePublish = () => {
    if (publishTimer !== null) {
      clearTimeout(publishTimer);
    }
    publishTimer = setTimeout(() => {
      publishTimer = null;
      publishLocalSessionData();
    }, PUBLISH_DEBOUNCE_MS);
  };

  const flushPendingPublish = () => {
    if (publishTimer === null) {
      return;
    }
    clearTimeout(publishTimer);
    publishTimer = null;
    publishLocalSessionData();
  };

  const stopSync = effect(() => {
    // Tracks the local position through `resolveSessionDataToPublish`. The
    // decision to publish is re-made at flush time against the settled
    // position, so a false positive here only costs an armed timer.
    if (!resolveSessionDataToPublish()) {
      return;
    }
    schedulePublish();
  });

  const stopDecorationSync = effect(() => {
    void readingState.translationId.value;
    void readingState.bookId.value;
    void readingState.chapterNumber.value;
    // We need to read the decorations signal before
    // checking any early-exit conditions, so that this effect re-runs whenever decorations change
    const currentDecorations = readingState.decorations.value;

    if (applyingRemoteDecorations) {
      return;
    }
    const canDecorate = userCanDecorate(localSessionId.value);

    const isVerseSelectionFlare = (decoration: VerseDecoration) =>
      decoration.className?.split(/\s+/).includes("sb-verse-number-flare") ??
      false;

    const sharedDecorationEntries = getSharedDecorationEntries();
    // Temporary verse-selection flares are allowed even when the participant
    // cannot create highlights. Other decorations remain permission-restricted.
    if (!canDecorate) {
      const hasLocalFlare = currentDecorations.some(isVerseSelectionFlare);

      const hasSharedLocalFlare = Array.from(
        sharedDecorationEntries.values()
      ).some(
        (entry) =>
          entry.connectionId === localConnectionId &&
          isVerseSelectionFlare(entry.decoration)
      );

      if (!hasLocalFlare && !hasSharedLocalFlare) {
        return;
      }
    }

    const localDecorations = currentDecorations.filter((decoration) => {
      if (!canDecorate && !isVerseSelectionFlare(decoration)) {
        return false;
      }
      // Never published, so peers neither see nor own it.
      if (decoration.localOnly) {
        return false;
      }
      const owner = decorationOwners.get(decoration.id);
      if (!owner) {
        decorationOwners.set(decoration.id, localConnectionId);
        return true;
      }
      return owner === localConnectionId;
    });

    const localSharedDecorations = Array.from(
      sharedDecorationEntries.values()
    ).filter(
      (entry) =>
        entry.connectionId === localConnectionId &&
        (canDecorate || isVerseSelectionFlare(entry.decoration))
    );
    const localDecorationIds = new Set(
      localDecorations.map((decoration) => decoration.id)
    );

    const keysToDelete = localSharedDecorations
      .filter((entry) => !localDecorationIds.has(entry.decoration.id))
      .map((entry) => entry.key);

    const decorationsToUpsert = localDecorations.filter((decoration) => {
      const existingDecoration = sharedDecorationEntries.get(
        decoration.id
      )?.decoration;
      return (
        !existingDecoration || !decorationsMatch(existingDecoration, decoration)
      );
    });

    if (keysToDelete.length === 0 && decorationsToUpsert.length === 0) {
      return;
    }

    document.transact(() => {
      for (const key of keysToDelete) {
        const parsedKey = parseSessionDecorationKey(key);
        decorationsMap.delete(key);
        if (parsedKey) {
          decorationOwners.delete(parsedKey.decorationId);
        }
      }

      for (const decoration of decorationsToUpsert) {
        const key = createSessionDecorationKey(
          localConnectionId,
          decoration.id
        );
        decorationsMap.set(key, decoration);
        decorationOwners.set(decoration.id, localConnectionId);
      }
    });
  });

  // --- Reading-extension sync ---------------------------------------------
  // Only wired when a reading-extension registry is available (always so in the
  // app; omitted in some unit tests). When present, the enabled-extension set
  // and each extension's data converge across all participants.
  let stopExtensionSync: (() => void) | null = null;
  let extensionsSubscription: { unsubscribe: () => void } | null = null;

  if (readingExtensionManager) {
    const registry = readingExtensionManager;

    // Applies the shared enabled-extension set + data onto the local reading
    // state. Extensions the local client hasn't registered are skipped.
    const syncExtensionsFromSession = () => {
      applyingRemoteExtensions = true;
      try {
        const remoteEntries = new Map<string, SessionExtensionValue>();
        extensionsMap.forEach((value, key) => {
          remoteEntries.set(key, value);
        });

        for (const [extensionId, value] of remoteEntries) {
          if (!value || value.enabled === false) {
            continue;
          }
          if (!registry.getReadingExtension(extensionId)) {
            continue;
          }
          readingState.enableExtension(extensionId, value.data);
        }

        // Disable locally-enabled extensions no longer in the shared set.
        for (const runtime of readingState.enabledExtensions.value) {
          const remote = remoteEntries.get(runtime.id);
          if (!remote || remote.enabled === false) {
            readingState.disableExtension(runtime.id);
          }
        }
      } finally {
        applyingRemoteExtensions = false;
      }
    };

    syncExtensionsFromSession();

    // Mirror the local enabled-extension set + each extension's data into the
    // shared map so every participant converges. Reading `runtime.data.value`
    // here means data edits also propagate.
    stopExtensionSync = effect(() => {
      const snapshot = readingState.enabledExtensions.value.map((runtime) => ({
        id: runtime.id,
        data: runtime.data.value,
      }));

      if (applyingRemoteExtensions) {
        return;
      }

      // Extension data (e.g. playlist queue/step) drives navigation just like
      // ordinary chapter navigation, so it's gated by the same "only host can
      // navigate" restriction as `stopSync` above — otherwise a restricted
      // participant could still advance a playlist for everyone.
      if (!userCanNavigate(localSessionId.value)) {
        return;
      }

      const localIds = new Set(snapshot.map((entry) => entry.id));

      const keysToDelete: string[] = [];
      extensionsMap.forEach((_value, key) => {
        if (!localIds.has(key)) {
          keysToDelete.push(key);
        }
      });

      const entriesToUpsert = snapshot.filter((entry) => {
        const existing = extensionsMap.get(entry.id);
        return (
          !existing ||
          existing.enabled !== true ||
          !extensionDataMatches(existing.data, entry.data)
        );
      });

      if (keysToDelete.length === 0 && entriesToUpsert.length === 0) {
        return;
      }

      document.transact(() => {
        for (const key of keysToDelete) {
          extensionsMap.delete(key);
        }
        for (const entry of entriesToUpsert) {
          extensionsMap.set(entry.id, { enabled: true, data: entry.data });
        }
      });
    });

    extensionsSubscription = extensionsMap.changes.subscribe(() => {
      syncExtensionsFromSession();
    });
  }

  const userIsSelf = (user: ConnectedSessionUser): boolean =>
    user.isSelf || user.connectionId === localConnectionId;

  const targetIsHost = (user: ConnectedSessionUser): boolean =>
    isSessionHost(options.peek(), user.userId) ||
    isSessionHost(options.peek(), user.connectionId);

  const followModeAllows = (user: ConnectedSessionUser): boolean =>
    canFollowParticipant({
      mode: options.peek().followMode,
      isSelf: userIsSelf(user),
      targetIsHost: targetIsHost(user),
    });

  // Who `connectionId` ends up following, through everyone's published follow.
  const followChainOf = (connectionId: string): string[] => {
    const positions = participantPositions.value;
    return followChain(
      connectionId,
      (id) => positions.get(id)?.following ?? null
    );
  };

  // Following someone whose own follow leads back here would have the two
  // of them chasing each other.
  const followsBackToSelf = (connectionId: string): boolean =>
    followChainOf(connectionId).includes(localConnectionId);

  const canFollowUser = (user: ConnectedSessionUser): boolean =>
    followModeAllows(user) && !followsBackToSelf(user.connectionId);

  const clearFollowDetachTimer = () => {
    if (followDetachTimer !== null) {
      clearTimeout(followDetachTimer);
      followDetachTimer = null;
    }
  };

  const clearFollow = () => {
    clearFollowDetachTimer();
    privateChapter = null;
    failedPositionKey = "";
    followAnchor.value = null;
    appliedPositionKey = "";
    appliedBookId = "";
    appliedChapter = 0;
    if (followState.peek() !== null) {
      followState.value = null;
    }
  };

  const beginFollow = (connectionId: string) => {
    clearFollowDetachTimer();
    // Clicking follow or resume is a decision to jump there now, even if a
    // scroll gesture was still marked active.
    userScrollActive = false;
    failedPositionKey = "";
    followAnchor.value = null;
    appliedPositionKey = "";
    appliedBookId = "";
    appliedChapter = 0;
    followState.value = { connectionId, status: "active" };
  };

  // Always asks, even when the reader's visible range already starts on this
  // verse: that range counts the sliver of a verse sharing the top line, so it
  // can claim a verse the screen doesn't actually start on. The alignment
  // itself measures the page and does nothing when it's already in place.
  const requestFollowScroll = (
    verse: number,
    { bookId, chapterNumber }: LeaderReadingPosition
  ) => {
    followScrollToken += 1;
    ignoreFollowScrollUntil = Date.now() + FOLLOW_SCROLL_IGNORE_MS;
    followScroll.value = {
      verse,
      bookId,
      chapterNumber,
      token: followScrollToken,
    };
  };

  const pauseFollow = () => {
    const current = followState.peek();
    if (!current || current.status !== "active") {
      return;
    }
    clearFollowDetachTimer();
    followState.value = { ...current, status: "paused" };
  };

  const readScrollDecision = () => {
    const follow = followState.peek();
    const leader = follow
      ? (participantPositions.peek().get(follow.connectionId) ?? null)
      : null;
    return followAfterUserScroll({
      anchorVerse: followAnchor.peek(),
      leader,
      localBookId: readingState.bookId.peek(),
      localChapter: readingState.chapterNumber.peek(),
      localRange: readingState.visibleVerseRange.peek(),
    });
  };

  /**
   * Moves the local reader onto the leader's chapter and verse.
   *
   * The move is not published. Follow is one reader's view of someone else,
   * and publishing it would drag every participant to that chapter.
   */
  const applyLeaderOnce = async () => {
    const follow = followState.peek();
    if (!follow || follow.status !== "active" || isJumpPending) {
      return;
    }
    const leader = participantPositions.peek().get(follow.connectionId);
    if (!leader) {
      return;
    }

    const positionKey = [
      leader.bookId,
      leader.chapterNumber,
      leader.firstVerse ?? "",
      leader.lastVerse ?? "",
    ].join(":");
    // This chapter already failed to load. Wait for a new position, or for
    // follow to start over, instead of treating the miss as a hand scroll
    // or requesting it again on every signal change.
    if (failedPositionKey !== "" && positionKey === failedPositionKey) {
      return;
    }
    const localBook = readingState.bookId.peek();
    const localChapter = readingState.chapterNumber.peek();
    const userMoved =
      appliedPositionKey !== "" &&
      appliedPositionKey === positionKey &&
      (localBook !== leader.bookId || localChapter !== leader.chapterNumber);
    if (userMoved && privateNavigations.size === 0) {
      pauseFollow();
      return;
    }

    // A scroll that has already left their verses is about to detach. Don't
    // pull the page back while that decision is still settling, and don't
    // fight a finger that's still down. A position we already applied on
    // this chapter stays put too: hand scrolls own the anchor until the
    // leader actually moves.
    const alreadyApplied = appliedPositionKey === positionKey;
    // They've scrolled outside and we're waiting to see if they stay there.
    // Applying the leader now would yank them back before that settles.
    if (followDetachTimer !== null) {
      return;
    }
    if (userScrollActive && !alreadyApplied) {
      return;
    }
    if (
      alreadyApplied &&
      localBook === leader.bookId &&
      localChapter === leader.chapterNumber
    ) {
      return;
    }

    const span = leaderVerseSpan(leader);
    const resetAnchor =
      appliedBookId !== "" &&
      (appliedBookId !== leader.bookId ||
        appliedChapter !== leader.chapterNumber);
    const anchor = followAnchorForLeader(
      span,
      followAnchor.peek(),
      resetAnchor
    );
    if (anchor !== followAnchor.peek()) {
      followAnchor.value = anchor;
    }

    appliedPositionKey = positionKey;
    appliedBookId = leader.bookId;
    appliedChapter = leader.chapterNumber;
    if (localBook === leader.bookId && localChapter === leader.chapterNumber) {
      markChapterPrivate();
    }

    if (localBook !== leader.bookId || localChapter !== leader.chapterNumber) {
      const translationId = readingState.translationId.peek();
      if (!translationId) {
        failedPositionKey = positionKey;
        appliedPositionKey = "";
        appliedBookId = "";
        appliedChapter = 0;
        return;
      }
      privateNavigations.add(leader);
      try {
        await readingState.selectTranslationAndChapter(
          translationId,
          leader.bookId,
          leader.chapterNumber,
          { updateUrl: false }
        );
      } catch {
        // Remember the position so it is not requested on every signal
        // change, but do not leave it as the applied key. That key is what
        // a later run uses to decide the reader scrolled away on purpose.
        failedPositionKey = positionKey;
        appliedPositionKey = "";
        appliedBookId = "";
        appliedChapter = 0;
        return;
      } finally {
        privateNavigations.delete(leader);
      }
      const still = followState.peek();
      if (
        !still ||
        still.status !== "active" ||
        still.connectionId !== follow.connectionId
      ) {
        return;
      }
      const latest = participantPositions.peek().get(follow.connectionId);
      if (
        !latest ||
        latest.bookId !== leader.bookId ||
        latest.chapterNumber !== leader.chapterNumber
      ) {
        followSyncQueued = true;
        return;
      }
    }

    failedPositionKey = "";
    if (anchor !== null && !userScrollActive) {
      requestFollowScroll(anchor, leader);
    }
  };

  const runFollowSync = async () => {
    if (followSyncRunning) {
      followSyncQueued = true;
      return;
    }
    followSyncRunning = true;
    try {
      do {
        followSyncQueued = false;
        await applyLeaderOnce();
      } while (followSyncQueued);
    } finally {
      followSyncRunning = false;
    }
  };

  const stopFollowEffect = effect(() => {
    const mode = options.value.followMode;
    const users = connectedUsers.value;
    const follow = followState.value;
    void participantPositions.value;
    void readingState.bookId.value;
    void readingState.chapterNumber.value;
    void followRevision.value;

    if (seenFollowMode !== mode) {
      // Switching the policy on should catch people already in the session,
      // including someone who had chosen not to follow under the old one.
      if (mode === "auto-host" && seenFollowMode !== null) {
        suppressAutoFollow = false;
      }
      seenFollowMode = mode;
    }

    if (mode === "off") {
      if (follow) {
        clearFollow();
      }
      return;
    }

    if (follow) {
      const target = users.find(
        (user) => user.connectionId === follow.connectionId
      );
      if (!target || !followModeAllows(target)) {
        clearFollow();
        return;
      }
      // Two people who started following each other before either saw the
      // other's choice: exactly one of them, the same on both screens, lets go.
      const chain = followChainOf(follow.connectionId);
      const loopEnd = chain.indexOf(localConnectionId);
      if (loopEnd !== -1) {
        const loop = [
          localConnectionId,
          follow.connectionId,
          ...chain.slice(0, loopEnd),
        ];
        if (loopMemberThatLetsGo(loop) === localConnectionId) {
          suppressAutoFollow = true;
          clearFollow();
          return;
        }
      }
      if (follow.status !== "active") {
        return;
      }
      void runFollowSync();
      return;
    }

    if (suppressAutoFollow || mode !== "auto-host") {
      return;
    }
    const hostId = options.value.hostUserId;
    if (!hostId) {
      return;
    }
    const host = users.find(
      (user) =>
        !userIsSelf(user) &&
        (user.userId === hostId || user.connectionId === hostId)
    );
    if (!host || followsBackToSelf(host.connectionId)) {
      return;
    }
    beginFollow(host.connectionId);
  });

  /** Follows someone the reader picked, giving up any jump still loading. */
  const chooseFollow = (connectionId: string) => {
    participantJumpVersion += 1;
    followChoiceVersion += 1;
    isJumpPending = false;
    beginFollow(connectionId);
  };

  const followUser = (connectionId: string): boolean => {
    const user = connectedUsers
      .peek()
      .find((item) => item.connectionId === connectionId);
    if (!user || !canFollowUser(user)) {
      return false;
    }
    suppressAutoFollow = true;
    chooseFollow(connectionId);
    return true;
  };

  const stopFollowing = () => {
    suppressAutoFollow = true;
    clearFollow();
  };

  const resumeFollowing = () => {
    const current = followState.peek();
    if (!current || current.status !== "paused") {
      return;
    }
    const user = connectedUsers
      .peek()
      .find((item) => item.connectionId === current.connectionId);
    if (!user || !canFollowUser(user)) {
      clearFollow();
      return;
    }
    chooseFollow(current.connectionId);
  };

  const goToParticipant = async (
    connectionId: string
  ): Promise<GoToParticipantResult> => {
    const target = participantPositions.peek().get(connectionId);
    if (!target || connectionId === localConnectionId) {
      return "cancelled";
    }
    const { bookId, chapterNumber } = target;
    const isAt = (book: string | null, chapter: number) =>
      readingState.bookId.peek() === book &&
      readingState.chapterNumber.peek() === chapter;
    // The reader moves to a chapter before downloading it, and a failed
    // download leaves it there, so the position alone doesn't mean it's shown.
    const isShowingTarget = () => {
      const shown = readingState.chapterData.peek();
      return (
        isAt(bookId, chapterNumber) &&
        shown?.translation.id === readingState.translationId.peek() &&
        shown.book.id === bookId &&
        shown.chapter.number === chapterNumber
      );
    };
    const isFollowed = () => followState.peek()?.connectionId === connectionId;
    const jump = ++participantJumpVersion;
    const followChoice = followChoiceVersion;
    const isNewest = () => jump === participantJumpVersion;

    // Only once the chapter is showing, so a jump that fails keeps the follow.
    const endOtherFollow = () => {
      if (isFollowed()) {
        return;
      }
      batch(() => {
        const keptPrivate = privateChapter;
        suppressAutoFollow = true;
        clearFollow();
        privateChapter = keptPrivate;
      });
    };

    if (isShowingTarget()) {
      isJumpPending = false;
      endOtherFollow();
    } else {
      // A page the reader has just turned still goes to the group.
      flushPendingPublish();
      isJumpPending = true;
      let landed = false;
      try {
        const startBook = readingState.bookId.peek();
        const startChapter = readingState.chapterNumber.peek();
        const translationId = readingState.translationId.peek();
        const { books } = await dataManager.getTranslationBooks(translationId);
        if (!isNewest() || !isAt(startBook, startChapter)) {
          return "cancelled";
        }
        if (!catalogContainsPassage(books, bookId, chapterNumber)) {
          return "unavailable";
        }

        const hadLeftGroup = hasLeftGroup.peek();
        privateNavigations.add(target);
        try {
          await readingState.selectTranslationAndChapter(
            translationId,
            bookId,
            chapterNumber
          );
        } finally {
          privateNavigations.delete(target);
          if (
            isAt(bookId, chapterNumber) &&
            followChoice === followChoiceVersion
          ) {
            landed = isShowingTarget();
            if (landed) {
              endOtherFollow();
            } else if (
              followState.peek()?.status === "active" &&
              !isFollowed()
            ) {
              // The follow takes the reader back to its person, rather than
              // seeing this as walking away from them or from the group.
              appliedPositionKey = "";
              hasLeftGroup.value = hadLeftGroup;
            }
          }
          // A chapter the reader opened meanwhile was held back until now, and
          // nothing else would look at it again.
          if (resolveSessionDataToPublish()) {
            schedulePublish();
          }
        }
        if (!landed) {
          return isNewest() &&
            (isAt(startBook, startChapter) || isAt(bookId, chapterNumber))
            ? "failed"
            : "cancelled";
        }
      } catch {
        return isNewest() ? "failed" : "cancelled";
      } finally {
        if (isNewest()) {
          isJumpPending = false;
          if (!landed) {
            // The follow was held still meanwhile; let it catch up.
            followRevision.value += 1;
          }
        }
      }
      if (!isNewest()) {
        return "cancelled";
      }
    }

    if (isFollowed()) {
      chooseFollow(connectionId);
      return "arrived";
    }

    // They may have scrolled on while the chapter was loading.
    const latest = participantPositions.peek().get(connectionId);
    const span = leaderVerseSpan(
      latest?.bookId === bookId && latest.chapterNumber === chapterNumber
        ? latest
        : target
    );
    if (span) {
      requestFollowScroll(span.first, target);
    }
    return "arrived";
  };

  const completeFollowScroll = (token: number) => {
    if (followState.peek() === null && followScroll.peek()?.token === token) {
      followScroll.value = null;
    }
  };

  const noteFollowScroll = () => {
    const follow = followState.peek();
    if (!follow || follow.status !== "active") {
      return;
    }
    if (!userScrollActive && Date.now() < ignoreFollowScrollUntil) {
      return;
    }
    const decision = readScrollDecision();
    if (decision.action === "pause") {
      if (followDetachTimer !== null) {
        return;
      }
      followDetachTimer = setTimeout(() => {
        followDetachTimer = null;
        const still = followState.peek();
        if (!still || still.status !== "active") {
          return;
        }
        if (readScrollDecision().action === "pause") {
          pauseFollow();
        } else {
          // They came back inside the leader's verses. Catch up to wherever
          // the leader moved while we were waiting.
          followRevision.value += 1;
        }
      }, FOLLOW_DETACH_MS);
      return;
    }
    clearFollowDetachTimer();
    if (decision.anchorVerse !== followAnchor.peek()) {
      followAnchor.value = decision.anchorVerse;
    }
  };

  const setFollowScrollGesture = (active: boolean) => {
    const wasActive = userScrollActive;
    userScrollActive = active;
    if (wasActive && !active) {
      followRevision.value += 1;
    }
  };

  const updateOptions = (newOptions: Partial<SessionOptions>) => {
    const currentOptions = getSessionOptionsFromMap(optionsMap);
    const nextOptions: SessionOptions = {
      allowedNavigators:
        typeof newOptions.allowedNavigators === "undefined"
          ? currentOptions.allowedNavigators
          : newOptions.allowedNavigators,
      allowedDecorators:
        typeof newOptions.allowedDecorators === "undefined"
          ? currentOptions.allowedDecorators
          : newOptions.allowedDecorators,
      hostUserId:
        typeof newOptions.hostUserId === "undefined"
          ? currentOptions.hostUserId
          : newOptions.hostUserId,
      highlightDurationSeconds:
        typeof newOptions.highlightDurationSeconds === "undefined"
          ? currentOptions.highlightDurationSeconds
          : newOptions.highlightDurationSeconds,
      verseSelectionEffectVisibility:
        typeof newOptions.verseSelectionEffectVisibility === "undefined"
          ? currentOptions.verseSelectionEffectVisibility
          : newOptions.verseSelectionEffectVisibility,
      viewingAreaVisibility:
        typeof newOptions.viewingAreaVisibility === "undefined"
          ? currentOptions.viewingAreaVisibility
          : newOptions.viewingAreaVisibility,
      endedAt:
        typeof newOptions.endedAt === "undefined"
          ? currentOptions.endedAt
          : newOptions.endedAt,
      shareTranslation:
        typeof newOptions.shareTranslation === "undefined"
          ? currentOptions.shareTranslation
          : newOptions.shareTranslation,
      coHostUserIds:
        typeof newOptions.coHostUserIds === "undefined"
          ? currentOptions.coHostUserIds
          : newOptions.coHostUserIds,
      followMode:
        typeof newOptions.followMode === "undefined"
          ? currentOptions.followMode
          : newOptions.followMode,
    };

    if (sessionOptionsMatch(currentOptions, nextOptions)) {
      return;
    }

    document.transact(() => {
      if (
        !stringArraysMatch(
          currentOptions.allowedNavigators,
          nextOptions.allowedNavigators
        )
      ) {
        optionsMap.set("allowedNavigators", nextOptions.allowedNavigators);
      }

      if (
        !stringArraysMatch(
          currentOptions.allowedDecorators,
          nextOptions.allowedDecorators
        )
      ) {
        optionsMap.set("allowedDecorators", nextOptions.allowedDecorators);
      }

      if (currentOptions.hostUserId !== nextOptions.hostUserId) {
        optionsMap.set("hostUserId", nextOptions.hostUserId);
      }

      if (
        currentOptions.highlightDurationSeconds !==
        nextOptions.highlightDurationSeconds
      ) {
        optionsMap.set(
          "highlightDurationSeconds",
          nextOptions.highlightDurationSeconds
        );
      }
      if (
        currentOptions.verseSelectionEffectVisibility !==
        nextOptions.verseSelectionEffectVisibility
      ) {
        optionsMap.set(
          "verseSelectionEffectVisibility",
          nextOptions.verseSelectionEffectVisibility
        );
      }
      if (
        currentOptions.viewingAreaVisibility !==
        nextOptions.viewingAreaVisibility
      ) {
        optionsMap.set(
          "viewingAreaVisibility",
          nextOptions.viewingAreaVisibility
        );
      }

      if (currentOptions.endedAt !== nextOptions.endedAt) {
        optionsMap.set("endedAt", nextOptions.endedAt);
      }

      if (currentOptions.shareTranslation !== nextOptions.shareTranslation) {
        optionsMap.set("shareTranslation", nextOptions.shareTranslation);
      }

      if (
        !stringArraysMatch(
          currentOptions.coHostUserIds,
          nextOptions.coHostUserIds
        )
      ) {
        optionsMap.set("coHostUserIds", nextOptions.coHostUserIds);
      }

      if (currentOptions.followMode !== nextOptions.followMode) {
        optionsMap.set("followMode", nextOptions.followMode);
      }
    });

    if (!sessionOptionsMatch(options.value, nextOptions)) {
      options.value = nextOptions;
    }
  };

  /**
   * Deletes every CRDT entry for a given decoration id (there can be
   * multiple if different connections have written with the same id).
   * The `decorationsMap.changes` subscriber then syncs the removal down
   * to every connected client's local `readingState.decorations` — which
   * is exactly what we want for the transient-highlight timer.
   */
  const removeSharedDecoration = (decorationId: string) => {
    const keysToDelete: string[] = [];
    decorationsMap.forEach((_value, key) => {
      const parsed = parseSessionDecorationKey(key);
      if (parsed && parsed.decorationId === decorationId) {
        keysToDelete.push(key);
      }
    });
    if (keysToDelete.length === 0) {
      // Nothing in the CRDT — make sure the local copy is cleared too in
      // case it got added without a corresponding map entry.
      readingState.removeDecoration(decorationId);
      return;
    }
    document.transact(() => {
      for (const key of keysToDelete) {
        decorationsMap.delete(key);
      }
    });
  };

  const dispose = () => {
    stopFollowEffect();
    clearFollowDetachTimer();
    // Publish where the reader ended up before tearing down, so closing a tab
    // mid-skim doesn't leave peers on a chapter we already left. A chapter
    // we only moved to because we were following stays locked and is not
    // published.
    flushPendingPublish();
    mapSubscription.unsubscribe();
    optionsSubscription.unsubscribe();
    decorationsSubscription.unsubscribe();
    extensionsSubscription?.unsubscribe();
    userProfilesSubscription.unsubscribe();
    readingPositionsSubscription.unsubscribe();
    audioPlaybackSubscription.unsubscribe();
    audioListenersSubscription.unsubscribe();
    stopPublishingListenAlong();
    stopClearingAbandonedAudio();
    if (abandonedAudioTimer !== null) clearTimeout(abandonedAudioTimer);
    releaseServerClock?.();
    questionAnswersSubscription.unsubscribe();
    comeBackRequestsSubscription.unsubscribe();
    stopSettlingComeBackRequests();
    stopNoticingLeavingGroup();
    stopRejoiningGroupForNavigators();
    stopResettingListenAlong();
    remoteClientsSubscription.unsubscribe();
    statusUpdatedSubscription.unsubscribe();
    stopSync();
    stopTrackingPrivateChapter();
    stopDecorationSync();
    stopExtensionSync?.();
    stopBroadcastLocalIdentity();
    // Stopped before the delete below, so a broadcast still sitting on the
    // debounce can't re-add the entry we are about to remove.
    stopBroadcastLocalPosition();
    if (positionBroadcastTimer !== null) {
      clearTimeout(positionBroadcastTimer);
      positionBroadcastTimer = null;
    }
    if (groupMoveGraceTimer !== null) {
      clearTimeout(groupMoveGraceTimer);
      groupMoveGraceTimer = null;
    }
    browserDocument?.removeEventListener("visibilitychange", syncTabVisibility);
    // Drop our identity and position entries so peers' lookups for this
    // connection no longer resolve once we're gone.
    try {
      document.transact(() => {
        userProfilesMap.delete(localConnectionId);
        readingPositionsMap.delete(localConnectionId);
        comeBackRequestsMap.delete(localConnectionId);
        audioListenersMap.delete(localConnectionId);
      });
    } catch {
      // Best-effort — the entry will simply linger in the CRDT.
    }
    document.unsubscribe();
  };

  // Off the group's chapter right now, including mid-way through a load
  // toward it — unlike `isAwayFromGroup`, which hides that window.
  const isOffGroupChapter = computed(() => {
    const group = groupPosition.value;
    if (!group.bookId || !group.chapterNumber) {
      return false;
    }
    return (
      readingState.bookId.value !== group.bookId ||
      readingState.chapterNumber.value !== group.chapterNumber
    );
  });

  // Only a chapter change the reader made counts as leaving: one made while a
  // remote move is being applied is that move, and a move that failed to load
  // leaves the chapter as it was. Either way the next host move still carries
  // them along.
  let lastChapterKey = `${readingState.bookId.peek()}:${readingState.chapterNumber.peek()}`;
  const stopNoticingLeavingGroup = effect(() => {
    const chapterKey = `${readingState.bookId.value}:${readingState.chapterNumber.value}`;
    if (chapterKey === lastChapterKey) {
      return;
    }
    lastChapterKey = chapterKey;
    untracked(() => {
      if (
        !isRemoteSyncRunning.value &&
        !userCanNavigate(localSessionId.value) &&
        isOffGroupChapter.value
      ) {
        hasLeftGroup.value = true;
      }
    });
  });
  const isAwayFromGroup = computed(
    () =>
      !userCanNavigate(localSessionId.value) &&
      (hasLeftGroup.value ||
        (!isRemoteSyncRunning.value && isOffGroupChapter.value))
  );

  const participantsAwayFromGroup = computed(() => {
    const away = new Set<string>();
    const group = groupPosition.value;
    if (!group.bookId || !group.chapterNumber) {
      return away;
    }
    const recentlyLeft = recentlyLeftGroupChapters.value;
    for (const user of connectedUsers.value) {
      if (user.isSelf) {
        if (isAwayFromGroup.value) {
          away.add(user.connectionId);
        }
        continue;
      }
      if (
        userCanNavigate(user.connectionId) ||
        (user.userId !== null && userCanNavigate(user.userId))
      ) {
        continue;
      }
      const position = participantPositions.value.get(user.connectionId);
      if (position?.leftGroup) {
        away.add(user.connectionId);
        continue;
      }
      if (
        !position ||
        (position.bookId === group.bookId &&
          position.chapterNumber === group.chapterNumber) ||
        recentlyLeft.has(`${position.bookId}:${position.chapterNumber}`)
      ) {
        continue;
      }
      away.add(user.connectionId);
    }
    return away;
  });

  const comeBackRequests = signal<ReadonlyMap<string, ComeBackRequest>>(
    new Map()
  );
  // When this device first saw each request, by request id, on our own clock.
  const comeBackRequestSeenAtMs = new Map<string, number>();
  const syncComeBackRequests = (seenAtMs: number) => {
    const next = new Map<string, ComeBackRequest>();
    comeBackRequestsMap.forEach((value, connectionId) => {
      const request = parseComeBackRequest(value);
      if (request) {
        next.set(connectionId, request);
        if (!comeBackRequestSeenAtMs.has(request.id)) {
          comeBackRequestSeenAtMs.set(request.id, seenAtMs);
        }
      }
    });
    comeBackRequests.value = next;
  };
  // Whatever is already there was sent before we joined, and how long before
  // can't be told without trusting the sender's clock.
  syncComeBackRequests(Number.NEGATIVE_INFINITY);
  const comeBackRequestsSubscription = comeBackRequestsMap.changes.subscribe(
    () => syncComeBackRequests(Date.now())
  );

  const comeBackCooldownRemainingMs = (connectionId: string) => {
    const request = comeBackRequests.value.get(connectionId);
    if (!request) {
      return 0;
    }
    const seenAtMs =
      comeBackRequestSeenAtMs.get(request.id) ?? Number.NEGATIVE_INFINITY;
    return Math.max(0, COME_BACK_REQUEST_COOLDOWN_MS - (Date.now() - seenAtMs));
  };

  // The id of the last request to this connection that has been answered, or
  // that arrived when there was nothing to answer. Seeded with whatever was
  // already addressed here, which was sent before this reader joined.
  const handledComeBackRequestId = signal<string | null>(
    comeBackRequests.peek().get(localConnectionId)?.id ?? null
  );

  const isFromHost = (request: ComeBackRequest) =>
    isSessionHost(options.value, request.fromUserId) ||
    isSessionHost(options.value, request.fromConnectionId);

  // A request that reaches a reader who is already with the group has nothing
  // to ask, so it's settled then — not left to pop up the next time they
  // wander off.
  const stopSettlingComeBackRequests = effect(() => {
    const request = comeBackRequests.value.get(localConnectionId);
    if (
      request &&
      request.id !== handledComeBackRequestId.peek() &&
      !hasLeftGroup.value &&
      !isOffGroupChapter.value
    ) {
      handledComeBackRequestId.value = request.id;
    }
  });

  const incomingComeBackRequest = computed(() => {
    const request = comeBackRequests.value.get(localConnectionId);
    if (
      !request ||
      request.id === handledComeBackRequestId.value ||
      !isAwayFromGroup.value ||
      !isFromHost(request)
    ) {
      return null;
    }
    return request;
  });

  const dismissComeBackRequest = () => {
    const request = comeBackRequests.peek().get(localConnectionId);
    if (request) {
      handledComeBackRequestId.value = request.id;
    }
  };

  const askToComeBack = (connectionId: string) => {
    const isLocalHost =
      isSessionHost(options.value, localSessionId.value) ||
      isSessionHost(options.value, localConnectionId);
    if (!isLocalHost || connectionId === localConnectionId) {
      return;
    }
    const request: ComeBackRequest = {
      id: uuid(),
      fromConnectionId: localConnectionId,
      fromUserId: loginManager.userId.value ?? null,
      sentAtMs: Date.now(),
    };
    comeBackRequestSeenAtMs.set(request.id, request.sentAtMs);
    comeBackRequestsMap.set(connectionId, request);
  };

  // A plain `queueRemoteSync`, so a rejoin and a host's move arriving at the
  // same moment coalesce into one load toward the newest position.
  const rejoinGroup = () =>
    batch(() => {
      dismissComeBackRequest();
      hasLeftGroup.value = false;
      return queueRemoteSync(getSessionDataFromMap(stateMap));
    });

  // Takes someone who broke off back to the group once they may move it, and
  // only then lets them publish (see `resolveSessionDataToPublish`).
  const stopRejoiningGroupForNavigators = effect(() => {
    if (!userCanNavigate(localSessionId.value) || !hasLeftGroup.peek()) {
      return;
    }
    dismissComeBackRequest();
    void queueRemoteSync(getSessionDataFromMap(stateMap)).finally(() => {
      hasLeftGroup.value = false;
    });
  });

  const audioShareChoice = signal<SharedAudioShareChoice | null>(null);
  const isListeningAlong = signal(false);
  const listeningOnOwn = signal(false);
  const isListeningOnOwn = computed(
    () => isListeningAlong.value && listeningOnOwn.value
  );
  // The chapter whose offer was turned down, as `${bookId}:${chapter}`, so a
  // host who keeps playing the same chapter doesn't keep asking.
  const declinedAudioOffer = signal<string | null>(null);
  const audioChapterKey = (playback: SharedAudioPlayback) =>
    `${playback.bookId}:${playback.chapterNumber}`;

  // The host stopping ends the audio session: whatever they play next is a
  // new offer that everyone answers again, whether they joined this one or
  // turned it down.
  const stopResettingListenAlong = effect(() => {
    if (sharedAudio.value !== null) return;
    untracked(() => {
      isListeningAlong.value = false;
      listeningOnOwn.value = false;
      declinedAudioOffer.value = null;
    });
  });

  const stopPublishingListenAlong = effect(() => {
    const listening = isListeningAlong.value;
    untracked(() => {
      if (audioListenersMap.get(localConnectionId) === (listening || undefined))
        return;
      try {
        document.transact(() => {
          if (listening) audioListenersMap.set(localConnectionId, true);
          else audioListenersMap.delete(localConnectionId);
        });
      } catch {
        // The document can already be gone; the entry is dropped on dispose.
      }
    });
  });

  const leadsSharedAudio = computed(
    () => sharedAudio.value?.fromConnectionId === localConnectionId
  );

  const audioListeners = computed(() => {
    const ids = audioListenerIds.value;
    return connectedUsers.value.filter(
      (user) => !user.isSelf && ids.has(user.connectionId)
    );
  });

  // Offered whether it's playing yet or not: a host may set the chapter up
  // paused and wait for people to join before pressing play.
  // Stored audio whose writer has left: a host who reloaded never sent the
  // stop, and comes back as a new connection that didn't write it. Only
  // judged once our own presence is live, or every command would look
  // abandoned to someone who has just joined.
  const sharedAudioAbandoned = computed(() => {
    const playback = sharedAudio.value;
    const writer = playback?.fromConnectionId;
    if (!writer || writer === localConnectionId) return false;
    const users = connectedUsers.value;
    if (!isSynced.value || !users.some((user) => user.isSelf)) return false;
    return !users.some((user) => user.connectionId === writer);
  });

  // A host or co-host clears an abandoned command, after a grace period so a
  // writer who only dropped for a moment isn't cut off. Nobody else could:
  // only its writer may clear a command it wrote.
  let abandonedAudioTimer: ReturnType<typeof setTimeout> | null = null;
  let abandonedAudioTimerFor: string | null = null;
  const stopClearingAbandonedAudio = effect(() => {
    const abandonedId =
      sharedAudioAbandoned.value &&
      isSessionHost(options.value, localSessionId.value)
        ? (sharedAudio.value?.id ?? null)
        : null;
    // People coming and going don't restart the wait for the same command.
    if (abandonedId !== null && abandonedId === abandonedAudioTimerFor) return;
    if (abandonedAudioTimer !== null) {
      clearTimeout(abandonedAudioTimer);
      abandonedAudioTimer = null;
    }
    abandonedAudioTimerFor = abandonedId;
    if (abandonedId === null) return;
    abandonedAudioTimer = setTimeout(() => {
      abandonedAudioTimer = null;
      abandonedAudioTimerFor = null;
      if (
        !sharedAudioAbandoned.peek() ||
        sharedAudio.peek()?.id !== abandonedId
      ) {
        return;
      }
      try {
        document.transact(() => {
          audioPlaybackMap.delete(AUDIO_PLAYBACK_KEY);
        });
        sharedAudio.value = null;
      } catch {
        // The document can already be gone.
      }
    }, ABANDONED_AUDIO_GRACE_MS);
  });

  const audioOffer = computed(() => {
    const playback = sharedAudio.value;
    if (
      !playback ||
      sharedAudioAbandoned.value ||
      playback.fromConnectionId === localConnectionId ||
      isListeningAlong.value ||
      declinedAudioOffer.value === audioChapterKey(playback) ||
      readingState.bookId.value !== playback.bookId ||
      readingState.chapterNumber.value !== playback.chapterNumber
    ) {
      return null;
    }
    return playback;
  });

  const dismissAudioOffer = () => {
    const playback = sharedAudio.peek();
    if (playback) declinedAudioOffer.value = audioChapterKey(playback);
  };

  const isHost = (user: ConnectedSessionUser | null): boolean => {
    if (!user) return false;
    const hostUserId = options.value.hostUserId;
    if (!hostUserId) {
      return false;
    }
    return user.userId === hostUserId || user.connectionId === hostUserId;
  };

  return {
    id,
    document,
    options,
    updateOptions,
    readingState,
    allUsers,
    connectedUsers,
    currentUser,
    participantPositions,
    questionAnswers,
    setQuestionAnswer,
    groupPosition,
    isAwayFromGroup,
    participantsAwayFromGroup,
    rejoinGroup,
    comeBackRequests,
    comeBackCooldownRemainingMs,
    incomingComeBackRequest,
    askToComeBack,
    dismissComeBackRequest,
    isSynced,
    removeSharedDecoration,
    decorationOwner: (decorationId) =>
      decorationOwners.get(decorationId) ?? null,
    dispose,
    isHost,
    localSessionId,
    userCanNavigate,
    userCanDecorate,
    follow: followState,
    followAnchor,
    followScroll,
    canFollowUser,
    followUser,
    stopFollowing,
    resumeFollowing,
    goToParticipant,
    completeFollowScroll,
    noteFollowScroll,
    setFollowScrollGesture,
    sharedAudio,
    publishAudioPlayback,
    audioShareChoice,
    setAudioShareChoice: (choice) => {
      audioShareChoice.value = choice;
    },
    isListeningAlong,
    listenAlong: () => {
      declinedAudioOffer.value = null;
      listeningOnOwn.value = false;
      isListeningAlong.value = true;
    },
    stopListeningAlong: () => {
      isListeningAlong.value = false;
      listeningOnOwn.value = false;
      dismissAudioOffer();
    },
    isListeningOnOwn,
    listenOnOwn: () => {
      if (isListeningAlong.peek()) listeningOnOwn.value = true;
    },
    rejoinGroupAudio: () => {
      listeningOnOwn.value = false;
    },
    audioOffer,
    dismissAudioOffer,
    leadsSharedAudio,
    audioListeners,
    serverNow: () => serverClock?.now() ?? null,
    getDecorationOwner: (decorationId: string) =>
      decorationOwners.get(decorationId),
  };
}

export interface SessionsManager {
  /**
   * Creates a session.
   *
   * @param startPosition Where the session should open. Defaults to the
   * reading state's own default position (the first book of the default
   * translation) when omitted.
   */
  createSession: (
    startPosition?: SessionStartPosition
  ) => Promise<BibleReadingSession>;
  /**
   * Joins an existing session.
   *
   * @param startPosition Where the session should open if nobody has
   * published a position into it yet. Ignored once the session has one, so a
   * late joiner follows the group rather than pulling it back.
   */
  joinSession: (
    id: string,
    startPosition?: SessionStartPosition
  ) => Promise<BibleReadingSession>;
}

export function createSessionsManager(
  os: CasualOSManager,
  dataManager: BibleDataManager,
  loginManager: LoginManager,
  highlightsManager: HighlightsManager,
  i18nManager: I18nManager,
  discoverManager: DiscoverManager,
  readingExtensionManager?: BibleReadingExtensionManager,
  getAnnotationsManager?: () => AnnotationsManager | undefined,
  settingsManager?: SettingsManager
): SessionsManager {
  // One for every session this reader is in: it samples only while a
  // session is open (see `createBibleReadingSession`).
  const serverClock = createServerClock(() => os.sampleServerTime());

  const createSession = async (startPosition?: SessionStartPosition) => {
    const id = createSessionId();
    // Claim host at create time so the settings UI knows which connected
    // user is allowed to change session-wide toggles.
    const hostUserId = loginManager.userId.value ?? os.connectionId;
    return await createBibleReadingSession(
      os,
      dataManager,
      loginManager,
      highlightsManager,
      i18nManager,
      discoverManager,
      readingExtensionManager,
      id,
      // New sessions start with only the host able to navigate, so a
      // participant can't move the whole group until the host allows it.
      {
        ...DEFAULT_SESSION_OPTIONS,
        hostUserId,
        allowedNavigators: [hostUserId],
      },
      startPosition,
      getAnnotationsManager,
      settingsManager,
      serverClock
    );
  };

  const joinSession = async (
    id: string,
    startPosition?: SessionStartPosition
  ) => {
    return await createBibleReadingSession(
      os,
      dataManager,
      loginManager,
      highlightsManager,
      i18nManager,
      discoverManager,
      readingExtensionManager,
      id,
      undefined,
      startPosition,
      getAnnotationsManager,
      settingsManager,
      serverClock
    );
  };

  return {
    createSession,
    joinSession,
  };
}
