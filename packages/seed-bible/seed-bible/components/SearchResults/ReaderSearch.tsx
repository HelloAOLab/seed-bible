import "./ReaderSearch.css";
import { useSignal, type ReadonlySignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { closeContextMenus } from "../ContextMenu/ContextMenu";
import { getDefaultTranslationForLanguage } from "../../managers/BibleReadingManager";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ReaderTab } from "../../managers/TabsManager";
import {
  buildSearchSections,
  flattenSearchSections,
  type SearchEntry,
  type SearchEntrySection,
  type SearchPassage,
} from "./searchEntries";
import { searchFailure, useProviderSearch } from "./useProviderSearch";
import { fromInnerControl } from "./fromInnerControl";

export interface ReaderSearchOptions {
  /**
   * The tab results open in, whose translation and language the search
   * uses. Absent means the selected tab, or a new one when there's none.
   */
  tab?: ReaderTab | null;
  /**
   * Runs as a result is chosen, before the reader moves to it: the place to
   * close whatever the search was shown in.
   */
  onOpen?: () => void;
  /** Escape in the search box. Without it, Escape empties the box. */
  onEscape?: () => void;
}

export interface ReaderSearch {
  query: ReadonlySignal<string>;
  /** Replaces the query and starts searching for it. */
  setQuery: (query: string) => void;
  sections: SearchEntrySection[];
  /** Every entry in `sections`, in the order they're shown. */
  entries: SearchEntry[];
  /** Index into `entries` of the result arrow keys moved to, or -1. */
  highlightedIndex: number;
  highlight: (index: number) => void;
  loading: boolean;
  /** Why the search found nothing, when providers failed. */
  failure: unknown;
  /** The search box's keys: arrows move the highlight, Enter opens it. */
  handleKeyDown: (event: KeyboardEvent) => void;
  openEntry: (entry: SearchEntry, inNewTab?: boolean) => Promise<void>;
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

async function navigateTabToPassage(
  targetTab: ReaderTab,
  passage: SearchPassage,
  translationId: string,
  chapter: number
) {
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
}

/**
 * Searching the reader's providers (books, verses, notes, content and the
 * rest) from a search box, and opening what's found in a reader tab. Shared
 * by every surface that searches, so a result opens the same way from each.
 */
export function useReaderSearch(
  state: SeedBibleState,
  options: ReaderSearchOptions = {}
): ReaderSearch {
  const { t } = useI18n();
  const translationBooks = useSignal<TranslationBook[]>([]);
  // The highlighted result, by identity rather than position: answers arrive
  // one provider at a time and can land above it, and the previous search's
  // results stay up until the new search's first answer replaces them.
  const highlighted = useSignal<{ search: number; key: string } | null>(null);
  const booksRequestRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const readingState = () =>
    (optionsRef.current.tab ?? state.app.currentReadingState.peek()?.tab)
      ?.readingState ?? null;
  const resolveActiveTranslationId = () =>
    readingState()?.translationId.peek() ||
    getDefaultTranslationForLanguage(state.i18n.defaultLanguage).id;
  const resolveActiveLanguage = () =>
    readingState()?.translation.peek()?.language ??
    getDefaultTranslationForLanguage(state.i18n.defaultLanguage).language;

  const search = useProviderSearch((query, signal) =>
    state.discover.search({
      query,
      translationId: resolveActiveTranslationId(),
      language: resolveActiveLanguage(),
      signal,
    })
  );

  // Nothing below reads the reader's state until something is typed, so an
  // idle search box doesn't re-render with every tab or chapter change.
  const hasQuery = search.query.value.trim().length > 0;
  const translationId = hasQuery
    ? ((options.tab
        ? options.tab.readingState.translationId.value
        : state.app.currentReadingState.value?.translationId) ?? null)
    : null;

  // The active translation's books name the books in results that only carry
  // an id (cross references, study notes, content), and give a book result
  // without a chapter its first one. Cached by BibleDataManager, so cheap.
  useEffect(() => {
    if (!hasQuery) return;

    const requestId = ++booksRequestRef.current;
    state.bibleData
      .getTranslationBooks(resolveActiveTranslationId())
      .then((result) => {
        if (booksRequestRef.current !== requestId) return;
        translationBooks.value = result.books;
      })
      .catch(() => {
        if (booksRequestRef.current !== requestId) return;
        translationBooks.value = [];
      });
  }, [hasQuery, translationId]);

  const bookName = (bookId: string) =>
    translationBooks.value.find((book) => book.id === bookId)?.commonName ??
    bookId;

  const sections = hasQuery
    ? buildSearchSections(search.answers.value, {
        providers: state.discover.providers.value,
        contentTypes: state.discover.contentTypes.value,
        bookName,
        t,
      })
    : [];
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

  const setQuery = (nextQuery: string) => {
    search.setQuery(nextQuery);
    highlighted.value = null;
  };

  const resolveChapter = (passage: SearchPassage): number => {
    if (passage.chapter !== undefined) return passage.chapter;
    const book = translationBooks.value.find((b) => b.id === passage.book);
    return book?.firstChapterNumber ?? 1;
  };

  const targetTab = (): ReaderTab => {
    const tab = optionsRef.current.tab;
    if (!tab) return getOrCreateSearchTargetTab(state);
    if (state.tabs.selectedTabId.peek() !== tab.id) {
      const slot = state.app.effectiveSlots
        .peek()
        .find((candidate) => candidate.tab?.id === tab.id);
      if (slot) state.app.selectSlot(slot.id);
    }
    return tab;
  };

  const openEntry = async (entry: SearchEntry, inNewTab = false) => {
    closeContextMenus();
    // Work out where the result goes before the query is cleared: the
    // book list behind `resolveChapter` belongs to this search.
    const passage = entry.passage;
    const translationId = passage
      ? (passage.translationId ?? resolveActiveTranslationId())
      : null;
    const chapter = passage ? resolveChapter(passage) : null;
    optionsRef.current.onOpen?.();
    setQuery("");

    if (entry.onSelect && !inNewTab) {
      entry.onSelect();
      return;
    }
    if (!passage || translationId === null || chapter === null) return;

    let tab: ReaderTab;
    if (inNewTab) {
      tab = state.tabs.addTab(undefined, {
        initialTranslationId: translationId,
        initialBookId: passage.book,
        initialChapterNumber: chapter,
      });
      state.tabsLayout.setSelectedSlotTab(tab.id);
    } else {
      tab = targetTab();
    }
    await navigateTabToPassage(tab, passage, translationId, chapter);
  };

  const moveHighlight = (direction: 1 | -1) => {
    const total = entries.length;
    if (total === 0) return;
    const nextIndex = highlightedIndex + direction;
    if (nextIndex < 0) {
      highlight(total - 1);
    } else if (nextIndex >= total) {
      highlight(0);
    } else {
      highlight(nextIndex);
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveHighlight(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveHighlight(-1);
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
      const onEscape = optionsRef.current.onEscape;
      if (onEscape) {
        event.preventDefault();
        onEscape();
      } else if (search.query.peek()) {
        event.preventDefault();
        setQuery("");
      }
    }
  };

  const loading = search.loading.value;
  return {
    query: search.query,
    setQuery,
    sections,
    entries,
    highlightedIndex,
    highlight,
    loading,
    failure: loading ? null : searchFailure(search.answers.value),
    handleKeyDown,
    openEntry,
  };
}

/**
 * The results of a `useReaderSearch`, under a heading per kind, with the
 * loading, failure and no-results states.
 */
export function SearchResultsList(props: {
  search: ReaderSearch;
  /**
   * Sets people, places, videos and other non-scripture results three to a
   * row, for wide surfaces; otherwise everything is one column.
   */
  grid?: boolean;
  className?: string;
}) {
  const { search, grid } = props;
  const { t } = useI18n();
  const resultRefs = useRef<Array<HTMLElement | null>>([]);
  const { entries, highlightedIndex } = search;
  const highlightedKey = entries[highlightedIndex]?.key;

  useEffect(() => {
    if (highlightedIndex < 0) return;
    resultRefs.current[highlightedIndex]?.scrollIntoView({
      block: "nearest",
    });
  }, [highlightedKey]);

  let index = 0;

  return (
    <div
      className={`sb-search-results${props.className ? ` ${props.className}` : ""}`}
      role="listbox"
      aria-label={t("search-results", { defaultValue: "Search results" })}
    >
      {search.sections.map((section) => (
        <div key={section.key} className="sb-search-results-section">
          <div className="sb-search-results-section-title">{section.title}</div>
          <div
            className={`sb-search-results-list${
              grid && !section.scripture ? " sb-search-results-grid" : ""
            }`}
          >
            {section.entries.map((entry) => {
              const entryIndex = index++;
              return (
                <SearchResult
                  key={entry.key}
                  entry={entry}
                  highlighted={highlightedIndex === entryIndex}
                  elementRef={(element) => {
                    resultRefs.current[entryIndex] = element;
                  }}
                  onOpen={() => void search.openEntry(entry)}
                  onOpenInNewTab={() => void search.openEntry(entry, true)}
                  onHover={() => {
                    search.highlight(entryIndex);
                  }}
                />
              );
            })}
          </div>
        </div>
      ))}

      {search.loading && (
        <div className="sb-search-results-status">
          <LoadingStatus>
            {t("searching", { defaultValue: "Searching..." })}
          </LoadingStatus>
        </div>
      )}

      {search.failure !== null && (
        <div className="sb-search-results-status sb-search-results-status-error">
          {search.failure instanceof Error
            ? search.failure.message
            : t("search-failed", {
                defaultValue: "Search isn't working right now.",
              })}
        </div>
      )}

      {!search.loading && search.failure === null && entries.length === 0 && (
        <div className="sb-search-results-status">
          {t("no-search-results", {
            defaultValue: "No matching verses.",
          })}
        </div>
      )}
    </div>
  );
}

/**
 * One search result. Usually a button; a result with rendered content is a
 * focusable `div` instead, since that content can hold its own buttons and
 * links, which a button mustn't contain.
 */
function SearchResult(props: {
  entry: SearchEntry;
  highlighted: boolean;
  elementRef: (element: HTMLElement | null) => void;
  onOpen: () => void;
  onOpenInNewTab: () => void;
  onHover: () => void;
}) {
  const { entry, highlighted } = props;
  const { t } = useI18n();
  const className = `sb-search-result${
    highlighted ? " sb-search-result-highlighted" : ""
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
  const openOnKey = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      props.onOpen();
    }
  };

  if (entry.custom) {
    return (
      <div
        {...shared}
        ref={props.elementRef}
        tabIndex={0}
        onKeyDown={openOnKey}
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
        <img className="sb-search-result-image" src={entry.image} alt="" />
      ) : null}
      <header className="sb-search-result-header">
        {entry.icon ? (
          <span
            className="material-symbols-outlined sb-search-result-icon"
            aria-hidden="true"
          >
            {entry.icon}
          </span>
        ) : null}
        <span className="sb-search-result-ref">{entry.title}</span>
        {entry.meta ? (
          <>
            <span className="sb-search-result-sep" aria-hidden="true">
              •
            </span>
            <span className="sb-search-result-meta">{entry.meta}</span>
          </>
        ) : null}
        {canOpenInNewTab ? (
          <span
            className="sb-search-result-action"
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
        <p className="sb-search-result-text">{entry.text}</p>
      ) : null}
    </>
  );

  if (entry.content) {
    return (
      <div
        {...shared}
        ref={props.elementRef}
        tabIndex={0}
        onKeyDown={openOnKey}
      >
        {body}
        <div className="sb-search-result-content">{entry.content}</div>
      </div>
    );
  }

  return (
    <button {...shared} ref={props.elementRef} type="button">
      {body}
    </button>
  );
}
