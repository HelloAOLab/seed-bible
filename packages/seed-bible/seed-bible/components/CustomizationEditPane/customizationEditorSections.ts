/**
 * The screens of the full-screen Custom Branding editor. `theme` is one
 * theme's editor, reached from `themes`, and `live-setup` sets up a new live
 * session, reached from `live`; the rest each have an entry in the section
 * list.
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
  "live",
  "live-setup",
  "domain",
  "analytics",
] as const;

export type CustomizationEditorSection =
  (typeof CUSTOMIZATION_EDITOR_SECTIONS)[number];

/** The screens reached from another one, which the section list leaves out. */
export type CustomizationEditorSubsection = "theme" | "live-setup";

/** The screen in the section list that `section` belongs to. */
export function customizationEditorListSection(
  section: CustomizationEditorSection
): Exclude<CustomizationEditorSection, CustomizationEditorSubsection> {
  switch (section) {
    case "theme":
      return "themes";
    case "live-setup":
      return "live";
    default:
      return section;
  }
}

/** Reads a section from the URL, ignoring anything that isn't one. */
export function parseCustomizationEditorSection(
  value: string | null
): CustomizationEditorSection | null {
  return (
    CUSTOMIZATION_EDITOR_SECTIONS.find((section) => section === value) ?? null
  );
}
