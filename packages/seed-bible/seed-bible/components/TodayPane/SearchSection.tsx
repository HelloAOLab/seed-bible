import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { useSignal, type ReadonlySignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { TitledSection } from "./TitledSection";
import { useClickOutside } from "../useClickOutside";
import { SeedBibleIcon } from "../icons";
import { SearchBar } from "../SearchBar/SearchBar";
import { useI18n } from "../../i18n";
import type {
  TodayManager,
  TodayPassageTarget,
} from "../../managers/TodayManager";
import type { DiscoverManager } from "../../managers/DiscoverManager";
import {
  buildSearchSections,
  type SearchEntry,
  type SearchPassage,
} from "../SearchResults/searchEntries";
import { fromInnerControl } from "../SearchResults/fromInnerControl";
import {
  searchFailure,
  useProviderSearch,
} from "../SearchResults/useProviderSearch";

export const SearchSection = (props: {
  today: TodayManager;
  discover: Pick<DiscoverManager, "providers" | "contentTypes">;
  isMobile: ReadonlySignal<boolean>;
  onOpenBookSelector: () => void;
  onOpenPassage: (target: TodayPassageTarget) => void;
}) => {
  const { t } = useI18n();
  // Read here in the render body, which is a reactive scope, so a breakpoint
  // crossing resizes the icon immediately (see useReadingHistoryTimeline).
  const isMobile = props.isMobile.value;
  const iconSize = isMobile ? "1.25rem" : "1.5rem";

  return (
    <TitledSection
      title={t("go-somewhere-new", { defaultValue: "GO SOMEWHERE NEW" })}
    >
      <div className="sb-today-search-container">
        <button
          className="sb-today-book-selector-button sb-today-clickable"
          type="button"
          onClick={props.onOpenBookSelector}
        >
          <SeedBibleIcon
            className="sb-today-seed-bible-icon"
            style={{
              width: iconSize,
              height: iconSize,
              fill: "var(--sb-secondary-font-color)",
            }}
          />
          {t("books", { defaultValue: "Books" })}
        </button>
        <ProviderSearch
          today={props.today}
          discover={props.discover}
          onOpenPassage={props.onOpenPassage}
        />
      </div>
    </TitledSection>
  );
};

function ProviderSearch(props: {
  today: TodayManager;
  discover: Pick<DiscoverManager, "providers" | "contentTypes">;
  onOpenPassage: (target: TodayPassageTarget) => void;
}) {
  const { today, discover } = props;
  const { t } = useI18n();

  const search = useProviderSearch(today.search);
  const isOpen = useSignal(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useClickOutside([containerRef], () => {
    isOpen.value = false;
  });

  const runSearch = (nextQuery: string) => {
    search.setQuery(nextQuery);
    isOpen.value = true;
  };

  // A book result without a chapter opens the book's first chapter, which
  // isn't always 1.
  const firstChapter = async (passage: SearchPassage): Promise<number> => {
    const translationId =
      passage.translationId ?? today.getDefaultTranslation();
    if (!translationId) return 1;
    try {
      const { books } = await today.getTranslationBooks(translationId);
      const book = books.find((b) => b.id === passage.book);
      return book?.firstChapterNumber ?? 1;
    } catch (error) {
      console.error("Couldn't look up the book's first chapter", error);
      return 1;
    }
  };

  const handleSelect = async (entry: SearchEntry) => {
    // Clear the query before leaving, so reopening Today shows an empty box.
    runSearch("");
    isOpen.value = false;
    if (entry.onSelect) {
      entry.onSelect();
      return;
    }
    const passage = entry.passage;
    if (!passage) return;
    props.onOpenPassage({
      bookId: passage.book,
      chapter: passage.chapter ?? (await firstChapter(passage)),
      verse: passage.verse,
      translationId: passage.translationId,
    });
  };

  const bookNames = today.bookNames.value;
  const sections = buildSearchSections(search.answers.value, {
    providers: discover.providers.value,
    contentTypes: discover.contentTypes.value,
    bookName: (bookId) => bookNames.get(bookId) ?? bookId,
    t,
  });
  const loading = search.loading.value;
  const failure = loading ? null : searchFailure(search.answers.value);
  const showDropdown = isOpen.value && search.query.value.trim().length > 0;

  return (
    <div className="sb-today-searchbar" ref={containerRef}>
      <SearchBar
        value={search.query.value}
        onInput={runSearch}
        onFocus={() => {
          isOpen.value = true;
        }}
        placeholder={t("today-search-verses", {
          defaultValue: "Search books, chapters, verses...",
        })}
      />
      {showDropdown && (
        <div className="sb-today-searchbar-dropdown">
          {sections.map((section) => (
            <div key={section.key} className="sb-today-searchbar-section">
              <div className="sb-today-searchbar-section-title">
                {section.title}
              </div>
              {section.entries.map((entry) => (
                <TodaySearchResult
                  key={entry.key}
                  entry={entry}
                  onSelect={() => void handleSelect(entry)}
                />
              ))}
            </div>
          ))}

          {loading && (
            <div className="sb-today-searchbar-status">
              <LoadingStatus>
                {t("searching", { defaultValue: "Searching..." })}
              </LoadingStatus>
            </div>
          )}

          {failure !== null && (
            <div className="sb-today-searchbar-status sb-today-searchbar-status-error">
              {failure instanceof Error
                ? failure.message
                : t("search-failed", {
                    defaultValue: "Search isn't working right now.",
                  })}
            </div>
          )}

          {!loading && failure === null && sections.length === 0 && (
            <div className="sb-today-searchbar-status">
              {t("no-search-results", {
                defaultValue: "No matching verses.",
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * One result in Today's search list. Usually a button; a result with rendered
 * content (a study note, an extension's card) is a focusable `div` instead,
 * since that content can hold its own buttons and links, which a button
 * mustn't contain.
 */
function TodaySearchResult(props: {
  entry: SearchEntry;
  onSelect: () => void;
}) {
  const { entry } = props;

  if (entry.custom || entry.content) {
    return (
      <div
        className="sb-today-searchbar-result"
        role="button"
        tabIndex={0}
        onClick={(event: MouseEvent) => {
          if (fromInnerControl(event)) return;
          props.onSelect();
        }}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onSelect();
          }
        }}
      >
        {entry.custom ?? (
          <>
            <TodaySearchResultHeading entry={entry} />
            <div className="sb-today-searchbar-result-content">
              {entry.content}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      className="sb-today-searchbar-result"
      onClick={props.onSelect}
    >
      <TodaySearchResultHeading entry={entry} />
    </button>
  );
}

/** The parts every non-custom result shows: image, title, byline, text. */
function TodaySearchResultHeading(props: { entry: SearchEntry }) {
  const { entry } = props;
  return (
    <>
      {entry.image ? (
        <img
          className="sb-today-searchbar-result-image"
          src={entry.image}
          alt=""
        />
      ) : null}
      <span className="sb-today-searchbar-result-ref">{entry.title}</span>
      {entry.meta ? (
        <span className="sb-today-searchbar-result-meta">{entry.meta}</span>
      ) : null}
      {entry.text ? (
        <span className="sb-today-searchbar-result-text">{entry.text}</span>
      ) : null}
    </>
  );
}
