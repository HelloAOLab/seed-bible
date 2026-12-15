import { EmptyState } from "../EmptyState/EmptyState";
import "../SettingsPage/SettingsPage.css";
import "./CustomizationEditPane.css";
// `.filters-icon` is defined here rather than in a shared stylesheet —
// imported explicitly rather than relying on `BibleSelector.tsx` happening to
// already be in the bundle.
import "../BibleSelector/BibleSelector.css";
import { useSignal } from "@preact/signals";
import { createPortal, lazy, Suspense } from "preact/compat";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ModalManager } from "../../managers/ModalManager";
import type { PaneOpenOptions } from "../../managers/PanesManager";
import type { CustomizationEditorSection } from "./customizationEditorSections";
import {
  SectionNavDivider,
  SectionNavItem,
  SectionPage,
} from "../SectionPage/SectionPage";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import {
  CUSTOMIZATION_COLOR_GROUPS,
  CUSTOMIZATION_CONTRAST_PAIRS,
  CUSTOMIZATION_FONT_FIELDS,
  CUSTOMIZATION_ICON_IDS,
  EXTENSION_AVAILABILITY_VALUES,
  MIN_READABLE_CONTRAST_RATIO,
  buildCustomFontValue,
  getContrastRatio,
  getCustomIconFileProblem,
  getDefaultExtensionAvailability,
  getExtensionAvailability,
  getExtensionSettingDefault,
  getFontPresetsForField,
  CustomizationSaveConflictError,
  getVariantDefaultRole,
  isDefaultVariant,
  type CustomizationExtensionSet,
  type CustomizationIconId,
  type CustomizationThemeVariant,
  type CustomizationsManager,
  parseWebsiteUrl,
  type DefaultExtensionAvailability,
  type SeedBibleCustomization,
  type ExtensionAvailability,
  type VariantDefaultRole,
} from "../../managers/CustomizationsManager";
import {
  DEFAULT_HIGHLIGHT_IDS,
  type BibleTheme,
  type HighlightId,
  type ThemeColorKey,
  type ThemeFontFamilyKey,
} from "../../managers/ThemeManager";
import type { TutorialStep } from "../../managers/TutorialManager";
import {
  groupTranslationsByLanguage,
  filterTranslationGroups,
  type TranslationViewMode,
} from "../../managers/translationGrouping";
import { UI_TO_BIBLE_LANGUAGE_CODES } from "../../managers/BibleReadingManager";
import {
  isUnavailableOnCustomDomain,
  type Translation,
} from "../../managers/FreeUseBibleAPI";
import { i18n } from "../../i18n";
import { useI18n, type I18nHook } from "../../i18n/I18nManager";
import {
  FiltersIcon,
  MaterialIcon,
  SeedBibleIcon,
  TickIcon,
  TodayIcon,
} from "../icons";
import { CustomIconImage } from "../CustomizableIcon/CustomizableIcon";
import { IconButton } from "../IconButton/IconButton";
import { ExtensionSettingsForm } from "../ExtensionSettingsForm/ExtensionSettingsForm";
import { SensitiveSettingsForm } from "../ExtensionSettingsForm/SensitiveSettingsForm";
import { SearchBar } from "../SearchBar/SearchBar";
import {
  CUSTOMIZATION_EDIT_PANE_ID,
  confirmDeleteCustomization,
} from "./CustomizationCard";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import {
  firstAcceptableSettingValue,
  nonSensitiveSettings,
  isSandboxedExtension,
  linkedExtensionsSupported,
  type ExtensionListEntry,
} from "../../managers/ExtensionManager";
import { AddExtensionFromLink } from "../SettingsPage/useExtensionCatalog";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";
import { ContentViewLoading } from "./ContentViewLoading";
import { LazyColorPicker } from "../ColorPicker/LazyColorPicker";
import { isColorPickerOpen } from "../ColorPicker/colorPickerLayer";
import { normalizeHex } from "../ColorPicker/color";
import {
  closeContextMenus,
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { TranslationList } from "../TranslationList/TranslationList";
import { TranslationViewModeMenu } from "../TranslationList/TranslationViewModeMenu";
import { localizedThemeName } from "../SettingsPage/localizedThemeName";
import {
  getDefaultTranslationLabel,
  isPaintableColor,
  ThemeLivePreview,
  ThemeThumbnail,
} from "./CustomizationPreviews";
import { Button } from "../Button/Button";
import {
  CustomizationPeopleView,
  studioRoleLabel,
} from "./CustomizationPeopleView";
import {
  CustomizationDomainView,
  canSetUpCustomDomain,
} from "./CustomizationDomainView";
import { CustomizationAnalyticsView } from "./CustomizationAnalyticsView";
import { CustomizationAboutFields } from "./CustomizationAboutFields";
import { TextField, TextInput } from "../TextField/TextField";
import "../Field/Field.css";

// The picture editor pulls in `react-avatar-editor`, so it's only fetched on
// the "Upload logo" click rather than at boot, same as SettingsPage does.
const LogoCropModalContent = lazy(() =>
  import("../LogoCropModal/LogoCropModal").then((m) => ({
    default: m.LogoCropModalContent,
  }))
);

// Only owners building a content library see this screen, so it (and its
// import and AI-suggestion code) isn't part of every reader's first load.
const loadContentView = () => import("./CustomizationContentView");
const CustomizationContentView = lazy(() =>
  loadContentView().then((m) => ({ default: m.CustomizationContentView }))
);

/**
 * Whether `foregroundKey` (e.g. `primaryFontColor`) has a known reading
 * pair (e.g. `primaryColor`) in `CUSTOMIZATION_CONTRAST_PAIRS`, and if so,
 * whether its resolved color falls short of `MIN_READABLE_CONTRAST_RATIO`
 * against that pair's background. `null` when the field has no such pair,
 * or its contrast is already sufficient.
 */
function getContrastWarning(
  foregroundKey: ThemeColorKey,
  resolvedTheme: BibleTheme
): { ratio: number; label: string } | null {
  const pair = CUSTOMIZATION_CONTRAST_PAIRS.find(
    (p) => p.foreground === foregroundKey
  );
  if (!pair) {
    return null;
  }
  const foreground = resolvedTheme.variables[pair.foreground];
  const background = resolvedTheme.variables[pair.background];
  // `inherit`/`transparent` take their color from elsewhere on the page, so
  // there's no fixed pair of colors here to measure.
  if (!isPaintableColor(foreground) || !isPaintableColor(background)) {
    return null;
  }
  const ratio = getContrastRatio(foreground, background);
  if (ratio >= MIN_READABLE_CONTRAST_RATIO) {
    return null;
  }
  return { ratio, label: pair.label };
}

/** Low-contrast badge on a color tile, e.g. "3.0:1", with the full warning as its tooltip. */
function ContrastBadge(props: { ratio: number; label: string }) {
  const { ratio, label } = props;
  const { t } = useI18n();
  const message = t("low-contrast-warning", {
    label,
    ratio: ratio.toFixed(1),
    minRatio: MIN_READABLE_CONTRAST_RATIO.toFixed(1),
    defaultValue:
      "{{label}}: contrast is only {{ratio}}:1 — aim for at least {{minRatio}}:1 so text stays readable.",
  });
  return (
    <span className="sb-cz-contrast-badge" title={message} aria-label={message}>
      {t("contrast-ratio", {
        ratio: ratio.toFixed(1),
        defaultValue: "{{ratio}}:1",
      })}
    </span>
  );
}

/**
 * Opens a theme's editor, previews it live, and marks it the customization's
 * actively-edited variant. Shared by the theme list and the
 * "customization-created" tutorial, which deep-links here to walk through the
 * editor's sections.
 */
function openCustomizationVariant(
  state: SeedBibleState,
  variantId: string
): void {
  state.customizations.editingVariantId.value = variantId;
  state.showCustomizationEditorSection("theme");
  void state.customizations.selectActiveVariant(variantId);
}

/**
 * Steps for the "customization-created" tutorial, shown the first time a
 * user creates a customization. Covers the name and logo fields, then
 * deep-links into `variantId`'s theme editor (the customization's default
 * variant) to walk through each of its sections in turn.
 *
 * Built per-call (rather than a static `CONTEXTUAL_TUTORIALS` entry) because
 * the theme-editor steps' `onEnter`/`onLeave` need `state` and `variantId`,
 * neither of which exists at module load — see `startContextual`'s `steps`
 * override.
 */
export function buildCustomizationTutorialSteps(
  state: SeedBibleState,
  variantId: string
): TutorialStep[] {
  // Shared by every step inside the theme editor: entering re-affirms the
  // editor is open on `variantId` (idempotent — a no-op if it already is,
  // so stepping forward within the group doesn't repeatedly reselect the
  // variant), and leaving goes back to the theme list. Moving to the next
  // step in the same group immediately reopens the theme via its own
  // onEnter, so the two only have a visible effect when the group's first or
  // last step is actually being entered/left. The steps before them each
  // open the section they point at, since it may not be the one showing.
  const enterVariantEditor = () => {
    if (
      state.customizationEditorSection.peek() !== "theme" ||
      state.customizations.editingVariantId.peek() !== variantId
    ) {
      openCustomizationVariant(state, variantId);
    }
  };
  const leaveVariantEditor = () => {
    state.showCustomizationEditorSection("themes");
  };
  const enterGeneral = () => state.showCustomizationEditorSection("general");
  const enterThemes = () => state.showCustomizationEditorSection("themes");

  // One static step per `CUSTOMIZATION_COLOR_GROUPS` entry. Written out
  // rather than mapped over that array so each `titleKey`/`bodyKey` is a
  // plain string literal — the i18n lint rules that check for missing/unused
  // translation keys only recognize a `TutorialStep`'s keys when they're
  // statically readable off the AST, not built from a template literal.
  const colorGroupSteps: TutorialStep[] = [
    {
      id: "customization-tutorial-theme-group-brand",
      target: '[data-tutorial="theme-group-brand"]',
      titleKey: "tutorial.themeBrandTitle",
      titleDefault: "Brand colors",
      bodyKey: "tutorial.themeBrandBody",
      bodyDefault:
        "Your primary, secondary, and link colors — the colors that carry your site's identity — and the red used for delete buttons.",
      placement: "right",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
    {
      id: "customization-tutorial-theme-group-surfaces",
      target: '[data-tutorial="theme-group-surfaces"]',
      titleKey: "tutorial.themeSurfacesTitle",
      titleDefault: "Surfaces",
      bodyKey: "tutorial.themeSurfacesBody",
      bodyDefault: "Backgrounds for the app, reader, sidebar, and toolbar.",
      placement: "right",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
    {
      id: "customization-tutorial-theme-group-text",
      target: '[data-tutorial="theme-group-text"]',
      titleKey: "tutorial.themeTextTitle",
      titleDefault: "Text colors",
      bodyKey: "tutorial.themeTextBody",
      bodyDefault: "Colors for body text, headings, verse numbers, and more.",
      placement: "right",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
    {
      id: "customization-tutorial-theme-group-selection",
      target: '[data-tutorial="theme-group-selection"]',
      titleKey: "tutorial.themeSelectionTitle",
      titleDefault: "Verse selection",
      bodyKey: "tutorial.themeSelectionBody",
      bodyDefault: "The color used to highlight a verse when it's selected.",
      placement: "right",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
  ];

  return [
    {
      id: "customization-tutorial-name",
      target: '[data-tutorial="customization-name"]',
      titleKey: "tutorial.customizationNameTitle",
      titleDefault: "Name your site",
      bodyKey: "tutorial.customizationNameBody",
      bodyDefault:
        "This name shows up in the browser tab, the header, and anywhere else your site is referenced. Change it any time.",
      placement: "bottom",
      onEnter: enterGeneral,
    },
    {
      id: "customization-tutorial-logo",
      target: '[data-tutorial="customization-logo"]',
      titleKey: "tutorial.customizationLogoTitle",
      titleDefault: "Add a logo",
      bodyKey: "tutorial.customizationLogoBody",
      bodyDefault:
        "Upload an image to replace the default logo shown across your site.",
      placement: "bottom",
      onEnter: enterGeneral,
    },
    {
      id: "customization-tutorial-themes",
      target: '[data-tutorial="customization-themes"]',
      titleKey: "tutorial.customizationThemesTitle",
      titleDefault: "Themes",
      bodyKey: "tutorial.customizationThemesBody",
      bodyDefault:
        "A theme controls all of your site's colors and fonts. Let's open one and see what you can change.",
      placement: "top",
      onEnter: enterThemes,
    },
    {
      id: "customization-tutorial-variant-name",
      target: '[data-tutorial="theme-variant-name"]',
      titleKey: "tutorial.themeVariantNameTitle",
      titleDefault: "Name this theme",
      bodyKey: "tutorial.themeVariantNameBody",
      bodyDefault:
        "Give each theme its own name so it's easy to tell them apart if you create more than one.",
      placement: "bottom",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
    {
      id: "customization-tutorial-base",
      target: '[data-tutorial="theme-base"]',
      titleKey: "tutorial.themeBaseTitle",
      titleDefault: "Base theme",
      bodyKey: "tutorial.themeBaseBody",
      bodyDefault:
        "Every theme starts from a preset. Pick one here, then fine-tune individual colors below — your edits are kept even if you switch presets later.",
      placement: "bottom",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
    ...colorGroupSteps,
    {
      id: "customization-tutorial-fonts",
      target: '[data-tutorial="theme-group-fonts"]',
      titleKey: "tutorial.themeFontsTitle",
      titleDefault: "Fonts",
      bodyKey: "tutorial.themeFontsBody",
      bodyDefault:
        "Pick fonts for your default text, book titles, chapter headings, and verses — choose a preset or type in any Google Font name.",
      placement: "right",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
    {
      id: "customization-tutorial-highlights",
      target: '[data-tutorial="theme-group-highlights"]',
      titleKey: "tutorial.themeHighlightsTitle",
      titleDefault: "Highlight colors",
      bodyKey: "tutorial.themeHighlightsBody",
      bodyDefault:
        "The colors readers can use to highlight verses — set a background and text color for each.",
      placement: "right",
      onEnter: enterVariantEditor,
      onLeave: leaveVariantEditor,
    },
  ];
}

/** Pane header icon. Same glyph as "Custom Branding" in the Create menu. */
export function CustomizationEditPaneIcon() {
  return <MaterialIcon>palette</MaterialIcon>;
}

/** The sections in the editor's list, in order, with their icons. */
const SECTION_LIST: {
  section: Exclude<CustomizationEditorSection, "theme">;
  icon: string;
}[] = [
  { section: "general", icon: "tune" },
  { section: "themes", icon: "palette" },
  { section: "icons", icon: "category" },
  { section: "extensions", icon: "extension" },
  { section: "content", icon: "video_library" },
  { section: "people", icon: "group" },
  { section: "domain", icon: "language" },
  { section: "analytics", icon: "bar_chart" },
];

/** The sections this viewer gets for this Custom Branding. */
function sectionsFor(
  state: SeedBibleState,
  record: SeedBibleCustomization
): typeof SECTION_LIST {
  return SECTION_LIST.filter(
    (item) => item.section !== "domain" || canSetUpCustomDomain(state, record)
  );
}

function sectionLabel(
  t: I18nHook["t"],
  section: Exclude<CustomizationEditorSection, "theme">
): string {
  switch (section) {
    case "general":
      return t("customization-general", { defaultValue: "General" });
    case "themes":
      return t("variants", { defaultValue: "Themes" });
    case "icons":
      return t("customization-icons", { defaultValue: "Icons" });
    case "extensions":
      return t("customization-extensions", { defaultValue: "Extensions" });
    case "content":
      return t("custom-content-library", { defaultValue: "Content library" });
    case "people":
      return t("customization-people", { defaultValue: "People" });
    case "domain":
      return t("customization-domain", { defaultValue: "Domain" });
    case "analytics":
      return t("customization-analytics", { defaultValue: "Analytics" });
  }
}

/**
 * The section showing. On a phone nothing is chosen until a section is
 * picked from the list; on a wider screen General shows until then.
 */
function shownSection(
  state: SeedBibleState
): CustomizationEditorSection | null {
  const section = state.customizationEditorSection.value;
  if (section === null && !state.app.isMobile.value) {
    return "general";
  }
  return section;
}

/** The theme being edited, when a theme's editor is showing. */
function editingVariant(
  state: SeedBibleState
): CustomizationThemeVariant | undefined {
  const record = state.customizations.editingCustomization.value;
  return record?.variants.find(
    (v) => v.id === state.customizations.editingVariantId.value
  );
}

/**
 * Pane header title: the Custom Branding's name, or on a phone, the name of
 * the section or theme showing.
 */
export function CustomizationEditPaneTitle(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const record = state.customizations.editingCustomization.value;
  const section = shownSection(state);

  if (!record) {
    return <>{t("custom-branding", { defaultValue: "Custom Branding" })}</>;
  }
  if (state.app.isMobile.value && section !== null) {
    if (section === "theme") {
      return (
        <span dir="auto">{editingVariant(state)?.name ?? record.name}</span>
      );
    }
    return <>{sectionLabel(t, section)}</>;
  }
  return <span dir="auto">{record.name}</span>;
}

/** Puts the editor's "Take a tour" button on the open Custom Branding. */
export function CustomizationEditPaneHelp(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const record = state.customizations.editingCustomization.value;
  if (!record) {
    return null;
  }
  return (
    <IconButton
      icon="help"
      label={t("take-a-tour", { defaultValue: "Take a tour" })}
      onClick={() => {
        // Tour the theme being edited, if there is one, so the walk-through
        // shows the colors the user is actually working on.
        const editing = state.customizations.editingVariantId.value;
        const variantId =
          editing && record.variants.some((v) => v.id === editing)
            ? editing
            : record.defaultVariantId;
        // Only once the tour has started: it refuses while another tour runs,
        // and that tour may be pointing at the screen the user is on.
        const started = state.tutorial.replayContextual(
          "customization-created",
          buildCustomizationTutorialSteps(state, variantId)
        );
        if (started) {
          state.showCustomizationEditorSection("general");
        }
      }}
    />
  );
}

/**
 * Pane header actions: the tour, and Save. Wider screens also get Share,
 * which a phone has at the end of the section list instead.
 */
export function CustomizationEditPaneActions(props: { state: SeedBibleState }) {
  const { state } = props;
  const record = state.customizations.editingCustomization.value;
  if (!record) {
    return null;
  }
  return (
    <div className="sb-cz-editor-actions">
      <CustomizationEditPaneHelp state={state} />
      {!state.app.isMobile.value && (
        <ShareButton state={state} customization={record} />
      )}
      <SaveButton
        hasUnsavedChanges={state.customizations.hasUnsavedChanges.value}
        onSave={() => void saveWithToast(state)}
      />
    </div>
  );
}

/**
 * Pane header back button: from a theme to the theme list, on a phone from
 * a section to the section list, and otherwise out of the editor to the
 * screen it was opened from, when there is one.
 */
export function CustomizationEditPaneLeading(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const section = shownSection(state);
  const backOut = state.customizationEditorBack.value;

  let onBack: (() => void) | null = null;
  if (section === "theme") {
    onBack = () => state.showCustomizationEditorSection("themes");
  } else if (state.app.isMobile.value && section !== null) {
    onBack = () => state.showCustomizationEditorSection(null);
  } else if (backOut) {
    onBack = () =>
      whenEditsSettled(state, () => {
        closeCustomizationEditor(state);
        backOut();
      });
  }
  if (!onBack) {
    return null;
  }
  return (
    <IconButton
      icon={<MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>}
      label={t("back", { defaultValue: "Back" })}
      onClick={onBack}
    />
  );
}

const UNSAVED_CHANGES_CONFIRM_MODAL_ID =
  "customization-unsaved-changes-confirm";

/**
 * Confirmation body shown when the editor pane's close (X) button is
 * clicked while the draft has unsaved changes still pending — same
 * `sb-confirm-delete*` structure and button classes as the playlist
 * editor's "unsaved item" confirmation (`CreatePlaylistForm.tsx`), adapted
 * to this editor's own auto-save/discard actions instead of its "add
 * item" ones.
 */
function UnsavedChangesConfirmModalContent(props: {
  onKeepEditing: () => void;
  onDiscard: () => void;
  onSaveAndLeave: () => void;
}) {
  const { onKeepEditing, onDiscard, onSaveAndLeave } = props;
  const { t } = useI18n();

  return (
    <div className="sb-confirm-delete">
      <p className="sb-confirm-delete-message">
        {t("unsaved-changes-confirm-message", {
          defaultValue:
            "You have unsaved changes to this Custom Branding. What would you like to do?",
        })}
      </p>
      <div className="sb-confirm-delete-actions">
        <Button onClick={onKeepEditing}>
          {t("keep-editing", { defaultValue: "Keep editing" })}
        </Button>
        <Button variant="ghost" tone="danger" onClick={onDiscard}>
          {t("discard-changes", { defaultValue: "Discard changes" })}
        </Button>
        <Button variant="primary" onClick={onSaveAndLeave}>
          {t("save-and-leave", { defaultValue: "Save and leave" })}
        </Button>
      </div>
    </div>
  );
}

/** Opens the unsaved-changes confirmation modal. */
function openUnsavedChangesConfirm(
  modals: ModalManager,
  onDiscard: () => void,
  onSaveAndLeave: () => void
) {
  modals.openModal({
    id: UNSAVED_CHANGES_CONFIRM_MODAL_ID,
    title: {
      key: "unsaved-changes-confirm-title",
      defaultValue: "Unsaved changes",
    },
    content: () => (
      <UnsavedChangesConfirmModalContent
        onKeepEditing={() =>
          modals.closeModal(UNSAVED_CHANGES_CONFIRM_MODAL_ID)
        }
        onDiscard={() => {
          modals.closeModal(UNSAVED_CHANGES_CONFIRM_MODAL_ID);
          onDiscard();
        }}
        onSaveAndLeave={() => {
          modals.closeModal(UNSAVED_CHANGES_CONFIRM_MODAL_ID);
          onSaveAndLeave();
        }}
      />
    ),
  });
}

/** Asks before deleting one of the open draft's themes, then deletes it and calls `onDeleted`. */
function confirmDeleteVariant(
  state: SeedBibleState,
  variant: CustomizationThemeVariant,
  onDeleted?: () => void
) {
  const name = variant.name.trim();
  openConfirmDeleteModal(state.modals, {
    id: `delete-variant-confirm-${variant.id}`,
    title: {
      key: "delete-variant-confirm-title",
      defaultValue: "Delete theme?",
    },
    message: (t) =>
      name
        ? t("delete-variant-confirm-message", {
            name,
            defaultValue: 'Delete theme "{{name}}"? This can\'t be undone.',
          })
        : t("delete-variant-confirm-message-unnamed", {
            defaultValue: "Delete this theme? This can't be undone.",
          }),
    onConfirm: async () => {
      state.customizations.removeEditingVariant(variant.id);
      onDeleted?.();
    },
    failedMessage: (t) =>
      t("delete-variant-failed", {
        defaultValue: "Couldn't delete the theme.",
      }),
    toast: state.app.toast,
  });
}

/**
 * Saves the open draft, showing a toast if the server didn't keep it.
 * Resolves to whether the save went through.
 */
async function saveCustomizationOrToast(
  state: SeedBibleState
): Promise<boolean> {
  try {
    await state.customizations.saveEditingCustomization();
    return true;
  } catch (error) {
    if (error instanceof CustomizationSaveConflictError) {
      // The conflict banner explains it and offers the choices.
      return false;
    }
    console.error("Failed to save customization:", error);
    state.app.toast(
      i18n.t("customization-save-failed", {
        defaultValue: "Couldn't save your Custom Branding. Please try again.",
      })
    );
    return false;
  }
}

function closeCustomizationEditor(state: SeedBibleState): void {
  state.panes.closePane(CUSTOMIZATION_EDIT_PANE_ID, "user");
}

/**
 * Runs `leave` now, or once the user has saved or discarded the draft's
 * unsaved changes. Leaving any other way (a tab or chapter change, Back in
 * the browser) saves them without asking, as closing the editor always has.
 */
function whenEditsSettled(state: SeedBibleState, leave: () => void): void {
  if (!state.customizations.hasUnsavedChanges.peek()) {
    leave();
    return;
  }
  openUnsavedChangesConfirm(
    state.modals,
    () => {
      state.customizations.discardEditingCustomization();
      leave();
    },
    () => {
      void (async () => {
        // A failed save leaves the editor open so the changes aren't lost.
        if (await saveCustomizationOrToast(state)) {
          leave();
        }
      })();
    }
  );
}

/**
 * The full-screen pane the editor opens in. The state manager opens it
 * while `customizationEditorId` is set, and clears that when it closes.
 */
export function customizationEditorPaneOptions(
  state: SeedBibleState
): PaneOpenOptions {
  return {
    id: CUSTOMIZATION_EDIT_PANE_ID,
    placement: "fullscreen",
    title: () => <CustomizationEditPaneTitle state={state} />,
    icon: () => <CustomizationEditPaneIcon />,
    leading: () => <CustomizationEditPaneLeading state={state} />,
    header: () => <CustomizationEditPaneActions state={state} />,
    component: () => <CustomizationEditPane state={state} />,
    onClose: () => {
      state.customizations.stopEditing();
    },
    // The header's close (X) button asks about unsaved edits rather than
    // silently discarding or (invisibly) auto-saving them.
    confirmClose: () => {
      whenEditsSettled(state, () => closeCustomizationEditor(state));
      return false;
    },
  };
}

async function saveWithToast(state: SeedBibleState): Promise<void> {
  if (await saveCustomizationOrToast(state)) {
    state.app.toast(
      i18n.t("customization-saved", { defaultValue: "Custom Branding saved" })
    );
  }
}

function ShareButton(props: {
  state: SeedBibleState;
  customization: SeedBibleCustomization;
}) {
  const { state, customization } = props;
  const { t } = useI18n();
  return (
    <Button
      icon="share"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(
            state.customizations.getShareLink(customization)
          );
        } catch (error) {
          // Also covers no clipboard at all (an insecure origin, some webviews).
          console.error("Failed to copy the Custom Branding link.", error);
          state.app.toast(
            t("customization-link-copy-failed", {
              defaultValue: "Couldn't copy the Custom Branding link",
            })
          );
          return;
        }
        state.app.toast(
          t("customization-link-copied", {
            defaultValue: "Custom Branding link copied to clipboard",
          })
        );
      }}
    >
      {t("share", { defaultValue: "Share" })}
    </Button>
  );
}

/**
 * The editor's body. On a wider screen, the section list beside the chosen
 * section; on a phone, the list on its own until a section is picked.
 */
export function CustomizationEditPane(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations } = state;
  const { t } = useI18n();
  const record = customizations.editingCustomization.value;
  const section = shownSection(state);

  if (!record && customizations.isLoading.value) {
    return (
      <div className="sb-section-page sb-cz-editor-centered">
        <LoadingStatus>
          {t("customization-loading", {
            defaultValue: "Loading your Custom Branding…",
          })}
        </LoadingStatus>
      </div>
    );
  }
  if (!record) {
    return <CustomizationNotFound />;
  }

  if (state.app.isMobile.value) {
    return (
      <>
        <SaveConflictBanner state={state} />
        {section === null ? (
          <CustomizationSectionList state={state} customization={record} />
        ) : (
          <CustomizationSectionView state={state} section={section} />
        )}
      </>
    );
  }

  const variant = section === "theme" ? editingVariant(state) : undefined;
  return (
    <SectionPage
      className="sb-cz-editor"
      navLabel={t("customization-sections", {
        defaultValue: "Custom Branding sections",
      })}
      mainClassName="sb-cz-editor-main"
      nav={
        <>
          {sectionsFor(state, record).map((item) => (
            <SectionNavItem
              key={item.section}
              icon={item.icon}
              label={sectionLabel(t, item.section)}
              selected={
                item.section === section ||
                (item.section === "themes" && section === "theme")
              }
              onClick={() => state.showCustomizationEditorSection(item.section)}
            />
          ))}
          <SectionNavDivider />
          <DeleteCustomizationButton state={state} customization={record} />
        </>
      }
    >
      <SaveConflictBanner state={state} />
      <h2 className="sb-cz-editor-heading" dir="auto">
        {section === "theme"
          ? (variant?.name ?? "")
          : sectionLabel(t, section ?? "general")}
      </h2>
      <CustomizationSectionView state={state} section={section ?? "general"} />
    </SectionPage>
  );
}

function DeleteCustomizationButton(props: {
  state: SeedBibleState;
  customization: SeedBibleCustomization;
}) {
  const { t } = useI18n();
  const onClick = () =>
    confirmDeleteCustomization(props.state, props.customization);
  // In the section list it's a row like the sections, set apart in red.
  if (!props.state.app.isMobile.value) {
    return (
      <SectionNavItem
        tone="danger"
        icon="delete"
        label={t("delete-customization-long", {
          defaultValue: "Delete Custom Branding",
        })}
        selected={false}
        onClick={onClick}
      />
    );
  }
  return (
    <Button variant="ghost" tone="danger" icon="delete" onClick={onClick}>
      {t("delete-customization", { defaultValue: "Delete" })}
    </Button>
  );
}

function CustomizationSectionView(props: {
  state: SeedBibleState;
  section: CustomizationEditorSection;
}) {
  const { state } = props;
  switch (props.section) {
    case "general":
      return <CustomizationGeneralView state={state} />;
    case "themes":
      return <CustomizationThemesView state={state} />;
    case "theme":
      return <CustomizationEditVariantView state={state} />;
    case "icons":
      return <CustomizationEditIconsView state={state} />;
    case "extensions":
      return <CustomizationEditExtensionsView state={state} />;
    case "content":
      return (
        <Suspense fallback={<ContentViewLoading />}>
          <CustomizationContentView state={state} />
        </Suspense>
      );
    case "people":
      return <CustomizationPeopleView state={state} />;
    case "domain":
      return <CustomizationDomainView state={state} />;
    case "analytics":
      return <CustomizationAnalyticsView state={state} />;
  }
}

/** A phone's first screen: each section with a summary of what's in it. */
function CustomizationSectionList(props: {
  state: SeedBibleState;
  customization: SeedBibleCustomization;
}) {
  const { state, customization: record } = props;
  const { customizations, extensions, bibleData } = state;
  const { t } = useI18n();

  const customIconCount = CUSTOMIZATION_ICON_IDS.filter(
    (iconId) => !!record.icons?.[iconId]
  ).length;
  const studioRole = customizations.getStudioRole(record);
  const availabilityCounts = { available: 0, "auto-installed": 0, hidden: 0 };
  for (const entry of extensions.extensions.value) {
    if (entry.extension !== null) {
      availabilityCounts[getExtensionAvailability(record, entry.id)] += 1;
    }
  }

  const hints: Record<(typeof SECTION_LIST)[number]["section"], string> = {
    general: getDefaultTranslationLabel(
      t,
      record,
      bibleData.availableTranslations.value
    ),
    themes: record.variants.map((variant) => variant.name).join(", "),
    icons: t("customization-icons-summary", {
      count: customIconCount,
      total: CUSTOMIZATION_ICON_IDS.length,
      defaultValue: "{{count}} of {{total}} customized",
    }),
    extensions: t("customization-extensions-summary", {
      available: availabilityCounts.available,
      auto: availabilityCounts["auto-installed"],
      hidden: availabilityCounts.hidden,
      defaultValue:
        "{{available}} available · {{auto}} auto · {{hidden}} hidden",
    }),
    content: record.contentRecordName
      ? t("custom-content-row-hint-ready", {
          defaultValue: "Your videos and articles in Discover",
        })
      : t("custom-content-row-hint-empty", {
          defaultValue: "Add your videos and articles to Discover",
        }),
    people: studioRole
      ? t("customization-people-row-hint-shared", {
          role: studioRoleLabel(t, studioRole),
          defaultValue: "Shared · Your role: {{role}}",
        })
      : t("customization-people-row-hint-private", {
          defaultValue: "Only you can edit this",
        }),
    domain: record.customDomain
      ? record.customDomain
      : t("customization-domain-row-hint", {
          defaultValue: "Give it its own web address",
        }),
    analytics: t("customization-analytics-row-hint", {
      defaultValue: "Page views, visitors and time spent",
    }),
  };

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body">
        {sectionsFor(state, record).map((item) => (
          <button
            key={item.section}
            type="button"
            className="sb-cz-row sb-cz-row-tall"
            onPointerEnter={
              item.section === "content"
                ? () => void loadContentView()
                : undefined
            }
            onFocus={
              item.section === "content"
                ? () => void loadContentView()
                : undefined
            }
            onClick={() => state.showCustomizationEditorSection(item.section)}
          >
            <span className="material-symbols-outlined sb-cz-row-icon">
              {item.icon}
            </span>
            <span className="sb-cz-row-text">
              <span className="sb-cz-row-label">
                {sectionLabel(t, item.section)}
              </span>
              <span className="sb-cz-row-hint" dir="auto">
                {hints[item.section]}
              </span>
            </span>
            <span className="material-symbols-outlined rtl-mirror">
              chevron_right
            </span>
          </button>
        ))}
      </section>
      <footer className="sb-cz-footer">
        <DeleteCustomizationButton state={state} customization={record} />
        <span className="sb-cz-footer-spacer" />
        <ShareButton state={state} customization={record} />
      </footer>
    </div>
  );
}

/**
 * Shown when someone else saved this Custom Branding while it was open here.
 * Saving stays stopped until one side is picked, since either choice loses
 * the other's changes.
 */
function SaveConflictBanner(props: { state: SeedBibleState }) {
  const { customizations } = props.state;
  const { t } = useI18n();
  const conflict = customizations.saveConflict.value;
  if (
    !conflict ||
    conflict.customizationId !== customizations.editingCustomization.value?.id
  ) {
    return null;
  }
  const resolve = (choice: "keep-mine" | "use-theirs") => {
    customizations.resolveSaveConflict(choice).catch((error) => {
      if (!(error instanceof CustomizationSaveConflictError)) {
        console.error("Failed to resolve a save conflict:", error);
        props.state.app.toast(
          t("customization-save-failed", {
            defaultValue:
              "Couldn't save your Custom Branding. Please try again.",
          })
        );
      }
    });
  };
  return (
    <div className="sb-cz-conflict" role="alert">
      <p>
        {t("customization-save-conflict", {
          defaultValue:
            "Someone else saved changes to this Custom Branding while you were editing. Your changes haven't been saved.",
        })}
      </p>
      <div className="sb-cz-conflict-actions">
        <Button variant="primary" onClick={() => resolve("use-theirs")}>
          {t("customization-save-conflict-use-theirs", {
            defaultValue: "Use their version",
          })}
        </Button>
        <Button tone="danger" onClick={() => resolve("keep-mine")}>
          {t("customization-save-conflict-keep-mine", {
            defaultValue: "Replace with mine",
          })}
        </Button>
      </div>
    </div>
  );
}

/** The Custom Branding's name, logo and default translation. */
function CustomizationGeneralView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations, bibleData } = state;
  const { t } = useI18n();
  const isUploadingLogo = useSignal(false);

  const record = customizations.editingCustomization.value;

  const handleUploadLogo = () => {
    const modalId = state.modals.openModal({
      title: { key: "upload-logo", defaultValue: "Upload logo" },
      content: () => (
        <Suspense
          fallback={
            <SkeletonContainer
              label={t("loading-picture-editor", {
                defaultValue: "Loading the picture editor…",
              })}
            >
              <Skeleton
                width="100%"
                height="16rem"
                radius="var(--sb-radius-md)"
              />
            </SkeletonContainer>
          }
        >
          <LogoCropModalContent
            onClose={() => state.modals.closeModal(modalId)}
            onUpload={async (file) => {
              isUploadingLogo.value = true;
              try {
                await customizations.uploadLogo(file);
              } catch (error) {
                console.error("Failed to upload logo.", error);
                throw error;
              } finally {
                isUploadingLogo.value = false;
              }
            }}
          />
        </Suspense>
      ),
    });
  };

  if (!record) {
    return <CustomizationNotFound />;
  }

  const defaultTranslationLabel = getDefaultTranslationLabel(
    t,
    record,
    bibleData.availableTranslations.value
  );

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body">
        <div
          className="sb-settings-field-row"
          data-tutorial="customization-name"
        >
          <label className="sb-field-label" htmlFor="sb-customization-name">
            {t("customization-name", { defaultValue: "Name" })}
          </label>
          <TextInput
            id="sb-customization-name"
            value={record.name}
            onChange={(event: Event) => {
              const target = event.currentTarget as HTMLInputElement;
              customizations.updateEditingName(target.value);
            }}
          />
        </div>

        <div
          className="sb-settings-field-row"
          data-tutorial="customization-logo"
        >
          <span className="sb-field-label">
            {t("logo", { defaultValue: "Logo" })}
          </span>
          {record.logoUrl ? (
            <div className="sb-cz-logo sb-cz-logo-filled">
              <img
                className="sb-cz-logo-image"
                src={record.logoUrl}
                alt={t("logo", { defaultValue: "Logo" })}
              />
              <div className="sb-cz-logo-actions">
                <Button
                  onClick={handleUploadLogo}
                  disabled={isUploadingLogo.value}
                >
                  {t("replace-logo", { defaultValue: "Replace" })}
                </Button>
                <Button
                  onClick={() => void customizations.removeEditingLogo()}
                  disabled={isUploadingLogo.value}
                >
                  {t("remove-logo", { defaultValue: "Remove logo" })}
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="sb-cz-logo"
              onClick={handleUploadLogo}
              disabled={isUploadingLogo.value}
            >
              <span className="sb-cz-logo-icon">
                <span className="material-symbols-outlined">upload</span>
              </span>
              <span className="sb-cz-logo-text">
                <span className="sb-cz-logo-title">
                  {t("upload-a-logo", { defaultValue: "Upload a logo" })}
                </span>
                <span className="sb-cz-logo-hint">
                  {t("upload-logo-hint", {
                    defaultValue: "Square PNG or SVG, at least 256px",
                  })}
                </span>
              </span>
            </button>
          )}
        </div>

        <CustomizationWebsiteField
          key={`${record.id}:${customizations.draftReplacedCount.value}`}
          state={state}
        />

        <ContextMenuWithButton
          buttonClassName="sb-cz-row"
          menuClassName="sb-customization-translation-picker-menu"
          trigger={({ buttonRef, ...menu }) => (
            <button {...menu} ref={buttonRef} type="button">
              <span className="sb-cz-row-label">
                {t("customization-default-translation", {
                  defaultValue: "Default translation",
                })}
              </span>
              <span className="sb-cz-row-value">{defaultTranslationLabel}</span>
              <span className="material-symbols-outlined" aria-hidden="true">
                expand_more
              </span>
            </button>
          )}
        >
          <DefaultTranslationPickerMenuContent state={state} />
        </ContextMenuWithButton>
        {record.defaultTranslationId &&
          isUnavailableOnCustomDomain(record.defaultTranslationId) && (
            <p className="sb-cz-hint sb-cz-translation-domain-note">
              {t("customization-translation-not-on-custom-domain-hint", {
                defaultValue:
                  "This translation isn't available on a branding's own domain, which reads Bible text from the Free Use Bible API. If this branding has its own domain, choose another translation.",
              })}
            </p>
          )}

        <CustomizationAboutFields
          key={`${record.id}:${customizations.draftReplacedCount.value}`}
          state={state}
        />
      </section>
    </div>
  );
}

/**
 * The customization's website. Only an address that reads as a website is
 * saved, so what's typed is kept here while it's still being written.
 */
function CustomizationWebsiteField(props: { state: SeedBibleState }) {
  const { customizations } = props.state;
  const { t } = useI18n();
  const savedUrl = customizations.editingCustomization.value?.websiteUrl ?? "";
  const text = useSignal(savedUrl);
  const showError = useSignal(false);

  const isValid = (value: string) =>
    !value.trim() || parseWebsiteUrl(value) !== null;

  return (
    <TextField
      className="sb-settings-field-row"
      id="sb-customization-website"
      label={t("customization-website", { defaultValue: "Website" })}
      optional
      type="url"
      inputMode="url"
      autoComplete="url"
      value={text.value}
      hint={t("customization-website-hint", {
        defaultValue:
          "Shown on your About card. With nothing else on the card, your logo links straight here.",
      })}
      error={
        showError.value && !isValid(text.value)
          ? t("customization-website-invalid", {
              defaultValue:
                "Enter a web address like example.org. Until then, the last valid address stays.",
            })
          : undefined
      }
      onInput={(event: Event) => {
        const value = (event.currentTarget as HTMLInputElement).value;
        text.value = value;
        if (!value.trim()) {
          customizations.updateEditingWebsiteUrl(null);
          return;
        }
        const url = parseWebsiteUrl(value);
        if (url) {
          customizations.updateEditingWebsiteUrl(url);
        }
      }}
      onBlur={() => {
        const url = parseWebsiteUrl(text.value);
        if (url) {
          text.value = url;
        }
        showError.value = true;
      }}
    />
  );
}

/** The Custom Branding's themes, each opening its own editor. */
function CustomizationThemesView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations } = state;
  const { t } = useI18n();

  const record = customizations.editingCustomization.value;

  const openVariant = (variantId: string) =>
    openCustomizationVariant(state, variantId);

  const handleAddVariant = () => {
    const variant = customizations.addEditingVariant();
    if (variant) {
      openVariant(variant.id);
    }
  };

  if (!record) {
    return <CustomizationNotFound />;
  }

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body">
        <div className="sb-cz-group" data-tutorial="customization-themes">
          <ul className="sb-cz-theme-grid">
            {record.variants.map((variant) => {
              const defaultRole = getVariantDefaultRole(variant);
              const isDefault = isDefaultVariant(record, variant);
              const basePreset =
                customizations.resolveVariantBaseTheme(variant);
              return (
                <li key={variant.id} className="sb-cz-theme-card">
                  <button
                    type="button"
                    className="sb-cz-theme-card-open"
                    onClick={() => openVariant(variant.id)}
                  >
                    <ThemeThumbnail
                      theme={customizations.resolveEditingVariantTheme(variant)}
                    />
                    <span className="sb-cz-card-text">
                      <span className="sb-cz-card-title" dir="auto">
                        {variant.name}
                      </span>
                      <span className="sb-cz-card-subtitle">
                        {t("based-on-theme", {
                          name: localizedThemeName(t, basePreset),
                          defaultValue: "Based on {{name}}",
                        })}
                      </span>
                      {isDefault && <VariantDefaultChip role={defaultRole} />}
                    </span>
                  </button>
                  {(!isDefault || record.variants.length > 1) && (
                    <ContextMenuWithButton
                      anchorClassName="sb-cz-card-menu"
                      buttonClassName="sb-cz-icon-button"
                      size="md"
                      label={t("variant-options", {
                        defaultValue: "Theme options",
                      })}
                    >
                      {!isDefault && (
                        <ContextMenuItem
                          onClick={() =>
                            customizations.setEditingDefaultVariant(variant.id)
                          }
                        >
                          <MaterialIcon className="sb-context-menu-item-icon">
                            {VARIANT_DEFAULT_ICONS[defaultRole]}
                          </MaterialIcon>
                          <span>
                            {setAsDefaultVariantLabel(t, defaultRole)}
                          </span>
                        </ContextMenuItem>
                      )}
                      {record.variants.length > 1 && (
                        <ContextMenuItem
                          onClick={() => confirmDeleteVariant(state, variant)}
                        >
                          <MaterialIcon className="sb-context-menu-item-icon">
                            delete
                          </MaterialIcon>
                          <span>
                            {t("delete-variant", { defaultValue: "Delete" })}
                          </span>
                        </ContextMenuItem>
                      )}
                    </ContextMenuWithButton>
                  )}
                </li>
              );
            })}
            <li>
              <button
                type="button"
                className="sb-cz-add-card"
                onClick={handleAddVariant}
              >
                <span className="material-symbols-outlined">add</span>
                {t("add-variant", { defaultValue: "Add theme" })}
              </button>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}

const DEFAULT_CUSTOMIZATION_ICONS: Record<
  CustomizationIconId,
  ComponentChildren
> = {
  books: <SeedBibleIcon size={24} />,
  search: <MaterialIcon>search</MaterialIcon>,
  today: <TodayIcon />,
  share: <MaterialIcon>share</MaterialIcon>,
  chat: <MaterialIcon>chat_bubble_outline</MaterialIcon>,
  discover: <MaterialIcon>explore</MaterialIcon>,
};

function CustomizationEditIconsView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations } = state;
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pickingIconId = useRef<CustomizationIconId | null>(null);
  const uploadingIconId = useSignal<CustomizationIconId | null>(null);
  const record = customizations.editingCustomization.value;
  if (!record) {
    return <CustomizationNotFound />;
  }

  const iconLabels: Record<CustomizationIconId, string> = {
    books: t("books", { defaultValue: "Books" }),
    search: t("search", { defaultValue: "Search" }),
    today: t("today", { defaultValue: "Today" }),
    share: t("share", { defaultValue: "Share" }),
    chat: t("chat", { defaultValue: "Chat" }),
    discover: t("discover", { defaultValue: "Discover" }),
  };

  const pickFile = (iconId: CustomizationIconId) => {
    pickingIconId.current = iconId;
    fileInputRef.current?.click();
  };

  const handleFileChosen = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    const iconId = pickingIconId.current;
    // Cleared so picking the same file again still fires `change`.
    input.value = "";
    pickingIconId.current = null;
    if (!file || !iconId) {
      return;
    }
    const problem = getCustomIconFileProblem(file);
    if (problem === "not-svg") {
      state.app.toast(
        t("custom-icon-must-be-svg", {
          defaultValue: "Icons must be SVG files.",
        })
      );
      return;
    }
    if (problem === "too-large") {
      state.app.toast(
        t("custom-icon-too-large", {
          defaultValue: "That SVG is too large. Icons can be up to 256 KB.",
        })
      );
      return;
    }
    uploadingIconId.value = iconId;
    try {
      await customizations.uploadIcon(iconId, file);
    } catch (error) {
      console.error("Failed to upload icon.", error);
      state.app.toast(
        t("custom-icon-upload-failed", {
          defaultValue: "Couldn't upload that icon. Please try again.",
        })
      );
    } finally {
      uploadingIconId.value = null;
    }
  };

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body">
        <p className="sb-cz-intro">
          {t("customization-icons-hint", {
            defaultValue:
              "Upload an SVG to replace any of these icons. Icons are drawn as a single shape in the theme's icon color.",
          })}
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".svg,image/svg+xml"
          hidden
          onChange={(event) => void handleFileChosen(event)}
        />
        <ul className="sb-cz-icon-list">
          {CUSTOMIZATION_ICON_IDS.map((iconId) => {
            const url = record.icons?.[iconId];
            const isBusy = uploadingIconId.value !== null;
            return (
              <li key={iconId} className="sb-cz-icon-row">
                <span className="sb-cz-icon-preview" aria-hidden="true">
                  {url ? (
                    <CustomIconImage url={url} />
                  ) : (
                    DEFAULT_CUSTOMIZATION_ICONS[iconId]
                  )}
                </span>
                <span className="sb-cz-icon-name">{iconLabels[iconId]}</span>
                <Button
                  size="sm"
                  onClick={() => pickFile(iconId)}
                  disabled={isBusy}
                  loading={uploadingIconId.value === iconId}
                  aria-label={t("upload-custom-icon-for", {
                    name: iconLabels[iconId],
                    defaultValue: "Upload an SVG for {{name}}",
                  })}
                >
                  {url
                    ? t("replace-logo", { defaultValue: "Replace" })
                    : t("upload-custom-icon", { defaultValue: "Upload SVG" })}
                </Button>
                {url && (
                  <IconButton
                    size="sm"
                    icon="close"
                    label={t("reset-custom-icon", {
                      name: iconLabels[iconId],
                      defaultValue: "Use the default {{name}} icon",
                    })}
                    onClick={() =>
                      void customizations.removeEditingIcon(iconId)
                    }
                    disabled={isBusy}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

/**
 * Edits auto-save a few seconds after they're made, so Save is only for
 * saving right now — it's disabled once there's nothing left waiting.
 */
function SaveButton(props: { hasUnsavedChanges: boolean; onSave: () => void }) {
  const { t } = useI18n();
  return (
    <Button
      variant="primary"
      disabled={!props.hasUnsavedChanges}
      onClick={props.onSave}
    >
      {t("save", { defaultValue: "Save" })}
    </Button>
  );
}

function CustomizationNotFound(props: { message?: string }) {
  const { t } = useI18n();
  return (
    <div className="sb-settings-page">
      <section className="sb-settings-section">
        <EmptyState className="sb-settings-empty-state">
          {props.message ??
            t("customization-not-found", {
              defaultValue: "This Custom Branding could not be found.",
            })}
        </EmptyState>
      </section>
    </div>
  );
}

function CustomizationEditExtensionsView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations, extensions, extensionSettings } = state;
  const { t } = useI18n();

  const record = customizations.editingCustomization.value;

  if (!record) {
    return <CustomizationNotFound />;
  }

  const installableExtensions = extensions.extensions.value.filter(
    (entry) => entry.extension !== null
  );
  const defaultAvailability = getDefaultExtensionAvailability(record);
  const availabilityLabels: Record<ExtensionAvailability, string> = {
    available: t("extension-availability-available", {
      defaultValue: "Available",
    }),
    "auto-installed": t("extension-availability-auto-installed", {
      defaultValue: "Auto-installed",
    }),
    hidden: t("extension-availability-hidden", { defaultValue: "Hidden" }),
  };

  const handleConfigureDefaults = (entry: ExtensionListEntry) => {
    const allSettings = entry.extension?.meta.settings ?? {};
    // Sensitive values can't be part of the Customization record, which
    // anyone can read: they go into the owner's own proxies instead.
    const settings = nonSensitiveSettings(allSettings);
    const sensitive = entry.extension?.meta.sensitive ?? {};
    const hasSensitive =
      Object.keys(settings).length < Object.keys(allSettings).length;
    const customizationSecrets =
      extensionSettings.customizationSensitiveSettings;
    // The customization being edited, not the one the viewer currently has
    // active — those are only the same customization some of the time, and the
    // defaults written here belong to the draft.
    const draftDefault = (key: string) =>
      getExtensionSettingDefault(
        customizations.editingCustomization.value,
        entry.id,
        key
      );
    state.modals.openModal({
      title: {
        key: "extension-settings-defaults-title",
        defaultValue: "{{name}} defaults",
        options: {
          name:
            // eslint-disable-next-line seed-bible-i18n/translation-missing-keys
            t("title", { ns: entry.id, defaultValue: entry.id }),
        },
      },
      content: () => (
        <>
          {(!hasSensitive || Object.keys(settings).length > 0) && (
            <ExtensionSettingsForm
              extensionId={entry.id}
              settings={settings}
              getValue={draftDefault}
              // A Customization default overrides only the extension's own default.
              getDefault={(key) => settings[key]?.default}
              onChange={(key, value) =>
                customizations.setEditingExtensionSettingDefault(
                  entry.id,
                  key,
                  value
                )
              }
              overriding={{
                isOverridden: (key) => draftDefault(key) !== undefined,
                onOverrideChange: (key, overridden) => {
                  const definition = settings[key];
                  if (!overridden || !definition) {
                    customizations.clearEditingExtensionSettingDefault(
                      entry.id,
                      key
                    );
                    return;
                  }
                  // Storing a value as soon as the box is ticked keeps the record
                  // and the checkbox saying the same thing; a setting that declares
                  // no default starts from its type's empty value.
                  customizations.setEditingExtensionSettingDefault(
                    entry.id,
                    key,
                    firstAcceptableSettingValue(definition)
                  );
                },
              }}
              t={t}
            />
          )}
          {hasSensitive && (
            <SensitiveSettingsForm
              scope="customization"
              extensionId={entry.id}
              settings={allSettings}
              sensitive={sensitive}
              isSet={(key) =>
                customizationSecrets.isSensitiveValueSet(entry.id, key)
              }
              hasStored={(proxyId) =>
                customizationSecrets.hasStoredSensitiveValues(entry.id, proxyId)
              }
              getDestination={(proxyId) =>
                customizationSecrets.getSensitiveDestination(entry.id, proxyId)
              }
              onSave={(proxyId, values, options) =>
                customizationSecrets.setSensitiveValues(
                  entry.id,
                  proxyId,
                  values,
                  options
                )
              }
              onClear={(proxyId) =>
                customizationSecrets.clearSensitiveValues(entry.id, proxyId)
              }
              t={t}
            />
          )}
        </>
      ),
    });
  };

  const isLinked = (entry: ExtensionListEntry) =>
    entry.extension !== null && isSandboxedExtension(entry.extension);

  /**
   * `linkUrl` is the link a linked extension is listed under. Anything the
   * author sets for it is recorded under that link, so removing the link
   * clears it even if the link no longer loads by then.
   */
  const renderExtensionRow = (entry: ExtensionListEntry, linkUrl?: string) => {
    const recordUnderLink = () => {
      if (linkUrl) {
        customizations.addEditingExtensionSetUrl(linkUrl, [entry.id]);
      }
    };
    const availability = getExtensionAvailability(record, entry.id);
    const isOverridden = entry.id in record.extensionSettings;
    const selectId = `sb-customization-extension-${entry.id}`;
    return (
      <li className="sb-cz-list-row" key={entry.id}>
        <span className="sb-cz-row-text">
          <label className="sb-cz-row-label" htmlFor={selectId}>
            {
              // eslint-disable-next-line seed-bible-i18n/translation-missing-keys
              t("title", { ns: entry.id, defaultValue: entry.id })
            }
          </label>
          <span className="sb-cz-row-hint">
            <ExtensionAvailabilityHint
              availability={availability}
              sandboxed={isLinked(entry)}
            />
          </span>
        </span>
        {Object.keys(entry.extension?.meta.settings ?? {}).length > 0 && (
          <IconButton
            icon="tune"
            label={t("configure-extension-defaults", {
              defaultValue: "Configure defaults",
            })}
            onClick={() => {
              recordUnderLink();
              handleConfigureDefaults(entry);
            }}
          />
        )}
        <ExtensionAvailabilitySelect
          id={selectId}
          availability={availability}
          value={isOverridden ? availability : USE_DEFAULT_VALUE}
          options={[
            {
              value: USE_DEFAULT_VALUE,
              label: t("extension-availability-default", {
                availability: availabilityLabels[defaultAvailability],
                defaultValue: "Default ({{availability}})",
              }),
            },
            ...EXTENSION_AVAILABILITY_VALUES.map((value) => ({
              value,
              label: availabilityLabels[value],
            })),
          ]}
          onChange={(value) => {
            recordUnderLink();
            customizations.setEditingExtensionAvailability(
              entry.id,
              value === USE_DEFAULT_VALUE
                ? null
                : (value as ExtensionAvailability)
            );
          }}
        />
      </li>
    );
  };

  // An extension from a link is only offered here while this customization
  // links to its set: one the author found anywhere else wouldn't reach
  // anyone using the customization.
  const builtInExtensions = installableExtensions.filter(
    (entry) => !isLinked(entry)
  );
  // What the link supplied when the author added it, plus anything new
  // found there this visit.
  const linkedExtensionsFrom = (set: CustomizationExtensionSet) => {
    const ids = new Set([
      ...set.extensionIds,
      ...extensions.getExtensionIdsFromSet(set.url),
    ]);
    return installableExtensions.filter(
      (entry) => isLinked(entry) && ids.has(entry.id)
    );
  };
  const linkedSets = record.extensionSets ?? [];

  const openAddLink = () => {
    const modalId = "customization-extension-add-link";
    state.modals.openModal({
      id: modalId,
      title: {
        key: "extension-add-link-label",
        defaultValue: "Add extensions from a link",
      },
      content: () => (
        <AddExtensionFromLink
          onAdd={async (url) => {
            const set = await extensions.discoverExtensionSet(url);
            if (!set) {
              return null;
            }
            customizations.addEditingExtensionSetUrl(
              url,
              set.extensions.map((extension) => extension.meta.id)
            );
            state.modals.closeModal(modalId);
            return set.extensions.length;
          }}
        />
      ),
    });
  };

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body">
        <p className="sb-cz-intro">
          {t("customization-extensions-description", {
            defaultValue:
              "Choose how each extension behaves for anyone using this Custom Branding.",
          })}
        </p>
        <ul className="sb-cz-list">
          <li className="sb-cz-list-row">
            <span className="sb-cz-row-text">
              <label
                className="sb-cz-row-label"
                htmlFor="sb-customization-extension-default"
              >
                {t("customization-extensions-default", {
                  defaultValue: "Default for other extensions",
                })}
              </label>
              <span className="sb-cz-row-hint">
                {t("customization-extensions-default-hint", {
                  defaultValue:
                    "Applies to every extension you haven't set below, including new ones added later",
                })}
              </span>
            </span>
            <ExtensionAvailabilitySelect
              id="sb-customization-extension-default"
              availability={defaultAvailability}
              value={defaultAvailability}
              options={[
                {
                  value: "available",
                  label: availabilityLabels.available,
                },
                { value: "hidden", label: availabilityLabels.hidden },
              ]}
              onChange={(value) =>
                customizations.setEditingDefaultExtensionAvailability(
                  value as DefaultExtensionAvailability
                )
              }
            />
          </li>
        </ul>
        {builtInExtensions.length === 0 ? (
          <EmptyState className="sb-settings-empty-state">
            {t("no-extensions-available", {
              defaultValue: "No extensions available.",
            })}
          </EmptyState>
        ) : (
          <ul className="sb-cz-list">
            {builtInExtensions.map((entry) => renderExtensionRow(entry))}
          </ul>
        )}
        {(linkedSets.length > 0 || linkedExtensionsSupported()) && (
          <div className="sb-cz-group">
            <h3 className="sb-settings-subheading">
              {t("customization-extension-links", {
                defaultValue: "Extensions from links",
              })}
            </h3>
            {linkedSets.map((set) => {
              const { url } = set;
              const fromLink = linkedExtensionsFrom(set);
              return (
                <ul className="sb-cz-list" key={url}>
                  <li className="sb-cz-list-row">
                    <span
                      className="material-symbols-outlined sb-cz-row-icon"
                      aria-hidden="true"
                    >
                      link
                    </span>
                    <span className="sb-cz-row-text">
                      <span className="sb-cz-row-label sb-cz-link-url">
                        {url}
                      </span>
                      {fromLink.length === 0 && (
                        <span className="sb-cz-row-hint">
                          {t("customization-extension-link-empty", {
                            defaultValue:
                              "No extensions found at this link right now",
                          })}
                        </span>
                      )}
                    </span>
                    <IconButton
                      icon="delete"
                      label={t("customization-extension-link-remove", {
                        defaultValue: "Remove link",
                      })}
                      onClick={() =>
                        customizations.removeEditingExtensionSetUrl(url)
                      }
                    />
                  </li>
                  {fromLink.map((entry) => renderExtensionRow(entry, url))}
                </ul>
              );
            })}
            {linkedExtensionsSupported() && (
              <Button
                shape="pill"
                icon="add_link"
                className="sb-cz-add-link-button"
                onClick={openAddLink}
              >
                {t("extension-add-link-label")}
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** The per-extension select value meaning "no explicit entry: follow the customization's default". */
const USE_DEFAULT_VALUE = "default";

/** A pill-styled select whose icon and color show `availability`, the effective one even when `value` is "use the default". */
function ExtensionAvailabilitySelect(props: {
  id: string;
  availability: ExtensionAvailability;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <span
      className={`sb-cz-pill-select sb-cz-pill-select-${props.availability}`}
    >
      <span
        className="material-symbols-outlined sb-cz-pill-select-icon"
        aria-hidden="true"
      >
        {EXTENSION_AVAILABILITY_ICONS[props.availability]}
      </span>
      <select
        id={props.id}
        value={props.value}
        onChange={(event: Event) =>
          props.onChange((event.currentTarget as HTMLSelectElement).value)
        }
      >
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <span
        className="material-symbols-outlined sb-cz-pill-select-caret"
        aria-hidden="true"
      >
        expand_more
      </span>
    </span>
  );
}

const EXTENSION_AVAILABILITY_ICONS: Record<ExtensionAvailability, string> = {
  available: "radio_button_unchecked",
  "auto-installed": "check_circle",
  hidden: "visibility_off",
};

/** What an extension's availability means for someone using the customization. */
function ExtensionAvailabilityHint(props: {
  availability: ExtensionAvailability;
  /** Loaded from a link, so it asks each person to approve it before it runs. */
  sandboxed?: boolean;
}) {
  const { t } = useI18n();
  switch (props.availability) {
    case "auto-installed":
      return props.sandboxed ? (
        <>
          {t("extension-availability-auto-installed-linked-hint", {
            defaultValue:
              "Offered to everyone automatically; each person approves its permissions",
          })}
        </>
      ) : (
        <>
          {t("extension-availability-auto-installed-hint", {
            defaultValue: "Installed for everyone automatically",
          })}
        </>
      );
    case "hidden":
      return (
        <>
          {t("extension-availability-hidden-hint", {
            defaultValue: "Hidden from the extensions list",
          })}
        </>
      );
    default:
      return (
        <>
          {t("extension-availability-available-hint", {
            defaultValue: "People can install it themselves",
          })}
        </>
      );
  }
}

/** How many more language groups each "load more" reveals. */
const TRANSLATION_PAGE_SIZE = 50;

/**
 * Popover body for picking a customization's default translation — reuses
 * the same searchable, grouped-by-language `TranslationList` the reader's
 * own translation picker and the Compare pane use, so translations are
 * searched and grouped identically everywhere. Local-only
 * search/view-mode/page-size state, deliberately not shared with the
 * reader's own picker: this pane has no "current reader" preference to
 * speak for, just this one customization's setting. Single-select — picking
 * a translation (or "Seed Bible's default") applies it immediately and
 * closes the popover, unlike the Compare pane's multi-select picker which
 * needs an explicit "Done".
 */
function DefaultTranslationPickerMenuContent(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations, bibleData } = state;
  const { t, language: uiLanguage } = useI18n();
  const query = useSignal("");
  const viewMode = useSignal<TranslationViewMode>("complete");
  const limit = useSignal(TRANSLATION_PAGE_SIZE);
  const showFilters = useSignal(false);

  const record = customizations.editingCustomization.value;
  const translations = bibleData.availableTranslations.value;
  const selectedTranslation = record?.defaultTranslationId
    ? (translations.find((tr) => tr.id === record.defaultTranslationId) ?? null)
    : null;

  // Memoized so a keystroke in search (or an unrelated re-render) doesn't
  // redo the grouping/filtering pass over the whole catalog every time.
  const allGroups = useMemo(
    () => groupTranslationsByLanguage(translations),
    [translations]
  );
  const { groups, totalMatching } = useMemo(() => {
    // The UI language's own translations are the ones most viewers of this
    // customization are likely to want, so they sort to the top by default
    // — unless a translation in a different language is already selected,
    // in which case that one leads (it's the current pick, and always
    // outranks `priorityLanguages` inside `filterTranslationGroups`) with
    // the UI language's group right behind it, rather than buried
    // alphabetically. Passed straight into `filterTranslationGroups` so the
    // priority sort runs *before* the list is cut down to `limit` — sorting
    // an already-sliced page can't recover a language that didn't make the
    // cut in the first place.
    const uiBibleLanguages = UI_TO_BIBLE_LANGUAGE_CODES[uiLanguage] ?? [];

    return filterTranslationGroups({
      groups: allGroups,
      query: query.value,
      viewMode: viewMode.value,
      limit: limit.value,
      selectedTranslation,
      priorityLanguages: uiBibleLanguages,
    });
  }, [
    allGroups,
    query.value,
    viewMode.value,
    limit.value,
    selectedTranslation,
    uiLanguage,
  ]);

  if (!record) {
    return (
      <EmptyState className="sb-settings-empty-state">
        {t("customization-not-found", {
          defaultValue: "This Custom Branding could not be found.",
        })}
      </EmptyState>
    );
  }

  const pick = (translation: Translation | null) => {
    customizations.updateEditingDefaultTranslationId(translation?.id ?? null);
    closeContextMenus();
  };

  return (
    <div
      className="sb-customization-translation-picker"
      // Arrow keys and Home/End are handled by the popover's own
      // vertical-list keyboard nav (`ContextMenu.tsx`), which would
      // otherwise hijack them from the search input below (e.g. Home/End
      // moving DOM focus to the first/last translation row instead of the
      // text cursor).
      onKeyDown={(event) => {
        if (
          event.key === "ArrowUp" ||
          event.key === "ArrowDown" ||
          event.key === "Home" ||
          event.key === "End"
        ) {
          event.stopPropagation();
        }
      }}
    >
      <div className="sb-customization-translation-search-row">
        <SearchBar
          dir="auto"
          value={query.value}
          onInput={(value) => {
            query.value = value;
          }}
          placeholder={t("search-translation", {
            defaultValue: "Search translations...",
          })}
        />
        <button
          type="button"
          className="filters-icon"
          // `.filters-icon` (BibleSelector.css) styles a bare `<span>` in
          // the reader's own picker, so it doesn't reset a real button's
          // native border — do that here instead of copying the `<span>`
          // (which would lose keyboard/focus semantics `<button>` gets for
          // free).
          style={{ border: "none" }}
          aria-label={t("filter-translations", {
            defaultValue: "Filter translations",
          })}
          title={t("filter-translations", {
            defaultValue: "Filter translations",
          })}
          aria-expanded={showFilters.value}
          onClick={() => {
            showFilters.value = !showFilters.value;
          }}
        >
          <FiltersIcon />
        </button>
      </div>
      {showFilters.value && (
        <TranslationViewModeMenu
          viewMode={viewMode.value}
          onChange={(mode) => {
            viewMode.value = mode;
            showFilters.value = false;
            // A narrower or wider catalog is a different list; start it
            // from the first page rather than mid-way through the old one.
            limit.value = TRANSLATION_PAGE_SIZE;
          }}
        />
      )}

      <TranslationList
        groups={groups}
        query={query.value}
        viewMode={viewMode.value}
        selectedTranslationIds={
          record.defaultTranslationId ? [record.defaultTranslationId] : []
        }
        expandedLanguage={selectedTranslation?.language?.toLowerCase() ?? null}
        onPick={pick}
        renderActions={(translation) =>
          isUnavailableOnCustomDomain(translation.id) ? (
            <span className="sb-cz-translation-domain-tag">
              {t("customization-translation-not-on-custom-domain", {
                defaultValue: "Not on custom domain",
              })}
            </span>
          ) : null
        }
        onShowAllTranslations={() => {
          viewMode.value = "all";
        }}
        canLoadMore={limit.value < totalMatching}
        totalGroupCount={totalMatching}
        onLoadMore={() => {
          limit.value += TRANSLATION_PAGE_SIZE;
        }}
        leadingItem={
          <div
            className="translation-option flex-between-center-gap-md"
            onClick={() => pick(null)}
          >
            <span className="translation-title inline-flex-start-center-gap-sm">
              {record.defaultTranslationId ? (
                <span className="emptyCircle" aria-hidden="true" />
              ) : (
                <TickIcon height={15} width={15} />
              )}
              <span className="translation-description">
                {t("customization-default-translation-none", {
                  defaultValue: "Seed Bible's default",
                })}
              </span>
            </span>
          </div>
        }
      />
    </div>
  );
}

/**
 * While a color picker is open, the page is dimmed, but the theme's preview
 * should stay bright so the color being picked can be judged against it. The
 * editor's pane is its own layer, so nothing inside it can rise above the
 * picker's backdrop; instead a copy is laid over the preview, at the page
 * level, between the backdrop and the picker. Clicks pass through it to the
 * backdrop, so clicking the preview still cancels the picker like anywhere
 * else.
 */
function PreviewAbovePicker(props: { children: ComponentChildren }) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const rect = useSignal<DOMRect | null>(null);
  const pickerOpen = isColorPickerOpen.value;

  useLayoutEffect(() => {
    if (!pickerOpen) {
      rect.value = null;
      return;
    }
    const measure = () => {
      rect.value = anchorRef.current?.getBoundingClientRect() ?? null;
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [pickerOpen]);

  const raised = pickerOpen ? rect.value : null;
  return (
    <>
      <div ref={anchorRef} className="sb-cz-live-preview-dock">
        {props.children}
      </div>
      {raised &&
        createPortal(
          <div
            className="sb-cz-live-preview-dock sb-cz-live-preview-raised"
            aria-hidden="true"
            style={{
              top: `${raised.top}px`,
              left: `${raised.left}px`,
              width: `${raised.width}px`,
            }}
          >
            {props.children}
          </div>,
          document.body
        )}
    </>
  );
}

function CustomizationEditVariantView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { customizations, theme } = state;
  const { t } = useI18n();
  const previewHighlightId = useSignal<HighlightId>("yellow");

  const record = customizations.editingCustomization.value;
  const variant = record?.variants.find(
    (v) => v.id === customizations.editingVariantId.value
  );

  if (!record || !variant) {
    return (
      <CustomizationNotFound
        message={t("variant-not-found", {
          defaultValue: "This theme could not be found.",
        })}
      />
    );
  }

  const defaultRole = getVariantDefaultRole(variant);
  const isDefault = isDefaultVariant(record, variant);
  const canDelete = record.variants.length > 1;
  const resolvedTheme = customizations.resolveEditingVariantTheme(variant);
  const isMobile = state.app.isMobile.value;
  const preview = (
    <PreviewAbovePicker>
      <ThemeLivePreview
        theme={resolvedTheme}
        highlightId={previewHighlightId.value}
      />
    </PreviewAbovePicker>
  );

  return (
    <div className="sb-settings-page sb-cz-page sb-cz-variant-page">
      <div className="sb-cz-variant-columns">
        <section className="sb-settings-section sb-cz-body">
          {isMobile && preview}

          <div
            className="sb-settings-field-row"
            data-tutorial="theme-variant-name"
          >
            <label
              className="sb-field-label"
              htmlFor="sb-customization-variant-name"
            >
              {t("variant-name", { defaultValue: "Name" })}
            </label>
            <TextInput
              id="sb-customization-variant-name"
              value={variant.name}
              onChange={(event: Event) => {
                const target = event.currentTarget as HTMLInputElement;
                customizations.renameEditingVariant(variant.id, target.value);
              }}
            />
          </div>

          <div className="sb-settings-field-row" data-tutorial="theme-base">
            <span
              className="sb-field-label"
              id="sb-customization-variant-base-theme"
            >
              {t("based-on", { defaultValue: "Based on" })}
            </span>
            <div
              className="sb-cz-preset-grid"
              role="radiogroup"
              aria-labelledby="sb-customization-variant-base-theme"
            >
              {theme.themes.value.map((preset) => {
                const isSelected = preset.id === variant.baseTheme;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`sb-cz-preset${
                      isSelected ? " sb-cz-preset-selected" : ""
                    }`}
                    onClick={() =>
                      customizations.applyPresetToEditingVariant(
                        variant.id,
                        preset.id
                      )
                    }
                  >
                    <ThemeThumbnail theme={preset} />
                    <span className="sb-cz-preset-name">
                      {localizedThemeName(t, preset)}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="sb-cz-hint">
              {t("base-theme-description", {
                defaultValue:
                  "Anything you haven't changed follows this preset. Your own edits are kept.",
              })}
            </p>
          </div>

          {CUSTOMIZATION_COLOR_GROUPS.map((group) => (
            <div
              key={group.id}
              className="sb-cz-group"
              data-tutorial={`theme-group-${group.id}`}
            >
              <h3 className="sb-settings-subheading">{group.title}</h3>
              <ul className="sb-cz-tile-grid">
                {group.fields.map((field) => {
                  const label = t(`customization-${field.key}`, {
                    defaultValue: field.label,
                  });
                  return (
                    <ColorTile
                      key={field.key}
                      label={label}
                      isMobile={state.app.isMobile.value}
                      value={resolvedTheme.variables[field.key] ?? ""}
                      isOverridden={variant.themes[field.key] !== undefined}
                      contrastWarning={getContrastWarning(
                        field.key,
                        resolvedTheme
                      )}
                      onChange={(color) =>
                        customizations.setEditingVariantColor(
                          variant.id,
                          field.key,
                          color
                        )
                      }
                      onPreview={(color) =>
                        customizations.previewEditingVariantColor(
                          variant.id,
                          field.key,
                          color
                        )
                      }
                      onCancel={() =>
                        customizations.clearPreviewEditingVariantColor(
                          variant.id,
                          field.key
                        )
                      }
                      onReset={() =>
                        customizations.resetEditingVariantField(
                          variant.id,
                          field.key
                        )
                      }
                    />
                  );
                })}
              </ul>
            </div>
          ))}

          <div className="sb-cz-group" data-tutorial="theme-group-fonts">
            <h3 className="sb-settings-subheading">
              {t("customization-fonts", { defaultValue: "Fonts" })}
            </h3>
            {CUSTOMIZATION_FONT_FIELDS.map((field) => (
              <CustomizationFontFieldRow
                key={field.key}
                variantId={variant.id}
                fieldKey={field.key}
                value={resolvedTheme.variables[field.key] ?? ""}
                selectedValue={variant.themes[field.key]}
                isOverridden={variant.themes[field.key] !== undefined}
                label={t(`customization-${field.key}`, {
                  defaultValue: field.label,
                })}
                customizations={customizations}
              />
            ))}
          </div>

          <div className="sb-cz-group" data-tutorial="theme-group-highlights">
            <h3 className="sb-settings-subheading">
              {t("highlight-colors", { defaultValue: "Highlight colors" })}
            </h3>
            <ul className="sb-cz-tile-grid">
              {DEFAULT_HIGHLIGHT_IDS.map((id) => {
                const effective = resolvedTheme.highlightColors[id];
                const bg = effective?.color ?? "";
                const fg = effective?.fontColor ?? "";
                const isOverridden = variant.highlightColors[id] !== undefined;
                const label = id.charAt(0).toUpperCase() + id.slice(1);
                const contrastRatio =
                  bg && fg ? getContrastRatio(fg, bg) : null;
                const hasLowContrast =
                  contrastRatio !== null &&
                  contrastRatio < MIN_READABLE_CONTRAST_RATIO;
                return (
                  <li
                    key={id}
                    className={`sb-cz-tile${
                      hasLowContrast ? " sb-cz-tile-warning" : ""
                    }`}
                  >
                    <span
                      className="sb-cz-tile-swatch sb-cz-highlight-swatch"
                      style={{ background: bg, color: fg }}
                      aria-hidden="true"
                    >
                      {label}
                    </span>
                    <span className="sb-cz-tile-meta">
                      <span className="sb-cz-highlight-pickers">
                        <LazyColorPicker
                          value={normalizeHex(bg)}
                          className="sb-cz-highlight-picker"
                          isMobile={state.app.isMobile.value}
                          ariaLabel={t("id_highlight-background-color", { id })}
                          onOpenChange={(open) => {
                            if (open) previewHighlightId.value = id;
                          }}
                          onChange={(color) => {
                            customizations.setEditingVariantHighlightColor(
                              variant.id,
                              id,
                              { color }
                            );
                          }}
                          onPreview={(color) => {
                            customizations.previewEditingVariantHighlightColor(
                              variant.id,
                              id,
                              { color }
                            );
                          }}
                          onCancel={() => {
                            customizations.clearPreviewEditingVariantHighlightField(
                              variant.id,
                              id,
                              "color"
                            );
                          }}
                        />
                        <LazyColorPicker
                          value={normalizeHex(fg)}
                          className="sb-cz-highlight-picker"
                          isMobile={state.app.isMobile.value}
                          ariaLabel={t("id_highlight-text-color", { id })}
                          onOpenChange={(open) => {
                            if (open) previewHighlightId.value = id;
                          }}
                          onChange={(color) => {
                            customizations.setEditingVariantHighlightColor(
                              variant.id,
                              id,
                              { fontColor: color }
                            );
                          }}
                          onPreview={(color) => {
                            customizations.previewEditingVariantHighlightColor(
                              variant.id,
                              id,
                              { fontColor: color }
                            );
                          }}
                          onCancel={() => {
                            customizations.clearPreviewEditingVariantHighlightField(
                              variant.id,
                              id,
                              "fontColor"
                            );
                          }}
                        />
                      </span>
                      {hasLowContrast && (
                        <ContrastBadge
                          ratio={contrastRatio}
                          label={t("highlight-text-on-background", {
                            label,
                            defaultValue: "{{label}} text on its background",
                          })}
                        />
                      )}
                      {isOverridden && (
                        <ResetButton
                          label={label}
                          onReset={() => {
                            previewHighlightId.value = id;
                            customizations.resetEditingVariantHighlightColor(
                              variant.id,
                              id
                            );
                          }}
                        />
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
        {/* Beside the controls, it stays in view while they scroll. */}
        {!isMobile && <div className="sb-cz-variant-preview">{preview}</div>}
      </div>

      {(canDelete || !isDefault) && (
        <footer className="sb-cz-footer">
          {canDelete && (
            <Button
              variant="ghost"
              tone="danger"
              icon="delete"
              onClick={() =>
                confirmDeleteVariant(state, variant, () => {
                  state.showCustomizationEditorSection("themes");
                })
              }
            >
              {t("delete-variant", { defaultValue: "Delete" })}
            </Button>
          )}
          <span className="sb-cz-footer-spacer" />
          {!isDefault && (
            <Button
              onClick={() =>
                customizations.setEditingDefaultVariant(variant.id)
              }
            >
              {setAsDefaultVariantLabel(t, defaultRole)}
            </Button>
          )}
        </footer>
      )}
    </div>
  );
}

const VARIANT_DEFAULT_ICONS: Record<VariantDefaultRole, string> = {
  light: "light_mode",
  dark: "dark_mode",
  fallback: "star",
};

function setAsDefaultVariantLabel(
  t: I18nHook["t"],
  role: VariantDefaultRole
): string {
  switch (role) {
    case "light":
      return t("set-as-light-default-variant", {
        defaultValue: "Set as light default",
      });
    case "dark":
      return t("set-as-dark-default-variant", {
        defaultValue: "Set as dark default",
      });
    case "fallback":
      return t("set-as-default-variant", { defaultValue: "Set as default" });
  }
}

function VariantDefaultChip(props: { role: VariantDefaultRole }) {
  const { t } = useI18n();
  const label =
    props.role === "light"
      ? t("light-default-variant", { defaultValue: "Light default" })
      : props.role === "dark"
        ? t("dark-default-variant", { defaultValue: "Dark default" })
        : t("default", { defaultValue: "Default" });
  return (
    <span className="sb-cz-default-chip">
      <MaterialIcon aria-hidden="true">
        {VARIANT_DEFAULT_ICONS[props.role]}
      </MaterialIcon>
      {label}
    </span>
  );
}

/** Small "back to the base theme's value" button for a field the user has overridden. */
function ResetButton(props: { label: string; onReset: () => void }) {
  const { t } = useI18n();
  return (
    <IconButton
      size="sm"
      icon="restart_alt"
      label={t("reset-field", {
        label: props.label,
        defaultValue: "Reset {{label}}",
      })}
      onClick={props.onReset}
    />
  );
}

/**
 * One color in the theme editor: a large swatch that opens the color picker,
 * with the field's name and current value under it. The swatch is drawn here
 * rather than by the picker's own trigger so a value that isn't a plain color
 * (`transparent`, `inherit`) can show as "nothing" instead of black.
 */
function ColorTile(props: {
  label: string;
  value: string;
  isMobile: boolean;
  isOverridden: boolean;
  contrastWarning: { ratio: number; label: string } | null;
  onChange: (color: string) => void;
  onPreview: (color: string) => void;
  onCancel: () => void;
  onReset: () => void;
}) {
  const { label, value, isOverridden, contrastWarning } = props;
  const isOpen = useSignal(false);
  const swatchRef = useRef<HTMLButtonElement | null>(null);
  const paintable = isPaintableColor(value);

  return (
    <li className={`sb-cz-tile${contrastWarning ? " sb-cz-tile-warning" : ""}`}>
      <button
        ref={swatchRef}
        type="button"
        className={`sb-cz-tile-swatch${
          paintable ? "" : " sb-cz-tile-swatch-unpainted"
        }`}
        style={paintable ? { background: value } : undefined}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen.value}
        onClick={() => {
          isOpen.value = !isOpen.value;
        }}
      />
      <span className="sb-cz-tile-meta">
        <span className="sb-cz-tile-text">
          <span className="sb-cz-tile-label">{label}</span>
          <span className="sb-cz-tile-value">{value || "—"}</span>
        </span>
        {contrastWarning && (
          <ContrastBadge
            ratio={contrastWarning.ratio}
            label={contrastWarning.label}
          />
        )}
        {isOverridden && <ResetButton label={label} onReset={props.onReset} />}
      </span>
      <LazyColorPicker
        value={normalizeHex(value)}
        showTrigger={false}
        open={isOpen.value}
        onOpenChange={(open) => {
          isOpen.value = open;
        }}
        anchorRef={swatchRef}
        isMobile={props.isMobile}
        ariaLabel={label}
        onChange={props.onChange}
        onPreview={props.onPreview}
        onCancel={props.onCancel}
      />
    </li>
  );
}

/** The sample text each font row is drawn with, matching where that font shows up in the reader. */
function FontSample(props: { fieldKey: ThemeFontFamilyKey }) {
  const { t } = useI18n();
  switch (props.fieldKey) {
    case "bookTitleFontFamily":
      return (
        <>
          {t("customization-preview-book", {
            defaultValue: "The Gospel of John",
          })}
        </>
      );
    case "chapterHeadingFontFamily":
      return (
        <>
          {t("customization-font-sample-chapter", {
            defaultValue: "Chapter 1",
          })}
        </>
      );
    case "verseFontFamily":
      return (
        <>
          {t("customization-font-sample-verse", {
            defaultValue: "In the beginning was the Word",
          })}
        </>
      );
    case "hebrewSubtitleFontFamily":
      return (
        <>
          {t("customization-font-sample-hebrew-subtitle", {
            defaultValue: "A Psalm of David",
          })}
        </>
      );
    default:
      return (
        <>
          {t("customization-font-sample-default", {
            defaultValue: "The quick brown fox",
          })}
        </>
      );
  }
}

/**
 * One font-family row in a customization variant's Fonts section. Custom
 * mode is tracked as its own local signal, separate from the stored value —
 * picking "Custom…" stores an empty value until a name is typed, and an
 * empty value is also what "nothing selected, use Default" looks like
 * (`CustomizationEditVariantView`'s field lookup falls back to the Default
 * preset for it). Without a separate "the user is actively in custom mode"
 * flag, storing that empty value would immediately read back as "nothing
 * selected" and snap the row back to Default, hiding the name field before
 * anything could be typed into it.
 */
function CustomizationFontFieldRow(props: {
  variantId: string;
  fieldKey: ThemeFontFamilyKey;
  value: string;
  selectedValue?: string;
  isOverridden: boolean;
  label: string;
  customizations: CustomizationsManager;
}) {
  const {
    variantId,
    fieldKey,
    value,
    selectedValue,
    isOverridden,
    label,
    customizations,
  } = props;
  const { t } = useI18n();
  const forcedCustom = useSignal(false);

  const fieldPresets = getFontPresetsForField(fieldKey);

  const matchedPreset = selectedValue
    ? fieldPresets.find(
        (p) => p.name !== "Default" && p.value === selectedValue
      )
    : fieldPresets[0];
  // A stored value that doesn't match any preset is a real custom font
  // (e.g. reopening an editor that already has one saved) — show custom
  // mode for it even before the user has touched the select this session.
  const isCustom = forcedCustom.value || (!!selectedValue && !matchedPreset);
  const preset = isCustom ? undefined : matchedPreset;
  const customName = (selectedValue ?? "").split(",")[0]?.trim() ?? "";
  const selectId = `sb-customization-font-${fieldKey}`;

  return (
    <div className="sb-settings-field-row">
      <label className="sb-field-label" htmlFor={selectId}>
        {label}
      </label>
      <div className="sb-cz-font-row">
        <span
          className="sb-cz-font-sample"
          style={{ fontFamily: value || undefined }}
          aria-hidden="true"
        >
          <FontSample fieldKey={fieldKey} />
        </span>
        {isOverridden && (
          <ResetButton
            label={label}
            onReset={() => {
              forcedCustom.value = false;
              customizations.resetEditingVariantField(variantId, fieldKey);
            }}
          />
        )}
        <span className="sb-cz-pill-select">
          <select
            id={selectId}
            value={preset ? preset.name : "__custom__"}
            onChange={(event: Event) => {
              const target = event.currentTarget as HTMLSelectElement;

              if (target.value === "__custom__") {
                forcedCustom.value = true;
                return;
              }

              forcedCustom.value = false;

              const nextPreset = fieldPresets.find(
                (p) => p.name === target.value
              );

              if (nextPreset?.name === "Default") {
                customizations.resetEditingVariantField(variantId, fieldKey);
              } else if (nextPreset) {
                customizations.setEditingVariantFont(
                  variantId,
                  fieldKey,
                  nextPreset.value
                );
              }
            }}
          >
            {fieldPresets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name === "Default"
                  ? t("default", { defaultValue: "Default" })
                  : p.name}
              </option>
            ))}
            <option value="__custom__">
              {t("custom-font-option", { defaultValue: "Custom…" })}
            </option>
          </select>
          <span
            className="material-symbols-outlined sb-cz-pill-select-caret"
            aria-hidden="true"
          >
            expand_more
          </span>
        </span>
      </div>
      {isCustom && (
        <TextInput
          aria-label={t("custom-font-name-placeholder", {
            defaultValue: "Google Font name",
          })}
          placeholder={t("custom-font-name-placeholder", {
            defaultValue: "Google Font name",
          })}
          value={customName}
          onValueInput={(name) => {
            customizations.setEditingVariantFont(
              variantId,
              fieldKey,
              buildCustomFontValue(name)
            );
          }}
        />
      )}
    </div>
  );
}
