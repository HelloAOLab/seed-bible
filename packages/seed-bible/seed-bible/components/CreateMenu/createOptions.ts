import type { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { buildCustomizationTutorialSteps } from "../CustomizationEditPane/CustomizationEditPane";
import { openPlanCreate } from "../ReadingPlansPane/ReadingPlansPane";
import { openUnsavedPlanConfirm } from "../ReadingPlansPane/unsavedPlanConfirm";

type Translate = ReturnType<typeof useI18n>["t"];

/**
 * Where the menu is, which every option's Back button returns to. (An
 * editor's close button just closes it.) The options open their editors over
 * or beside the reader, so a screen that covers the reader has to get out of
 * the way first.
 */
export interface CreateMenuPlacement {
  /**
   * Closes the screen the menu is on. Runs only once the new item's editor is
   * sure to open, so a failure or a declined sign-in leaves the user there.
   */
  leave?: () => void;
  /**
   * Brings back the screen the menu is on. Without it the menu is in the
   * reader itself, and backing out just closes the editor.
   */
  returnTo?: () => void;
  /**
   * The menu is in the Discover pane. The note editor opens inside that pane
   * and goes back to what it showed by itself, so only the editors that
   * replace the pane need `returnTo`.
   */
  inDiscoverPane?: boolean;
}

/** Backing out to the reader: closing the editor is all it takes. */
const backToReader = () => {};

export type CreateOptionId =
  | "annotation"
  | "playlist"
  | "reading-plan"
  | "custom-branding";

export interface CreateOption {
  id: CreateOptionId;
  /** A Material Symbols name. */
  icon: string;
  label: (t: Translate) => string;
  /** The name for screen readers, when the label alone leaves something out. */
  ariaLabel?: (t: Translate) => string;
  /** Picking it opens another site, in a new browser tab. */
  opensOtherSite?: boolean;
  /**
   * The item is saved only to the user's account, so a signed-out user
   * couldn't keep it. Such options are left out of the menu for them.
   */
  needsAccount: boolean;
  start: (
    state: SeedBibleState,
    placement: CreateMenuPlacement
  ) => void | Promise<void>;
}

async function startCustomBranding(
  state: SeedBibleState,
  { leave, returnTo }: CreateMenuPlacement
) {
  if (state.customizations.isCreating.peek()) {
    return;
  }
  let created;
  try {
    created = await state.customizations.create();
  } catch (error) {
    console.error("Error creating customization:", error);
    // Destructured because the translation lint rules only recognise calls
    // made through a bare `t`.
    const { t } = state.i18n;
    state.app.toast(
      t("customization-create-failed", {
        defaultValue: "Couldn't create your Custom Branding. Please try again.",
      })
    );
    return;
  }
  // A note may have been started while the server was working. If the user
  // keeps it, the new branding is still there in Your content.
  state.annotations.runAfterLeavingAnnotationEditor(() => {
    // Left only once it exists, so a failure keeps the user where they were.
    state.navigation.batchWrites(() => {
      leave?.();
      state.openCustomizationEditor(created.id, {
        onBack: returnTo ?? backToReader,
      });
    });
    // First-time-only overview: the customization name and logo, then a
    // deep-linked tour of the new theme's editor sections.
    state.tutorial.startContextual(
      "customization-created",
      buildCustomizationTutorialSteps(state, created.defaultVariantId)
    );
  });
}

function startReadingPlan(
  state: SeedBibleState,
  { leave, returnTo }: CreateMenuPlacement
) {
  const openEditor = () =>
    state.navigation.batchWrites(() => {
      if (
        !state.openReadingPlans({ leave, returnTo: returnTo ?? backToReader })
      ) {
        const { t } = state.i18n;
        state.app.toast(
          t("create-reading-plan-no-chapter", {
            defaultValue: "Open a chapter to start a reading plan.",
          })
        );
        return;
      }
      // Back from the editor leaves the plans pane for the menu's screen,
      // rather than stopping at the plans list on the way.
      openPlanCreate(state.readingPlans, { fromAnotherScreen: true });
    });
  // The plans pane takes the place of a note being written beside the reader.
  state.annotations.runAfterLeavingAnnotationEditor(() => {
    // A new plan takes the place of the one open in the editor, and edits to
    // a published plan are only kept once they're saved.
    if (state.readingPlans.hasUnsavedPublishedPlanEdits()) {
      openUnsavedPlanConfirm(
        state.modals,
        state.readingPlans.editingReadingPlan.peek()?.plan.title ?? null,
        openEditor
      );
      return;
    }
    openEditor();
  });
}

/**
 * Everything "+ Create" can make, in menu order. Every "+ Create" menu shows
 * this same list, so a new kind of content added here shows up everywhere.
 */
export const CREATE_OPTIONS: readonly CreateOption[] = [
  {
    id: "annotation",
    icon: "edit_note",
    label: (t) =>
      t("create-annotation-menu-item", { defaultValue: "Annotation" }),
    // A signed-out user's note is kept on the device until they sign in.
    needsAccount: false,
    start: (state, { leave, returnTo, inDiscoverPane }) => {
      // Without `onDone` the editor goes back to what Discover showed before
      // it, or closes when Discover was closed: the reader.
      void state.annotations.createNewAnnotation({
        onStarted: leave,
        onDone: inDiscoverPane ? undefined : returnTo,
        // Possible from Your content, which can be open with no chapter
        // behind it.
        onNoChapter: () => {
          const { t } = state.i18n;
          state.app.toast(
            t("create-annotation-no-chapter", {
              defaultValue: "Open a chapter to add an annotation to it.",
            })
          );
        },
      });
    },
  },
  {
    id: "playlist",
    icon: "queue_music",
    label: (t) => t("create-playlist-menu-item", { defaultValue: "Playlist" }),
    // Offers a sign-in when it's needed, rather than hiding.
    needsAccount: false,
    start: (state, { leave, returnTo }) => {
      // The playlist editor takes the place of a note being written.
      state.annotations.runAfterLeavingAnnotationEditor(() => {
        // One history entry for leaving and opening the editor, when it opens
        // straight away (no sign-in to wait for).
        state.navigation.batchWrites(() => {
          void state.playlists.createNewPlaylist(undefined, {
            leave,
            // Without `onBack` the editor goes back to what Discover showed
            // before it, which opens Discover when it was closed.
            onBack: returnTo ?? backToReader,
          });
        });
      });
    },
  },
  {
    id: "reading-plan",
    icon: "menu_book",
    label: (t) =>
      t("create-reading-plan-menu-item", { defaultValue: "Reading Plan" }),
    needsAccount: true,
    start: startReadingPlan,
  },
  {
    id: "custom-branding",
    icon: "palette",
    label: (t) =>
      t("create-custom-branding-menu-item", {
        defaultValue: "Custom Branding",
      }),
    needsAccount: true,
    start: startCustomBranding,
  },
];

/**
 * A Custom Branding's own domain can't make a studio (CasualOS only allows
 * that from Seed Bible's own site), and its accounts are separate anyway, so
 * brandings are made on the main site. Signed in here or not makes no
 * difference there.
 */
function onMainSite(option: CreateOption, mainSiteOrigin: string) {
  return {
    ...option,
    ariaLabel: (t: Translate) =>
      t("create-custom-branding-on-main-site", {
        site: new URL(mainSiteOrigin).hostname,
        defaultValue: "Custom Branding (opens {{site}})",
      }),
    opensOtherSite: true,
    needsAccount: false,
    start: () => {
      window.open(
        `${mainSiteOrigin}/?content=open`,
        "_blank",
        "noopener,noreferrer"
      );
    },
  };
}

/**
 * The options a user can pick right now: all of them once signed in.
 * `mainSiteOrigin` is Seed Bible's own site, given when the app is on a
 * Custom Branding's own domain.
 */
export function availableCreateOptions(options: {
  signedIn: boolean;
  mainSiteOrigin?: string;
}): readonly CreateOption[] {
  const { signedIn, mainSiteOrigin } = options;
  return CREATE_OPTIONS.map((option) =>
    mainSiteOrigin && option.id === "custom-branding"
      ? onMainSite(option, mainSiteOrigin)
      : option
  ).filter((option) => signedIn || !option.needsAccount);
}
