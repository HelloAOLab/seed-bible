import { EmptyState } from "../EmptyState/EmptyState";
import "./ChatView.css";
import { effect, useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import {
  chatHasAI,
  chatHasOtherPeople,
  type ChatParticipant,
  type ChatMessage,
  type ChatSession,
  type ParsedChatTextMessage,
  type TranslationSuggestion,
} from "../../managers/ChatsManager";
import {
  hasCurrentAiLimitsAcknowledgment,
  readAiLimitsAcknowledgment,
  saveAiLimitsAcknowledgment,
} from "../../managers/AiLimitsAcknowledgment";
import {
  readableTranslationRequest,
  switchReaderToTranslation,
} from "../../managers/translationSearch";
import {
  getUserAnimalVisual,
  type ConnectionSessionUserVisual,
} from "../../managers/SessionsManager";
import { visualAnonymousLabel } from "../../managers/Utils";
import { Avatar } from "../Avatar/Avatar";
import { ParticipantName } from "../FriendsPane/ParticipantFriendButton";
import {
  openPersonProfile,
  type PersonProfileDeps,
} from "../FriendsPane/PersonCard";
import { formatRelativeTime, translateTitle } from "../../app/utils";
import { AskIcon, MaterialIcon } from "../icons";
import { VerseReferenceLink } from "../../app/verseReferenceLink";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { VerseRef } from "../../managers/BibleDataManager";
import { useEffect, useRef, useState } from "preact/hooks";
import { Fragment, type ComponentChildren } from "preact";
import { withSlot } from "../../i18n/withSlot";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";

interface ChatViewProps {
  chat: ChatSession;
  state: SeedBibleState;
}

/** A run of consecutive messages that share the same author(s). */
interface ChatMessageGroup {
  type: "messages";
  /** A stable key identifying the author(s) of every message in the group. */
  key: string;
  /** The messages in the group, in chronological order. */
  messages: ParsedChatTextMessage[];
}

/** A run of consecutive participant join events collapsed into one notification. */
interface ChatJoinGroup {
  type: "join";
  /** A stable key for the group. */
  key: string;
  /** The participants that joined, in chronological order. */
  participants: ChatParticipant[];
  /** The time of the most recent join in the group. */
  timeMs: number;
}

type ToolCallChatMessage = Extract<ChatMessage, { type: "tool_call" }>;

/** A run of consecutive tool-call messages from the same author(s) collapsed into one notification. */
interface ChatToolCallGroup {
  type: "tool";
  /** A stable key for the group, set once at creation. */
  key: string;
  /** A key identifying the author(s) of every message in the group, used to detect contiguous runs. */
  authorKey: string;
  /** The first tool-call message in the run, used to resolve the author. */
  message: ToolCallChatMessage;
  /** The time of the most recent tool call in the group. */
  timeMs: number;
  /** The name of each tool called in the run, in the order they were called. */
  tools: string[];
}

type ChatTimelineGroup = ChatMessageGroup | ChatJoinGroup | ChatToolCallGroup;

interface JoinEvent {
  participant: ChatParticipant;
  timeMs: number;
}

/** Compose field grows with content, then scrolls past this many lines. */
const COMPOSE_INPUT_MAX_LINES = 8;

/**
 * Combines an incoming Ask AI verse prefill with whatever is already in the
 * compose field. The verse quote is appended after the user's typed text so a
 * second Ask AI cannot wipe an unsent draft.
 */
function mergeComposerDraft(existing: string, incoming: string): string {
  if (!existing.trim()) {
    return incoming;
  }
  const prefix = existing.replace(/\n+$/, "") + "\n\n";
  return `${prefix}${incoming}`;
}

/**
 * Sizes the compose textarea to its content, capped at
 * {@link COMPOSE_INPUT_MAX_LINES} lines (overflow then scrolls).
 */
function resizeComposeInput(el: HTMLTextAreaElement) {
  if (!el.value) {
    el.style.height = "";
    return;
  }
  el.style.height = "auto";
  const style = getComputedStyle(el);
  const lineHeight = parseFloat(style.lineHeight);
  const paddingTop = parseFloat(style.paddingTop) || 0;
  const paddingBottom = parseFloat(style.paddingBottom) || 0;
  const borderTop = parseFloat(style.borderTopWidth) || 0;
  const borderBottom = parseFloat(style.borderBottomWidth) || 0;
  // Fall back to font-size * typical line-height if line-height is "normal".
  const resolvedLineHeight =
    Number.isFinite(lineHeight) && lineHeight > 0
      ? lineHeight
      : (parseFloat(style.fontSize) || 14) * 1.2;
  const maxHeight =
    resolvedLineHeight * COMPOSE_INPUT_MAX_LINES +
    paddingTop +
    paddingBottom +
    borderTop +
    borderBottom;
  el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
}

/**
 * Derives the join events that should be shown in the message log. Only
 * participants other than the current user (humans and AI) with a known join
 * time are included, and only joins that happened after the conversation started
 * (i.e. after the first message) — the initial wave of joins before any message
 * is treated as setup noise and skipped.
 */
function getJoinEvents(
  messages: ParsedChatTextMessage[],
  participants: ChatParticipant[]
): JoinEvent[] {
  const firstMessage = messages[0];
  if (!firstMessage) {
    return [];
  }
  const firstTime = firstMessage.timeMs;
  return participants
    .filter((p) => !p.isSelf && p.joinTimeMs > 0 && p.joinTimeMs > firstTime)
    .map((participant) => ({ participant, timeMs: participant.joinTimeMs }));
}

const ENTRY_KIND_PRIORITY = {
  message: 0,
  tool: 1,
  join: 2,
} as const;

type TimelineEntry =
  | { kind: "message"; timeMs: number; message: ParsedChatTextMessage }
  | { kind: "tool"; timeMs: number; message: ToolCallChatMessage }
  | { kind: "join"; timeMs: number; participant: ChatParticipant };

/**
 * Interleaves messages, tool-call events, and participant join events into a
 * single time-ordered list of render groups. Consecutive messages from the
 * same author(s) are grouped together, consecutive tool calls from the same
 * author(s) collapse into one notification, and consecutive join events
 * collapse into a single notification. A change in entry kind or author
 * breaks the current group.
 */
function buildTimeline(
  messages: ParsedChatTextMessage[],
  toolCallMessages: ToolCallChatMessage[],
  participants: ChatParticipant[]
): ChatTimelineGroup[] {
  if (messages.length === 0 && toolCallMessages.length === 0) {
    return [];
  }

  const entries: TimelineEntry[] = [
    ...messages.map(
      (message): TimelineEntry => ({
        kind: "message",
        timeMs: message.timeMs,
        message,
      })
    ),
    ...toolCallMessages.map(
      (message): TimelineEntry => ({
        kind: "tool",
        timeMs: message.timeMs,
        message,
      })
    ),
    ...getJoinEvents(messages, participants).map(
      (event): TimelineEntry => ({
        kind: "join",
        timeMs: event.timeMs,
        participant: event.participant,
      })
    ),
  ];

  // Stable sort by time; at equal times, messages come before tool calls,
  // which come before joins.
  entries.sort(
    (a, b) =>
      a.timeMs - b.timeMs ||
      ENTRY_KIND_PRIORITY[a.kind] - ENTRY_KIND_PRIORITY[b.kind]
  );
  const groups: ChatTimelineGroup[] = [];
  for (const entry of entries) {
    const lastGroup = groups[groups.length - 1];
    if (entry.kind === "message") {
      const key = entry.message.authors.join(" ");
      if (lastGroup?.type === "messages" && lastGroup.key === key) {
        lastGroup.messages.push(entry.message);
      } else {
        groups.push({ type: "messages", key, messages: [entry.message] });
      }
    } else if (entry.kind === "tool") {
      const authorKey = entry.message.authors.join(" ");
      if (lastGroup?.type === "tool" && lastGroup.authorKey === authorKey) {
        lastGroup.timeMs = entry.timeMs;
        lastGroup.tools.push(entry.message.name);
      } else {
        groups.push({
          type: "tool",
          key: `tool-${entry.message.id}`,
          authorKey,
          message: entry.message,
          timeMs: entry.timeMs,
          tools: [entry.message.name],
        });
      }
    } else if (lastGroup?.type === "join") {
      lastGroup.participants.push(entry.participant);
      lastGroup.timeMs = entry.timeMs;
    } else {
      groups.push({
        type: "join",
        key: `join-${entry.participant.id}-${entry.timeMs}`,
        participants: [entry.participant],
        timeMs: entry.timeMs,
      });
    }
  }
  return groups;
}

/**
 * Builds the label for a join notification, e.g. "Alice joined", "Alice and Bob
 * joined", or "Alice and 2 others joined".
 */
function getJoinLabel(
  participants: ChatParticipant[],
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const names = participants.map((p) => getParticipantDisplayLabel(p, t));

  if (names.length === 1) {
    return t("chat-x-joined", {
      defaultValue: "{{name}} joined",
      name: names[0],
    });
  }

  if (names.length === 2) {
    return t("chat-x-and-x-joined", {
      defaultValue: "{{first}} and {{second}} joined",
      first: names[0],
      second: names[1],
    });
  }

  return t("chat-x-and-count-joined", {
    defaultValue: "{{name}} and {{count}} others joined",
    name: names[0],
    count: names.length - 1,
  });
}

function MessageBody({
  message,
  onVerseReferenceClick,
}: {
  message: ParsedChatTextMessage;
  onVerseReferenceClick?: (ref: VerseRef) => void;
}) {
  const { t } = useI18n();
  return message.parts.map((part, index) => {
    if (typeof part === "string") {
      return part;
    }
    if (part.type === "verse_reference") {
      return (
        <VerseReferenceLink
          key={index}
          reference={part.ref}
          onClick={(e) => {
            e.preventDefault();
            onVerseReferenceClick?.(part.ref);
          }}
        >
          {part.text}
        </VerseReferenceLink>
      );
    }
    const isSelf = part.participant?.isSelf ?? false;
    const label = part.participant
      ? `@${getParticipantMentionLabel(part.participant, t)}`
      : part.text;
    return (
      <span
        key={index}
        className={`sb-chat-mention${isSelf ? " sb-chat-mention-self" : ""}`}
      >
        {label}
      </span>
    );
  });
}

function getAuthorLabel(
  chat: ChatSession,
  message: ChatMessage,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const authors = chat
    .getMessageAuthors(message)
    .map((author) => getParticipantDisplayLabel(author, t));

  if (authors.length === 0) {
    return t("anonymous", { defaultValue: "Anonymous" });
  }

  return authors.join(", ");
}

/**
 * The account whose profile a participant's name and picture open, or null
 * when there's none: they're signed out, or an AI. An AI participant's
 * `userId` is whoever added it to the chat, not the AI's own account.
 */
export function getProfileUserId(participant: ChatParticipant): string | null {
  return participant.isAI ? null : participant.userId;
}

/**
 * Widest window (CSS px) where the chat panel sits in the middle of the
 * screen, rather than off to the side. Matches the `max-width: 1400px` rule
 * in FloatingReaderPanels.css, which a test checks.
 */
export const CHAT_PANEL_CENTERED_MAX_WIDTH = 1400;

/**
 * What a profile card opened from chat works with. On a phone the chat covers
 * the whole screen, and in a window up to a laptop's width it covers the
 * middle of it, full-screen pages included, so there it closes for someone's
 * full profile to be seen. Wider, it stays open beside the page.
 */
export function getProfileDeps(state: SeedBibleState): PersonProfileDeps {
  const deps: PersonProfileDeps = state;
  const { login, friends, modals, navigation, app, openFriendProfile } = deps;
  return {
    login,
    friends,
    modals,
    navigation,
    app,
    openFriendProfile:
      openFriendProfile &&
      ((userId) => {
        if (
          state.app.isMobile.peek() ||
          state.app.viewportWidth.peek() <= CHAT_PANEL_CENTERED_MAX_WIDTH
        ) {
          state.sidebar.closeChatPanel();
        }
        openFriendProfile(userId);
      }),
  };
}

/** Who wrote a message group, each name opening that person's profile. */
function MessageAuthors({
  chat,
  message,
  state,
}: {
  chat: ChatSession;
  message: ChatMessage;
  state: SeedBibleState;
}) {
  const { t } = useI18n();
  const authors = chat.getMessageAuthors(message);

  if (authors.length === 0) {
    return <>{getAuthorLabel(chat, message, t)}</>;
  }

  return (
    <>
      {authors.map((author, index) => (
        <Fragment key={author.id}>
          {index > 0 && ", "}
          <ParticipantName
            state={getProfileDeps(state)}
            userId={getProfileUserId(author)}
            displayName={getParticipantDisplayLabel(author, t)}
            isSelf={author.isSelf}
          />
        </Fragment>
      ))}
    </>
  );
}

/**
 * The picture beside a message group, opening its author's profile. With
 * several authors, that's the one whose picture it is.
 */
function MessageAvatar({
  chat,
  message,
  state,
}: {
  chat: ChatSession;
  message: ChatMessage;
  state: SeedBibleState;
}) {
  const { t } = useI18n();
  const avatar = getMessageAvatar(chat, message, t);
  const author = chat.getMessageAuthors(message)[0];
  const userId = author ? getProfileUserId(author) : null;
  const picture = (
    <Avatar
      imageUrl={avatar.imageUrl}
      visual={avatar.visual}
      title={avatar.label}
      isSelf={avatar.isSelf}
      genericFallback={avatar.genericFallback}
    />
  );

  if (!userId) {
    return picture;
  }

  // The name above the messages already opens this profile for the keyboard
  // and screen readers, so this stays out of their way rather than being a
  // second stop on every message group.
  return (
    <button
      type="button"
      className="sb-chat-view-message-avatar-button"
      tabIndex={-1}
      aria-hidden="true"
      // Keeps a press from moving focus onto something hidden from screen
      // readers.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => openPersonProfile(getProfileDeps(state), userId)}
    >
      {picture}
    </button>
  );
}

/**
 * Builds the label for a tool-use notification, e.g. "Alice used
 * `get_cultural_context`" or "Alice used 3 tools".
 */
function getToolUseLabel(
  name: string,
  tools: string[],
  t: (key: string, options?: Record<string, unknown>) => string
): ComponentChildren {
  if (tools.length === 1) {
    return withSlot(
      (tool) =>
        t("chat-tool-used-named", {
          defaultValue: "{{name}} used {{tool}}",
          name,
          tool,
        }),
      <code className="sb-chat-view-tool-name">{tools[0]}</code>
    );
  }

  return t("chat-tool-used", {
    defaultValue: "{{name}} used {{count}} tools",
    name,
    count: tools.length,
  });
}

function RelativeDateTime({ timeMs }: { timeMs: number }) {
  const { language } = useI18n();
  const refreshTick = useSignal(0);

  useEffect(() => {
    const timerId = setInterval(() => {
      refreshTick.value += 1;
    }, 15_000);

    return () => {
      clearInterval(timerId);
    };
  }, []);

  void refreshTick.value;

  return (
    <span className="relative-date-time">
      {formatRelativeTime(timeMs, language)}
    </span>
  );
}

export function getMessageAvatar(
  chat: ChatSession,
  message: ChatMessage,
  t: (key: string, options?: Record<string, unknown>) => string
): {
  imageUrl: string | null;
  label: string;
  visual: ConnectionSessionUserVisual;
  isSelf: boolean;
  genericFallback: boolean;
} {
  const authors = chat.getMessageAuthors(message);
  const primaryAuthor = authors[0] ?? null;
  const otherPeoplePresent = chatHasOtherPeople(chat);

  if (!primaryAuthor) {
    const anonymous = t("anonymous", { defaultValue: "Anonymous" });
    return {
      imageUrl: null,
      label: anonymous,
      visual: getUserAnimalVisual(message.id),
      isSelf: false,
      genericFallback: false,
    };
  }

  return getParticipantAvatar(primaryAuthor, t, { otherPeoplePresent });
}

export function getParticipantAvatar(
  participant: ChatParticipant,
  t: (key: string, options?: Record<string, unknown>) => string,
  options?: { otherPeoplePresent?: boolean }
): {
  imageUrl: string | null;
  label: string;
  visual: ConnectionSessionUserVisual;
  isSelf: boolean;
  genericFallback: boolean;
} {
  const label = getParticipantDisplayLabel(participant, t);
  const imageUrl = participant.isAI
    ? (participant.iconUrl ?? null)
    : typeof participant.profile?.pictureUrl === "string"
      ? participant.profile.pictureUrl
      : null;

  return {
    imageUrl,
    label,
    visual: getParticipantVisual(participant),
    isSelf: participant.isSelf,
    genericFallback:
      participant.isSelf && !participant.isAI && !options?.otherPeoplePresent,
  };
}

function getParticipantVisual(
  participant: ChatParticipant
): ConnectionSessionUserVisual {
  return participant.isAI
    ? getUserAnimalVisual(participant.providerId)
    : participant.visual;
}

export function getParticipantDisplayLabel(
  participant: ChatParticipant,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const name = participant.name ? translateTitle(t, participant.name) : null;

  if (participant.isSelf) {
    return t("you", { defaultValue: "You" });
  }

  if (name) {
    return name;
  }

  return visualAnonymousLabel(getParticipantVisual(participant), t);
}

export function getParticipantMentionLabel(
  participant: ChatParticipant,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const name = participant.name ? translateTitle(t, participant.name) : null;
  return name?.trim() || participant.id.slice(0, 6);
}

function matchesMentionQuery(
  participant: ChatParticipant,
  query: string,
  t: (key: string, options?: Record<string, unknown>) => string
): boolean {
  if (!query) {
    return true;
  }
  const displayLabel = getParticipantDisplayLabel(participant, t).toLowerCase();
  const mentionLabel = getParticipantMentionLabel(participant, t).toLowerCase();
  return (
    displayLabel.includes(query) ||
    mentionLabel.includes(query) ||
    participant.id.toLowerCase().includes(query)
  );
}

function getTypingIndicatorLabel(
  participants: ChatParticipant[],
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const names = participants
    .map((participant) => getParticipantDisplayLabel(participant, t))
    .filter((name) => name.trim().length > 0);

  if (names.length === 0) {
    return t("someone-is-typing", { defaultValue: "Someone is typing..." });
  }

  if (names.length === 2) {
    return t("x-and-x-are-typing", {
      defaultValue: "{{first}} and {{second}} are typing...",
      first: names[0],
      second: names[1],
    });
  } else if (names.length === 1) {
    return t("x-is-typing", {
      defaultValue: "{{name}} is typing...",
      name: names[0],
    });
  }

  const remainingCount = names.length - 1;
  return t("x-is-typing-and-more", {
    defaultValue: "{{name}} and {{count}} others are typing...",
    name: names[0],
    count: remainingCount,
  });
}

function getMentionContext(
  text: string,
  cursorPosition: number
): { startIndex: number; query: string } | null {
  const beforeCursor = text.slice(0, cursorPosition);
  const atIndex = beforeCursor.lastIndexOf("@");
  if (atIndex < 0) {
    return null;
  }

  if (atIndex > 0 && /[\w]/.test(beforeCursor[atIndex - 1]!)) {
    return null;
  }

  const query = beforeCursor.slice(atIndex + 1);
  if (/[\s@.,!?;:)}\]]/.test(query)) {
    return null;
  }

  return {
    startIndex: atIndex,
    query,
  };
}

function replaceMentionText(
  text: string,
  startIndex: number,
  endIndex: number,
  mentionText: string
): string {
  return `${text.slice(0, startIndex)}${mentionText}${text.slice(endIndex)}`;
}

function getPresenceLabel(
  others: ChatParticipant[],
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const names = others.map((p) => getParticipantDisplayLabel(p, t));
  if (names.length === 1) {
    return t("presence-one-is-here", {
      defaultValue: "{{name}} is here",
      name: names[0],
    });
  }
  return t("presence-many-are-here", {
    defaultValue: "{{count}} people are here",
    count: others.length,
  });
}

function PresencePrompt({ others }: { others: ChatParticipant[] }) {
  if (others.length === 0) return null;

  const { t } = useI18n();
  const avatarsToShow = others.slice(0, 5);
  const overflowCount = others.length - avatarsToShow.length;
  const totalVisible = avatarsToShow.length + (overflowCount > 0 ? 1 : 0);

  return (
    <div className="sb-chat-view-presence">
      <div
        className={`sb-chat-view-presence-avatars${overflowCount > 0 ? " overflow" : ""}`}
        data-count={totalVisible}
      >
        {avatarsToShow.map((participant) => {
          const av = getParticipantAvatar(participant, t, {
            otherPeoplePresent: true,
          });
          return (
            <Avatar
              key={participant.id}
              imageUrl={av.imageUrl}
              visual={av.visual}
              title={av.label}
              isSelf={av.isSelf}
              genericFallback={av.genericFallback}
            />
          );
        })}
        {overflowCount > 0 && (
          <span className="sb-chat-view-presence-overflow">
            +{overflowCount}
          </span>
        )}
      </div>
      <p className="sb-chat-view-presence-label">
        {getPresenceLabel(others, t)}
      </p>
    </div>
  );
}

const AI_LIMITS_TITLE_ID = "sb-ai-limits-title";
const AI_LIMITS_CONFIRM_ID = "sb-ai-limits-confirm";

function AiLimitsNotice({ onAcknowledge }: { onAcknowledge: () => void }) {
  const { t } = useI18n();
  return (
    <section className="sb-chat-ai-limits" aria-labelledby={AI_LIMITS_TITLE_ID}>
      <h2 id={AI_LIMITS_TITLE_ID} className="sb-chat-ai-limits-title">
        {t("ai-limits-title", { defaultValue: "Before you chat with AI" })}
      </h2>
      <p className="sb-chat-ai-limits-intro">
        {t("ai-limits-intro", {
          defaultValue:
            "AI can be a helpful starting point, but keep its limits in mind:",
        })}
      </p>
      <ul className="sb-chat-ai-limits-list">
        <li>
          {t("ai-limits-mistakes", {
            defaultValue:
              "It makes mistakes, and can sound confident when it's wrong.",
          })}
        </li>
        <li>
          {t("ai-limits-agreeable", {
            defaultValue:
              "It tends to tell you what you want to hear, and leans toward popular answers.",
          })}
        </li>
        <li>
          {t("ai-limits-scripture", {
            defaultValue:
              "It isn't a reliable source. Check what it says against Scripture.",
          })}
        </li>
        <li>
          {t("ai-limits-study", {
            defaultValue:
              "Study the Bible for yourself, and don't let AI do your thinking for you.",
          })}
        </li>
      </ul>
      <Button
        id={AI_LIMITS_CONFIRM_ID}
        variant="primary"
        className="sb-chat-ai-limits-confirm"
        onClick={onAcknowledge}
      >
        {t("ai-limits-confirm", {
          defaultValue:
            "I understand that AI can make mistakes and isn't a substitute for studying the Bible myself.",
        })}
      </Button>
    </section>
  );
}

interface ToolUseEventProps {
  group: ChatToolCallGroup;
  avatar: ReturnType<typeof getMessageAvatar>;
  toolUseLabel: ComponentChildren;
}

function ToolUseEvent({ group, avatar, toolUseLabel }: ToolUseEventProps) {
  const shouldShowList = group.tools.length > 1;
  const isShowingTools = useSignal<boolean>(false);

  return (
    <div className="sb-chat-view-event">
      <div className="sb-chat-view-event-avatar-shell">
        <Avatar
          imageUrl={avatar.imageUrl}
          visual={avatar.visual}
          title={avatar.label}
          isSelf={avatar.isSelf}
          genericFallback={avatar.genericFallback}
        />
      </div>
      {shouldShowList ? (
        <button
          type="button"
          aria-expanded={isShowingTools.value}
          className="sb-chat-view-event-button"
          onClick={() => {
            isShowingTools.value = !isShowingTools.value;
          }}
        >
          {toolUseLabel}
          <MaterialIcon aria-hidden="true">
            {isShowingTools.value ? "keyboard_arrow_up" : "keyboard_arrow_down"}
          </MaterialIcon>
        </button>
      ) : (
        <span className="sb-chat-view-event-text">{toolUseLabel}</span>
      )}
      <RelativeDateTime timeMs={group.timeMs} />
      {shouldShowList && isShowingTools.value && (
        <ol className="sb-chat-view-tool-list">
          {group.tools.map((tool, index) => (
            <li key={index}>
              <code className="sb-chat-view-tool-name">
                <span>{tool}</span>
              </code>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function ChatView(props: ChatViewProps) {
  const { chat, state } = props;
  const { t } = useI18n();
  const messages = chat.parsedMessages.value;
  const toolCallMessages = chat.messages.value.filter(
    (m): m is ToolCallChatMessage => m.type === "tool_call"
  );
  const timelineGroups = buildTimeline(
    messages,
    toolCallMessages,
    chat.totalParticipants.value
  );
  const suggestion = chat.translationSuggestion.value;
  const suggestionPending = useSignal(false);
  const suggestionError = useSignal<string | null>(null);
  const localDraft = useSignal("");
  // Prefer the session draft so typed text survives ChatView unmounting when
  // the user clicks a verse (that closes the floating panel).
  const draft = chat.unsentDraft ?? localDraft;
  // A question from Discover's Ask AI, waiting for the AI-limits notice to be
  // accepted. Kept apart from the draft it's shown with, so only the question
  // is sent.
  const heldQuestion = useSignal<string | null>(null);
  const draftText =
    heldQuestion.value === null
      ? draft.value
      : mergeComposerDraft(draft.value, heldQuestion.value);
  const cursorPosition = useSignal(0);
  const isSubmitting = useSignal(false);
  const submitError = useSignal<string | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const isFirstRenderRef = useRef(true);
  const wasAtBottomRef = useRef(true);
  // Mobile-only: while the field is blurred and empty, blink a fake caret
  // as a "you can type here" hint. Hidden the moment the field is focused
  // or has text, and reappears on blur if the field is empty again.
  const isInputFocused = useSignal(false);
  const acknowledgedAiLimitsNow = useSignal(false);
  const login = state.login;
  const needsAiLimitsAcknowledgment =
    chatHasAI(chat) &&
    !acknowledgedAiLimitsNow.value &&
    !hasCurrentAiLimitsAcknowledgment(
      login ? readAiLimitsAcknowledgment(login) : null
    );
  const showMobileInputHint =
    state.app.isMobile.value &&
    !isInputFocused.value &&
    draft.value.length === 0 &&
    !needsAiLimitsAcknowledgment;

  const activeParticipants = chat.participants.value.filter(
    (participant) => participant.isActive
  );
  const inactiveParticipants = chat.participants.value.filter(
    (participant) => !participant.isActive
  );
  const typingParticipants = chat.typingParticipants.value.filter(
    (p) => !p.isSelf
  );

  const mentionContext = getMentionContext(draft.value, cursorPosition.value);
  const mentionQuery = mentionContext?.query.toLowerCase() ?? "";
  const showEveryoneSuggestion =
    mentionContext !== null && "everyone".startsWith(mentionQuery);
  const activeSuggestions = mentionContext
    ? activeParticipants.filter((p) => matchesMentionQuery(p, mentionQuery, t))
    : [];
  const inactiveSuggestions = mentionContext
    ? inactiveParticipants.filter((p) =>
        matchesMentionQuery(p, mentionQuery, t)
      )
    : [];
  const availableSuggestions = mentionContext
    ? chat.availableParticipants.value.filter((p) =>
        matchesMentionQuery(p, mentionQuery, t)
      )
    : [];
  const allMentionSuggestions = [
    ...activeSuggestions,
    ...inactiveSuggestions,
    ...availableSuggestions,
  ];
  const totalMentionCount =
    (showEveryoneSuggestion ? 1 : 0) + allMentionSuggestions.length;
  const isMentionPickerOpen =
    mentionContext !== null && !needsAiLimitsAcknowledgment;
  const mentionActiveIndex = useSignal(0);

  const suggestionKey = suggestion
    ? `${suggestion.id}\0${suggestion.unavailable ?? ""}`
    : "";

  useEffect(() => {
    suggestionError.value = null;
  }, [suggestionKey]);

  useEffect(() => {
    mentionActiveIndex.value = 0;
  }, [mentionQuery, totalMentionCount]);

  useEffect(() => {
    const container = messagesRef.current;
    if (!container) return;

    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      const lastReadId = chat.lastMessageRead.value;
      const lastReadIndex = lastReadId
        ? messages.findIndex((m) => m.id === lastReadId)
        : -1;
      const firstUnread = messages[lastReadIndex + 1] ?? null;
      if (firstUnread) {
        const el = container.querySelector(
          `[data-message-id="${firstUnread.id}"]`
        );
        if (el) {
          el.scrollIntoView({ block: "center" });
          wasAtBottomRef.current = false;
          return;
        }
      }
    }

    if (!chat.lastMessageRead.value) {
      container.scrollTop = container.scrollHeight;
    } else if (wasAtBottomRef.current) {
      // Scroll to the most recent message
      const lastMessageId = messages.at(-1)?.id;
      if (lastMessageId) {
        const el = container.querySelector(
          `[data-message-id="${lastMessageId}"]`
        );
        if (el) {
          el.scrollIntoView({ block: "nearest" });
          return;
        }
      }
      container.scrollTop = container.scrollHeight;
    }
  }, [messages.length, toolCallMessages.length]);

  useEffect(() => {
    // Don't autofocus on mobile — focusing opens the soft keyboard.
    // The blinking hint caret (`showMobileInputHint` above) stands in for
    // the real caret until the user taps in. Also wait until the AI-limits
    // acknowledgment is out of the way, then focus so they can type.
    if (state.app.isMobile.value || needsAiLimitsAcknowledgment) {
      return;
    }
    inputRef.current?.focus();
  }, [needsAiLimitsAcknowledgment]);

  // Verse-toolbar Ask AI (and similar) stash text on `chats.composerDraft`.
  // Merge it into the local draft once, then clear the signal so a later
  // chat switch doesn't replay the same prefill. The text is for the selected
  // chat, which this one may be about to give way to.
  useEffect(() => {
    const composerDraft = state.chats?.composerDraft;
    if (!composerDraft) {
      return;
    }
    return effect(() => {
      const value = composerDraft.value;
      const selectedChat = state.chats.selectedChat?.peek();
      if (!value || (selectedChat && selectedChat.id !== chat.id)) {
        return;
      }
      const merged = mergeComposerDraft(draft.value, value);
      draft.value = merged;
      composerDraft.value = "";
      window.queueMicrotask(() => {
        const input = inputRef.current;
        if (!input) {
          return;
        }
        const caret = merged.length;
        input.setSelectionRange(caret, caret);
        cursorPosition.value = caret;
        if (!state.app.isMobile.value) {
          input.focus();
        }
      });
    });
  }, []);

  useEffect(() => {
    return () => {
      chat.setTypingStatus(false);
    };
  }, []);

  // Grow the field after programmatic draft changes (Ask AI prefill) as well
  // as typing. Measuring in render is too early: the textarea still has the
  // previous value, so it would stay one line tall when verses are inserted.
  // An empty draft clears the inline height so the original one-line `rows={1}`
  // layout is unchanged.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    if (!draftText) {
      input.style.height = "";
      return;
    }
    resizeComposeInput(input);
  }, [draftText]);

  useEffect(() => {
    const container = messagesRef.current;
    if (!container || messages.length === 0) return;

    const lastMessageId = messages.at(-1)?.id ?? null;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const messageId = (entry.target as HTMLElement).dataset.messageId;
          if (!messageId) continue;
          if (messageId === lastMessageId) {
            wasAtBottomRef.current = entry.isIntersecting;
            if (entry.isIntersecting) {
              chat.markAsRead();
            }
          } else if (entry.isIntersecting) {
            chat.markAsRead(messageId);
          }
        }
      },
      { root: container, threshold: 0 }
    );

    container
      .querySelectorAll("[data-message-id]")
      .forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, [messages.length]);

  const insertMentionText = (mentionText: string) => {
    if (!mentionContext) {
      return;
    }
    draft.value = replaceMentionText(
      draft.value,
      mentionContext.startIndex,
      cursorPosition.value,
      mentionText
    );
    chat.setTypingStatus(draft.value.trim().length > 0);
    window.queueMicrotask(() => {
      const input = inputRef.current;
      if (!input) {
        return;
      }
      const nextCursor = mentionContext.startIndex + mentionText.length;
      input.focus();
      input.setSelectionRange(nextCursor, nextCursor);
      cursorPosition.value = nextCursor;
      resizeComposeInput(input);
    });
  };

  const selectMention = (participant: ChatParticipant) => {
    insertMentionText(`@${getParticipantMentionLabel(participant, t)} `);
  };

  const selectEveryoneMention = () => {
    insertMentionText("@everyone ");
  };

  const handleInputPositionUpdate = (event: Event) => {
    const target = event.currentTarget as HTMLTextAreaElement;
    cursorPosition.value = target.selectionStart ?? target.value.length;
  };

  const acknowledgeAiLimits = () => {
    if (acknowledgedAiLimitsNow.value) {
      return;
    }
    acknowledgedAiLimitsNow.value = true;
    if (login) {
      void saveAiLimitsAcknowledgment(login);
    }
  };

  /** Sends `text`, or shows why it couldn't be. Returns whether it was sent. */
  const sendText = async (text: string): Promise<boolean> => {
    isSubmitting.value = true;
    submitError.value = null;
    chat.setTypingStatus(false);

    try {
      await chat.sendMessage({
        type: "text",
        text,
      });
      return true;
    } catch (error) {
      submitError.value =
        error instanceof Error
          ? error.message
          : t("unable-to-send-message", {
              defaultValue: "Unable to send message.",
            });
      return false;
    } finally {
      isSubmitting.value = false;
    }
  };

  // Sends what Discover's Ask AI left on `chats.outgoingMessage`. Until the
  // AI-limits notice is out of the way the text waits in the message box,
  // where it stays unsent, as part of the draft, if the chat is closed without
  // accepting.
  const outgoingMessage = state.chats?.outgoingMessage?.value ?? null;
  const sendQuestion = async (text: string) => {
    if (!(await sendText(text))) {
      draft.value = mergeComposerDraft(draft.value, text);
    }
  };
  const returnHeldQuestionToDraft = () => {
    if (heldQuestion.peek() !== null) {
      draft.value = mergeComposerDraft(draft.peek(), heldQuestion.peek()!);
      heldQuestion.value = null;
    }
  };
  useEffect(() => {
    if (outgoingMessage?.chatId !== chat.id) {
      return;
    }
    state.chats.outgoingMessage.value = null;
    if (needsAiLimitsAcknowledgment) {
      returnHeldQuestionToDraft();
      heldQuestion.value = outgoingMessage.text;
      return;
    }
    // The button that sent it is gone once Discover's search box empties, so a
    // chat that was already open has to take the keyboard focus from it.
    if (!state.app.isMobile.value) {
      inputRef.current?.focus();
    }
    void sendQuestion(outgoingMessage.text);
  }, [outgoingMessage, chat.id]);

  useEffect(() => {
    const question = heldQuestion.peek();
    if (needsAiLimitsAcknowledgment || question === null) {
      return;
    }
    heldQuestion.value = null;
    void sendQuestion(question);
  }, [needsAiLimitsAcknowledgment]);

  useEffect(() => returnHeldQuestionToDraft, []);

  const handleSubmit = async (event: Event) => {
    event.preventDefault();
    const text = draft.value.trim();
    if (!text || isSubmitting.value || needsAiLimitsAcknowledgment) {
      return;
    }

    if (await sendText(text)) {
      draft.value = "";
      chat.setTypingStatus(false);
      // Defer until Preact has cleared the textarea DOM value, otherwise
      // resizeComposeInput measures the still-tall content and leaves the
      // empty field expanded.
      window.queueMicrotask(() => {
        const input = inputRef.current;
        if (input) {
          input.focus();
          resizeComposeInput(input);
        }
      });
    }
  };

  const handleComposeKeyDown = (event: KeyboardEvent) => {
    if (needsAiLimitsAcknowledgment) {
      return;
    }

    if (isMentionPickerOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        mentionActiveIndex.value =
          (mentionActiveIndex.value + 1) % totalMentionCount;
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        mentionActiveIndex.value =
          (mentionActiveIndex.value - 1 + totalMentionCount) %
          totalMentionCount;
        return;
      }

      if (event.key === "Enter") {
        // Don't steal Enter while an IME is confirming a candidate.
        if (event.isComposing || event.keyCode === 229) {
          return;
        }
        event.preventDefault();
        if (showEveryoneSuggestion && mentionActiveIndex.value === 0) {
          selectEveryoneMention();
        } else {
          const participantIndex =
            mentionActiveIndex.value - (showEveryoneSuggestion ? 1 : 0);
          const suggestion = allMentionSuggestions[participantIndex];
          if (suggestion) {
            selectMention(suggestion);
          }
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        cursorPosition.value = 0;
        return;
      }
    }

    // Desktop: Enter submits; Shift+Enter inserts a newline.
    // Mobile: Enter inserts a newline; submit is via the send button.
    // Skip while an IME is composing (CJK candidate confirmation, etc.).
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing &&
      event.keyCode !== 229 &&
      !state.app.isMobile.value
    ) {
      event.preventDefault();
      void handleSubmit(event);
    }
  };

  const recordSuggestionOutcome = (text: string) => {
    const self = chat.participants.value.find(
      (participant) => participant.isSelf
    );
    chat.appendMessage({ type: "text", text }, self ? [self.id] : []);
  };

  const dismissSuggestion = () => {
    if (suggestionPending.value) {
      return;
    }
    chat.translationSuggestion.value = null;
    suggestionError.value = null;
    recordSuggestionOutcome(
      t("chat-translation-suggestion-dismissed", {
        defaultValue: "User dismissed the suggestion",
      })
    );
  };

  const acceptSuggestion = async (current: TranslationSuggestion) => {
    if (suggestionPending.value) {
      return;
    }
    suggestionError.value = null;
    const readingState = state.app.selectedTab.value?.readingState;
    if (!readingState) {
      suggestionError.value = t("chat-switch-translation-failed", {
        defaultValue: "Couldn't switch translation.",
      });
      return;
    }
    suggestionPending.value = true;
    try {
      const switched = await switchReaderToTranslation({
        readingState,
        getTranslationBooks: (translationId) =>
          state.bibleData.getTranslationBooks(translationId),
        translationId: current.id,
      });
      if (!switched) {
        suggestionError.value = t("chat-switch-translation-failed", {
          defaultValue: "Couldn't switch translation.",
        });
        return;
      }
      chat.translationSuggestion.value = null;
      recordSuggestionOutcome(
        t("chat-translation-switched", {
          defaultValue: "User switched to {{shortName}}",
          shortName: current.shortName,
        })
      );
    } catch {
      suggestionError.value = t("chat-switch-translation-failed", {
        defaultValue: "Couldn't switch translation.",
      });
    } finally {
      suggestionPending.value = false;
    }
  };

  const canSubmit =
    draft.value.trim().length > 0 &&
    !isSubmitting.value &&
    !needsAiLimitsAcknowledgment;

  const othersPresent = activeParticipants.filter((p) => !p.isSelf);

  const requestedName = suggestion
    ? readableTranslationRequest(suggestion.unavailable ?? "")
    : null;
  const suggestionText = suggestion
    ? requestedName
      ? t("chat-translation-closest-match", {
          defaultValue:
            "{{requested}} isn't available. Closest match: {{match}}.",
          requested: requestedName,
          match: suggestion.shortName,
        })
      : t("chat-suggest-translation", {
          defaultValue: "Switch to {{label}}?",
          label: suggestion.label,
        })
    : "";

  return (
    <div className="sb-chat-view">
      {suggestion ? (
        <div
          className="sb-chat-view-translation-banner"
          role="region"
          aria-label={suggestionText}
        >
          <p className="sb-chat-view-translation-banner-text">
            {suggestionText}
          </p>
          {suggestionError.value ? (
            <p className="sb-chat-view-error" role="alert">
              {suggestionError.value}
            </p>
          ) : null}
          <div className="sb-chat-view-translation-banner-actions">
            <Button
              variant="primary"
              size="sm"
              shape="pill"
              className="sb-chat-view-translation-banner-switch"
              disabled={suggestionPending.value}
              onClick={() => {
                void acceptSuggestion(suggestion);
              }}
            >
              {t("chat-suggest-switch", { defaultValue: "Switch" })}
            </Button>
            <Button
              size="sm"
              shape="pill"
              className="sb-chat-view-translation-banner-dismiss"
              disabled={suggestionPending.value}
              onClick={() => {
                dismissSuggestion();
              }}
            >
              {t("chat-suggest-dismiss", { defaultValue: "Dismiss" })}
            </Button>
          </div>
        </div>
      ) : null}
      <div
        className={
          needsAiLimitsAcknowledgment && timelineGroups.length === 0
            ? "sb-chat-view-messages sb-chat-view-messages--ai-limits"
            : "sb-chat-view-messages"
        }
        ref={messagesRef}
        role="log"
        aria-live="polite"
      >
        {timelineGroups.length === 0 ? (
          needsAiLimitsAcknowledgment ? (
            <AiLimitsNotice onAcknowledge={acknowledgeAiLimits} />
          ) : (
            <EmptyState
              size="panel"
              icon={<AskIcon />}
              title={t("start-conversation", {
                defaultValue: "Start a conversation",
              })}
            >
              {othersPresent.length > 0 ? (
                <PresencePrompt others={othersPresent} />
              ) : null}
            </EmptyState>
          )
        ) : (
          timelineGroups.map((group) => {
            if (group.type === "join") {
              return (
                <div className="sb-chat-view-event" key={group.key}>
                  <div className="sb-chat-view-event-avatar-shell">
                    {group.participants.slice(0, 3).map((p) => {
                      const avatar = getParticipantAvatar(p, t, {
                        otherPeoplePresent: chatHasOtherPeople(chat),
                      });
                      return (
                        <Avatar
                          key={p.id}
                          imageUrl={avatar.imageUrl}
                          visual={avatar.visual}
                          title={avatar.label}
                          isSelf={avatar.isSelf}
                          genericFallback={avatar.genericFallback}
                        />
                      );
                    })}
                  </div>
                  <span className="sb-chat-view-event-text">
                    {getJoinLabel(group.participants, t)}
                  </span>
                  <RelativeDateTime timeMs={group.timeMs} />
                </div>
              );
            }

            if (group.type === "tool") {
              const avatar = getMessageAvatar(chat, group.message, t);
              const toolUseLabel = getToolUseLabel(
                getAuthorLabel(chat, group.message, t),
                group.tools,
                t
              );

              return (
                <ToolUseEvent
                  key={group.key}
                  avatar={avatar}
                  toolUseLabel={toolUseLabel}
                  group={group}
                />
              );
            }

            const [firstMessage] = group.messages;
            const { isSelf } = getMessageAvatar(chat, firstMessage!, t);
            return (
              <section
                className={`sb-chat-view-message-group ${isSelf ? "is-self" : ""}`}
                key={firstMessage!.id}
              >
                <div className="sb-chat-view-message-group-row">
                  <div className="sb-chat-view-message-content">
                    <header className="sb-chat-view-message-header">
                      <span className="sb-chat-view-message-author">
                        <MessageAuthors
                          chat={chat}
                          message={firstMessage!}
                          state={state}
                        />
                      </span>
                    </header>
                    <div className="sb-chat-view-message-bubbles">
                      {group.messages.map((message) => (
                        <ChatMessage
                          key={message.id}
                          message={message}
                          state={state}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="sb-chat-view-message-avatar-shell">
                    <MessageAvatar
                      chat={chat}
                      message={firstMessage!}
                      state={state}
                    />
                  </div>
                </div>
              </section>
            );
          })
        )}
      </div>

      <div className="sb-chat-view-compose-shell">
        {typingParticipants.length > 0 && (
          <div
            className="sb-chat-view-typing-indicator"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <span className="sb-chat-view-typing-dots" aria-hidden="true">
              <span className="sb-chat-view-typing-dot" />
              <span className="sb-chat-view-typing-dot" />
              <span className="sb-chat-view-typing-dot" />
            </span>
            <span className="sb-chat-view-typing-text">
              {getTypingIndicatorLabel(typingParticipants, t)}
            </span>
          </div>
        )}

        {isMentionPickerOpen && (
          <div
            className="sb-chat-view-mention-picker"
            role="listbox"
            aria-label={t("participants", { defaultValue: "Participants" })}
          >
            {totalMentionCount === 0 ? (
              <EmptyState className="sb-chat-view-mention-picker-empty">
                {t("no-participants-match", {
                  defaultValue: "No participants match",
                })}
              </EmptyState>
            ) : (
              <div className="sb-chat-view-mention-picker-list">
                {showEveryoneSuggestion && (
                  <button
                    type="button"
                    className={`sb-chat-view-mention-picker-item${
                      mentionActiveIndex.value === 0 ? " is-selected" : ""
                    }`}
                    role="option"
                    aria-selected={mentionActiveIndex.value === 0}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={selectEveryoneMention}
                  >
                    <span className="sb-chat-view-mention-picker-name">
                      {t("everyone", { defaultValue: "Everyone" })}
                    </span>
                    {/* eslint-disable-next-line seed-bible-i18n/i18n-untranslated-content */}
                    <span className="sb-chat-view-mention-picker-meta">
                      @everyone
                    </span>
                  </button>
                )}
                {(
                  [
                    {
                      key: "active",
                      label: t("active", { defaultValue: "Active" }),
                      items: activeSuggestions,
                      offset: (showEveryoneSuggestion ? 1 : 0) + 0,
                    },
                    {
                      key: "inactive",
                      label: t("inactive", { defaultValue: "Inactive" }),
                      items: inactiveSuggestions,
                      offset:
                        (showEveryoneSuggestion ? 1 : 0) +
                        activeSuggestions.length,
                    },
                    {
                      key: "available",
                      label: t("available", { defaultValue: "Available" }),
                      items: availableSuggestions,
                      offset:
                        (showEveryoneSuggestion ? 1 : 0) +
                        activeSuggestions.length +
                        inactiveSuggestions.length,
                    },
                  ] as const
                ).map(({ key, label, items, offset }) =>
                  items.length === 0 ? null : (
                    <div
                      key={key}
                      className="sb-chat-view-mention-picker-category"
                    >
                      <p className="sb-chat-view-mention-picker-category-title">
                        {label}
                      </p>
                      {items.map((participant, index) => {
                        const globalIndex = offset + index;
                        const isSelected =
                          globalIndex === mentionActiveIndex.value;
                        return (
                          <button
                            key={participant.id}
                            type="button"
                            className={`sb-chat-view-mention-picker-item${
                              isSelected ? " is-selected" : ""
                            }`}
                            role="option"
                            aria-selected={isSelected}
                            onMouseDown={(event) => {
                              event.preventDefault();
                            }}
                            onClick={() => {
                              selectMention(participant);
                            }}
                          >
                            <span className="sb-chat-view-mention-picker-name">
                              {getParticipantDisplayLabel(participant, t)}
                            </span>
                            <span className="sb-chat-view-mention-picker-meta">
                              @{getParticipantMentionLabel(participant, t)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )}

        {needsAiLimitsAcknowledgment && timelineGroups.length > 0 ? (
          <AiLimitsNotice onAcknowledge={acknowledgeAiLimits} />
        ) : null}

        <form className="sb-chat-view-compose" onSubmit={handleSubmit}>
          <div
            className={
              showMobileInputHint
                ? "sb-chat-view-input-wrap sb-chat-view-input-wrap--hint"
                : "sb-chat-view-input-wrap"
            }
          >
            <span
              className="sb-chat-view-input-hint-caret"
              aria-hidden="true"
            />
            <textarea
              ref={inputRef}
              className="sb-chat-view-input"
              rows={1}
              disabled={needsAiLimitsAcknowledgment}
              placeholder={t("type-a-message", {
                defaultValue: "Type a message...",
              })}
              value={draftText}
              onInput={(event) => {
                const input = event.currentTarget as HTMLTextAreaElement;
                draft.value = input.value;
                cursorPosition.value =
                  input.selectionStart ?? input.value.length;
                chat.setTypingStatus(input.value.trim().length > 0);
                resizeComposeInput(input);
              }}
              onKeyDown={handleComposeKeyDown}
              onClick={handleInputPositionUpdate}
              onKeyUp={handleInputPositionUpdate}
              onSelect={handleInputPositionUpdate}
              onFocus={(event) => {
                isInputFocused.value = true;
                handleInputPositionUpdate(event);
              }}
              onBlur={() => {
                isInputFocused.value = false;
                chat.setTypingStatus(false);
              }}
              aria-autocomplete="list"
              aria-expanded={isMentionPickerOpen}
              aria-haspopup="listbox"
              aria-label={t("type-a-message", {
                defaultValue: "Type a message...",
              })}
            />
          </div>
          <IconButton
            type="submit"
            size="lg"
            look="tinted"
            className="sb-chat-view-send"
            disabled={!canSubmit}
            icon={<MaterialIcon className="rtl-mirror">send</MaterialIcon>}
            label={t("send-message", { defaultValue: "Send message" })}
          />
        </form>
      </div>

      {submitError.value && (
        <p className="sb-chat-view-error" role="alert">
          {submitError.value}
        </p>
      )}
    </div>
  );
}

function ChatMessage({
  message,
  state,
}: {
  message: ParsedChatTextMessage;
  state: SeedBibleState;
}): import("preact").JSX.Element {
  const [showTimestamp, setShowTimestamp] = useState(false);
  const { t } = useI18n();

  return (
    <article
      className="sb-chat-view-message"
      key={message.id}
      data-message-id={message.id}
      onClick={() => setShowTimestamp(!showTimestamp)}
    >
      <p className="sb-chat-view-message-body">
        <MessageBody
          message={message}
          onVerseReferenceClick={(ref) => {
            if (state.app.isMobile.value) {
              state.sidebar.closeChatPanel();
            }
            void state.app.openVerseReference(ref);
          }}
        />
      </p>
      <button
        type="button"
        className="sb-chat-view-message-time-toggle"
        aria-expanded={showTimestamp}
        onClick={(e) => {
          e.stopPropagation();
          setShowTimestamp(!showTimestamp);
        }}
      >
        {showTimestamp
          ? t("chat-hide-time", { defaultValue: "Hide time" })
          : t("chat-show-time", { defaultValue: "Show time" })}
      </button>
      {showTimestamp && (
        <span className="sb-chat-view-message-timestamp">
          <RelativeDateTime timeMs={message.timeMs} />
        </span>
      )}
    </article>
  );
}
