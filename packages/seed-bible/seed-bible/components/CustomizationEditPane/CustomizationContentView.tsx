import { ContentViewLoading } from "./ContentViewLoading";
import "./CustomizationContentView.css";
import { useSignal, type Signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  ContentLibraryError,
  type ContentItemInput,
  type PlaylistPreview,
} from "../../managers/CustomContentManager";
import {
  FEATURED_FIELDS,
  type ContentCategory,
  type ContentItem,
  type ContentItemFilter,
  type ContentReference,
  type FeaturedPlace,
} from "../../managers/customContent/schema";
import { LANG_META } from "../../i18n/languageMeta";
import {
  contentBookName,
  formatContentReference as formatReference,
  parsePassages,
} from "../../managers/customContent/passages";
import { chapterCoverage } from "../../managers/customContent/chapterIndex";
import {
  parseImportCsv,
  parsePastedLinks,
  type ParsedImport,
} from "../../managers/customContent/importEntries";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon } from "../icons";
import { Checkbox } from "../Checkbox/Checkbox";
import { TextField } from "../TextField/TextField";
import { Select, SelectField } from "../Select/Select";
import "../Field/Field.css";
import "../visuallyHidden.inline.css";
import { translateTitle } from "../../app/utils";
import { CONFIDENT_PASSAGE } from "../../managers/customContent/classify";
import { contentFeatures } from "./contentFeatures";
import { FeatureMenuItems, FeaturedBadges } from "./FeaturedControls";
import { ContentItemFilters } from "./ContentItemFilters";
import {
  hasFilters,
  matchesItemFilters,
  matchesNoteFilters,
  NO_FILTERS,
  parsePassageQuery,
  type ItemFilters,
} from "./itemFilterRules";
import { AddFeedForm, FeedsSection } from "./FeedsSection";
import { LibraryCollectionsList } from "./LibraryCollectionsList";
import { formatUpdated } from "./formatUpdated";
import {
  ACTIVE_IMPORT_STATUSES,
  type ImportAudience,
  type SiteCandidate,
} from "../../managers/customContent/importApi";
import {
  parseCaptureTimestamp,
  parseSiteAddress,
  siteFolder,
} from "../../managers/customContent/siteImport";
import { parsePlaylistId } from "../../managers/customContent/youtubePlaylist";
import { translationLanguage } from "../../managers/customContent/translation";
import type {
  Translation,
  TranslationBook,
} from "../../managers/FreeUseBibleAPI";
import {
  AudienceField,
  ImportAudienceField,
  audienceLabel,
  isAudienceComplete,
} from "./AudienceField";
import { ImporterRemovedBanner } from "./ImporterRemovedBanner";
import type { Annotation } from "../../managers/annotationSchema";
import { annotationVerseNumbers } from "../../managers/AnnotationsManager";
import { annotationPlainText } from "../../managers/YourContentManager";

type TFunction = ReturnType<typeof useI18n>["t"];

/** The item form's fields, as typed. */
interface ItemDraft {
  id?: string;
  url: string;
  title: string;
  description: string;
  image: string;
  author: string;
  categoryId: string;
  /** Empty when the item's language isn't set. */
  language: string;
  /** The Bible translation id, for the `translation` filter; empty when unset. */
  translation: string;
  filter: ContentItemFilter;
  /** References separated by `;` or new lines, e.g. "John 10:1-18; Psalm 23". */
  verses: string;
  published: boolean;
  /** Shown at the top of the reader on its passages. */
  featured: boolean;
  /** Listed in the Today screen's "Featured content" sections. */
  featuredOnToday: boolean;
}

/** Items shown at a time; a big import can add thousands. */
const PAGE_SIZE = 100;

const ITEM_FILTERS = ["all", "review", "draft", "published"] as const;
type ItemFilter = (typeof ITEM_FILTERS)[number];

function matchesFilter(item: ContentItem, filter: ItemFilter): boolean {
  switch (filter) {
    case "review":
      return (
        item.status === "needs_review" ||
        item.status === "pending" ||
        item.status === "failed"
      );
    case "draft":
      return item.status === "draft";
    case "published":
      return item.status === "published";
    default:
      return true;
  }
}

/** A branding's notes are public as soon as they're saved. */
function noteMatchesFilter(filter: ItemFilter): boolean {
  return filter === "all" || filter === "published";
}

/** A row of the content table: one of the library's items, or one of its notes. */
type LibraryRow =
  | { kind: "item"; id: string; item: ContentItem }
  | { kind: "note"; id: string; note: Annotation };

function rowAddedAt(row: LibraryRow): number {
  return row.kind === "item"
    ? row.item.createdAt
    : (row.note.data.createdAtMs ?? 0);
}

/** Items and notes together, newest added first, as items alone are listed. */
function libraryRows(
  items: readonly ContentItem[],
  notes: readonly Annotation[]
): LibraryRow[] {
  const rows: LibraryRow[] = items.map((item) => ({
    kind: "item",
    id: item.id,
    item,
  }));
  if (notes.length === 0) {
    return rows;
  }
  return [
    ...rows,
    ...notes.map((note): LibraryRow => ({ kind: "note", id: note.id, note })),
  ].sort((a, b) => rowAddedAt(b) - rowAddedAt(a));
}

function filterLabel(t: TFunction, filter: ItemFilter): string {
  switch (filter) {
    case "review":
      return t("custom-content-filter-review", {
        defaultValue: "Needs review",
      });
    case "draft":
      return t("custom-content-filter-drafts", { defaultValue: "Drafts" });
    case "published":
      return t("custom-content-filter-published", {
        defaultValue: "Published",
      });
    default:
      return t("custom-content-filter-all", { defaultValue: "All" });
  }
}

function statusLabel(t: TFunction, status: ContentItem["status"]): string {
  switch (status) {
    case "published":
      return t("custom-content-status-published", {
        defaultValue: "Published",
      });
    case "needs_review":
      return t("custom-content-status-needs-review", {
        defaultValue: "Needs review",
      });
    case "pending":
      return t("custom-content-status-pending", {
        defaultValue: "Importing",
      });
    case "failed":
      return t("custom-content-status-failed", { defaultValue: "Failed" });
    default:
      return t("custom-content-status-draft", { defaultValue: "Draft" });
  }
}

const EMPTY_DRAFT: ItemDraft = {
  url: "",
  title: "",
  description: "",
  image: "",
  author: "",
  categoryId: "",
  language: "",
  translation: "",
  filter: "default",
  verses: "",
  published: false,
  featured: false,
  featuredOnToday: false,
};

/** The languages an item can be marked as, by their own names; aliases (`iw` for `he`) are left out. */
const LANGUAGE_OPTIONS: { code: string; name: string }[] = (() => {
  const seen = new Set<string>();
  return Object.entries(LANG_META)
    .filter(([, meta]) => !seen.has(meta.display) && seen.add(meta.display))
    .map(([code, meta]) => ({ code, name: meta.display }))
    .sort((a, b) => a.name.localeCompare(b.name));
})();

function languageName(code: string): string {
  return LANG_META[code]?.display ?? code;
}

/** How an item's language and who sees it read in the items list. */
function itemAudienceLabel(
  t: TFunction,
  item: ContentItem,
  translations: readonly Translation[]
): string | null {
  const audience = audienceLabel(
    t,
    { filter: item.filter, translation: item.metadata?.translation },
    translations
  );
  if (item.filter === "translation") {
    return audience;
  }
  const language = item.metadata?.language;
  return (
    [language && languageName(language), audience]
      .filter(Boolean)
      .join(" · ") || null
  );
}

/** A language dropdown's choices after its first one. `selected` is listed even when it isn't one of the app's languages. */
function LanguageOptions(props: { selected: string }) {
  return (
    <>
      {props.selected && !LANG_META[props.selected] && (
        <option value={props.selected}>{props.selected}</option>
      )}
      {LANGUAGE_OPTIONS.map((option) => (
        <option key={option.code} value={option.code}>
          {option.name}
        </option>
      ))}
    </>
  );
}

/** The language for everything one import brings in; empty finds each item's own. */
function ImportLanguageField(props: {
  id: string;
  value: string;
  hint: string;
  onChange: (language: string) => void;
}) {
  const { t } = useI18n();
  return (
    <SelectField
      id={props.id}
      className="sb-ccl-field"
      label={t("custom-content-import-language", { defaultValue: "Language" })}
      hint={props.hint}
      value={props.value}
      onValueChange={props.onChange}
    >
      <option value="">
        {t("custom-content-import-language-detect", {
          defaultValue: "Find automatically",
        })}
      </option>
      <LanguageOptions selected={props.value} />
    </SelectField>
  );
}

function draftFromItem(
  item: ContentItem,
  books: TranslationBook[] | undefined
): ItemDraft {
  return {
    id: item.id,
    url: item.url,
    title: item.title,
    description: item.description,
    image: item.image ?? "",
    author: item.author ?? "",
    categoryId: item.categoryIds[0] ?? "",
    language: item.metadata?.language ?? "",
    translation: item.metadata?.translation ?? "",
    filter: item.filter ?? "default",
    verses: item.references
      .map((reference) => formatReference(reference, books))
      .join("; "),
    published: item.status === "published",
    featured: item.featured === true,
    featuredOnToday: item.featuredOnToday === true,
  };
}

function errorMessage(t: TFunction, error: unknown): string {
  const code = error instanceof ContentLibraryError ? error.code : null;
  switch (code) {
    case "subscription_limit_reached":
      return t("custom-content-error-plan-limit", {
        defaultValue:
          "Your plan doesn't allow another record, so the content library couldn't be created.",
      });
    case "invalid_url":
      return t("custom-content-error-invalid-url", {
        defaultValue: "Links must start with http:// or https://.",
      });
    case "not_authorized":
      return t("custom-content-error-not-authorized", {
        defaultValue: "You don't have permission to change this library.",
      });
    case "import_running":
      return t("custom-content-error-import-running", {
        defaultValue:
          "An import is already running for this library. Wait for it to finish, or cancel it.",
      });
    case "too_many_items":
      return t("custom-content-error-too-many", {
        defaultValue: "One import can hold up to 10,000 links.",
      });
    case "not_logged_in":
    case "session_invalid":
      return t("custom-content-error-signed-out", {
        defaultValue: "Sign in again to continue.",
      });
    case "invalid_site":
      return t("custom-content-error-invalid-site", {
        defaultValue:
          "Enter a website address, like gracecommunity.org/sermons.",
      });
    case "invalid_playlist":
      return t("custom-content-error-invalid-playlist", {
        defaultValue:
          "Paste a link to a YouTube playlist, like youtube.com/playlist?list=….",
      });
    case "playlist_not_found":
      return t("custom-content-error-playlist-not-found", {
        defaultValue:
          "That playlist couldn't be found. Check the link, and that the playlist is public or unlisted.",
      });
    case "playlist_unavailable":
      return t("custom-content-error-playlist-unavailable", {
        defaultValue:
          "Importing YouTube playlists isn't set up on this server.",
      });
    case "youtube_unavailable":
      return t("custom-content-error-youtube", {
        defaultValue: "YouTube couldn't be reached. Please try again later.",
      });
    case "invalid_feed_url":
      return t("custom-content-error-invalid-feed-url", {
        defaultValue: "Enter the feed's full address, starting with https://.",
      });
    case "not_a_feed":
      return t("custom-content-error-not-a-feed", {
        defaultValue:
          "That address isn't an RSS or Atom feed. Look for a link marked RSS, Feed or Podcast on the site.",
      });
    case "feed_not_found":
      return t("custom-content-error-feed-not-found", {
        defaultValue: "Nothing was found at that address.",
      });
    case "feed_unreachable":
      return t("custom-content-error-feed-unreachable", {
        defaultValue:
          "The feed couldn't be reached. Check the address and try again.",
      });
    case "feed_too_large":
      return t("custom-content-error-feed-too-large", {
        defaultValue: "That feed is too large to read.",
      });
    case "feed_exists":
      return t("custom-content-error-feed-exists", {
        defaultValue: "This library already follows that feed.",
      });
    case "too_many_feeds":
      return t("custom-content-error-too-many-feeds", {
        defaultValue: "A library can follow up to 20 feeds.",
      });
    case "feed_paused":
      return t("custom-content-error-feed-paused", {
        defaultValue:
          "This feed is paused until the person who added it signs in again.",
      });
    case "common_crawl_unavailable":
      return t("custom-content-error-common-crawl", {
        defaultValue:
          "Common Crawl couldn't be reached. Please try again later.",
      });
    case "reading_plan_incomplete":
      return t("custom-content-error-plan-incomplete", {
        defaultValue:
          "Give the plan a title and at least one reading before publishing it. Open it to finish it.",
      });
    case "network_error":
    case "casualos_unavailable":
    case "queue_unavailable":
      return t("custom-content-error-unreachable", {
        defaultValue:
          "The import service couldn't be reached. Please try again.",
      });
    default:
      return t("custom-content-error-generic", {
        defaultValue: "Something went wrong. Please try again.",
      });
  }
}

/** Shortened link for list rows: the host and path, without the scheme. */
function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}

/**
 * The Customization editor's content library screen: create a library, keep
 * its categories, and add, publish and remove items by hand. Publishing
 * puts an item in Discover on every chapter its verses touch.
 */
export function CustomizationContentView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations, customContent } = state;
  const { t } = useI18n();
  const isCreating = useSignal(false);
  const createError = useSignal<string | null>(null);

  const record = customizations.editingCustomization.value;
  const recordName = record?.contentRecordName ?? null;

  useEffect(() => {
    if (
      recordName &&
      (customContent.recordName.peek() !== recordName ||
        customContent.status.peek() === "error")
    ) {
      void customContent.openLibrary(recordName);
    }
  }, [recordName]);

  // Leaving the library stops its import polling and passage finding, and
  // lets go of the owner's items.
  useEffect(() => () => customContent.closeLibrary(), []);

  if (!record) {
    return null;
  }

  if (!recordName) {
    const create = async () => {
      isCreating.value = true;
      createError.value = null;
      try {
        await customContent.createLibrary();
      } catch (error) {
        console.error("Failed to create content library:", error);
        createError.value = errorMessage(t, error);
      } finally {
        isCreating.value = false;
      }
    };
    return (
      <div className="sb-settings-page sb-cz-page">
        <section className="sb-settings-section sb-cz-body sb-ccl-empty">
          <span
            className="material-symbols-outlined sb-ccl-empty-icon"
            aria-hidden="true"
          >
            video_library
          </span>
          <h3 className="sb-ccl-empty-title">
            {t("custom-content-empty-title", {
              defaultValue: "Put your content next to the chapters it teaches",
            })}
          </h3>
          <p className="sb-cz-intro">
            {t("custom-content-empty-body", {
              defaultValue:
                "Add links to your sermons, videos, articles and podcasts, and the passages they cover. Anyone using this Custom Branding will find them in Discover on those chapters.",
            })}
          </p>
          {createError.value && (
            <p className="sb-ccl-error" role="alert">
              {createError.value}
            </p>
          )}
          <Button
            variant="primary"
            disabled={isCreating.value}
            onClick={() => void create()}
          >
            {t("custom-content-create", {
              defaultValue: "Create content library",
            })}
          </Button>
        </section>
      </div>
    );
  }

  const status = customContent.status.value;
  if (status === "missing") {
    return (
      <div className="sb-settings-page sb-cz-page">
        <section className="sb-settings-section sb-cz-body">
          <p className="sb-cz-intro">
            {t("custom-content-missing", {
              defaultValue:
                "This Custom Branding's content library couldn't be found. It may have been deleted.",
            })}
          </p>
          <Button
            onClick={() =>
              void customizations.setEditingContentRecordName(null)
            }
          >
            {t("custom-content-unlink", {
              defaultValue: "Start a new library",
            })}
          </Button>
        </section>
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="sb-settings-page sb-cz-page">
        <section className="sb-settings-section sb-cz-body">
          <p className="sb-cz-intro">
            {t("custom-content-load-failed", {
              defaultValue: "The content library couldn't be loaded.",
            })}
          </p>
          <Button onClick={() => void customContent.openLibrary(recordName)}>
            {t("custom-content-retry", { defaultValue: "Try again" })}
          </Button>
        </section>
      </div>
    );
  }
  if (status !== "ready" || customContent.recordName.value !== recordName) {
    return <ContentViewLoading />;
  }

  return <ContentLibraryEditor state={state} />;
}

function ContentLibraryEditor(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const draft = useSignal<ItemDraft | null>(null);
  /** The "Add content" page, at its list of choices or on an import. */
  const adding = useSignal<AddPage | null>(null);
  /** The item form was opened from "Add content", so Cancel goes back there. */
  const draftFromAdding = useRef(false);
  /** What the last import started from "Add content" is doing. */
  const importNote = useSignal<string | null>(null);
  const newCategory = useSignal("");
  const confirmingDeleteLibrary = useSignal(false);
  const filter = useSignal<ItemFilter>("all");
  const visibleCount = useSignal(PAGE_SIZE);
  const selected = useSignal<ReadonlySet<string>>(new Set());
  const filters = useSignal<ItemFilters>(NO_FILTERS);
  // Ticks only stay on items the table still lists, so one that comes back
  // (a failed save put back) doesn't return already ticked.
  const tableIds = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const listed = tableIds.current;
    if (listed && [...selected.value].some((id) => !listed.has(id))) {
      selected.value = new Set(
        [...selected.value].filter((id) => listed.has(id))
      );
    }
  });

  const manifest = customContent.manifest.value;
  const items = customContent.items.value;
  const notes = customContent.notes.value;
  const busy = customContent.isSaving.value;
  const editing = state.customizations.editingCustomization.value;
  const books =
    state.app.selectedTab.value?.readingState.translationBooks.value?.books;

  if (!manifest) {
    return null;
  }

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch (error) {
      console.error("Content library change failed:", error);
      state.app.toast(errorMessage(t, error));
      return false;
    }
  };

  // A new view of the list starts from its top, with nothing ticked.
  const showFirstPage = () => {
    visibleCount.value = PAGE_SIZE;
    selected.value = new Set();
  };
  const passageQuery = parsePassageQuery(filters.value.passage, books);
  const knownCategories = new Set(manifest.categories.map((c) => c.id));
  const matching = items.filter((item) =>
    matchesItemFilters(item, filters.value, {
      passage: passageQuery,
      categories: knownCategories,
    })
  );
  const tableItems = matching.filter((item) =>
    matchesFilter(item, filter.value)
  );
  const matchingNotes = notes.filter((note) =>
    matchesNoteFilters(note, filters.value, { passage: passageQuery })
  );
  const tableRows = libraryRows(
    tableItems,
    noteMatchesFilter(filter.value) ? matchingNotes : []
  );
  const hasRows = items.length > 0 || notes.length > 0;
  tableIds.current = new Set(tableItems.map((item) => item.id));

  const chapterCount = Object.keys(
    customContent.chapterIndex.value?.chapters ?? {}
  ).length;
  const publishedCount = items.filter((i) => i.status === "published").length;

  if (draft.value) {
    return (
      <ItemForm
        state={state}
        draft={draft.value}
        books={books}
        busy={busy}
        onCancel={() => {
          draft.value = null;
          if (draftFromAdding.current) {
            adding.value = "choices";
          }
          draftFromAdding.current = false;
        }}
        onSave={async (input, publish) => {
          if (await run(() => customContent.saveItem(input, { publish }))) {
            draft.value = null;
            draftFromAdding.current = false;
          }
        }}
      />
    );
  }

  if (adding.value) {
    return (
      <AddContentPage
        state={state}
        page={adding.value}
        books={books}
        run={run}
        onPage={(page) => {
          adding.value = page;
        }}
        onAddLink={() => {
          adding.value = null;
          draftFromAdding.current = true;
          draft.value = {
            ...EMPTY_DRAFT,
            author: manifest.defaultAuthor ?? "",
          };
        }}
        onDone={(note) => {
          adding.value = null;
          importNote.value = note;
        }}
      />
    );
  }

  const hasCollections =
    customContent.playlists.value.length +
      customContent.readingPlans.value.length >
    0;

  return (
    <div className="sb-settings-page sb-cz-page sb-ccl-page">
      <section className="sb-settings-section sb-cz-body">
        {editing && <ImporterRemovedBanner state={state} record={editing} />}
        <p className="sb-cz-intro">
          {t("custom-content-summary", {
            published: publishedCount,
            chapters: chapterCount,
            defaultValue:
              "{{published}} published · shown in Discover on {{chapters}} chapters",
          })}
          {customContent.isPublishing.value && (
            <span role="status">
              {" · "}
              {t("custom-content-updating-discover", {
                defaultValue: "Updating Discover…",
              })}
            </span>
          )}
        </p>

        <div className="sb-cz-group">
          <h3 className="sb-settings-subheading">
            {t("custom-content-categories", { defaultValue: "Categories" })}
          </h3>
          <p className="sb-cz-hint">
            {t("custom-content-categories-hint", {
              defaultValue:
                "Each category gets its own filter and section in Discover.",
            })}
          </p>
          {manifest.categories.length > 0 && (
            <ul className="sb-ccl-chips">
              {manifest.categories.map((category) => (
                <li key={category.id} className="sb-ccl-chip">
                  <span dir="auto">{category.name}</span>
                  <IconButton
                    icon="close"
                    size="sm"
                    disabled={busy}
                    label={t("custom-content-remove-category", {
                      name: category.name,
                      defaultValue: "Remove {{name}}",
                    })}
                    onClick={() =>
                      void run(() => customContent.removeCategory(category.id))
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          <form
            className="sb-ccl-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              const name = newCategory.value.trim();
              if (!name) {
                return;
              }
              void run(async () => {
                await customContent.addCategory(name);
                newCategory.value = "";
              });
            }}
          >
            <TextField
              id="sb-ccl-new-category"
              label={t("custom-content-new-category", {
                defaultValue: "New category",
              })}
              hideLabel
              maxLength={100}
              placeholder={t("custom-content-new-category-placeholder", {
                defaultValue: "e.g. Sermons, Kids, Worship",
              })}
              value={newCategory.value}
              onValueInput={(value) => {
                newCategory.value = value;
              }}
            />
            <Button type="submit" disabled={busy || !newCategory.value.trim()}>
              {t("custom-content-add-category", { defaultValue: "Add" })}
            </Button>
          </form>
        </div>

        <TextField
          id="sb-ccl-default-author"
          className="sb-ccl-field"
          label={t("custom-content-default-author", {
            defaultValue: "Default author",
          })}
          maxLength={200}
          defaultValue={manifest.defaultAuthor ?? ""}
          onChange={(event) => {
            const value = (event.currentTarget as HTMLInputElement).value;
            if (value.trim() !== (manifest.defaultAuthor ?? "")) {
              void run(() => customContent.setDefaultAuthor(value));
            }
          }}
        />

        {contentFeatures.aiSuggestions && (
          <AiSuggestionsSettings state={state} run={run} />
        )}

        {customContent.canImport && <FeedsSection state={state} run={run} />}

        <div className="sb-cz-group">
          <div className="sb-ccl-heading-row">
            <h3 className="sb-settings-subheading">
              {t("custom-content-items", { defaultValue: "Content" })}
            </h3>
            <Button
              variant="primary"
              icon="add"
              onClick={() => {
                adding.value = "choices";
                importNote.value = null;
              }}
            >
              {t("custom-content-add-item", { defaultValue: "Add content" })}
            </Button>
          </div>
          {customContent.canImport && <ImportStatus state={state} run={run} />}
          {importNote.value && (
            <p className="sb-cz-hint" role="status">
              {importNote.value}
            </p>
          )}
          {customContent.classifyQueue.value > 0 && (
            <p className="sb-cz-hint" role="status">
              {t("custom-content-explicit-queue", {
                count: customContent.classifyQueue.value,
                defaultValue:
                  "Finding the passages named in {{count}} imported items.",
              })}
            </p>
          )}
          {contentFeatures.aiSuggestions && (
            <>
              <AiSuggestionsRun state={state} run={run} />
              <SuggestedCategories state={state} run={run} />
            </>
          )}
          <LibraryCollectionsList state={state} run={run} books={books} />
          <div className="sb-ccl-items">
            {hasRows && hasCollections && (
              <h4 className="sb-ccl-list-heading">
                {notes.length > 0
                  ? t("custom-content-links-notes-heading", {
                      defaultValue: "Links and notes shown beside passages",
                    })
                  : t("custom-content-links-heading", {
                      defaultValue: "Links shown beside passages",
                    })}
              </h4>
            )}
            {!hasRows ? (
              hasCollections ? null : (
                <p className="sb-cz-hint">
                  {t("custom-content-no-items", {
                    defaultValue:
                      "Nothing here yet. Use Add content to add links, import them, or make a playlist or reading plan.",
                  })}
                </p>
              )
            ) : (
              <>
                <div
                  className="sb-ccl-filters sb-ccl-status-tabs"
                  role="group"
                  aria-label={t("custom-content-filter", {
                    defaultValue: "Show",
                  })}
                >
                  {ITEM_FILTERS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className="sb-ccl-filter"
                      aria-pressed={filter.value === option}
                      onClick={() => {
                        filter.value = option;
                        showFirstPage();
                      }}
                    >
                      {filterLabel(t, option)} ·{" "}
                      {matching.filter((item) => matchesFilter(item, option))
                        .length +
                        (noteMatchesFilter(option) ? matchingNotes.length : 0)}
                    </button>
                  ))}
                </div>
                <ContentItemFilters
                  filters={filters.value}
                  onChange={(next) => {
                    filters.value = next;
                    showFirstPage();
                  }}
                  categories={manifest.categories}
                  items={items}
                  noteCount={notes.length}
                  passage={passageQuery}
                />
              </>
            )}
            {hasRows && tableRows.length === 0 && (
              <p className="sb-cz-hint" role="status">
                {hasFilters(filters.value)
                  ? t("custom-content-no-matches", {
                      defaultValue: "No items match these filters.",
                    })
                  : t("custom-content-none-with-status", {
                      defaultValue: "No items with this status.",
                    })}
              </p>
            )}
            {tableRows.length > 0 && (
              <ItemsTable
                state={state}
                rows={tableRows}
                visibleCount={visibleCount.value}
                selected={selected}
                categories={manifest.categories}
                books={books}
                busy={busy}
                run={run}
                onEdit={(item) => {
                  draftFromAdding.current = false;
                  draft.value = draftFromItem(item, books);
                }}
                onEditNote={state.editLibraryAnnotation}
                onDeleteNote={(note) =>
                  void run(() => state.deleteLibraryAnnotation(note))
                }
              />
            )}
            {tableRows.length > visibleCount.value && (
              <Button
                onClick={() => {
                  visibleCount.value += PAGE_SIZE;
                }}
              >
                {t("custom-content-show-more", { defaultValue: "Show more" })}
              </Button>
            )}
          </div>
        </div>

        {chapterCount > 0 && (
          <CoverageSection
            chapters={customContent.chapterIndex.value?.chapters ?? {}}
            books={books}
          />
        )}
      </section>

      <footer className="sb-cz-footer">
        {confirmingDeleteLibrary.value ? (
          <Button
            variant="primary"
            tone="danger"
            icon="delete"
            disabled={busy}
            onClick={() => {
              confirmingDeleteLibrary.value = false;
              void run(() => customContent.deleteLibrary());
            }}
          >
            {t("custom-content-confirm-delete-library", {
              defaultValue: "Delete library, its content and its notes",
            })}
          </Button>
        ) : (
          <Button
            variant="ghost"
            tone="danger"
            icon="delete"
            onClick={() => {
              confirmingDeleteLibrary.value = true;
            }}
          >
            {t("custom-content-delete-library", {
              defaultValue: "Delete library",
            })}
          </Button>
        )}
        <span className="sb-cz-footer-spacer" />
        <Button
          disabled={busy}
          title={t("custom-content-cleanup-titles-hint", {
            defaultValue:
              "Takes the website's name off item titles, like “Good Things – Grace Church” becoming “Good Things”.",
          })}
          onClick={() =>
            void run(async () => {
              const count = await customContent.cleanupTitles();
              state.app.toast(
                count > 0
                  ? t("custom-content-titles-cleaned", {
                      count,
                      defaultValue: "Cleaned up {{count}} titles",
                    })
                  : t("custom-content-titles-already-clean", {
                      defaultValue: "No titles needed cleaning up",
                    })
              );
            })
          }
        >
          {t("custom-content-cleanup-titles", {
            defaultValue: "Cleanup titles",
          })}
        </Button>
        <Button
          disabled={busy}
          title={t("custom-content-rebuild-hint", {
            defaultValue:
              "Rewrites what Discover shows from your items, in case a publish was interrupted.",
          })}
          onClick={() =>
            void run(async () => {
              await customContent.rebuildIndex();
              state.app.toast(
                t("custom-content-rebuilt", {
                  defaultValue: "Discover is up to date",
                })
              );
            })
          }
        >
          {t("custom-content-rebuild", { defaultValue: "Rebuild index" })}
        </Button>
      </footer>
    </div>
  );
}

function ItemForm(props: {
  state: SeedBibleState;
  draft: ItemDraft;
  books: TranslationBook[] | undefined;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: ContentItemInput, publish: boolean) => Promise<void>;
}) {
  const { state, books, busy } = props;
  const { t } = useI18n();
  const form = useSignal<ItemDraft>(props.draft);
  const manifest = state.customContent.manifest.value;
  const parsed = parsePassages(form.value.verses, books);
  const isNew = !form.value.id;

  const set =
    (field: keyof ItemDraft) =>
    (value: string): void => {
      form.value = { ...form.value, [field]: value };
    };

  const translations = state.bibleData.availableTranslations.value;
  const needsTranslation = !isAudienceComplete({
    filter: form.value.filter,
    translation: form.value.translation,
  });

  const canSave =
    !busy &&
    form.value.url.trim() !== "" &&
    form.value.title.trim() !== "" &&
    parsed.unrecognized.length === 0 &&
    !needsTranslation;
  const canPublish = canSave && parsed.references.length > 0;

  const submit = (publish: boolean) => {
    const current = form.value;
    void props.onSave(
      {
        id: current.id,
        url: current.url,
        title: current.title,
        description: current.description,
        image: current.image,
        author: current.author,
        categoryIds: current.categoryId ? [current.categoryId] : [],
        references: parsed.references,
        language: current.language,
        // Only kept while it's what decides who sees the item, so switching
        // back to the language filter doesn't leave a stale translation.
        translation:
          current.filter === "translation" ? current.translation : "",
        filter: current.filter,
        featured: current.featured,
        featuredOnToday: current.featuredOnToday,
      },
      publish
    );
  };

  return (
    <div className="sb-settings-page sb-cz-page">
      <form
        className="sb-settings-section sb-cz-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (form.value.published ? canPublish : canSave) {
            submit(form.value.published);
          }
        }}
      >
        <h3 className="sb-settings-subheading">
          {isNew
            ? t("custom-content-new-item", { defaultValue: "Add content" })
            : t("custom-content-edit-item-title", {
                defaultValue: "Edit content",
              })}
        </h3>
        <TextField
          id="sb-ccl-url"
          className="sb-ccl-field"
          label={t("custom-content-url", { defaultValue: "Link" })}
          type="url"
          required
          maxLength={2048}
          placeholder="https://"
          value={form.value.url}
          onValueInput={set("url")}
        />
        <TextField
          id="sb-ccl-title"
          className="sb-ccl-field"
          label={t("custom-content-title", { defaultValue: "Title" })}
          required
          maxLength={300}
          value={form.value.title}
          onValueInput={set("title")}
        />
        <TextField
          id="sb-ccl-description"
          className="sb-ccl-field"
          label={t("custom-content-description", {
            defaultValue: "Description",
          })}
          multiline
          rows={4}
          maxLength={2000}
          value={form.value.description}
          onValueInput={set("description")}
        />
        <TextField
          id="sb-ccl-verses"
          className="sb-ccl-field"
          label={t("custom-content-verses", {
            defaultValue: "Passages it covers",
          })}
          hint={t("custom-content-verses-hint", {
            defaultValue:
              "Separate passages with a semicolon, e.g. John 10:1-18; Psalm 23",
          })}
          value={form.value.verses}
          onValueInput={set("verses")}
          invalid={parsed.unrecognized.length > 0}
          aria-describedby="sb-ccl-verses-status"
        />
        <p id="sb-ccl-verses-status" className="sb-cz-hint" aria-live="polite">
          {parsed.unrecognized.length > 0 ? (
            <span className="sb-ccl-error">
              {t("custom-content-verses-unrecognized", {
                passages: parsed.unrecognized.join("; "),
                defaultValue: "Not a passage we recognize: {{passages}}",
              })}
            </span>
          ) : parsed.references.length > 0 ? (
            t("custom-content-verses-recognized", {
              passages: parsed.references
                .map((reference) => formatReference(reference, books))
                .join("; "),
              defaultValue: "Shows on: {{passages}}",
            })
          ) : null}
        </p>
        <SelectField
          id="sb-ccl-category"
          className="sb-ccl-field"
          label={t("custom-content-category", { defaultValue: "Category" })}
          value={form.value.categoryId}
          onValueChange={set("categoryId")}
        >
          <option value="">
            {t("custom-content-other", { defaultValue: "Other" })}
          </option>
          {manifest?.categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          id="sb-ccl-language"
          className="sb-ccl-field"
          label={t("custom-content-language", { defaultValue: "Language" })}
          value={form.value.language}
          onValueChange={set("language")}
        >
          <option value="">
            {t("custom-content-language-unset", {
              defaultValue: "Not set",
            })}
          </option>
          <LanguageOptions selected={form.value.language} />
        </SelectField>
        <AudienceField
          id="sb-ccl-filter"
          value={{
            filter: form.value.filter,
            ...(form.value.translation
              ? { translation: form.value.translation }
              : {}),
          }}
          translations={translations}
          defaultHint={
            form.value.language
              ? t("custom-content-visibility-default-hint", {
                  language: languageName(form.value.language),
                  defaultValue:
                    "Shown only to readers whose app or Bible is in {{language}}.",
                })
              : t("custom-content-visibility-no-language-hint", {
                  defaultValue:
                    "With no language set, everyone reading its passages sees it.",
                })
          }
          onChange={(next, picked) => {
            // A translation fills in the language when none was set.
            const language =
              form.value.language ||
              (picked ? translationLanguage(picked) : null) ||
              "";
            form.value = {
              ...form.value,
              filter: next.filter ?? "default",
              translation: next.translation ?? "",
              language,
            };
          }}
        />
        <div className="sb-ccl-field">
          <Checkbox
            label={t("custom-content-featured-label", {
              defaultValue: "Feature it at the top of the reader",
            })}
            checked={form.value.featured}
            onToggled={(featured) => {
              form.value = { ...form.value, featured };
            }}
            aria-describedby="sb-ccl-featured-hint"
          />
          <p id="sb-ccl-featured-hint" className="sb-cz-hint">
            {t("custom-content-featured-hint", {
              defaultValue:
                "Readers see it above the chapter heading on its passages, under “From” your branding's name.",
            })}
          </p>
        </div>
        <div className="sb-ccl-field">
          <Checkbox
            label={t("custom-content-featured-today-label", {
              defaultValue: "Feature it on the Today screen",
            })}
            checked={form.value.featuredOnToday}
            onToggled={(featuredOnToday) => {
              form.value = { ...form.value, featuredOnToday };
            }}
            aria-describedby="sb-ccl-featured-today-hint"
          />
          <p id="sb-ccl-featured-today-hint" className="sb-cz-hint">
            {t("custom-content-featured-today-hint", {
              defaultValue:
                "Readers see it in your Today screen's “Featured content” section, if you've added one.",
            })}
          </p>
        </div>
        <TextField
          id="sb-ccl-author"
          className="sb-ccl-field"
          label={t("custom-content-author", { defaultValue: "Author" })}
          maxLength={200}
          value={form.value.author}
          onValueInput={set("author")}
        />
        <TextField
          id="sb-ccl-image"
          className="sb-ccl-field"
          label={t("custom-content-image", {
            defaultValue: "Image link (optional)",
          })}
          type="url"
          maxLength={2048}
          placeholder="https://"
          value={form.value.image}
          onValueInput={set("image")}
        />
      </form>

      <footer className="sb-cz-footer">
        <Button onClick={props.onCancel}>
          {t("cancel", { defaultValue: "Cancel" })}
        </Button>
        <span className="sb-cz-footer-spacer" />
        {form.value.published ? (
          <Button
            variant="primary"
            disabled={!canPublish}
            onClick={() => submit(true)}
          >
            {t("save", { defaultValue: "Save" })}
          </Button>
        ) : (
          <>
            <Button disabled={!canSave} onClick={() => submit(false)}>
              {t("custom-content-save-draft", { defaultValue: "Save draft" })}
            </Button>
            <Button
              variant="primary"
              disabled={!canPublish}
              onClick={() => submit(true)}
            >
              {t("custom-content-publish", { defaultValue: "Publish" })}
            </Button>
          </>
        )}
      </footer>
    </div>
  );
}

/**
 * Everything that can be added to a library, on a page of its own: links
 * shown beside the passages they cover (added by hand, pasted, or taken from
 * a website, a YouTube playlist or an RSS feed), and playlists and reading
 * plans, which have pages of their own. Each way of adding links opens its
 * form here; once it's under way, `onDone` goes back to the library with what
 * to tell the owner.
 */
function AddContentPage(props: {
  state: SeedBibleState;
  page: AddPage;
  books: TranslationBook[] | undefined;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  onPage: (page: AddPage | null) => void;
  onAddLink: () => void;
  onDone: (note: string | null) => void;
}) {
  const { state, page, books, run, onPage, onAddLink, onDone } = props;
  const { t } = useI18n();
  const canImport = state.customContent.canImport;
  const importing = useImportActive(state);
  const titles: Record<Exclude<AddPage, "choices">, string> = {
    links: t("custom-content-add-links", { defaultValue: "Add links" }),
    site: t("custom-content-add-from-site", {
      defaultValue: "Add from a website",
    }),
    playlist: t("custom-content-add-from-youtube", {
      defaultValue: "Add from a YouTube playlist",
    }),
    feed: t("custom-content-add-from-feed", {
      defaultValue: "Add from an RSS feed",
    }),
  };
  const importRunning = importing && (
    <p className="sb-cz-hint" role="status">
      {t("custom-content-add-import-running", {
        defaultValue:
          "An import is running. You can start another once it's done.",
      })}
    </p>
  );

  const header = (title: string, back: "choices" | null) => (
    <div className="sb-ccl-add-header">
      <IconButton
        icon="arrow_back"
        label={t("back", { defaultValue: "Back" })}
        onClick={() => onPage(back)}
      />
      <h3 className="sb-settings-subheading">{title}</h3>
    </div>
  );

  if (page !== "choices") {
    return (
      <div className="sb-settings-page sb-cz-page">
        <section className="sb-settings-section sb-cz-body">
          {header(titles[page], "choices")}
          {page === "links" && (
            <div className="sb-ccl-add-manual">
              <span className="sb-cz-hint">
                {t("custom-content-add-links-manual-hint", {
                  defaultValue:
                    "Add one sermon, video or article and the passages it covers, or paste many below.",
                })}
              </span>
              <Button icon="add_link" onClick={onAddLink}>
                {t("custom-content-add-link", {
                  defaultValue: "Add a link",
                })}
              </Button>
            </div>
          )}
          {page === "feed" ? (
            <>
              <p className="sb-cz-hint">
                {t("custom-content-feeds-hint", {
                  defaultValue:
                    "Follow the feed of a podcast, blog or video channel, and new entries are added to your library by themselves.",
                })}
              </p>
              <AddFeedForm
                state={state}
                categories={
                  state.customContent.manifest.value?.categories ?? []
                }
                run={run}
                onFollowed={(title) =>
                  onDone(
                    t("custom-content-feed-followed", {
                      title,
                      defaultValue:
                        "Now following {{title}}. Its entries are added to your library by themselves.",
                    })
                  )
                }
              />
            </>
          ) : (
            importRunning || (
              <ImportForm
                state={state}
                kind={page}
                books={books}
                run={run}
                onStarted={onDone}
              />
            )
          )}
        </section>
      </div>
    );
  }

  const option = (props: {
    icon: string;
    title: string;
    hint: string;
    disabled?: boolean;
    onClick: () => void;
  }) => (
    <li>
      <button
        type="button"
        className="sb-ccl-add-option"
        disabled={props.disabled}
        onClick={props.onClick}
      >
        <MaterialIcon className="sb-ccl-add-option-icon" aria-hidden="true">
          {props.icon}
        </MaterialIcon>
        <span className="sb-ccl-add-option-text">
          <span className="sb-ccl-add-option-title">{props.title}</span>
          <span className="sb-ccl-add-option-hint">{props.hint}</span>
        </span>
      </button>
    </li>
  );

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body">
        {header(
          t("custom-content-add-item", { defaultValue: "Add content" }),
          null
        )}
        <div className="sb-cz-group">
          <h4 className="sb-ccl-list-heading">
            {t("custom-content-links-heading", {
              defaultValue: "Links shown beside passages",
            })}
          </h4>
          {canImport && importRunning}
          <ul className="sb-ccl-add-options">
            {option({
              icon: "add_link",
              title: titles.links,
              hint: canImport
                ? t("custom-content-add-links-hint", {
                    defaultValue:
                      "One sermon, video or article by hand, or many at once from a list or CSV file.",
                  })
                : t("custom-content-add-link-hint", {
                    defaultValue:
                      "One sermon, video or article, and the passages it covers.",
                  }),
              // With nothing to import through, a link is added by hand.
              onClick: canImport ? () => onPage("links") : onAddLink,
            })}
            {canImport && (
              <>
                {option({
                  icon: "language",
                  title: titles.site,
                  hint: t("custom-content-add-site-hint", {
                    defaultValue:
                      "Pick pages from your website, like its sermon archive.",
                  }),
                  disabled: importing,
                  onClick: () => onPage("site"),
                })}
                {option({
                  icon: "smart_display",
                  title: titles.playlist,
                  hint: t("custom-content-add-youtube-hint", {
                    defaultValue: "Every video in a YouTube playlist.",
                  }),
                  disabled: importing,
                  onClick: () => onPage("playlist"),
                })}
                {option({
                  icon: "rss_feed",
                  title: titles.feed,
                  hint: t("custom-content-add-feed-hint", {
                    defaultValue:
                      "A podcast, blog or channel, with new entries added as they're published.",
                  }),
                  onClick: () => onPage("feed"),
                })}
              </>
            )}
          </ul>
        </div>
        <div className="sb-cz-group">
          <h4 className="sb-ccl-list-heading">
            {t("custom-content-collections", {
              defaultValue: "Playlists & reading plans",
            })}
          </h4>
          <ul className="sb-ccl-add-options">
            {option({
              icon: "queue_music",
              title: t("custom-content-new-playlist", {
                defaultValue: "New playlist",
              }),
              hint: t("custom-content-add-playlist-hint", {
                defaultValue:
                  "Passages, notes and videos to go through in order, with a link to share.",
              }),
              onClick: state.createLibraryPlaylist,
            })}
            {option({
              icon: "menu_book",
              title: t("custom-content-new-reading-plan", {
                defaultValue: "New reading plan",
              }),
              hint: t("custom-content-add-reading-plan-hint", {
                defaultValue:
                  "Readings spread over days, at a pace each reader picks.",
              }),
              onClick: state.createLibraryReadingPlan,
            })}
          </ul>
        </div>
        <div className="sb-cz-group">
          <h4 className="sb-ccl-list-heading">
            {t("custom-content-notes-heading", { defaultValue: "Notes" })}
          </h4>
          <ul className="sb-ccl-add-options">
            {option({
              icon: "edit_note",
              title: t("custom-content-new-note", {
                defaultValue: "New note",
              }),
              hint: t("custom-content-add-note-hint", {
                defaultValue:
                  "A note on the passage you're reading, shown in Discover to everyone who uses this Custom Branding.",
              }),
              onClick: state.createLibraryAnnotation,
            })}
          </ul>
        </div>
      </section>
    </div>
  );
}

/** The ways to import many links at once, each a page of its own. */
type ImportKind = "links" | "playlist" | "site";

/** The "Add content" page: its list of choices, or one way of adding links. */
type AddPage = "choices" | ImportKind | "feed";

/** The import running or just finished, or the website pages to pick from. */
function ImportStatus(props: {
  state: SeedBibleState;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { state, run } = props;
  if (state.customContent.siteImport.value) {
    return <SiteLookup state={state} run={run} />;
  }
  return state.customContent.importProgress.value ? (
    <ImportProgressBanner state={state} run={run} />
  ) : null;
}

/** Whether an import is running, which keeps another from starting. */
function useImportActive(state: SeedBibleState): boolean {
  const progress = state.customContent.importProgress.value;
  return !!progress && ACTIVE_IMPORT_STATUSES.includes(progress.status);
}

/**
 * One way of importing links: pasted one per line or from a CSV, a YouTube
 * playlist, or a website. The import service fills in each link's details in
 * the background and adds it for review, so it keeps going after the editor
 * closes. `onStarted` runs once an import is under way, with what to tell the
 * owner about it.
 */
function ImportForm(props: {
  state: SeedBibleState;
  kind: ImportKind;
  books: TranslationBook[] | undefined;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  onStarted: (note: string | null) => void;
}) {
  const { state, kind, books, run, onStarted } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const links = useSignal("");
  const language = useSignal("");
  const audience = useSignal<ImportAudience>({});
  const audienceReady = isAudienceComplete(audience.value);
  const message = useSignal<string | null>(null);
  const isStarting = useSignal(false);
  const csvInput = useRef<HTMLInputElement>(null);

  const start = async (parsed: ParsedImport) => {
    if (parsed.entries.length === 0) {
      message.value = t("custom-content-import-nothing", {
        defaultValue:
          "No links to import. Each link must start with http:// or https://.",
      });
      return;
    }
    isStarting.value = true;
    try {
      await run(async () => {
        const summary = await customContent.importEntries(parsed.entries, {
          books,
          ...(language.value ? { language: language.value } : {}),
          translations: state.bibleData.availableTranslations.value,
          audience: audience.value,
        });
        const notes = [
          t("custom-content-import-queued", {
            count: summary.queued,
            defaultValue: "{{count}} links are being imported.",
          }),
        ];
        const skipped = summary.alreadyInLibrary + parsed.duplicates;
        if (skipped > 0) {
          notes.push(
            t("custom-content-import-skipped", {
              count: skipped,
              defaultValue:
                "{{count}} were already in your library or listed twice.",
            })
          );
        }
        if (parsed.invalid.length > 0) {
          notes.push(
            t("custom-content-import-invalid", {
              count: parsed.invalid.length,
              defaultValue: "{{count}} weren't links and were left out.",
            })
          );
        }
        if (summary.unknownCategories.length > 0) {
          notes.push(
            t("custom-content-import-unknown-categories", {
              names: summary.unknownCategories.join(", "),
              defaultValue:
                "Categories not in your library were left off: {{names}}.",
            })
          );
        }
        if (summary.unrecognizedLanguages.length > 0) {
          notes.push(
            t("custom-content-import-unknown-languages", {
              names: summary.unrecognizedLanguages.join(", "),
              defaultValue:
                "Languages we didn't recognize, so they were found automatically: {{names}}.",
            })
          );
        }
        if (summary.unrecognizedTranslations.length > 0) {
          notes.push(
            t("custom-content-import-unknown-translations", {
              names: summary.unrecognizedTranslations.join(", "),
              defaultValue:
                "Translations Seed Bible doesn't offer, so those links are shown by language instead: {{names}}.",
            })
          );
        }
        if (summary.unrecognizedPassages.length > 0) {
          notes.push(
            t("custom-content-import-unknown-passages", {
              passages: summary.unrecognizedPassages.join("; "),
              defaultValue: "Passages we didn't recognize: {{passages}}.",
            })
          );
        }
        links.value = "";
        onStarted(notes.join(" "));
      });
    } finally {
      isStarting.value = false;
    }
  };

  return (
    <div className="sb-ccl-import">
      {kind === "site" && (
        <SiteImportForm state={state} run={run} onStarted={onStarted} />
      )}
      {kind === "playlist" && (
        <PlaylistImportForm
          state={state}
          books={books}
          run={run}
          onImported={onStarted}
        />
      )}
      {kind === "links" && (
        <>
          <TextField
            id="sb-ccl-import-links"
            label={t("custom-content-import-links", {
              defaultValue: "Import links, one per line",
            })}
            multiline
            rows={4}
            placeholder={t("custom-content-import-links-placeholder", {
              defaultValue:
                "https://www.youtube.com/watch?v=…\nhttps://example.org/sermons/…",
            })}
            value={links.value}
            onValueInput={(value) => {
              links.value = value;
            }}
          />
          <ImportLanguageField
            id="sb-ccl-import-language"
            value={language.value}
            hint={t("custom-content-import-language-links-hint", {
              defaultValue:
                "Left on Find automatically, each link gets the language its page names, if it names one. A CSV's language column wins over this.",
            })}
            onChange={(value) => {
              language.value = value;
            }}
          />
          <ImportAudienceField
            id="sb-ccl-import-audience"
            csv
            value={audience.value}
            translations={state.bibleData.availableTranslations.value}
            onChange={(value) => {
              audience.value = value;
            }}
          />
          <div className="sb-ccl-import-actions">
            <Button
              variant="primary"
              disabled={
                isStarting.value || !links.value.trim() || !audienceReady
              }
              onClick={() => void start(parsePastedLinks(links.value))}
            >
              {t("custom-content-import-start", {
                defaultValue: "Import links",
              })}
            </Button>
            <Button
              disabled={isStarting.value || !audienceReady}
              onClick={() => csvInput.current?.click()}
            >
              {t("custom-content-import-csv", { defaultValue: "Upload CSV" })}
            </Button>
            <input
              ref={csvInput}
              type="file"
              accept=".csv,text/csv"
              hidden
              disabled={isStarting.value}
              onChange={async (event) => {
                const input = event.currentTarget as HTMLInputElement;
                const file = input.files?.[0];
                input.value = "";
                if (!file) {
                  return;
                }
                const parsed = parseImportCsv(await file.text());
                if (!parsed) {
                  message.value = t("custom-content-import-csv-no-url", {
                    defaultValue:
                      'The CSV needs a header row with a "url" column.',
                  });
                  return;
                }
                await start(parsed);
              }}
            />
          </div>
          <p className="sb-cz-hint">
            {t("custom-content-import-csv-hint", {
              defaultValue:
                "A CSV can also have title, description, author, categories, passages, language and translation columns. A translation (its abbreviation, like BSB) shows that link only to readers of it. Separate several categories or passages with a semicolon.",
            })}
          </p>
        </>
      )}
      {message.value && (
        <p className="sb-cz-hint" role="status">
          {message.value}
        </p>
      )}
    </div>
  );
}

function ImportProgressBanner(props: {
  state: SeedBibleState;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { state, run } = props;
  const { t } = useI18n();
  const progress = state.customContent.importProgress.value;
  // A website lookup that ended before any page was picked imported nothing to report.
  if (
    !progress ||
    (progress.kind === "site" &&
      progress.total === 0 &&
      !ACTIVE_IMPORT_STATUSES.includes(progress.status))
  ) {
    return null;
  }
  const settled = progress.done + progress.failed;
  const percent =
    progress.total > 0 ? Math.round((settled / progress.total) * 100) : 0;

  if (progress.status === "paused_signin") {
    return (
      <div className="sb-ccl-progress" role="status">
        <p className="sb-ccl-progress-text">
          {t("custom-content-import-paused", {
            settled,
            total: progress.total,
            defaultValue:
              "This import paused at {{settled}} of {{total}} because your session ended. Continue it with your current session?",
          })}
        </p>
        <div className="sb-ccl-import-actions">
          <Button
            variant="primary"
            onClick={() => void run(() => state.customContent.resumeImport())}
          >
            {t("custom-content-import-resume", { defaultValue: "Continue" })}
          </Button>
          <Button
            onClick={() => void run(() => state.customContent.cancelImport())}
          >
            {t("custom-content-import-cancel", {
              defaultValue: "Cancel import",
            })}
          </Button>
        </div>
      </div>
    );
  }

  if (progress.status === "listing" || progress.status === "awaiting_pick") {
    return (
      <div className="sb-ccl-progress" role="status">
        <p className="sb-ccl-progress-text">
          {t("custom-content-site-looking", {
            defaultValue: "Looking up your website in Common Crawl…",
          })}
        </p>
        <Button
          variant="ghost"
          onClick={() => void run(() => state.customContent.cancelImport())}
        >
          {t("custom-content-import-cancel", { defaultValue: "Cancel import" })}
        </Button>
      </div>
    );
  }

  if (progress.status === "running") {
    return (
      <div className="sb-ccl-progress" role="status">
        <p className="sb-ccl-progress-text">
          {t("custom-content-import-running", {
            settled,
            total: progress.total,
            failed: progress.failed,
            defaultValue:
              "Importing {{settled}} of {{total}} · {{failed}} failed. This keeps going if you close this page.",
          })}
        </p>
        <div
          className="sb-ccl-progress-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div style={{ width: `${percent}%` }} />
        </div>
        <Button
          variant="ghost"
          onClick={() => void run(() => state.customContent.cancelImport())}
        >
          {t("custom-content-import-cancel", { defaultValue: "Cancel import" })}
        </Button>
      </div>
    );
  }

  return (
    <p className="sb-ccl-progress-text" role="status">
      {progress.status === "done"
        ? t("custom-content-import-done", {
            done: progress.done,
            failed: progress.failed,
            defaultValue:
              "Import finished: {{done}} added for review, {{failed}} couldn't be imported.",
          })
        : t("custom-content-import-stopped", {
            done: progress.done,
            defaultValue:
              "Import stopped after adding {{done}} links for review.",
          })}
    </p>
  );
}

type ItemSortKey = "title" | "status" | "updated";

/**
 * When an item last changed: the time for today, else the date, with the
 * year only when it isn't this one. A date rather than "5 minutes ago",
 * which would go stale while the table sits open.
 */
/** Items that need the owner come first when sorting by status. */
const STATUS_ORDER: ContentItem["status"][] = [
  "failed",
  "needs_review",
  "pending",
  "draft",
  "published",
];

function rowTitle(row: LibraryRow): string {
  return row.kind === "item"
    ? row.item.title || row.item.url
    : annotationPlainText(row.note);
}

function rowStatus(row: LibraryRow): ContentItem["status"] {
  return row.kind === "item" ? row.item.status : "published";
}

function rowUpdatedAt(row: LibraryRow): number {
  return row.kind === "item"
    ? row.item.updatedAt
    : (row.note.data.updatedAtMs ?? row.note.data.createdAtMs ?? 0);
}

function compareRows(a: LibraryRow, b: LibraryRow, key: ItemSortKey) {
  switch (key) {
    case "title":
      return rowTitle(a).localeCompare(rowTitle(b), undefined, {
        sensitivity: "base",
        numeric: true,
      });
    case "status":
      return (
        STATUS_ORDER.indexOf(rowStatus(a)) - STATUS_ORDER.indexOf(rowStatus(b))
      );
    case "updated":
      return rowUpdatedAt(a) - rowUpdatedAt(b);
  }
}

/**
 * The row's details on one line, "Sermons · John 10 +1 · Dec 2", which stands
 * in for the category, passage and date columns when the pane is too narrow
 * for them.
 */
function ItemSummary(props: {
  item: ContentItem;
  categoryName: string;
  books: TranslationBook[] | undefined;
  updated: string;
}) {
  const { t } = useI18n();
  const [first, ...rest] = props.item.references;
  return (
    <span className="sb-ccl-item-meta sb-ccl-item-summary">
      <span dir="auto">{props.categoryName}</span>
      {" · "}
      {first ? (
        <span>
          {formatReference(first, props.books)}
          {rest.length > 0 &&
            ` ${t("custom-content-more-passages", {
              extra: rest.length,
              defaultValue: "+{{extra}}",
            })}`}
        </span>
      ) : (
        <span className="sb-ccl-item-missing">
          {t("custom-content-no-verses", { defaultValue: "No passages yet" })}
        </span>
      )}
      {" · "}
      {props.updated}
    </span>
  );
}

/**
 * The library's items and notes as a table, one row each, sortable by title,
 * status and last change. Without a chosen sort it lists the newest added
 * first. A narrow pane shows each row as a compact list entry instead.
 */
function ItemsTable(props: {
  state: SeedBibleState;
  /** The items and notes the filters let through. */
  rows: LibraryRow[];
  visibleCount: number;
  /** Ids of the ticked items, for the group actions. */
  selected: Signal<ReadonlySet<string>>;
  categories: ContentCategory[];
  books: TranslationBook[] | undefined;
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  onEdit: (item: ContentItem) => void;
  /** Opens a note in the reader's note editor. */
  onEditNote: (note: Annotation) => void;
  onDeleteNote: (note: Annotation) => void;
}) {
  const { customContent } = props.state;
  const { books, busy, run } = props;
  const { t, language } = useI18n();
  const sort = useSignal<{ key: ItemSortKey; descending: boolean } | null>(
    null
  );
  const confirmingDelete = useSignal<string | null>(null);
  const categoryNames = new Map(props.categories.map((c) => [c.id, c.name]));
  const translations = props.state.bibleData.availableTranslations.value;
  const audienceLabel = (item: ContentItem) =>
    itemAudienceLabel(t, item, translations);
  const editLabel = t("custom-content-edit-item", { defaultValue: "Edit" });
  const suggestLabel = t("custom-content-suggest-with-ai", {
    defaultValue: "Suggest with AI",
  });
  const deleteLabel = t("custom-content-delete-item", {
    defaultValue: "Delete",
  });
  // Shift-clicking a box ticks or unticks everything from the last one.
  const lastToggled = useRef<string | null>(null);
  const shiftHeld = useRef(false);

  const current = sort.value;
  const rows = current
    ? [...props.rows].sort(
        (a, b) => compareRows(a, b, current.key) * (current.descending ? -1 : 1)
      )
    : props.rows;
  const now = Date.now();
  const shown = rows.slice(0, props.visibleCount);
  // Only items can be ticked: the group actions are all for items.
  const itemsOf = (list: LibraryRow[]) =>
    list.flatMap((row) => (row.kind === "item" ? [row.item] : []));
  const items = itemsOf(props.rows);
  const shownItems = itemsOf(shown);
  const selected = props.selected.value;
  const chosen = items.filter((item) => selected.has(item.id));
  const allShownChosen =
    shownItems.length > 0 && shownItems.every((item) => selected.has(item.id));

  const toggle = (item: ContentItem, checked: boolean) => {
    const next = new Set(selected);
    const from = shiftHeld.current
      ? shown.findIndex((row) => row.id === lastToggled.current)
      : -1;
    const to = shown.findIndex((row) => row.id === item.id);
    const range =
      from >= 0 && to >= 0
        ? shown.slice(Math.min(from, to), Math.max(from, to) + 1)
        : [{ kind: "item" as const, id: item.id, item }];
    for (const row of range) {
      if (row.kind !== "item") {
        continue;
      }
      if (checked) {
        next.add(row.id);
      } else {
        next.delete(row.id);
      }
    }
    lastToggled.current = item.id;
    props.selected.value = next;
  };

  const sortHeader = (key: ItemSortKey, label: string) => {
    const active = current?.key === key;
    return (
      <th
        scope="col"
        aria-sort={
          active ? (current.descending ? "descending" : "ascending") : undefined
        }
      >
        <button
          type="button"
          className="sb-ccl-sort"
          onClick={() => {
            sort.value = {
              key,
              descending: active
                ? !current.descending
                : // The newest change is what an owner looks for first.
                  key === "updated",
            };
          }}
        >
          {label}
          <span className="material-symbols-outlined" aria-hidden="true">
            {active
              ? current.descending
                ? "arrow_downward"
                : "arrow_upward"
              : "unfold_more"}
          </span>
        </button>
      </th>
    );
  };

  // The same change as the group action, which keeps the rest of the item
  // (its status and passage-reading results) as it is.
  const setCategory = (item: ContentItem, categoryId: string) =>
    run(() => customContent.setItemsCategory([item.id], categoryId || null));

  return (
    <>
      {chosen.length > 0 && (
        <BulkActions
          state={props.state}
          chosen={chosen}
          categories={props.categories}
          busy={busy}
          run={run}
          onClear={() => {
            props.selected.value = new Set();
          }}
        />
      )}
      {allShownChosen && items.length > shownItems.length && (
        <p className="sb-ccl-select-all">
          {chosen.length < items.length ? (
            <>
              {t("custom-content-shown-selected", {
                count: shown.length,
                defaultValue_one: "All {{count}} item shown is selected.",
                defaultValue: "All {{count}} items shown are selected.",
              })}{" "}
              <Button
                variant="ghost"
                onClick={() => {
                  props.selected.value = new Set(items.map((item) => item.id));
                }}
              >
                {t("custom-content-select-all-matching", {
                  count: items.length,
                  defaultValue: "Select all {{count}}",
                })}
              </Button>
            </>
          ) : (
            <>
              {t("custom-content-all-selected", {
                count: items.length,
                defaultValue_one: "All {{count}} item is selected.",
                defaultValue: "All {{count}} items are selected.",
              })}{" "}
              <Button
                variant="ghost"
                onClick={() => {
                  props.selected.value = new Set();
                }}
              >
                {t("custom-content-clear-selection", {
                  defaultValue: "Clear selection",
                })}
              </Button>
            </>
          )}
        </p>
      )}
      <div className="sb-ccl-table-wrap">
        <table className="sb-ccl-table">
          <caption className="sb-visually-hidden">
            {t("custom-content-items-caption", {
              defaultValue: "Content items",
            })}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="sb-ccl-select">
                <Checkbox
                  aria-label={t("custom-content-select-shown", {
                    defaultValue: "Select all items shown",
                  })}
                  checked={allShownChosen}
                  indeterminate={chosen.length > 0 && !allShownChosen}
                  onToggled={(checked) => {
                    props.selected.value = checked
                      ? new Set([
                          ...selected,
                          ...shownItems.map((item) => item.id),
                        ])
                      : new Set();
                  }}
                />
              </th>
              {sortHeader(
                "title",
                t("custom-content-column-title", { defaultValue: "Title" })
              )}
              {sortHeader(
                "status",
                t("custom-content-column-status", { defaultValue: "Status" })
              )}
              <th scope="col">
                {t("custom-content-category", { defaultValue: "Category" })}
              </th>
              <th scope="col">
                {t("custom-content-column-passages", {
                  defaultValue: "Passages",
                })}
              </th>
              {sortHeader(
                "updated",
                t("custom-content-column-updated", { defaultValue: "Updated" })
              )}
              <th scope="col">
                <span className="sb-visually-hidden">
                  {t("custom-content-column-actions", {
                    defaultValue: "Actions",
                  })}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              if (row.kind === "note") {
                return (
                  <NoteRow
                    key={row.id}
                    note={row.note}
                    books={books}
                    busy={busy}
                    now={now}
                    confirming={confirmingDelete.value === row.id}
                    onConfirmingChange={(confirming) => {
                      confirmingDelete.value = confirming ? row.id : null;
                    }}
                    onEdit={() => props.onEditNote(row.note)}
                    onDelete={() => props.onDeleteNote(row.note)}
                  />
                );
              }
              const item = row.item;
              const title = item.title || displayUrl(item.url);
              const isChosen = selected.has(item.id);
              const confirming = confirmingDelete.value === item.id;
              // The category Discover files it under; "" is "Other".
              const mainCategory =
                item.categoryIds.find((id) => categoryNames.has(id)) ?? "";
              const canSuggest =
                contentFeatures.aiSuggestions &&
                item.status !== "published" &&
                customContent.classifier.value !== null;
              const suggestBlocked =
                busy || customContent.aiRun.value?.running === true;
              const suggest = () =>
                void run(() => customContent.classifyItem(item.id));
              // Not held up by other saves: publishing applies at once, so
              // items can be published in a row.
              const publishBlocked =
                item.status !== "published" && item.references.length === 0;
              const togglePublished = () =>
                void run(() =>
                  customContent.setItemPublished(
                    item.id,
                    item.status !== "published"
                  )
                );
              const toggleFeatured = (place: FeaturedPlace) =>
                void run(() =>
                  customContent.setItemsFeatured(
                    [item.id],
                    place,
                    !item[FEATURED_FIELDS[place]]
                  )
                );
              const publishLabel =
                item.status === "published"
                  ? t("custom-content-unpublish", { defaultValue: "Unpublish" })
                  : t("custom-content-publish", { defaultValue: "Publish" });
              return (
                <tr
                  key={item.id}
                  className={`sb-ccl-item${isChosen ? " sb-ccl-item-chosen" : ""}${confirming ? " sb-ccl-item-confirming" : ""}`}
                >
                  <td className="sb-ccl-select">
                    <Checkbox
                      aria-label={t("custom-content-select-item", {
                        title,
                        defaultValue: "Select {{title}}",
                      })}
                      checked={isChosen}
                      onClick={(event: MouseEvent) => {
                        shiftHeld.current = event.shiftKey;
                      }}
                      onToggled={(checked) => {
                        toggle(item, checked);
                        shiftHeld.current = false;
                      }}
                    />
                  </td>
                  <th scope="row" className="sb-ccl-item-text">
                    <button
                      type="button"
                      className="sb-ccl-item-title"
                      dir="auto"
                      disabled={busy}
                      onClick={() => props.onEdit(item)}
                    >
                      {title}
                    </button>
                    <span
                      className="sb-ccl-item-meta sb-ccl-item-url"
                      dir="auto"
                    >
                      {displayUrl(item.url)}
                    </span>
                    {audienceLabel(item) && (
                      <span className="sb-ccl-item-meta">
                        {audienceLabel(item)}
                      </span>
                    )}
                    <ItemSummary
                      item={item}
                      categoryName={
                        categoryNames.get(mainCategory) ??
                        t("custom-content-other", { defaultValue: "Other" })
                      }
                      books={books}
                      updated={formatUpdated(item.updatedAt, language, now)}
                    />
                    {contentFeatures.aiSuggestions &&
                      item.classification?.status === "failed" && (
                        <span className="sb-ccl-item-meta sb-ccl-error">
                          {t("custom-content-ai-failed", {
                            defaultValue:
                              "The AI couldn't suggest anything for this item. Try again, or add passages yourself.",
                          })}
                        </span>
                      )}
                  </th>
                  <td className="sb-ccl-status-cell">
                    <span
                      className={`sb-ccl-status sb-ccl-status-${item.status}`}
                    >
                      {statusLabel(t, item.status)}
                    </span>
                    <FeaturedBadges
                      featured={item.featured}
                      featuredOnToday={item.featuredOnToday}
                    />
                  </td>
                  <td className="sb-ccl-category-cell">
                    <Select
                      size="sm"
                      className="sb-ccl-item-category"
                      aria-label={t("custom-content-item-category", {
                        title,
                        defaultValue: "Category for {{title}}",
                      })}
                      value={mainCategory}
                      // An import is still filling the item in.
                      disabled={busy || item.status === "pending"}
                      onValueChange={(value) => void setCategory(item, value)}
                    >
                      <option value="">
                        {t("custom-content-other", { defaultValue: "Other" })}
                      </option>
                      {props.categories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.name}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="sb-ccl-refs-cell">
                    <span className="sb-ccl-item-refs">
                      {item.references.length === 0 ? (
                        <span className="sb-ccl-item-meta">
                          {t("custom-content-no-verses", {
                            defaultValue: "No passages yet",
                          })}
                        </span>
                      ) : (
                        item.references.map((reference) => (
                          <ReferenceChip
                            key={formatReference(reference, books)}
                            reference={reference}
                            books={books}
                          />
                        ))
                      )}
                    </span>
                  </td>
                  <td className="sb-ccl-item-updated">
                    <time
                      dateTime={new Date(item.updatedAt).toISOString()}
                      title={new Date(item.updatedAt).toLocaleString(language)}
                    >
                      {formatUpdated(item.updatedAt, language, now)}
                    </time>
                  </td>
                  <td className="sb-ccl-actions-cell">
                    <div className="sb-ccl-item-actions">
                      {confirming ? (
                        <>
                          <Button
                            variant="primary"
                            tone="danger"
                            disabled={busy}
                            onClick={() => {
                              confirmingDelete.value = null;
                              void run(() => customContent.deleteItem(item.id));
                            }}
                          >
                            {t("custom-content-confirm-delete-item", {
                              defaultValue: "Confirm delete",
                            })}
                          </Button>
                          <Button
                            onClick={() => {
                              confirmingDelete.value = null;
                            }}
                          >
                            {t("cancel", { defaultValue: "Cancel" })}
                          </Button>
                        </>
                      ) : (
                        <>
                          {canSuggest && (
                            <Button
                              variant="ghost"
                              disabled={suggestBlocked}
                              onClick={suggest}
                            >
                              {suggestLabel}
                            </Button>
                          )}
                          <Button
                            disabled={busy}
                            onClick={() => props.onEdit(item)}
                          >
                            {editLabel}
                          </Button>
                          <Button
                            disabled={publishBlocked}
                            onClick={togglePublished}
                          >
                            {publishLabel}
                          </Button>
                          <IconButton
                            icon="delete"
                            size="sm"
                            disabled={busy}
                            label={deleteLabel}
                            onClick={() => {
                              confirmingDelete.value = item.id;
                            }}
                          />
                        </>
                      )}
                    </div>
                  </td>
                  <td className="sb-ccl-more-cell">
                    <ContextMenuWithButton
                      label={t("custom-content-item-more", {
                        title,
                        defaultValue: "More for {{title}}",
                      })}
                      icon="more_horiz"
                      size="md"
                      disabled={confirming}
                    >
                      <ContextMenuItem
                        disabled={busy}
                        onClick={() => props.onEdit(item)}
                      >
                        {editLabel}
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={publishBlocked}
                        onClick={togglePublished}
                      >
                        {publishLabel}
                      </ContextMenuItem>
                      <FeatureMenuItems
                        disabled={item.status === "pending"}
                        featured={item.featured}
                        featuredOnToday={item.featuredOnToday}
                        onToggle={toggleFeatured}
                      />
                      {canSuggest && (
                        <ContextMenuItem
                          disabled={suggestBlocked}
                          onClick={suggest}
                        >
                          {suggestLabel}
                        </ContextMenuItem>
                      )}
                      <div
                        role="group"
                        aria-label={t("custom-content-category", {
                          defaultValue: "Category",
                        })}
                        className="sb-ccl-menu-group"
                      >
                        <span
                          className="sb-ccl-menu-heading"
                          aria-hidden="true"
                        >
                          {t("custom-content-category", {
                            defaultValue: "Category",
                          })}
                        </span>
                        {[
                          ...props.categories,
                          {
                            id: "",
                            name: t("custom-content-other", {
                              defaultValue: "Other",
                            }),
                          },
                        ].map((category) => (
                          <ContextMenuItem
                            key={category.id}
                            role="menuitemradio"
                            aria-checked={mainCategory === category.id}
                            disabled={busy || item.status === "pending"}
                            onClick={() => {
                              if (mainCategory !== category.id) {
                                void setCategory(item, category.id);
                              }
                            }}
                          >
                            <MaterialIcon
                              aria-hidden="true"
                              className="sb-context-menu-item-icon sb-ccl-menu-check"
                            >
                              {mainCategory === category.id ? "check" : ""}
                            </MaterialIcon>
                            <span dir="auto">{category.name}</span>
                          </ContextMenuItem>
                        ))}
                      </div>
                      <ContextMenuItem
                        className="sb-ccl-menu-danger"
                        disabled={busy}
                        onClick={() => {
                          confirmingDelete.value = item.id;
                        }}
                      >
                        {deleteLabel}
                      </ContextMenuItem>
                    </ContextMenuWithButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Longest stretch of a note's text the table shows as its title. */
const NOTE_TITLE_LENGTH = 120;

/** Where a note is, as the table's passage chips show it. */
function notePassage(note: Annotation): ContentReference {
  const verses = annotationVerseNumbers(note);
  const first = verses[0];
  const last = verses[verses.length - 1];
  return {
    book: note.bookId,
    chapter: note.chapterNumber,
    ...(first !== undefined ? { verse: first } : {}),
    ...(last !== undefined && last !== first ? { endVerse: last } : {}),
    source: "owner",
    confidence: 1,
  };
}

/**
 * One of the branding's notes as a row of the content table. A note has no
 * category or draft to publish, so it can only be opened in the reader's
 * note editor, or deleted.
 */
function NoteRow(props: {
  note: Annotation;
  books: TranslationBook[] | undefined;
  busy: boolean;
  now: number;
  confirming: boolean;
  onConfirmingChange: (confirming: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { note, books, busy, confirming } = props;
  const { t, language } = useI18n();
  const text = annotationPlainText(note);
  const title = !text
    ? t("custom-content-note-empty", { defaultValue: "Empty note" })
    : text.length > NOTE_TITLE_LENGTH
      ? `${text.slice(0, NOTE_TITLE_LENGTH).trimEnd()}…`
      : text;
  const kind = t("custom-content-note-kind", { defaultValue: "Note" });
  const passage = formatReference(notePassage(note), books);
  const updatedAt = note.data.updatedAtMs ?? note.data.createdAtMs ?? null;
  const updated =
    updatedAt === null ? "" : formatUpdated(updatedAt, language, props.now);
  const editLabel = t("custom-content-edit-item", { defaultValue: "Edit" });
  const deleteLabel = t("custom-content-delete-item", {
    defaultValue: "Delete",
  });
  const startDelete = () => props.onConfirmingChange(true);
  return (
    <tr
      className={`sb-ccl-item sb-ccl-note${confirming ? " sb-ccl-item-confirming" : ""}`}
    >
      <td className="sb-ccl-select" />
      <th scope="row" className="sb-ccl-item-text">
        <button
          type="button"
          className="sb-ccl-item-title"
          dir="auto"
          onClick={props.onEdit}
        >
          {title}
        </button>
        <span className="sb-ccl-item-meta sb-ccl-item-summary">
          <span>{kind}</span>
          {" · "}
          <span>{passage}</span>
          {updated && (
            <>
              {" · "}
              {updated}
            </>
          )}
        </span>
      </th>
      <td className="sb-ccl-status-cell">
        <span className="sb-ccl-status sb-ccl-status-published">
          {statusLabel(t, "published")}
        </span>
      </td>
      <td className="sb-ccl-category-cell">
        <span className="sb-ccl-note-kind">
          <MaterialIcon aria-hidden="true" className="sb-ccl-note-kind-icon">
            edit_note
          </MaterialIcon>
          {kind}
        </span>
      </td>
      <td className="sb-ccl-refs-cell">
        <span className="sb-ccl-item-refs">
          <span className="sb-ccl-ref sb-ccl-ref-owner">{passage}</span>
        </span>
      </td>
      <td className="sb-ccl-item-updated">
        {updatedAt !== null && (
          <time
            dateTime={new Date(updatedAt).toISOString()}
            title={new Date(updatedAt).toLocaleString(language)}
          >
            {updated}
          </time>
        )}
      </td>
      <td className="sb-ccl-actions-cell">
        <div className="sb-ccl-item-actions">
          {confirming ? (
            <>
              <Button
                variant="primary"
                tone="danger"
                disabled={busy}
                onClick={() => {
                  props.onConfirmingChange(false);
                  props.onDelete();
                }}
              >
                {t("custom-content-confirm-delete-item", {
                  defaultValue: "Confirm delete",
                })}
              </Button>
              <Button onClick={() => props.onConfirmingChange(false)}>
                {t("cancel", { defaultValue: "Cancel" })}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={props.onEdit}>{editLabel}</Button>
              <IconButton
                icon="delete"
                size="sm"
                disabled={busy}
                label={deleteLabel}
                onClick={startDelete}
              />
            </>
          )}
        </div>
      </td>
      <td className="sb-ccl-more-cell">
        <ContextMenuWithButton
          label={t("custom-content-item-more", {
            title,
            defaultValue: "More for {{title}}",
          })}
          icon="more_horiz"
          size="md"
          disabled={confirming}
        >
          <ContextMenuItem onClick={props.onEdit}>{editLabel}</ContextMenuItem>
          <ContextMenuItem
            className="sb-ccl-menu-danger"
            disabled={busy}
            onClick={startDelete}
          >
            {deleteLabel}
          </ContextMenuItem>
        </ContextMenuWithButton>
      </td>
    </tr>
  );
}

/** Value of the group category menu's "No category" choice; category ids start with `cat_`. */
const NO_CATEGORY = "-";

/**
 * What can be done to every ticked item at once, shown above the table
 * while any are ticked. Each action says afterwards how many items it
 * changed, and why any were left as they were.
 */
function BulkActions(props: {
  state: SeedBibleState;
  chosen: ContentItem[];
  categories: ContentCategory[];
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  onClear: () => void;
}) {
  const { customContent, app } = props.state;
  const { chosen, busy, run } = props;
  const { t } = useI18n();
  const confirmingDelete = useSignal(false);
  // As on the rows, an item an import is still filling in is left alone.
  const ready = chosen.filter((item) => item.status !== "pending");
  const ids = ready.map((item) => item.id);
  const unpublished = ready.filter((item) => item.status !== "published");
  const withoutPassages = unpublished.filter(
    (item) => item.references.length === 0
  ).length;
  const canPublish = unpublished.length > withoutPassages;
  const canUnpublish = unpublished.length < ready.length;
  const canSuggest =
    contentFeatures.aiSuggestions &&
    customContent.classifier.value !== null &&
    unpublished.length > 0;

  const publish = (published: boolean) =>
    void run(async () => {
      const count = await customContent.setItemsPublished(ids, published);
      const done = published
        ? t("custom-content-bulk-published", {
            count,
            defaultValue_one: "Published {{count}} item.",
            defaultValue: "Published {{count}} items.",
          })
        : t("custom-content-bulk-unpublished", {
            count,
            defaultValue_one: "Unpublished {{count}} item.",
            defaultValue: "Unpublished {{count}} items.",
          });
      app.toast(
        published && withoutPassages > 0
          ? `${done} ${t("custom-content-bulk-no-passages", {
              count: withoutPassages,
              defaultValue_one:
                "{{count}} has no passages yet, so it was left as it is.",
              defaultValue:
                "{{count}} have no passages yet, so they were left as they are.",
            })}`
          : done
      );
    });

  const setCategory = (value: string) => {
    const category = props.categories.find((c) => c.id === value);
    if (!category && value !== NO_CATEGORY) {
      return;
    }
    void run(async () => {
      const count = await customContent.setItemsCategory(
        ids,
        category?.id ?? null
      );
      app.toast(
        category
          ? t("custom-content-bulk-category", {
              count,
              category: category.name,
              defaultValue_one: "Filed {{count}} item under {{category}}.",
              defaultValue: "Filed {{count}} items under {{category}}.",
            })
          : t("custom-content-bulk-no-category", {
              count,
              defaultValue_one: "Took the categories off {{count}} item.",
              defaultValue: "Took the categories off {{count}} items.",
            })
      );
    });
  };

  return (
    <div
      className="sb-ccl-bulk"
      role="group"
      aria-label={t("custom-content-bulk-actions", {
        defaultValue: "Change the selected items",
      })}
    >
      <span className="sb-ccl-bulk-count" aria-live="polite">
        {t("custom-content-selected-count", {
          count: chosen.length,
          defaultValue: "{{count}} selected",
        })}
      </span>
      {confirmingDelete.value ? (
        <>
          <Button
            variant="primary"
            tone="danger"
            disabled={busy}
            onClick={() => {
              confirmingDelete.value = false;
              void run(async () => {
                const count = await customContent.deleteItems(ids);
                props.onClear();
                app.toast(
                  t("custom-content-bulk-deleted", {
                    count,
                    defaultValue_one: "Deleted {{count}} item.",
                    defaultValue: "Deleted {{count}} items.",
                  })
                );
              });
            }}
          >
            {t("custom-content-bulk-confirm-delete", {
              count: ids.length,
              defaultValue_one: "Delete {{count}} item",
              defaultValue: "Delete {{count}} items",
            })}
          </Button>
          <Button
            onClick={() => {
              confirmingDelete.value = false;
            }}
          >
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
        </>
      ) : (
        <>
          <Button disabled={busy || !canPublish} onClick={() => publish(true)}>
            {t("custom-content-publish", { defaultValue: "Publish" })}
          </Button>
          <Button
            disabled={busy || !canUnpublish}
            onClick={() => publish(false)}
          >
            {t("custom-content-unpublish", { defaultValue: "Unpublish" })}
          </Button>
          <Select
            size="sm"
            className="sb-ccl-bulk-category"
            aria-label={t("custom-content-bulk-category-label", {
              defaultValue: "Set the category of the selected items",
            })}
            value=""
            disabled={busy || ids.length === 0}
            onValueChange={setCategory}
          >
            <option value="">
              {t("custom-content-bulk-category-prompt", {
                defaultValue: "Set category…",
              })}
            </option>
            {props.categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
            <option value={NO_CATEGORY}>
              {t("custom-content-other", { defaultValue: "Other" })}
            </option>
          </Select>
          {canSuggest && (
            <Button
              variant="ghost"
              disabled={busy || customContent.aiRun.value?.running === true}
              onClick={() =>
                void run(() =>
                  customContent.suggestWithAi(
                    unpublished.map((item) => item.id)
                  )
                )
              }
            >
              {t("custom-content-suggest-with-ai", {
                defaultValue: "Suggest with AI",
              })}
            </Button>
          )}
          <Button
            variant="ghost"
            tone="danger"
            icon="delete"
            disabled={busy || ids.length === 0}
            onClick={() => {
              confirmingDelete.value = true;
            }}
          >
            {t("custom-content-delete-item", { defaultValue: "Delete" })}
          </Button>
        </>
      )}
      <span className="sb-ccl-bulk-spacer" />
      <Button variant="ghost" onClick={props.onClear}>
        {t("custom-content-clear-selection", {
          defaultValue: "Clear selection",
        })}
      </Button>
    </div>
  );
}

/** A passage, marked by where it came from so the owner knows what to check. */
function ReferenceChip(props: {
  reference: ContentReference;
  books: TranslationBook[] | undefined;
}) {
  const { reference, books } = props;
  const { t } = useI18n();
  const unsure =
    reference.source === "ai" && reference.confidence < CONFIDENT_PASSAGE;
  const origin =
    reference.source === "explicit"
      ? t("custom-content-ref-explicit", {
          defaultValue: "Named in the content",
        })
      : reference.source === "ai"
        ? unsure
          ? t("custom-content-ref-unsure", {
              percent: Math.round(reference.confidence * 100),
              defaultValue: "Suggested, {{percent}}% sure. Please check it.",
            })
          : t("custom-content-ref-ai", {
              percent: Math.round(reference.confidence * 100),
              defaultValue: "Suggested, {{percent}}% sure",
            })
        : t("custom-content-ref-owner", { defaultValue: "Added by you" });
  return (
    <span
      className={`sb-ccl-ref sb-ccl-ref-${unsure ? "unsure" : reference.source}`}
      title={origin}
    >
      {formatReference(reference, books)}
      {unsure ? " ?" : ""}
      <span className="sb-visually-hidden"> ({origin})</span>
    </span>
  );
}

/**
 * Which chat provider suggests categories and passages for imported items.
 * The provider itself (an extension such as Apologist, with its key and
 * agent) is set up under Extensions, the same as for chat.
 */
function AiSuggestionsSettings(props: {
  state: SeedBibleState;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { state, run } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const manifest = customContent.manifest.value;
  if (!manifest) {
    return null;
  }
  const providers = customContent.classifierProviders.value;
  const chosen = manifest.classifierProviderId ?? "";
  const missing = chosen !== "" && !providers.some((p) => p.id === chosen);

  return (
    <div className="sb-cz-group">
      <h3 className="sb-settings-subheading">
        {t("custom-content-ai", { defaultValue: "AI suggestions" })}
      </h3>
      <SelectField
        id="sb-ccl-classifier"
        className="sb-ccl-field"
        label={t("custom-content-ai-provider", {
          defaultValue: "Suggest categories and passages with",
        })}
        hint={
          missing
            ? t("custom-content-ai-missing", {
                defaultValue:
                  "The chosen agent isn't available. Turn its extension on under Extensions.",
              })
            : providers.length === 0
              ? t("custom-content-ai-none-available", {
                  defaultValue:
                    "No installed agent can suggest yet. Turn on an agent such as Apologist under Extensions, with its key.",
                })
              : t("custom-content-ai-on-request", {
                  defaultValue:
                    "The AI is only asked when you press Suggest with AI. Passages named in the content are always found. Set up the agent and its key under Extensions, the same as for chat.",
                })
        }
        value={chosen}
        disabled={customContent.isSaving.value}
        onValueChange={(value) => {
          void run(() => customContent.setClassifier(value || null));
        }}
      >
        <option value="">
          {t("custom-content-ai-none", {
            defaultValue: "No AI: only passages named in the content",
          })}
        </option>
        {providers.map((provider) => (
          <option key={provider.id} value={provider.id}>
            {translateTitle(t, provider.name)}
          </option>
        ))}
        {missing && <option value={chosen}>{chosen}</option>}
      </SelectField>
      <Checkbox
        className="sb-ccl-checkbox"
        label={t("custom-content-ai-auto-publish-on-request", {
          defaultValue:
            "When you ask the AI, publish items without further review if every passage is named in the content or a confident suggestion",
        })}
        checked={manifest.autoPublish === true}
        disabled={customContent.isSaving.value || chosen === ""}
        onToggled={(checked) => {
          void run(() => customContent.setAutoPublish(checked));
        }}
      />
    </div>
  );
}

/** New categories the AI thought would fit, gathered across items, for the owner to add or ignore. */
function SuggestedCategories(props: {
  state: SeedBibleState;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { state, run } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const dismissed = useSignal<readonly string[]>([]);
  const manifest = customContent.manifest.value;
  if (!manifest) {
    return null;
  }
  const existing = new Set(
    manifest.categories.map((c) => c.name.trim().toLowerCase())
  );
  const counts = new Map<string, number>();
  for (const item of customContent.items.value) {
    for (const name of item.classification?.suggestedCategories ?? []) {
      const key = name.toLowerCase();
      if (!existing.has(key) && !dismissed.value.includes(key)) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
  }
  const suggestions = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  if (suggestions.length === 0) {
    return null;
  }
  return (
    <ul
      className="sb-ccl-suggestions"
      aria-label={t("custom-content-suggested-categories", {
        defaultValue: "Suggested categories",
      })}
    >
      {suggestions.map(([name, count]) => (
        <li key={name} className="sb-ccl-suggestion">
          <span>
            {t("custom-content-suggested-category", {
              name,
              count,
              defaultValue: "Suggested category: {{name}} ({{count}} items)",
            })}
          </span>
          <Button
            onClick={() => void run(() => customContent.addCategory(name))}
          >
            {t("custom-content-add-category", { defaultValue: "Add" })}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              dismissed.value = [...dismissed.value, name.toLowerCase()];
            }}
          >
            {t("custom-content-dismiss", { defaultValue: "Dismiss" })}
          </Button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Asking the AI about many items at once, and how that run is going. The AI
 * is only ever asked from here or an item's own button.
 */
function AiSuggestionsRun(props: {
  state: SeedBibleState;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { state, run } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const agent = customContent.classifier.value;
  const progress = customContent.aiRun.value;
  if (!agent) {
    return null;
  }
  const agentName = translateTitle(t, agent.name);

  if (progress?.running) {
    return (
      <div className="sb-ccl-progress" role="status">
        <p className="sb-ccl-progress-text">
          {t("custom-content-ai-running", {
            agent: agentName,
            done: progress.done,
            total: progress.total,
            failed: progress.failed,
            defaultValue:
              "Asking {{agent}}: {{done}} of {{total}} · {{failed}} failed. Keep this page open until it finishes.",
          })}
        </p>
        {progress.stopping ? (
          <p className="sb-cz-hint">
            {t("custom-content-ai-stopping", {
              defaultValue:
                "Stopping after the items already being asked about…",
            })}
          </p>
        ) : (
          <Button
            variant="ghost"
            onClick={() => customContent.stopSuggesting()}
          >
            {t("custom-content-ai-stop", { defaultValue: "Stop" })}
          </Button>
        )}
      </div>
    );
  }

  const candidates = customContent.aiCandidates.value;
  return (
    <div className="sb-ccl-progress">
      {progress && (
        <p className="sb-ccl-progress-text" role="status">
          {t("custom-content-ai-finished", {
            done: progress.done,
            failed: progress.failed,
            defaultValue:
              "AI suggestions finished for {{done}} items, {{failed}} failed.",
          })}
        </p>
      )}
      {candidates > 0 && (
        <Button onClick={() => void run(() => customContent.suggestWithAi())}>
          {t("custom-content-ai-suggest-all", {
            count: candidates,
            agent: agentName,
            defaultValue: "Suggest with {{agent}} for {{count}} items",
          })}
        </Button>
      )}
    </div>
  );
}

/**
 * Which chapters have published content, so owners can see the gaps they
 * might want to fill. Each book is a row of chapter squares.
 */
function CoverageSection(props: {
  chapters: Readonly<Record<string, number>>;
  books: TranslationBook[] | undefined;
}) {
  const { t } = useI18n();
  const open = useSignal(false);
  const onlyGaps = useSignal(false);
  const coverage = chapterCoverage(props.chapters);
  const shown = coverage.books.filter(
    (book) => !onlyGaps.value || book.covered < book.items.length
  );

  return (
    <div className="sb-cz-group sb-ccl-coverage">
      <h3 className="sb-settings-subheading">
        {t("custom-content-coverage", { defaultValue: "Coverage" })}
      </h3>
      <p className="sb-cz-hint">
        {t("custom-content-coverage-summary", {
          covered: coverage.covered.toLocaleString(),
          total: coverage.total.toLocaleString(),
          defaultValue: "Content on {{covered}} of {{total}} chapters.",
        })}
      </p>
      <div className="sb-ccl-filters">
        <button
          type="button"
          className="sb-ccl-filter"
          aria-expanded={open.value}
          onClick={() => {
            open.value = !open.value;
          }}
        >
          {open.value
            ? t("custom-content-coverage-hide", {
                defaultValue: "Hide books",
              })
            : t("custom-content-coverage-show", {
                defaultValue: "Show by book",
              })}
        </button>
        {open.value && (
          <button
            type="button"
            className="sb-ccl-filter"
            aria-pressed={onlyGaps.value}
            onClick={() => {
              onlyGaps.value = !onlyGaps.value;
            }}
          >
            {t("custom-content-coverage-gaps", {
              defaultValue: "Only books with gaps",
            })}
          </button>
        )}
      </div>
      {open.value && (
        <ul className="sb-ccl-coverage-books">
          {shown.map((book) => {
            const name = contentBookName(book.book, props.books);
            return (
              <li
                key={book.book}
                className="sb-ccl-coverage-book"
                data-empty={book.covered === 0 || undefined}
              >
                <span className="sb-ccl-coverage-name" dir="auto">
                  {name}
                </span>
                <span className="sb-ccl-coverage-count">
                  {t("custom-content-coverage-book", {
                    covered: book.covered,
                    total: book.items.length,
                    defaultValue: "{{covered}} of {{total}}",
                  })}
                </span>
                <span className="sb-ccl-coverage-chapters">
                  {book.items.map((count, i) => {
                    const label = t("custom-content-coverage-chapter", {
                      chapter: `${name} ${i + 1}`,
                      count,
                      defaultValue: "{{chapter}}: {{count}} items",
                    });
                    return (
                      <span
                        key={i}
                        className="sb-ccl-coverage-chapter"
                        data-covered={count > 0 || undefined}
                        title={label}
                        aria-label={label}
                        role="img"
                      />
                    );
                  })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** A page's address within its site, e.g. `/sermons/good-shepherd`. */
function sitePath(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

/** Splits typed path patterns, one per line or separated by commas. */
function splitPatterns(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((pattern) => pattern.trim())
    .filter(Boolean);
}

function SiteImportForm(props: {
  state: SeedBibleState;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  /** Runs once the site is being looked up, for the pages to be picked. */
  onStarted: (note: null) => void;
}) {
  const { state, run, onStarted } = props;
  const { customContent } = state;
  const { t, language: uiLanguage } = useI18n();
  const site = useSignal("");
  const include = useSignal("");
  const exclude = useSignal("");
  const language = useSignal("");
  const audience = useSignal<ImportAudience>({});
  const translations = state.bibleData.availableTranslations.value;
  const permission = useSignal(false);
  const isStarting = useSignal(false);
  const invalid = useSignal(false);
  const sources = customContent.manifest.value?.siteSources ?? [];

  const find = async () => {
    if (!parseSiteAddress(site.value)) {
      invalid.value = true;
      return;
    }
    invalid.value = false;
    isStarting.value = true;
    try {
      const started = await run(() =>
        customContent.startSiteImport({
          site: site.value,
          include: splitPatterns(include.value),
          exclude: splitPatterns(exclude.value),
          ...(language.value ? { language: language.value } : {}),
          audience: audience.value,
        })
      );
      if (started) {
        onStarted(null);
      }
    } finally {
      isStarting.value = false;
    }
  };

  return (
    <>
      <p className="sb-cz-hint">
        {t("custom-content-site-intro", {
          defaultValue:
            "We'll look your site up in Common Crawl, a public archive of the web, and list the pages it has saved. You choose which ones to import.",
        })}
      </p>
      <TextField
        id="sb-ccl-site"
        className="sb-ccl-field"
        label={t("custom-content-site-address", {
          defaultValue: "Website address",
        })}
        inputMode="url"
        placeholder="gracecommunity.org/sermons"
        value={site.value}
        invalid={invalid.value}
        aria-describedby={invalid.value ? "sb-ccl-site-error" : undefined}
        onValueInput={(value) => {
          site.value = value;
          invalid.value = false;
        }}
      />
      {invalid.value && (
        <p id="sb-ccl-site-error" className="sb-ccl-error" role="alert">
          {t("custom-content-error-invalid-site", {
            defaultValue:
              "Enter a website address, like gracecommunity.org/sermons.",
          })}
        </p>
      )}
      <TextField
        id="sb-ccl-site-include"
        className="sb-ccl-field"
        label={t("custom-content-site-include", {
          defaultValue: "Only pages under (optional)",
        })}
        placeholder="/sermons/"
        value={include.value}
        onValueInput={(value) => {
          include.value = value;
        }}
      />
      <TextField
        id="sb-ccl-site-exclude"
        className="sb-ccl-field"
        label={t("custom-content-site-exclude", {
          defaultValue: "Skip pages under (optional)",
        })}
        placeholder="/events/, /blog/"
        value={exclude.value}
        onValueInput={(value) => {
          exclude.value = value;
        }}
      />
      <ImportLanguageField
        id="sb-ccl-site-language"
        value={language.value}
        hint={t("custom-content-import-language-site-hint", {
          defaultValue:
            "Left on Find automatically, each page gets the language it's written in.",
        })}
        onChange={(value) => {
          language.value = value;
        }}
      />
      <ImportAudienceField
        id="sb-ccl-site-audience"
        value={audience.value}
        translations={translations}
        onChange={(value) => {
          audience.value = value;
        }}
      />
      <p className="sb-cz-hint">
        {t("custom-content-site-noise", {
          defaultValue:
            'Tag, category and "page 2" listing pages are skipped automatically.',
        })}
      </p>
      <Checkbox
        className="sb-ccl-check"
        label={t("custom-content-site-permission", {
          defaultValue:
            "I own this website or have permission to list its content in Seed Bible.",
        })}
        checked={permission.value}
        onToggled={(checked) => {
          permission.value = checked;
        }}
      />
      <div className="sb-ccl-import-actions">
        <Button
          variant="primary"
          disabled={
            isStarting.value ||
            !site.value.trim() ||
            !permission.value ||
            !isAudienceComplete(audience.value)
          }
          onClick={() => void find()}
        >
          {t("custom-content-site-find", { defaultValue: "Find pages" })}
        </Button>
      </div>
      {sources.length > 0 && (
        <div className="sb-ccl-sites">
          <h4 className="sb-ccl-sites-title">
            {t("custom-content-site-saved", { defaultValue: "Your websites" })}
          </h4>
          <ul className="sb-ccl-sites-list">
            {sources.map((source) => (
              <li key={source.id} className="sb-ccl-site">
                <span className="sb-ccl-site-name" dir="ltr">
                  {source.site}
                </span>
                <span className="sb-cz-hint">
                  {t("custom-content-site-last-imported", {
                    date: new Date(source.lastImportedAt).toLocaleDateString(
                      uiLanguage
                    ),
                    defaultValue: "Last imported {{date}}",
                  })}
                  {source.language && ` · ${languageName(source.language)}`}
                  {audienceLabel(t, source, translations) &&
                    ` · ${audienceLabel(t, source, translations)}`}
                </span>
                <Button
                  disabled={isStarting.value}
                  onClick={() =>
                    void run(() =>
                      customContent.checkSiteForNewPages(source.id)
                    ).then((started) => {
                      if (started) {
                        onStarted(null);
                      }
                    })
                  }
                >
                  {t("custom-content-site-check", {
                    defaultValue: "Check for new pages",
                  })}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/**
 * Importing a YouTube playlist: look it up, show which passage each video
 * was matched to from its title, then import them all.
 */
function PlaylistImportForm(props: {
  state: SeedBibleState;
  books: TranslationBook[] | undefined;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  onImported: (message: string) => void;
}) {
  const { state, books, run, onImported } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const link = useSignal("");
  const invalid = useSignal(false);
  const isBusy = useSignal(false);
  const language = useSignal("");
  const audience = useSignal<ImportAudience>({});
  const preview = useSignal<PlaylistPreview | null>(null);

  const find = async () => {
    if (!parsePlaylistId(link.value)) {
      invalid.value = true;
      return;
    }
    invalid.value = false;
    isBusy.value = true;
    try {
      await run(async () => {
        preview.value = await customContent.findPlaylist(link.value, {
          books,
        });
      });
    } finally {
      isBusy.value = false;
    }
  };

  const playlist = preview.value;
  if (!playlist) {
    return (
      <>
        <p className="sb-cz-hint">
          {t("custom-content-playlist-intro", {
            defaultValue:
              'Each video is matched to the passages its title and description name, like "Gospel of Mark - Chapter 1" or "Romans 8". You\'ll see the matches before anything is imported.',
          })}
        </p>
        <TextField
          id="sb-ccl-playlist"
          className="sb-ccl-field"
          label={t("custom-content-playlist-link", {
            defaultValue: "Playlist link",
          })}
          inputMode="url"
          placeholder="https://www.youtube.com/playlist?list=…"
          value={link.value}
          invalid={invalid.value}
          aria-describedby={invalid.value ? "sb-ccl-playlist-error" : undefined}
          onValueInput={(value) => {
            link.value = value;
            invalid.value = false;
          }}
        />
        {invalid.value && (
          <p id="sb-ccl-playlist-error" className="sb-ccl-error" role="alert">
            {t("custom-content-error-invalid-playlist", {
              defaultValue:
                "Paste a link to a YouTube playlist, like youtube.com/playlist?list=….",
            })}
          </p>
        )}
        <div className="sb-ccl-import-actions">
          <Button
            variant="primary"
            disabled={isBusy.value || !link.value.trim()}
            onClick={() => void find()}
          >
            {t("custom-content-playlist-find", { defaultValue: "Find videos" })}
          </Button>
        </div>
      </>
    );
  }

  const fresh = playlist.videos.filter((video) => !video.alreadyInLibrary);
  const matched = fresh.filter((video) => video.references.length > 0).length;
  return (
    <div className="sb-ccl-picker">
      <h4 className="sb-ccl-sites-title" dir="auto">
        {playlist.title}
      </h4>
      <p className="sb-cz-hint">
        {[
          t("custom-content-playlist-matched", {
            matched,
            count: fresh.length,
            defaultValue:
              "{{matched}} of {{count}} videos were matched to a passage.",
          }),
          matched < fresh.length &&
            t("custom-content-playlist-unmatched", {
              defaultValue:
                "The rest are imported for you to add passages to, or to ask the AI about.",
            }),
          fresh.length < playlist.videos.length &&
            t("custom-content-site-already", {
              count: playlist.videos.length - fresh.length,
              defaultValue: "{{count}} already in your library aren't listed.",
            }),
          playlist.capped &&
            t("custom-content-playlist-capped", {
              count: playlist.videos.length,
              defaultValue:
                "Only the playlist's first {{count}} videos are listed.",
            }),
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      <ImportLanguageField
        id="sb-ccl-playlist-language"
        value={language.value}
        hint={t("custom-content-import-language-playlist-hint", {
          defaultValue:
            "Left on Find automatically, each video gets the language YouTube lists for it, if its channel gave one.",
        })}
        onChange={(value) => {
          language.value = value;
        }}
      />
      <ImportAudienceField
        id="sb-ccl-playlist-audience"
        value={audience.value}
        translations={state.bibleData.availableTranslations.value}
        onChange={(value) => {
          audience.value = value;
        }}
      />
      <ul className="sb-ccl-pages sb-ccl-videos">
        {fresh.map((video) => (
          <li key={video.videoId} className="sb-ccl-video">
            <span className="sb-ccl-video-title" dir="auto">
              {video.title}
            </span>
            <span className="sb-ccl-item-meta">
              {video.references.length > 0
                ? video.references.map((reference, index) => (
                    <ReferenceChip
                      key={index}
                      reference={reference}
                      books={books}
                    />
                  ))
                : t("custom-content-playlist-no-passage", {
                    defaultValue: "No passage found",
                  })}
              {!language.value && video.language && (
                <span> · {languageName(video.language)}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <div className="sb-ccl-import-actions">
        <span className="sb-cz-footer-spacer" />
        <Button
          disabled={isBusy.value}
          onClick={() => {
            preview.value = null;
          }}
        >
          {t("custom-content-site-cancel", { defaultValue: "Cancel" })}
        </Button>
        <Button
          variant="primary"
          disabled={
            isBusy.value ||
            fresh.length === 0 ||
            !isAudienceComplete(audience.value)
          }
          onClick={async () => {
            isBusy.value = true;
            try {
              const ok = await run(async () => {
                const summary = await customContent.importPlaylist(playlist, {
                  ...(language.value ? { language: language.value } : {}),
                  audience: audience.value,
                });
                onImported(
                  summary.queued === 0
                    ? t("custom-content-playlist-all-imported", {
                        defaultValue:
                          "Every video in this playlist is already in your library.",
                      })
                    : t("custom-content-import-queued", {
                        count: summary.queued,
                        defaultValue: "{{count}} links are being imported.",
                      })
                );
              });
              if (ok) {
                preview.value = null;
                link.value = "";
              }
            } finally {
              isBusy.value = false;
            }
          }}
        >
          {t("custom-content-playlist-import", {
            count: fresh.length,
            defaultValue: "Import {{count}} videos",
          })}
        </Button>
      </div>
    </div>
  );
}

/** A website import looking pages up, then the list of pages to pick from. */
function SiteLookup(props: {
  state: SeedBibleState;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { state, run } = props;
  const { customContent } = state;
  const { t, language } = useI18n();
  const lookup = customContent.siteImport.value;
  const { pages, alreadyInLibrary } = customContent.siteCandidates.value;
  /** Unticked pages; everything starts ticked. */
  const unticked = useSignal<ReadonlySet<string>>(new Set());
  const openFolders = useSignal<ReadonlySet<string>>(new Set());
  const isPicking = useSignal(false);
  if (!lookup) {
    return null;
  }

  const cancel = (
    <Button onClick={() => void run(() => customContent.cancelImport())}>
      {t("custom-content-site-cancel", { defaultValue: "Cancel" })}
    </Button>
  );

  if (lookup.progress.status === "listing" || !lookup.candidates) {
    return (
      <div className="sb-ccl-progress" role="status">
        <p className="sb-ccl-progress-text">
          {t("custom-content-site-listing", {
            site: lookup.site,
            done: lookup.lookups.done + lookup.lookups.failed,
            total: lookup.lookups.total,
            defaultValue:
              "Looking up {{site}} in Common Crawl ({{done}} of {{total}} lookups). This keeps going if you close this page.",
          })}
        </p>
        <div className="sb-ccl-import-actions">{cancel}</div>
      </div>
    );
  }

  if (pages.length === 0) {
    return (
      <div className="sb-ccl-progress" role="status">
        <p className="sb-ccl-progress-text">
          {alreadyInLibrary > 0
            ? t("custom-content-site-all-imported", {
                site: lookup.site,
                defaultValue:
                  "Every page found for {{site}} is already in your library.",
              })
            : lookup.crawls.length === 0
              ? t("custom-content-site-no-new-crawls", {
                  defaultValue:
                    "Common Crawl hasn't published a newer crawl since you last looked. Try again in a few weeks.",
                })
              : t("custom-content-site-none", {
                  site: lookup.site,
                  defaultValue:
                    "Common Crawl has no pages saved from {{site}}. Some sites ask not to be archived, and small sites are often missed. You can still paste links.",
                })}
        </p>
        <div className="sb-ccl-import-actions">
          <Button onClick={() => void run(() => customContent.cancelImport())}>
            {t("custom-content-site-done", { defaultValue: "Done" })}
          </Button>
        </div>
      </div>
    );
  }

  const folders = new Map<string, SiteCandidate[]>();
  for (const page of pages) {
    const folder = siteFolder(page.url);
    folders.set(folder, [...(folders.get(folder) ?? []), page]);
  }
  const chosen = pages.filter((page) => !unticked.value.has(page.itemId));
  const setTicked = (ids: readonly string[], ticked: boolean) => {
    const next = new Set(unticked.value);
    for (const id of ids) {
      if (ticked) {
        next.delete(id);
      } else {
        next.add(id);
      }
    }
    unticked.value = next;
  };
  const dates = pages
    .map((page) => parseCaptureTimestamp(page.capturedAt))
    .filter((date): date is Date => !!date)
    .sort((a, b) => a.getTime() - b.getTime());
  const month = (date: Date) =>
    date.toLocaleDateString(language, { month: "long", year: "numeric" });

  return (
    <div className="sb-ccl-picker">
      <h4 className="sb-ccl-sites-title">
        {t("custom-content-site-found", {
          count: pages.length,
          defaultValue: "Found {{count}} pages",
        })}
      </h4>
      <p className="sb-cz-hint">
        {[
          dates.length > 0 &&
            t("custom-content-site-captured", {
              count: lookup.crawls.length,
              from: month(dates[0]!),
              to: month(dates[dates.length - 1]!),
              defaultValue:
                "From the {{count}} latest crawls, captured {{from}} – {{to}}.",
            }),
          alreadyInLibrary > 0 &&
            t("custom-content-site-already", {
              count: alreadyInLibrary,
              defaultValue: "{{count}} already in your library aren't listed.",
            }),
          lookup.capped &&
            t("custom-content-site-capped", {
              count: pages.length,
              defaultValue:
                'More pages matched than one import can take, so only these are listed. Use "Only pages under" to narrow it down.',
            }),
          lookup.lookups.failed > 0 &&
            t("custom-content-site-partial", {
              defaultValue:
                "Part of the archive couldn't be reached, so some pages may be missing.",
            }),
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      <Checkbox
        className="sb-ccl-check"
        label={t("custom-content-site-select-all", {
          defaultValue: "Select all",
        })}
        checked={chosen.length === pages.length}
        indeterminate={chosen.length > 0 && chosen.length < pages.length}
        onToggled={(checked) =>
          setTicked(
            pages.map((page) => page.itemId),
            checked
          )
        }
      />
      <ul className="sb-ccl-folders">
        {[...folders.entries()]
          .sort((a, b) => b[1].length - a[1].length)
          .map(([folder, folderPages]) => {
            const ids = folderPages.map((page) => page.itemId);
            const tickedCount = ids.filter(
              (id) => !unticked.value.has(id)
            ).length;
            const isOpen = openFolders.value.has(folder);
            return (
              <li key={folder} className="sb-ccl-folder">
                <div className="sb-ccl-folder-row">
                  <Checkbox
                    className="sb-ccl-check"
                    label={
                      <>
                        <span dir="ltr">{folder}</span>{" "}
                        <span className="sb-ccl-folder-count">
                          {ids.length}
                        </span>
                      </>
                    }
                    checked={tickedCount === ids.length}
                    indeterminate={tickedCount > 0 && tickedCount < ids.length}
                    onToggled={(checked) => setTicked(ids, checked)}
                  />
                  <Button
                    variant="ghost"
                    aria-expanded={isOpen}
                    onClick={() => {
                      const next = new Set(openFolders.value);
                      if (isOpen) {
                        next.delete(folder);
                      } else {
                        next.add(folder);
                      }
                      openFolders.value = next;
                    }}
                  >
                    {isOpen
                      ? t("custom-content-site-hide-pages", {
                          defaultValue: "Hide pages",
                        })
                      : t("custom-content-site-show-pages", {
                          defaultValue: "Show pages",
                        })}
                  </Button>
                </div>
                {isOpen && (
                  <ul className="sb-ccl-pages">
                    {folderPages.map((page) => (
                      <li key={page.itemId}>
                        <Checkbox
                          className="sb-ccl-check"
                          label={
                            <span
                              className="sb-ccl-page-url"
                              dir="ltr"
                              title={page.url}
                            >
                              {sitePath(page.url)}
                            </span>
                          }
                          checked={!unticked.value.has(page.itemId)}
                          onToggled={(checked) =>
                            setTicked([page.itemId], checked)
                          }
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
      </ul>
      <p className="sb-cz-hint">
        {t("custom-content-site-archive-note", {
          defaultValue:
            "The archive doesn't have every page, and new pages can take a month or two to appear. Missing a recent one? Paste its link instead.",
        })}
      </p>
      <div className="sb-ccl-import-actions">
        <span className="sb-cz-hint">
          {t("custom-content-site-selected", {
            count: chosen.length,
            defaultValue: "{{count}} pages selected",
          })}
        </span>
        <span className="sb-cz-footer-spacer" />
        {cancel}
        <Button
          variant="primary"
          disabled={chosen.length === 0 || isPicking.value}
          onClick={async () => {
            isPicking.value = true;
            try {
              await run(() =>
                customContent.pickSitePages(chosen.map((page) => page.itemId))
              );
            } finally {
              isPicking.value = false;
            }
          }}
        >
          {t("custom-content-site-import", {
            count: chosen.length,
            defaultValue: "Import {{count}} pages",
          })}
        </Button>
      </div>
    </div>
  );
}
