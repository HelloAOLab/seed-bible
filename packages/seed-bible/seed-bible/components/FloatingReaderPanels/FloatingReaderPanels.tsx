import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import "./FloatingReaderPanels.css";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import {
  ChatView,
  getParticipantAvatar,
  getParticipantDisplayLabel,
} from "../ChatView/ChatView";
import {
  closeContextMenus,
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { getDefaultTranslationForLanguage } from "../../managers/BibleReadingManager";
import {
  buildSearchSections,
  flattenSearchSections,
  type SearchEntry,
  type SearchPassage,
} from "../SearchResults/searchEntries";
import {
  searchFailure,
  useProviderSearch,
} from "../SearchResults/useProviderSearch";
import { fromInnerControl } from "../SearchResults/fromInnerControl";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import {
  chatHasOtherPeople,
  type ChatMessage,
  type ChatProvider,
  type ChatSession,
} from "../../managers/ChatsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ReaderTab } from "../../managers/TabsManager";
import { useEffect, useRef } from "preact/hooks";
import { formatRelativeTime, translateTitle } from "../../app/utils";
import { Avatar } from "../Avatar/Avatar";
import { ChatParticipantsIcon, MaterialIcon } from "../icons";
import { SearchBar } from "../SearchBar/SearchBar";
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

function getOrCreateSearchTargetTab(state: SeedBibleState): ReaderTab {
  const selectedTab = state.app.selectedTab.value;
  if (selectedTab) {
    state.app.selectTab(selectedTab.id);
    return selectedTab;
  }
  const tab = state.tabs.addTab();
  state.tabsLayout.setSelectedSlotTab(tab.id);
  return tab;
}

interface FloatingReaderPanelsProps {
  state: SeedBibleState;
}

/**
 * Floating panels anchored above the reader toolbar. Replaces the
 * sidebar-mounted search and introduces a placeholder Chat surface. Only
 * one of the two can be open at a time — opening one closes the other
 * (handled by SidebarManager).
 */
export function FloatingReaderPanels(props: FloatingReaderPanelsProps) {
  const { state } = props;
  return (
    <>
      <FloatingSearchPanel state={state} />
      <FloatingChatPanel state={state} />
    </>
  );
}

function FloatingSearchPanel(props: FloatingReaderPanelsProps) {
  const { state } = props;
  const { sidebar } = state;
  const { t } = useI18n();
  const isOpen = sidebar.isSearchPanelOpen.value;

  const translationBooks = useSignal<TranslationBook[]>([]);
  // The highlighted result, by identity rather than position: answers arrive
  // one provider at a time and can land above it, and the previous search's
  // results stay up until the new search's first answer replaces them.
  const highlighted = useSignal<{ search: number; key: string } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultRefs = useRef<Array<HTMLElement | null>>([]);
  const booksRequestRef = useRef(0);

  const resolveActiveTranslationId = () =>
    state.app.currentReadingState.value?.translationId ??
    getDefaultTranslationForLanguage(state.i18n.defaultLanguage).id;
  const resolveActiveLanguage = () =>
    state.app.currentReadingState.value?.tab.readingState.translation.value
      ?.language ??
    getDefaultTranslationForLanguage(state.i18n.defaultLanguage).language;

  const search = useProviderSearch((query, signal) =>
    state.discover.search({
      query,
      translationId: resolveActiveTranslationId(),
      language: resolveActiveLanguage(),
      signal,
    })
  );

  useEffect(() => {
    if (isOpen) {
      const id = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(id);
    }
    search.setQuery("");
    highlighted.value = null;
    return undefined;
  }, [isOpen]);

  // The active translation's books name the books in results that only carry
  // an id (cross references, study notes, content), and give a book result
  // without a chapter its first one. Cached by BibleDataManager, so cheap.
  useEffect(() => {
    if (!isOpen) return undefined;

    const translationId = resolveActiveTranslationId();
    const requestId = ++booksRequestRef.current;

    state.bibleData
      .getTranslationBooks(translationId)
      .then((result) => {
        if (booksRequestRef.current !== requestId) return;
        translationBooks.value = result.books;
      })
      .catch(() => {
        if (booksRequestRef.current !== requestId) return;
        translationBooks.value = [];
      });

    return undefined;
  }, [isOpen, state.app.currentReadingState.value?.translationId]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(".sb-floating-search-panel")) return;
      if (target.closest(".sb-reader-toolbar")) return;
      sidebar.closeSearchPanel();
    };

    document.addEventListener("pointerdown", handleDocumentPointerDown);
    return () => {
      document.removeEventListener("pointerdown", handleDocumentPointerDown);
    };
  }, [isOpen]);

  const bookName = (bookId: string) =>
    translationBooks.value.find((book) => book.id === bookId)?.commonName ??
    bookId;

  const sections = buildSearchSections(search.answers.value, {
    providers: state.discover.providers.value,
    contentTypes: state.discover.contentTypes.value,
    bookName,
    t,
  });
  const entries = flattenSearchSections(sections);
  const answersSearch = search.answersSearch.value;
  const highlightedIndex =
    highlighted.value?.search === answersSearch
      ? entries.findIndex((entry) => entry.key === highlighted.value?.key)
      : -1;
  const highlight = (index: number) => {
    const entry = entries[index];
    highlighted.value = entry
      ? { search: answersSearch, key: entry.key }
      : null;
  };

  useEffect(() => {
    if (highlightedIndex < 0) return;
    resultRefs.current[highlightedIndex]?.scrollIntoView({
      block: "nearest",
    });
  }, [highlighted.value]);

  const runSearch = (nextQuery: string) => {
    search.setQuery(nextQuery);
    highlighted.value = null;
  };

  const resolveChapter = (passage: SearchPassage): number => {
    if (passage.chapter !== undefined) return passage.chapter;
    const book = translationBooks.value.find((b) => b.id === passage.book);
    return book?.firstChapterNumber ?? 1;
  };

  const navigateTabToPassage = async (
    targetTab: ReaderTab,
    passage: SearchPassage,
    translationId: string,
    chapter: number
  ) => {
    await targetTab.readingState.selectTranslationAndChapter(
      translationId,
      passage.book,
      chapter,
      { scrollToVerse: passage.verse }
    );
    if (passage.verse) {
      targetTab.readingState.decorateVerses(
        passage.book,
        chapter,
        passage.verse,
        {
          className: "sb-verse-decoration-diminish",
          containerClassName: "sb-chapter-decoration-diminish",
          removeAfterMs: 3000,
        }
      );
    }
  };

  const openEntry = async (entry: SearchEntry, inNewTab = false) => {
    closeContextMenus();
    sidebar.closeSearchPanel();
    state.panes.closeFullscreenPanes();

    if (entry.onSelect && !inNewTab) {
      entry.onSelect();
      return;
    }
    const passage = entry.passage;
    if (!passage) return;

    const translationId = passage.translationId ?? resolveActiveTranslationId();
    const chapter = resolveChapter(passage);
    let targetTab: ReaderTab;
    if (inNewTab) {
      targetTab = state.tabs.addTab(undefined, {
        initialTranslationId: translationId,
        initialBookId: passage.book,
        initialChapterNumber: chapter,
      });
      state.tabsLayout.setSelectedSlotTab(targetTab.id);
    } else {
      targetTab = getOrCreateSearchTargetTab(state);
    }
    await navigateTabToPassage(targetTab, passage, translationId, chapter);
  };

  const moveHighlightedResult = (direction: 1 | -1) => {
    const total = entries.length;
    if (total === 0) return;
    const nextIndex = highlightedIndex + direction;
    if (nextIndex < 0) {
      highlight(total - 1);
      return;
    }
    if (nextIndex >= total) {
      highlight(0);
      return;
    }
    highlight(nextIndex);
  };

  const handleInputKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveHighlightedResult(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveHighlightedResult(-1);
      return;
    }
    if (event.key === "Enter") {
      const entry = entries[highlightedIndex];
      if (!entry) return;
      event.preventDefault();
      void openEntry(entry);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      sidebar.closeSearchPanel();
    }
  };

  if (!isOpen) return null;

  const loading = search.loading.value;
  const showResultsArea = search.query.value.trim().length > 0;
  const failure = loading ? null : searchFailure(search.answers.value);

  // A bottom sheet in the mobile layout and in narrow desktop windows; a
  // floating panel otherwise.
  const asSheet = state.app.isMobile.value || state.app.isCompactDesktop.value;

  let index = 0;

  return (
    <div
      className={`sb-floating-search-panel${
        asSheet ? " sb-floating-search-panel-sheet" : ""
      }${showResultsArea ? " sb-floating-search-panel-expanded" : ""}`}
      role="dialog"
      aria-label={t("search", { defaultValue: "Search" })}
    >
      {showResultsArea && (
        <div className="sb-floating-search-results" role="listbox">
          {sections.map((section) => (
            <div key={section.key} className="sb-floating-search-section">
              <div className="sb-floating-search-section-title">
                {section.title}
              </div>
              <div
                className={`sb-floating-search-results-list${
                  !asSheet && !section.scripture
                    ? " sb-floating-search-results-grid"
                    : ""
                }`}
              >
                {section.entries.map((entry) => {
                  const entryIndex = index++;
                  return (
                    <FloatingSearchResult
                      key={entry.key}
                      entry={entry}
                      highlighted={highlightedIndex === entryIndex}
                      elementRef={(element) => {
                        resultRefs.current[entryIndex] = element;
                      }}
                      onOpen={() => void openEntry(entry)}
                      onOpenInNewTab={() => void openEntry(entry, true)}
                      onHover={() => {
                        highlight(entryIndex);
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}

          {loading && (
            <div className="sb-floating-search-status">
              <LoadingStatus>
                {t("searching", { defaultValue: "Searching..." })}
              </LoadingStatus>
            </div>
          )}

          {failure !== null && (
            <div className="sb-floating-search-status sb-floating-search-status-error">
              {failure instanceof Error
                ? failure.message
                : t("search-failed", {
                    defaultValue: "Search isn't working right now.",
                  })}
            </div>
          )}

          {!loading && failure === null && entries.length === 0 && (
            <div className="sb-floating-search-status">
              {t("no-search-results", {
                defaultValue: "No matching verses.",
              })}
            </div>
          )}
        </div>
      )}

      <SearchBar
        variant="panel"
        className="sb-floating-search-input-wrap"
        value={search.query.value}
        inputRef={inputRef}
        onInput={runSearch}
        onKeyDown={handleInputKeyDown}
        placeholder={t("search-verses", { defaultValue: "Search verses" })}
      />
    </div>
  );
}

/**
 * One search result. Usually a button; a result with rendered content is a
 * focusable `div` instead, since that content can hold its own buttons and
 * links, which a button mustn't contain.
 */
function FloatingSearchResult(props: {
  entry: SearchEntry;
  highlighted: boolean;
  elementRef: (element: HTMLElement | null) => void;
  onOpen: () => void;
  onOpenInNewTab: () => void;
  onHover: () => void;
}) {
  const { entry, highlighted } = props;
  const { t } = useI18n();
  const className = `sb-floating-search-result${
    highlighted ? " sb-floating-search-result-highlighted" : ""
  }`;
  const shared = {
    className,
    role: "option" as const,
    "aria-selected": highlighted,
    onClick: (event: MouseEvent) => {
      if (fromInnerControl(event)) return;
      props.onOpen();
    },
    onMouseEnter: props.onHover,
  };

  if (entry.custom) {
    return (
      <div
        {...shared}
        ref={props.elementRef}
        tabIndex={0}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onOpen();
          }
        }}
      >
        {entry.custom}
      </div>
    );
  }

  // Only a passage can open in a new tab; a provider's own action can't.
  const canOpenInNewTab = !!entry.passage && !entry.onSelect;
  const body = (
    <>
      {entry.image ? (
        <img
          className="sb-floating-search-result-image"
          src={entry.image}
          alt=""
        />
      ) : null}
      <header className="sb-floating-search-result-header">
        {entry.icon ? (
          <span
            className="material-symbols-outlined sb-floating-search-book-icon"
            aria-hidden="true"
          >
            {entry.icon}
          </span>
        ) : null}
        <span className="sb-floating-search-result-ref">{entry.title}</span>
        {entry.meta ? (
          <>
            <span className="sb-floating-search-result-sep" aria-hidden="true">
              •
            </span>
            <span className="sb-floating-search-result-translation">
              {entry.meta}
            </span>
          </>
        ) : null}
        {canOpenInNewTab ? (
          <span
            className="sb-floating-search-result-action"
            role="button"
            tabIndex={0}
            aria-label={t("open-in-new-tab", {
              defaultValue: "Open in New Tab",
            })}
            title={t("open-in-new-tab", { defaultValue: "Open in New Tab" })}
            onClick={(event: MouseEvent) => {
              event.stopPropagation();
              props.onOpenInNewTab();
            }}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                props.onOpenInNewTab();
              }
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              open_in_new
            </span>
          </span>
        ) : null}
      </header>
      {entry.text ? (
        <p className="sb-floating-search-result-text">{entry.text}</p>
      ) : null}
    </>
  );

  if (entry.content) {
    return (
      <div
        {...shared}
        ref={props.elementRef}
        tabIndex={0}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onOpen();
          }
        }}
      >
        {body}
        <div className="sb-floating-search-result-content">{entry.content}</div>
      </div>
    );
  }

  return (
    <button {...shared} ref={props.elementRef} type="button">
      {body}
    </button>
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
            {selectedChat.participants.value.map((participant) => {
              const label = getParticipantDisplayLabel(participant, t);
              const avatar = getParticipantAvatar(participant, t, {
                otherPeoplePresent,
              });
              return (
                <ContextMenuItem
                  key={participant.id}
                  className="sb-floating-chat-members-item"
                  onClick={(event) => {
                    event.preventDefault();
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
            })}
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
                {inactiveParticipants.map((participant) => {
                  const label = getParticipantDisplayLabel(participant, t);
                  const avatar = getParticipantAvatar(participant, t, {
                    otherPeoplePresent,
                  });
                  return (
                    <ContextMenuItem
                      key={participant.id}
                      className="sb-floating-chat-members-item"
                      onClick={(event) => {
                        event.preventDefault();
                      }}
                    >
                      <Avatar
                        imageUrl={avatar.imageUrl}
                        visual={avatar.visual}
                        title={avatar.label}
                        isSelf={avatar.isSelf}
                        genericFallback={avatar.genericFallback}
                      />
                      <span className="sb-floating-chat-members-name">
                        {label}
                      </span>
                    </ContextMenuItem>
                  );
                })}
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
        <ChatView chat={selectedChat} state={state} />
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
