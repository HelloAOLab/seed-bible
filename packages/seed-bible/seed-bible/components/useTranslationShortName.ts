import type { ReadonlySignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import {
  translationShortName,
  type BibleDataManager,
} from "../managers/BibleDataManager";
import type { TranslationBooks } from "../managers/FreeUseBibleAPI";

type TranslationBooksSource = {
  translationBooks: ReadonlySignal<Map<string, TranslationBooks>>;
  getTranslationBooks: BibleDataManager["getTranslationBooks"];
};

/**
 * A translation's short name ("VDV" for "arb_vdv"), the way the reader's
 * header gets it: from the translation's book list, which this loads if no
 * tab has (a save made in another translation, say). The id stands in until
 * then, or if it won't load. Null when there is no translation to name.
 */
export function useTranslationShortName(
  bibleData: TranslationBooksSource,
  translationId: string
): string;
export function useTranslationShortName(
  bibleData: TranslationBooksSource,
  translationId: string | null | undefined
): string | null;
export function useTranslationShortName(
  bibleData: TranslationBooksSource,
  translationId: string | null | undefined
): string | null {
  const books = translationId
    ? bibleData.translationBooks.value.get(translationId)
    : undefined;

  useEffect(() => {
    if (translationId && !books) {
      void bibleData.getTranslationBooks(translationId).catch(() => {});
    }
  }, [bibleData, translationId, books]);

  return translationId
    ? translationShortName(bibleData.translationBooks.value, translationId)
    : null;
}
