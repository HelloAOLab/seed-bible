import { useI18n } from "../../i18n/I18nManager";
import type { PaneOpenOptions } from "../../managers/PanesManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { IconButton } from "../IconButton/IconButton";
import { MaterialIcon } from "../icons";
import { createLazyUi, LazyScreenNotice } from "../LazyScreen/LazyScreen";
import { CUSTOMIZATION_EDIT_PANE_ID } from "./CustomizationCard";

/**
 * The Custom Branding editor, which only the people managing a branding ever
 * open. A static import of `CustomizationEditPane` from code every reader
 * loads would put it all back in the first download.
 */
export const customizationEditorUi = createLazyUi(
  "customization_editor",
  () => import("./CustomizationEditPane")
);

function closeEditor(state: SeedBibleState): void {
  state.panes.closePane(CUSTOMIZATION_EDIT_PANE_ID, "user");
}

function Title({ state }: { state: SeedBibleState }) {
  const { t } = useI18n();
  const ui = customizationEditorUi.use();
  if (ui) {
    return <ui.CustomizationEditPaneTitle state={state} />;
  }
  const name = state.customizations.editingCustomization.value?.name;
  return name ? (
    <span dir="auto">{name}</span>
  ) : (
    <>{t("custom-branding", { defaultValue: "Custom Branding" })}</>
  );
}

function Leading({ state }: { state: SeedBibleState }) {
  const { t } = useI18n();
  const ui = customizationEditorUi.use();
  if (ui) {
    return <ui.CustomizationEditPaneLeading state={state} />;
  }
  const backOut = state.customizationEditorBack.value;
  return backOut ? (
    <IconButton
      icon={<MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>}
      label={t("back", { defaultValue: "Back" })}
      onClick={() => {
        closeEditor(state);
        backOut();
      }}
    />
  ) : null;
}

function Actions({ state }: { state: SeedBibleState }) {
  const ui = customizationEditorUi.use();
  return ui ? <ui.CustomizationEditPaneActions state={state} /> : null;
}

function Editor({ state }: { state: SeedBibleState }) {
  const { t } = useI18n();
  const ui = customizationEditorUi.use();
  return ui ? (
    <ui.CustomizationEditPane state={state} />
  ) : (
    <LazyScreenNotice
      ui={customizationEditorUi}
      failedTitle={t("customization-editor-load-failed-title", {
        defaultValue: "Couldn't open the Custom Branding editor",
      })}
      onClose={() => closeEditor(state)}
    />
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
    title: () => <Title state={state} />,
    // Same glyph as "Custom Branding" in the Create menu.
    icon: () => <MaterialIcon>palette</MaterialIcon>,
    leading: () => <Leading state={state} />,
    header: () => <Actions state={state} />,
    component: () => <Editor state={state} />,
    onClose: () => {
      state.customizations.stopEditing();
    },
    // The header's close (X) button asks about unsaved edits rather than
    // silently discarding or (invisibly) auto-saving them.
    confirmClose: () => {
      const ui = customizationEditorUi.peek();
      if (!ui) {
        // Still downloading, so there are no edits to ask about.
        return true;
      }
      ui.whenEditsSettled(state, () => closeEditor(state));
      return false;
    },
  };
}
