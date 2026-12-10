import { signal } from "@preact/signals";

/**
 * The note whose ⋮ button should get focus as soon as its row is on screen.
 * Set when the note editor closes, since the Discover list is rebuilt after
 * that and the button may not exist yet; the row claims it when it appears.
 */
export const rowFocusRequest = signal<string | null>(null);

let expireTimer: ReturnType<typeof setTimeout> | undefined;

/** Asks for focus on a note's ⋮ button; dropped after a few seconds unclaimed. */
export function requestRowFocus(annotationId: string): void {
  rowFocusRequest.value = annotationId;
  clearTimeout(expireTimer);
  expireTimer = setTimeout(() => {
    rowFocusRequest.value = null;
  }, 5000);
}
