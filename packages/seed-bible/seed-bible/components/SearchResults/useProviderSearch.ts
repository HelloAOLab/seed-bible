import { batch, useSignal, type ReadonlySignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { DiscoverProviderSearchResults } from "../../managers/DiscoverManager";

const DEFAULT_DEBOUNCE_MS = 180;

export interface ProviderSearch {
  /** What's in the search box, untrimmed. */
  query: ReadonlySignal<string>;
  /** The answers for `query` so far, in the order they arrived. */
  answers: ReadonlySignal<DiscoverProviderSearchResults[]>;
  /**
   * Which search `answers` belong to. Goes up whenever a new search's first
   * answer replaces the previous one's, which stay on screen until then.
   */
  answersSearch: ReadonlySignal<number>;
  /** True until every provider has answered `query`. */
  loading: ReadonlySignal<boolean>;
  /** Starts a search for `query`, replacing the one under way. */
  setQuery: (query: string) => void;
}

/**
 * Runs a search across providers as the reader types: waits for typing to
 * pause, cancels the previous search's requests, and fills `answers` as each
 * provider answers. The previous query's answers stay on screen until the
 * first new one arrives, so the list doesn't blank on every keystroke.
 */
export function useProviderSearch(
  search: (
    query: string,
    signal: AbortSignal
  ) => AsyncIterable<DiscoverProviderSearchResults>,
  debounceMs = DEFAULT_DEBOUNCE_MS
): ProviderSearch {
  const query = useSignal("");
  const answers = useSignal<DiscoverProviderSearchResults[]>([]);
  const loading = useSignal(false);
  const answersSearch = useSignal(0);
  const searchCount = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const timerRef = useRef<number | null>(null);

  const cancel = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    controllerRef.current?.abort();
    controllerRef.current = null;
  };

  useEffect(() => cancel, []);

  const setQuery = (next: string) => {
    query.value = next;
    cancel();

    const trimmed = next.trim();
    if (!trimmed) {
      batch(() => {
        answers.value = [];
        answersSearch.value = ++searchCount.current;
        loading.value = false;
      });
      return;
    }

    loading.value = true;
    const thisSearch = ++searchCount.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void (async () => {
        let first = true;
        try {
          for await (const answer of search(trimmed, controller.signal)) {
            if (controller.signal.aborted) return;
            batch(() => {
              answers.value = first ? [answer] : [...answers.value, answer];
              answersSearch.value = thisSearch;
            });
            first = false;
          }
        } catch (error) {
          console.error(`Search for "${trimmed}" failed`, error);
        } finally {
          if (!controller.signal.aborted) {
            if (first) {
              batch(() => {
                answers.value = [];
                answersSearch.value = thisSearch;
              });
            }
            loading.value = false;
          }
        }
      })();
    }, debounceMs);
  };

  return { query, answers, answersSearch, loading, setQuery };
}

/**
 * The error to show when a search turned up nothing because providers
 * failed, or null when nothing failed or something was found.
 */
export function searchFailure(
  answers: readonly DiscoverProviderSearchResults[]
): unknown {
  if (answers.some((answer) => answer.results.length > 0)) return null;
  return answers.find((answer) => answer.error !== undefined)?.error ?? null;
}
