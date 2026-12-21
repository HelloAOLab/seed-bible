import { getBookId } from "../../managers/BibleDataManager";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import { UNCATEGORIZED_ID } from "../../managers/CustomContentManager";
import { parsePassages } from "../../managers/customContent/passages";
import type { ContentItem } from "../../managers/customContent/schema";
import type { Annotation } from "../../managers/annotationSchema";
import { annotationPlainText } from "../../managers/YourContentManager";

/** Where an item came from: an import of each kind, or the item form. */
export type ItemSource = "site" | "playlist" | "feed" | "links" | "manual";

export const ITEM_SOURCES: readonly ItemSource[] = [
  "site",
  "playlist",
  "feed",
  "links",
  "manual",
];

/** Things an owner may want to find and fix. */
export type ItemFlag = "no_image" | "ai_failed" | "suggested_category";

/**
 * The content table's filters besides status. Choices inside one filter
 * widen it (Sermons or Videos); filters together narrow it (Sermons, and on
 * John). Empty means that filter is off.
 */
export interface ItemFilters {
  search: string;
  /** Category ids, or {@link UNCATEGORIZED_ID} for items with none. */
  categories: ReadonlySet<string>;
  /** Passages typed by the owner, e.g. "John; Romans 5-8". */
  passage: string;
  /** Only items with no passages yet. Overrides `passage`. */
  noPassages: boolean;
  sources: ReadonlySet<ItemSource>;
  flags: ReadonlySet<ItemFlag>;
}

export const NO_FILTERS: ItemFilters = {
  search: "",
  categories: new Set(),
  passage: "",
  noPassages: false,
  sources: new Set(),
  flags: new Set(),
};

/** Whether anything is typed or picked, so there's something to clear. */
export function hasFilters(filters: ItemFilters): boolean {
  return (
    filters.search.trim() !== "" ||
    filters.categories.size > 0 ||
    filters.passage.trim() !== "" ||
    filters.noPassages ||
    filters.sources.size > 0 ||
    filters.flags.size > 0
  );
}

/**
 * Whether the passage filter narrows the list. Typed text that isn't a
 * passage doesn't, so it isn't shown as on.
 */
export function passageFilterSet(
  filters: ItemFilters,
  passage: PassageQuery
): boolean {
  return filters.noPassages || passage.ranges.length > 0;
}

/** How many of the filters other than the search box narrow the list. */
export function countChipFilters(
  filters: ItemFilters,
  passage: PassageQuery
): number {
  return [
    filters.categories.size > 0,
    passageFilterSet(filters, passage),
    filters.sources.size > 0,
    filters.flags.size > 0,
  ].filter(Boolean).length;
}

export function itemSource(item: ContentItem): ItemSource {
  return item.origin?.kind ?? "manual";
}

/**
 * The category an item is listed under in Discover: its first one the
 * library still has, else {@link UNCATEGORIZED_ID}.
 */
function mainCategory(item: ContentItem, known: ReadonlySet<string>) {
  return item.categoryIds.find((id) => known.has(id)) ?? UNCATEGORIZED_ID;
}

/** Chapters of one book, both ends included. */
interface ChapterRange {
  book: string;
  from: number;
  to: number;
}

export interface PassageQuery {
  ranges: ChapterRange[];
  /** What was typed but isn't a book or passage, to tell the owner. */
  unrecognized: string[];
}

/**
 * Reads the passage filter: passages separated by `;` ("John 10; Romans
 * 5-8"), or whole books ("John"), which the passage parser doesn't take on
 * their own. It works by chapter, so "John 10:1-5" finds anything on John 10.
 */
export function parsePassageQuery(
  text: string,
  books: TranslationBook[] | undefined
): PassageQuery {
  const ranges: ChapterRange[] = [];
  const unrecognized: string[] = [];
  for (const part of text.split(";")) {
    const typed = part.trim();
    if (!typed) {
      continue;
    }
    const lower = typed.toLocaleLowerCase();
    const book =
      books?.find(
        (b) =>
          b.commonName.toLocaleLowerCase() === lower ||
          b.name.toLocaleLowerCase() === lower
      )?.id ?? getBookId(typed);
    if (book) {
      ranges.push({ book, from: 1, to: Infinity });
      continue;
    }
    const [reference] = parsePassages(typed, books).references;
    if (reference) {
      ranges.push({
        book: reference.book,
        from: reference.chapter,
        to: reference.endChapter ?? reference.chapter,
      });
    } else {
      unrecognized.push(typed);
    }
  }
  return { ranges, unrecognized };
}

function onPassages(item: ContentItem, ranges: readonly ChapterRange[]) {
  return item.references.some((reference) => {
    const to = reference.endChapter ?? reference.chapter;
    return ranges.some(
      (range) =>
        range.book === reference.book &&
        reference.chapter <= range.to &&
        to >= range.from
    );
  });
}

export function matchesItemFilters(
  item: ContentItem,
  filters: ItemFilters,
  context: {
    passage: PassageQuery;
    /** The library's category ids. */
    categories: ReadonlySet<string>;
  }
): boolean {
  const search = filters.search.trim().toLocaleLowerCase();
  if (
    search &&
    ![item.title, item.url, item.author ?? ""].some((field) =>
      field.toLocaleLowerCase().includes(search)
    )
  ) {
    return false;
  }
  if (
    filters.categories.size > 0 &&
    !filters.categories.has(mainCategory(item, context.categories))
  ) {
    return false;
  }
  if (filters.noPassages) {
    if (item.references.length > 0) {
      return false;
    }
  } else if (
    context.passage.ranges.length > 0 &&
    !onPassages(item, context.passage.ranges)
  ) {
    return false;
  }
  if (filters.sources.size > 0 && !filters.sources.has(itemSource(item))) {
    return false;
  }
  return (
    filters.flags.size === 0 ||
    [...filters.flags].some((flag) =>
      flag === "no_image"
        ? !item.image
        : flag === "ai_failed"
          ? item.classification?.status === "failed"
          : (item.classification?.suggestedCategories?.length ?? 0) > 0
    )
  );
}

/**
 * Whether one of the branding's notes passes the filters. A note has no
 * category, source or problem to fix, and always has a passage, so any of
 * those filters leaves notes out.
 */
export function matchesNoteFilters(
  note: Annotation,
  filters: ItemFilters,
  context: { passage: PassageQuery }
): boolean {
  const search = filters.search.trim().toLocaleLowerCase();
  if (
    search &&
    !annotationPlainText(note).toLocaleLowerCase().includes(search)
  ) {
    return false;
  }
  if (
    filters.categories.size > 0 ||
    filters.noPassages ||
    filters.sources.size > 0 ||
    filters.flags.size > 0
  ) {
    return false;
  }
  return (
    context.passage.ranges.length === 0 ||
    context.passage.ranges.some(
      (range) =>
        range.book === note.bookId &&
        note.chapterNumber >= range.from &&
        note.chapterNumber <= range.to
    )
  );
}
