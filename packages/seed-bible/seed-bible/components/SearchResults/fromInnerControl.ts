const CONTROLS =
  "a, button, input, select, textarea, summary, [role='button'], [role='link']";

/**
 * Whether an event on a search result card started on a control inside it,
 * like a provider's own Play button or a link in a study note. Such a click
 * belongs to that control, so the card mustn't also open its result.
 */
export function fromInnerControl(event: Event): boolean {
  const card = event.currentTarget;
  const target = event.target;
  if (!(target instanceof Element) || target === card) return false;
  const control = target.closest(CONTROLS);
  return control !== null && control !== card;
}
