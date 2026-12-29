/**
 * The screens of the full-screen Custom Branding editor. `theme` is one
 * theme's editor, reached from `themes`; the rest each have an entry in the
 * section list.
 */
export const CUSTOMIZATION_EDITOR_SECTIONS = [
  "start",
  "general",
  "themes",
  "theme",
  "icons",
  "today",
  "extensions",
  "content",
  "people",
  "domain",
  "analytics",
] as const;

export type CustomizationEditorSection =
  (typeof CUSTOMIZATION_EDITOR_SECTIONS)[number];

/** Reads a section from the URL, ignoring anything that isn't one. */
export function parseCustomizationEditorSection(
  value: string | null
): CustomizationEditorSection | null {
  return (
    CUSTOMIZATION_EDITOR_SECTIONS.find((section) => section === value) ?? null
  );
}
