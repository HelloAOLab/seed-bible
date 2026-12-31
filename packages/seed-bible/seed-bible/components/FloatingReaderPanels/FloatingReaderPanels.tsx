import "./FloatingReaderPanels.css";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import {
  ChatView,
  getParticipantAvatar,
  getParticipantDisplayLabel,
  getProfileDeps,
  getProfileUserId,
} from "../ChatView/ChatView";
import { openPersonProfile } from "../FriendsPane/PersonCard";
import {
  closeContextMenus,
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { DiscoverPopup } from "../Discover/DiscoverPopup";
import {
  chatHasOtherPeople,
  type ChatMessage,
  type ChatParticipant,
  type ChatProvider,
  type ChatSession,
} from "../../managers/ChatsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { useEffect } from "preact/hooks";
import { formatRelativeTime, translateTitle } from "../../app/utils";
import { Avatar } from "../Avatar/Avatar";
import { ChatParticipantsIcon, MaterialIcon } from "../icons";
import { CloseButton } from "../CloseButton/CloseButton";
import { EmptyState } from "../EmptyState/EmptyState";
import { IconButton } from "../IconButton/IconButton";
import { Button } from "../Button/Button";

function getLatestChatMessage(chat: ChatSession): ChatMessage | null {
  return chat.messages.value.at(-1) ?? null;
}

function getChatTitle(
  chat: ChatSession,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const participants = chat.participants.value;

  const onlySelf = participants.every((p) => p.isSelf);

  if (onlySelf && "isShared" in chat && chat.isShared) {
    return t("session-chat-just-you", {
      defaultValue: "In-session chat (Just You)",
    });
  }

  const preferred = participants.filter((participant) => !participant.isSelf);
  const pool = preferred.length > 0 ? preferred : participants;

  const names = pool
    .map((participant) => getParticipantDisplayLabel(participant, t))
    .filter((name) => name.length > 0);

  if (names.length === 0) {
    if ("isShared" in chat && chat.isShared) {
      return t("session-chat-just-you", {
        defaultValue: "In-session chat (Just You)",
      });
    }

    return t("chat", { defaultValue: "Chat" });
  }

  return names.join(", ");
}

function getChatMessageText(message: ChatMessage): string {
  switch (message.type) {
    case "text":
      return message.text;
    default:
      return "";
  }
}

function getChatPreview(
  chat: ChatSession,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const latestMessage = getLatestChatMessage(chat);
  if (!latestMessage) {
    return t("no-chat-messages", { defaultValue: "No messages yet" });
  }

  const author = chat.getMessageAuthors(latestMessage)[0] ?? null;
  const authorLabel = author
    ? getParticipantDisplayLabel(author, t)
    : t("anonymous", { defaultValue: "Anonymous" });
  const text = getChatMessageText(latestMessage).trim();
  if (!text) {
    return authorLabel;
  }
  return `${authorLabel}: ${text}`;
}

function ChatListRelativeDateTime({ timeMs }: { timeMs: number }) {
  const { language } = useI18n();
  const refreshTick = useSignal(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      refreshTick.value += 1;
    }, 30_000);

    return () => {
      window.clearInterval(id);
    };
  }, []);

  void refreshTick.value;
  return <span>{formatRelativeTime(timeMs, language)}</span>;
}

interface FloatingReaderPanelsProps {
  state: SeedBibleState;
}

/**
 * The panels that open over the reader: the Discover popup, where search
 * lives on desktop, and the floating Chat panel. Only one of the two can be
 * open at a time — opening one closes the other (handled by SidebarManager).
 */
export function FloatingReaderPanels(props: FloatingReaderPanelsProps) {
  const { state } = props;
  return (
    <>
      <DiscoverPopup state={state} />
      <FloatingChatPanel state={state} />
    </>
  );
}

/**
 * One person in the chat's list of participants. Someone with an account
 * opens their profile card. A signed-out guest or an AI has none, so their
 * row is shown as unavailable, and the list stays open if it's pressed.
 */
function ChatMemberItem({
  participant,
  otherPeoplePresent,
  state,
}: {
  participant: ChatParticipant;
  otherPeoplePresent: boolean;
  state: SeedBibleState;
}) {
  const { t } = useI18n();
  const label = getParticipantDisplayLabel(participant, t);
  const avatar = getParticipantAvatar(participant, t, { otherPeoplePresent });
  const userId = getProfileUserId(participant);
  return (
    <ContextMenuItem
      className="sb-floating-chat-members-item"
      aria-disabled={userId ? undefined : true}
      aria-label={
        !userId
          ? undefined
          : participant.isSelf
            ? t("view-your-profile", { defaultValue: "View your profile" })
            : t("view-profile-of", {
                name: label,
                defaultValue: "View {{name}}'s profile",
              })
      }
      onClick={(event) => {
        if (userId) {
          openPersonProfile(getProfileDeps(state), userId);
        } else {
          event.preventDefault();
        }
      }}
    >
      <Avatar
        imageUrl={avatar.imageUrl}
        visual={avatar.visual}
        title={avatar.label}
        isSelf={avatar.isSelf}
        genericFallback={avatar.genericFallback}
      />
      <span className="sb-floating-chat-members-name">{label}</span>
    </ContextMenuItem>
  );
}

export function FloatingChatPanel(props: FloatingReaderPanelsProps) {
  const { state } = props;
  const { sidebar } = state;
  const { t } = useI18n();
  const isOpen = sidebar.isChatPanelOpen.value;
  const selectedChat = state.chats.selectedChat.value;
  const chats = state.chats.chats.value;
  const providers = state.chats.providers.value;
  // The AI context button surfaces tools that only a tool-calling provider can
  // invoke, so hide it once every AI participant left in the chat is one that
  // can't call tools.
  const selectedChatHasToolCallingProvider = selectedChat
    ? selectedChat.participants.value.some(
        (p) =>
          p.isAI &&
          providers.some(
            (provider) =>
              provider.id === p.providerId && provider.supportsToolCalling
          )
      )
    : true;

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(".sb-floating-chat-panel")) return;
      if (target.closest(".sb-reader-toolbar")) return;
      // Verse-toolbar Ask AI opens this panel, then clears the selection
      // (unmounting the sheet). Ignore taps still aimed at that sheet so the
      // opening gesture — or a ghost pointerdown after unmount — cannot
      // immediately dismiss the chat.
      if (target.closest(".sb-verse-toolbar")) return;
      // Context menus (e.g. the "new chat" provider list) are portaled to
      // <body>, so they live outside `.sb-floating-chat-panel` in the DOM even
      // though they're part of this panel's UI. Ignore taps inside them so
      // picking a provider doesn't close the panel out from under the click.
      if (target.closest(".sb-context-menu")) return;
      // Dialogs and modal sheets sit outside the chat panel in the DOM. Ignore
      // taps on them so dismissing or interacting with one doesn't also close
      // chat.
      if (
        target.closest(
          ".sb-dialog-backdrop, .sb-bottom-sheet-backdrop, .sb-bottom-sheet-modal"
        )
      )
        return;
      sidebar.closeChatPanel();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        sidebar.closeChatPanel();
      }
    };

    // Defer attaching the outside-dismiss listener so the same tap that opened
    // the panel (Ask AI on the verse toolbar, Chat in the reader bar, etc.)
    // cannot close it before the gesture finishes.
    let removePointerDown: (() => void) | undefined;
    const attachTimer = window.setTimeout(() => {
      document.addEventListener("pointerdown", handleDocumentPointerDown);
      removePointerDown = () => {
        document.removeEventListener("pointerdown", handleDocumentPointerDown);
      };
    }, 0);

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(attachTimer);
      removePointerDown?.();
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // The mobile layout already fills the screen, so a saved desktop preference
  // is ignored there rather than applied.
  const canExpand = !state.app.isMobile.value;
  const isExpanded = canExpand && sidebar.isChatPanelExpanded.value;

  // Only display non-anonymous inactive participants
  const inactiveParticipants =
    selectedChat?.inactiveParticipants.value.filter((p) => p.name) ?? [];
  const otherPeoplePresent = selectedChat
    ? chatHasOtherPeople(selectedChat)
    : false;

  return (
    <div
      className={`sb-floating-chat-panel${
        isExpanded ? " sb-floating-chat-panel-expanded" : ""
      }`}
      role="dialog"
      aria-label={t("chat", { defaultValue: "Chat" })}
    >
      <header className="sb-floating-chat-header">
        {selectedChat ? (
          <IconButton
            size="sm"
            look="tinted"
            className="sb-floating-chat-header-back"
            icon="arrow_back"
            label={t("back", { defaultValue: "Back" })}
            onClick={() => {
              state.chats.selectChat(null);
            }}
          />
        ) : null}

        {selectedChat ? (
          <ChatListAvatarCluster chat={selectedChat} />
        ) : (
          <span
            className="material-symbols-outlined sb-floating-chat-header-icon"
            aria-hidden="true"
          >
            chat_bubble_outline
          </span>
        )}
        <p className="sb-floating-chat-header-title">
          {selectedChat
            ? getChatTitle(selectedChat, t)
            : t("chat", { defaultValue: "Chat" })}
        </p>

        {selectedChat && selectedChat.participants.value.length > 0 ? (
          <ContextMenuWithButton
            anchorClassName="sb-floating-chat-header-members-anchor"
            buttonClassName="sb-floating-chat-header-members-button"
            menuClassName="sb-floating-chat-members-menu"
            trigger={(menu) => (
              <Button
                {...menu}
                variant="ghost"
                size="sm"
                icon={<ChatParticipantsIcon />}
                aria-label={t("participants", {
                  defaultValue: "Participants",
                })}
                title={t("participants", {
                  defaultValue: "Participants",
                })}
              >
                {selectedChat.participants.value.length}
              </Button>
            )}
            onClick={() => {
              closeContextMenus();
            }}
          >
            {selectedChat.participants.value.map((participant) => (
              <ChatMemberItem
                key={participant.id}
                participant={participant}
                otherPeoplePresent={otherPeoplePresent}
                state={state}
              />
            ))}
            {inactiveParticipants.length > 0 && (
              <>
                <div
                  className="sb-floating-chat-members-sep"
                  role="separator"
                />
                <span className="sb-floating-chat-members-inactive-label">
                  {t("inactive", {
                    defaultValue: "Inactive",
                  })}
                </span>
                {inactiveParticipants.map((participant) => (
                  <ChatMemberItem
                    key={participant.id}
                    participant={participant}
                    otherPeoplePresent={otherPeoplePresent}
                    state={state}
                  />
                ))}
              </>
            )}
          </ContextMenuWithButton>
        ) : null}

        {state.chats.activeContexts.value.length > 0 &&
        selectedChatHasToolCallingProvider ? (
          <ContextMenuWithButton
            anchorClassName="sb-floating-chat-header-ai-context-anchor"
            buttonClassName="sb-floating-chat-header-ai-context-button"
            menuClassName="sb-floating-chat-ai-context-menu"
            trigger={(menu) => {
              const label = t("ai-context-button-label", {
                defaultValue: "Active AI context",
              });
              const count = state.chats.activeContexts.value.length;
              // One context shows the sparkle alone; more show how many.
              return count > 1 ? (
                <Button
                  {...menu}
                  variant="ghost"
                  size="sm"
                  icon="auto_awesome"
                  aria-label={label}
                  title={label}
                >
                  {count}
                </Button>
              ) : (
                <IconButton
                  {...menu}
                  size="sm"
                  icon="auto_awesome"
                  label={label}
                />
              );
            }}
            onClick={() => {
              closeContextMenus();
            }}
          >
            {state.chats.activeContexts.value.map((ctx) => (
              <ContextMenuItem
                key={ctx.id}
                className="sb-floating-chat-ai-context-item"
                onClick={(event) => {
                  if (ctx.settingsAction) {
                    ctx.settingsAction.onClick();
                  } else {
                    event.preventDefault();
                  }
                }}
              >
                <span className="sb-floating-chat-ai-context-item-label">
                  {translateTitle(t, ctx.label)}
                </span>
                <span className="sb-floating-chat-ai-context-item-tools">
                  {t("ai-context-tool-count", {
                    defaultValue: "{{count}} tools",
                    count: ctx.tools?.length ?? 0,
                  })}
                </span>
                {ctx.settingsAction && (
                  <MaterialIcon
                    className="sb-context-menu-item-icon"
                    aria-label={translateTitle(t, ctx.settingsAction.label)}
                    title={translateTitle(t, ctx.settingsAction.label)}
                  >
                    settings
                  </MaterialIcon>
                )}
              </ContextMenuItem>
            ))}
          </ContextMenuWithButton>
        ) : null}

        {canExpand ? (
          <IconButton
            size="sm"
            look="tinted"
            className="sb-floating-chat-header-size"
            icon={isExpanded ? "close_fullscreen" : "open_in_full"}
            label={
              isExpanded
                ? t("collapse-chat", { defaultValue: "Collapse chat" })
                : t("expand-chat", { defaultValue: "Expand chat" })
            }
            onClick={() => {
              sidebar.toggleChatPanelExpanded();
            }}
          />
        ) : null}

        <CloseButton
          size="sm"
          look="tinted"
          onClose={() => {
            sidebar.closeChatPanel();
          }}
        />
      </header>

      {selectedChat ? (
        <ChatView key={selectedChat.id} chat={selectedChat} state={state} />
      ) : (
        <ChatList chats={chats} state={state} />
      )}
    </div>
  );
}

function NoChatsAvailable() {
  const { t } = useI18n();
  return (
    <EmptyState
      className="sb-floating-chat-empty"
      size="panel"
      icon="chat_bubble_outline"
      title={t("you-have-no-chats", {
        defaultValue: "You have no chats. Create one using the + button below.",
      })}
    />
  );
}

function NoProvidersAvailable() {
  const { t } = useI18n();
  return (
    <EmptyState
      className="sb-floating-chat-empty"
      size="panel"
      icon="chat_bubble_outline"
      title={t("no-chat-providers", {
        defaultValue:
          "No chat providers are available. Connect an AI or messaging provider to start chatting.",
      })}
    />
  );
}

function createLocalChatFromProvider(
  state: SeedBibleState,
  provider: ChatProvider
) {
  closeContextMenus();
  const chat = state.chats.createLocalSession();
  chat.addParticipant(provider.id);
  state.chats.selectChat(chat.id);
}

function ChatListAvatarCluster({ chat }: { chat: ChatSession }) {
  const { t } = useI18n();
  const participants = chat.participants.value;
  const nonSelf = participants.filter((p) => !p.isSelf);
  const pool = nonSelf.length > 0 ? nonSelf : participants;
  const toShow = pool.slice(0, 3);
  const overflowCount = pool.length - toShow.length;
  const count = overflowCount > 0 ? 4 : Math.max(toShow.length, 1);
  const otherPeoplePresent = chatHasOtherPeople(chat);

  return (
    <div
      className={`sb-chat-list-avatar-cluster sb-chat-list-avatar-cluster-${count}`}
      aria-hidden="true"
    >
      {toShow.map((participant) => {
        const av = getParticipantAvatar(participant, t, {
          otherPeoplePresent,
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
        <span className="sb-chat-list-avatar-overflow">+{overflowCount}</span>
      )}
    </div>
  );
}

export function ChatList({
  chats,
  state,
}: {
  chats: ChatSession[];
  state: SeedBibleState;
}) {
  const { t } = useI18n();
  const providers = state.chats.providers.value;

  return (
    <div className="sb-floating-chat-list-shell">
      {chats.length === 0 && providers.length === 0 ? (
        <NoProvidersAvailable />
      ) : chats.length === 0 ? (
        <NoChatsAvailable />
      ) : (
        <div className="sb-floating-chat-list" role="listbox">
          {chats.map((chat) => {
            const latestMessage = getLatestChatMessage(chat);
            const unreadCount = chat.unreadMessages.value.length;
            return (
              <button
                key={chat.id}
                type="button"
                className="sb-floating-chat-list-item"
                onClick={() => {
                  state.chats.selectChat(chat.id);
                }}
                role="option"
                aria-selected="false"
                title={getChatTitle(chat, t)}
              >
                <ChatListAvatarCluster chat={chat} />
                <div className="sb-floating-chat-list-item-content">
                  <div className="sb-floating-chat-list-item-header">
                    <span className="sb-floating-chat-list-item-title">
                      {getChatTitle(chat, t)}
                    </span>
                    <div className="sb-floating-chat-list-item-meta">
                      {latestMessage ? (
                        <span className="sb-floating-chat-list-item-time">
                          <ChatListRelativeDateTime
                            timeMs={latestMessage.timeMs}
                          />
                        </span>
                      ) : null}

                      {unreadCount > 0 ? (
                        <span className="sb-floating-chat-list-item-unread">
                          {unreadCount > 99 ? "99+" : `${unreadCount}`}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <p className="sb-floating-chat-list-item-preview">
                    {getChatPreview(chat, t)}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {providers.length > 0 ? (
        <ContextMenuWithButton
          anchorClassName="sb-floating-chat-list-create-anchor"
          buttonClassName="sb-floating-chat-list-create-button"
          menuClassName="sb-floating-chat-list-create-menu"
          icon="add"
          label={t("add", { defaultValue: "Add" })}
          size="md"
          look="tinted"
        >
          {providers.map((provider) => (
            <ContextMenuItem
              key={provider.id}
              className="sb-floating-chat-list-create-item"
              onClick={() => {
                createLocalChatFromProvider(state, provider);
              }}
            >
              {translateTitle(t, provider.name)}
            </ContextMenuItem>
          ))}
        </ContextMenuWithButton>
      ) : null}
    </div>
  );
}
