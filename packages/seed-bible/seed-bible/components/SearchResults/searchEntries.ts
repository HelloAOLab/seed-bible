import type { JSX, VNode } from "preact";
import { translateTitle } from "../../app/utils";
import type {
  DiscoverContentTypeDefinition,
  DiscoverProvider,
  DiscoverProviderSearchResults,
  DiscoverReference,
  DiscoverSearchResult,
} from "../../managers/DiscoverManager";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A passage a search result opens. */
export interface SearchPassage {
  /** Absent means the translation the reader has open. */
  translationId?: string;
  book: string;
  /** Absent means the book's first chapter. */
  chapter?: number;
  verse?: number;
}

/** One search result, flattened to what a results list shows. */
export interface SearchEntry {
  key: string;
  /** A Material Symbols icon name shown before the title. */
  icon?: string;
  title: string;
  /** A short label after the title, like the translation or the author. */
  meta?: string;
  text?: string;
  image?: string;
  /** Extra content shown under the text. */
  content?: JSX.Element | VNode;
  /** The whole card, in place of the standard layout. */
  custom?: JSX.Element | VNode;
  /** Where selecting the entry goes, unless it has `onSelect`. */
  passage?: SearchPassage;
  /** The provider's own action for the entry. */
  onSelect?: () => void;
}

/** Search entries under one heading. */
export interface SearchEntrySection {
  key: string;
  title: string;
  /**
   * Books, verses, cross references and study notes, as opposed to
   * everything else (people, places, videos, websites and other content),
   * which wide layouts can lay out as cards side by side.
   */
  scripture: boolean;
  entries: SearchEntry[];
}

const SCRIPTURE_SECTIONS = new Set([
  "books",
  "verses",
  "cross-references",
  "study-notes",
]);

export interface SearchEntryOptions {
  /** Registered providers, whose order the sections follow. */
  providers: readonly DiscoverProvider[];
  contentTypes: readonly DiscoverContentTypeDefinition[];
  /** The display name of a book id, like "Genesis" for `GEN`. */
  bookName: (bookId: string) => string;
  t: Translate;
}

/** Writes a reference the way a reader would, like "John 3:16-18". */
export function formatSearchReference(
  reference: DiscoverReference,
  bookName: (bookId: string) => string
): string {
  const book = bookName(reference.book);
  let label = `${book} ${reference.chapter}`;
  if (reference.verse !== undefined) {
    label += `:${reference.verse}`;
  }
  if (
    reference.endChapter !== undefined &&
    reference.endChapter !== reference.chapter
  ) {
    label += `-${reference.endChapter}`;
    if (reference.endVerse !== undefined) label += `:${reference.endVerse}`;
  } else if (
    reference.endVerse !== undefined &&
    reference.endVerse !== reference.verse
  ) {
    label += `-${reference.endVerse}`;
  }
  return label;
}

function toPassage(
  reference: DiscoverReference,
  verses?: readonly number[]
): SearchPassage {
  return {
    book: reference.book,
    chapter: reference.chapter,
    verse: reference.verse ?? verses?.[0],
  };
}

/**
 * Turns the providers' answers into headed sections. Sections follow the
 * order of the providers that first filled them (so the built-in books and
 * verses come first), and results of the same kind from different providers
 * share one section: two providers' people both go under "People".
 */
export function buildSearchSections(
  answers: readonly DiscoverProviderSearchResults[],
  options: SearchEntryOptions
): SearchEntrySection[] {
  const { providers, contentTypes, bookName, t } = options;
  const providerIndex = (id: string) => {
    const index = providers.findIndex((provider) => provider.id === id);
    return index < 0 ? providers.length : index;
  };
  const ordered = [...answers].sort(
    (a, b) => providerIndex(a.providerId) - providerIndex(b.providerId)
  );

  const sections = new Map<string, SearchEntrySection>();
  const add = (sectionKey: string, title: string, entry: SearchEntry) => {
    let section = sections.get(sectionKey);
    if (!section) {
      section = {
        key: sectionKey,
        title,
        scripture: SCRIPTURE_SECTIONS.has(sectionKey),
        entries: [],
      };
      sections.set(sectionKey, section);
    }
    section.entries.push(entry);
  };

  for (const answer of ordered) {
    const provider = providers.find((p) => p.id === answer.providerId);
    answer.results.forEach((result, index) => {
      const key = `${answer.providerId}:${index}`;
      const placed = toEntry(result, key, provider);
      if (placed) add(placed.sectionKey, placed.sectionTitle, placed.entry);
    });
  }

  return [...sections.values()];

  function toEntry(
    result: DiscoverSearchResult,
    key: string,
    provider: DiscoverProvider | undefined
  ): { sectionKey: string; sectionTitle: string; entry: SearchEntry } | null {
    switch (result.type) {
      case "book":
        return {
          sectionKey: "books",
          sectionTitle: t("books", { defaultValue: "Books" }),
          entry: {
            key,
            icon: "menu_book",
            title:
              result.chapter !== undefined
                ? `${result.name} ${result.chapter}`
                : result.name,
            text: t("open-chapter", { defaultValue: "Open chapter" }),
            passage: {
              translationId: result.translationId,
              book: result.book,
              chapter: result.chapter,
            },
          },
        };
      case "verse":
        return {
          sectionKey: "verses",
          sectionTitle: t("verses", { defaultValue: "Verses" }),
          entry: {
            key,
            title: result.label,
            meta: result.translationId,
            text: result.text,
            passage: {
              ...toPassage(result.reference),
              translationId: result.translationId,
            },
          },
        };
      case "cross-reference": {
        const from = formatSearchReference(result.reference, bookName);
        return {
          sectionKey: "cross-references",
          sectionTitle: t("cross-references", {
            defaultValue: "Cross references",
          }),
          entry: {
            key,
            icon: "link",
            title: formatSearchReference(result.crossReference, bookName),
            text: t("search-cross-reference-from", {
              defaultValue: "Linked from {{reference}}",
              reference: from,
            }),
            passage: toPassage(result.crossReference),
          },
        };
      }
      case "study-note":
        return {
          sectionKey: "study-notes",
          sectionTitle: t("study-notes", {
            defaultValue: "Study notes",
          }),
          entry: {
            key,
            icon: "sticky_note_2",
            title: formatSearchReference(result.reference, bookName),
            content: result.content,
            passage: toPassage(result.reference),
          },
        };
      case "content": {
        const definition = result.contentType
          ? contentTypes.find((type) => type.id === result.contentType)
          : undefined;
        const layout = result.layout ?? definition?.layout ?? "standard";
        const sectionTitle = definition
          ? translateTitle(t, definition.title)
          : (result.author ??
            provider?.title ??
            t("content", { defaultValue: "Content" }));
        return {
          sectionKey: definition
            ? `type:${definition.id}`
            : `author:${sectionTitle}`,
          sectionTitle,
          entry: {
            key,
            title: result.title,
            meta: definition ? result.author : undefined,
            text: result.description || undefined,
            image: result.image,
            content: layout === "custom" ? undefined : result.content,
            custom: layout === "custom" ? result.content : undefined,
            passage: toPassage(result.reference, result.verses),
            onSelect: result.onClick,
          },
        };
      }
    }
  }
}

/** Every entry, in the order the sections list them. */
export function flattenSearchSections(
  sections: readonly SearchEntrySection[]
): SearchEntry[] {
  return sections.flatMap((section) => section.entries);
}
