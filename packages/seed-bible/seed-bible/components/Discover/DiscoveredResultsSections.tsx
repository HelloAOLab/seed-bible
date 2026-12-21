import "./DiscoverPane.css";
import { useI18n } from "../../i18n/I18nManager";
import type { ReaderTab } from "../../managers/TabsManager";
import type {
  DiscoverContentResult,
  DiscoverContentType,
  DiscoverContentTypeDefinition,
  DiscoverReference,
} from "../../managers/DiscoverManager";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import { formatDuration } from "../../managers/ExtensionDiscoverKinds";
import { isPlayableVideo } from "../../managers/resolveLinkMedia";
import { SHARED_CONTENT_TYPES } from "../../managers/DiscoverSharedContentTypes";
import { translateTitle } from "../../app/utils";
import { ExpandableText } from "../ExpandableText/ExpandableText";
import { DiscoverSection, DiscoverEmpty } from "./DiscoverSection";

type ReferenceWithBookData = DiscoverReference & { bookData: TranslationBook };

/** A discovered content result once the reading state has attached book data. */
type ContentResult =
  ReaderTab["readingState"]["discoveredContent"]["value"][number]["results"][number];

/**
 * The chapter's results of one content type, narrowed to the reader's verse
 * selection when there is one.
 *
 * Shared by the compact panel and the full pane so the two can't disagree
 * about what "in this verse" means. With nothing selected the whole chapter is
 * returned, so the lists still read as a chapter overview.
 *
 * Only a result that says which verses it covers (`verses`) is narrowed; one
 * that doesn't is about the chapter as a whole and stays. And only *which*
 * results are listed narrows — each survivor still shows every verse it
 * covers, so a reader on Exodus 4:14 sees Aaron listed and can tell at a
 * glance that he returns at 27-30.
 */
export function contentTypeResultsFor(
  tab: ReaderTab,
  contentType: DiscoverContentType
): ContentResult[] {
  const results = tab.readingState.discoveredContent.value
    .flatMap((group) => group.results)
    .filter((result) => result.contentType === contentType);

  const selected = new Set(
    tab.readingState.selectedVerses.value.map((item) => item.verse.number)
  );
  if (selected.size === 0) {
    return results;
  }

  return results.filter(
    (result) =>
      !result.verses || result.verses.some((verse) => selected.has(verse))
  );
}

/** One content type's share of {@link verseTaggedResultsFor}. */
export interface VerseTaggedResultGroup {
  /** `null` for results whose type isn't registered, shown as plain "Content". */
  definition: DiscoverContentTypeDefinition | null;
  results: ContentResult[];
}

/**
 * The chapter's content results tagged for any of the selected verses,
 * grouped by registered type in priority order, with untyped ones last.
 *
 * Unlike {@link contentTypeResultsFor}, a result that doesn't name its verses
 * is left out: it's about the whole chapter, not the verses in hand. Types
 * that are hidden by default are included, since a reader who has selected a
 * verse is asking about exactly that verse.
 */
export function verseTaggedResultsFor(
  readingState: Pick<
    ReaderTab["readingState"],
    "discoveredContent" | "selectedVerses"
  >,
  contentTypes: readonly DiscoverContentTypeDefinition[]
): VerseTaggedResultGroup[] {
  const selected = new Set(
    readingState.selectedVerses.value.map((item) => item.verse.number)
  );
  if (selected.size === 0) {
    return [];
  }

  const tagged = readingState.discoveredContent.value
    .flatMap((group) => group.results)
    .filter((result) => result.verses?.some((verse) => selected.has(verse)));

  const groups: VerseTaggedResultGroup[] = contentTypes
    .map((definition) => ({
      definition,
      results: tagged.filter((result) => result.contentType === definition.id),
    }))
    .filter((group) => group.results.length > 0);

  const untyped = tagged.filter(
    (result) => !hasRegisteredContentType(result, contentTypes)
  );
  if (untyped.length > 0) {
    groups.push({ definition: null, results: untyped });
  }

  return groups;
}

/**
 * Whether a result belongs to a registered type, and so gets that type's own
 * chip and section instead of appearing under the generic "Content".
 */
export function hasRegisteredContentType(
  result: Pick<DiscoverContentResult, "contentType">,
  contentTypes: readonly DiscoverContentTypeDefinition[]
): boolean {
  return (
    !!result.contentType &&
    contentTypes.some((definition) => definition.id === result.contentType)
  );
}

export function CrossReferencesSection(props: { tab: ReaderTab | null }) {
  const { tab } = props;
  const { t } = useI18n();
  const title = t("cross-references", { defaultValue: "Cross references" });

  if (!tab) {
    return <DiscoverSection title={title}>{noTabHint(t)}</DiscoverSection>;
  }

  const groups = tab.readingState.discoveredCrossReferences.value;
  const results = groups.flatMap((group) => group.results);

  if (results.length <= 0) {
    return null; // Don't show the section at all if there are no results, since this is a "discover" feature and we don't want to show empty sections for chapters that have no cross references.
  }

  return (
    <DiscoverSection title={title}>
      {results.length === 0 ? (
        <DiscoverEmpty
          text={t("discover-cross-references-empty", {
            defaultValue: "No cross references for this chapter.",
          })}
        />
      ) : (
        <ul className="sb-discover-list">
          {results.map((result, index) => (
            <li key={index} className="sb-discover-item">
              <span className="sb-discover-item-title">
                {formatRef(result.crossReference)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </DiscoverSection>
  );
}

export function StudyNotesSection(props: { tab: ReaderTab | null }) {
  const { tab } = props;
  const { t } = useI18n();
  const title = t("study-notes", { defaultValue: "Study notes" });

  if (!tab) {
    return <DiscoverSection title={title}>{noTabHint(t)}</DiscoverSection>;
  }

  const groups = tab.readingState.discoveredStudyNotes.value;
  const results = groups.flatMap((group) => group.results);

  if (results.length <= 0) {
    return null; // Don't show the section at all if there are no results, since this is a "discover" feature and we don't want to show empty sections for chapters that have no cross references.
  }

  return (
    <DiscoverSection title={title}>
      {results.length === 0 ? (
        <DiscoverEmpty
          text={t("discover-study-notes-empty", {
            defaultValue: "No study notes for this chapter.",
          })}
        />
      ) : (
        <ul className="sb-discover-list">
          {results.map((result, index) => (
            <li key={index} className="sb-discover-item">
              <span className="sb-discover-item-title">
                {formatRef(result.reference)}
              </span>
              <div className="sb-discover-item-content">{result.content}</div>
            </li>
          ))}
        </ul>
      )}
    </DiscoverSection>
  );
}

export function ContentSection(props: {
  tab: ReaderTab | null;
  /** Types that get their own sections, and so are left out of this one. */
  contentTypes?: readonly DiscoverContentTypeDefinition[];
}) {
  const { tab, contentTypes = [] } = props;
  const { t } = useI18n();
  const title = t("content", { defaultValue: "Content" });

  if (!tab) {
    return <DiscoverSection title={title}>{noTabHint(t)}</DiscoverSection>;
  }

  const groups = tab.readingState.discoveredContent.value;
  const results = groups
    .flatMap((group) => group.results)
    .filter((result) => !hasRegisteredContentType(result, contentTypes));

  if (results.length <= 0) {
    return null;
  }

  const resultsByAuthor = new Map<string, DiscoverContentResult[]>();
  const authorlessResults: DiscoverContentResult[] = [];
  for (const result of results) {
    if (result.author) {
      const existing = resultsByAuthor.get(result.author);
      if (existing) {
        existing.push(result);
      } else {
        resultsByAuthor.set(result.author, [result]);
      }
    } else {
      authorlessResults.push(result);
    }
  }

  return (
    <>
      {[...resultsByAuthor.entries()].map(([author, authorResults]) => (
        <DiscoverSection key={author} title={author}>
          <ContentResultsList results={authorResults} />
        </DiscoverSection>
      ))}
      {authorlessResults.length > 0 ? (
        <DiscoverSection title={title}>
          <ContentResultsList results={authorlessResults} />
        </DiscoverSection>
      ) : null}
    </>
  );
}

/**
 * A `"custom"` result is its own whole card, so only its `content` is
 * rendered; a `"standard"` one gets image, title, description, then
 * `content`. A result's own `layout` wins over `defaultLayout`, which is its
 * type's.
 */
function ContentResultsList(props: {
  results: DiscoverContentResult[];
  defaultLayout?: DiscoverContentTypeDefinition["layout"];
}) {
  const { t } = useI18n();

  return (
    <ul className="sb-discover-list">
      {props.results.map((result, index) =>
        (result.layout ?? props.defaultLayout) === "custom" ? (
          <li key={index} className="sb-discover-item">
            {result.content}
          </li>
        ) : (
          <li
            key={index}
            className={`sb-discover-item${result.onClick ? " sb-discover-item--clickable" : ""}`}
            {...(result.onClick
              ? {
                  role: "button",
                  tabIndex: 0,
                  onClick: result.onClick,
                  onKeyDown: (e: KeyboardEvent) => {
                    // Inner buttons and links fire their own handlers;
                    // swallowing their Enter/Space would cancel those.
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      result.onClick!();
                    }
                  },
                }
              : {})}
          >
            {result.image ? (
              isVideoResult(result) ? (
                <VideoThumbnail
                  image={result.image}
                  durationSeconds={result.durationSeconds}
                />
              ) : (
                <img
                  className="sb-discover-item-image"
                  src={result.image}
                  alt=""
                />
              )
            ) : null}
            <span className="sb-discover-item-title">{result.title}</span>
            {result.description ? (
              <ExpandableText
                className="sb-discover-item-description"
                readMoreLabel={t("read-more", { defaultValue: "Read more" })}
                readLessLabel={t("read-less", { defaultValue: "Read less" })}
              >
                {result.description}
              </ExpandableText>
            ) : null}
            {result.content ? (
              <div className="sb-discover-item-content">{result.content}</div>
            ) : null}
          </li>
        )
      )}
    </ul>
  );
}

/**
 * Whether a result is a video: one an extension declared as one, or one whose
 * media is a link core can play.
 */
function isVideoResult(result: DiscoverContentResult): boolean {
  return (
    result.contentType === SHARED_CONTENT_TYPES.video ||
    (!!result.media && isPlayableVideo(result.media.url))
  );
}

/**
 * A video's preview image, dimmed under a play button so it reads as
 * something to watch rather than a picture, with the running time in the
 * corner when the source knows it.
 */
function VideoThumbnail(props: { image: string; durationSeconds?: number }) {
  return (
    <div className="sb-discover-item-video">
      <img className="sb-discover-item-image" src={props.image} alt="" />
      <span
        className="sb-discover-item-video-play material-symbols-outlined"
        aria-hidden="true"
      >
        play_arrow
      </span>
      {props.durationSeconds != null ? (
        <span className="sb-discover-item-video-duration">
          {formatDuration(props.durationSeconds)}
        </span>
      ) : null}
    </div>
  );
}

/** The section for one registered content type. */
export function ContentTypeSection(props: {
  tab: ReaderTab | null;
  definition: DiscoverContentTypeDefinition;
}) {
  const { tab, definition } = props;
  const { t } = useI18n();

  if (!tab) {
    return null;
  }

  const results = contentTypeResultsFor(tab, definition.id);
  if (results.length === 0) {
    return null;
  }

  return (
    <DiscoverSection
      title={translateTitle(t, definition.title)}
      count={results.length}
    >
      <ContentResultsList results={results} defaultLayout={definition.layout} />
    </DiscoverSection>
  );
}

/** One section per group from {@link verseTaggedResultsFor}. */
export function VerseTaggedResultsSections(props: {
  groups: readonly VerseTaggedResultGroup[];
}) {
  const { t } = useI18n();

  return (
    <>
      {props.groups.map(({ definition, results }) => (
        <DiscoverSection
          key={definition?.id ?? ""}
          title={
            definition
              ? translateTitle(t, definition.title)
              : t("content", { defaultValue: "Content" })
          }
          count={results.length}
        >
          {definition ? (
            <ContentResultsList
              results={results}
              defaultLayout={definition.layout}
            />
          ) : (
            <ContentResultsList results={results} />
          )}
        </DiscoverSection>
      ))}
    </>
  );
}

export function noTabHint(t: ReturnType<typeof useI18n>["t"]) {
  return (
    <DiscoverEmpty
      text={t("discover-select-tab", {
        defaultValue: "Select a tab to discover related material.",
      })}
    />
  );
}

/** Formats a discovered reference into a human-readable label (e.g. "Genesis 1:1"). */
function formatRef(ref: ReferenceWithBookData): string {
  const book = ref.bookData.commonName ?? ref.bookData.name;
  let label = `${book} ${ref.chapter}`;
  if (ref.verse != null) {
    label += `:${ref.verse}`;
    if (ref.endVerse != null) {
      label += `-${ref.endVerse}`;
    }
  }
  return label;
}
