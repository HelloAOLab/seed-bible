import { signal, type Signal } from "@preact/signals";

/**
 * A view opened over a pane's own content: a word's lexicon entry, or the
 * list of every verse that uses it.
 */
export interface StackedView {
  kind: "lexicon" | "concordance";
  /** The Strong's number, plain ("G3056") or extended ("H0430G"). */
  strongsId: string;
}

/** The views a pane has open over its own content, and the way back through them. */
export interface ViewStack {
  /**
   * The views opened, most recent last. Empty shows the pane's own content;
   * otherwise the last view is showing, and Back returns to the one before.
   */
  stack: Signal<StackedView[]>;
  openLexicon(strongsId: string): void;
  openConcordance(strongsId: string): void;
  back(): void;
}

/** The part of a pane's state its header's back button needs. */
export type StackNavigation = Pick<ViewStack, "stack" | "back">;

export function createViewStack(): ViewStack & { clear(): void } {
  const stack = signal<StackedView[]>([]);
  const open = (view: StackedView) => {
    stack.value = [...stack.value, view];
  };

  return {
    stack,
    openLexicon(strongsId) {
      open({ kind: "lexicon", strongsId });
    },
    openConcordance(strongsId) {
      open({ kind: "concordance", strongsId });
    },
    back() {
      stack.value = stack.value.slice(0, -1);
    },
    clear() {
      stack.value = [];
    },
  };
}
