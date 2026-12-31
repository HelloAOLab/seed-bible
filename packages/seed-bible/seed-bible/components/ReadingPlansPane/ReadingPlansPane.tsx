import { Spinner } from "../Spinner/Spinner";
import { EmptyState } from "../EmptyState/EmptyState";
import "./ReadingPlansPane.css";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useRestoreLostFocus } from "../useRestoreLostFocus";
import { findScrollContainer } from "../BibleReader/readerViewport";
import {
  handleGridKeyNav,
  hasShortcutModifier,
  MOUSE_FOCUS_ATTRIBUTE,
  noteFocusOrigin,
} from "../../app/keyboardNav";
import { signal } from "@preact/signals";
import { MaterialIcon } from "../icons";
import { useI18n } from "../../i18n/I18nManager";
import {
  formatReadingPlanId,
  parseReadingPlanId,
  getReadingCalendar,
  latestReadingPlanProgress,
  summarizeCalendar,
  type CalendarReadingDay,
  type CalendarSummary,
  type ReadingPlan,
  type ReadingPlanMetadata,
  type ReadingPlanProgress,
  type ReadingPlansManager,
} from "../../managers/ReadingPlansManager";
import type {
  PlaylistItemData,
  VerseRef,
} from "../../managers/PlaylistManager";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import type { ModalManager } from "../../managers/ModalManager";
import type { AppState } from "../../managers/SeedBibleStateManager";
import type { Friend, FriendsManager } from "../../managers/FriendsManager";
import { getUserAnimalVisual } from "../../managers/SessionsManager";
import { Avatar } from "../Avatar/Avatar";
import type { CasualOSManager } from "../../managers/OsManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { UserGalleryManager } from "../../managers/UserGalleryManager";
import { displayNameOf } from "../../managers/Utils";
import { readingLabel } from "./readingLabel";
import { ReadingPlanEditor } from "./ReadingPlanEditor";
import { ReadingPlanDetail } from "./ReadingPlanDetail";
import { ReadingPlanOptionsMenu } from "./ReadingPlanOptionsMenu";
import { HeroImageThumb } from "../HeroImageField/HeroImageField";
import type { ScriptureChapterLoader } from "../PlaylistItemInlinePreview/PlaylistItemInlinePreview";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";

interface ReadingPlansPaneProps {
  readingPlans: ReadingPlansManager;
  /**
   * Powers the "Reading plans from your friends" section. Without it the
   * section is omitted entirely.
   */
  friends?: FriendsManager;
  /** Books of the active translation, for the scripture typeahead + labels. */
  books: TranslationBook[];
  /** Modals host, for previewing a text or link reading and confirming a delete. */
  modals: ModalManager;
  /** Loads chapters for the plan editor's inline scripture previews. */
  loadChapter?: ScriptureChapterLoader;
  os?: Pick<CasualOSManager, "recordFile" | "recordData">;
  login?: Pick<LoginManager, "userId" | "login">;
  gallery?: Pick<UserGalleryManager, "photos" | "savePhoto" | "rememberPhoto">;
  /**
   * Navigates the reader to a scripture reading. Without it a plan's scripture
   * readings can only be ticked off, not opened.
   */
  onOpenScripture?: (
    ref: VerseRef,
    translationId?: string
  ) => void | Promise<void>;
  /**
   * Hands a run of readings to the reader's playback queue, starting at
   * `startIndex`, so a plan can be stepped through with the same next/back
   * controls a playlist uses. Without it the play action isn't offered.
   */
  onPlayReadings?: (
    plan: ReadingPlan,
    items: PlaylistItemData[],
    startIndex: number
  ) => void;
  /** Shown after a plan share URL is copied. Optional — copy still works without it. */
  toast?: (message: string) => void;
  /** Lets a plan's Share open the share sheet rather than only copy its link. */
  app?: AppState;
  /**
   * Returns to the screen that opened the pane, when leaving a plan that screen
   * opened directly. The same callback the header's back button gets.
   */
  onBack?: () => void;
}

type ReadingPlansView = "list" | "edit" | "detail";

/**
 * Which of the pane's three screens is showing.
 *
 * Module-level rather than component state because the pane's chrome — the
 * back button, the title and the new-plan button — lives in the pane header,
 * which the panes manager renders outside this component (see
 * `ReadingPlansPaneTitle` and friends). There is only ever one plans pane, and
 * keeping the view here also means reopening the pane returns the user to
 * where they left off.
 */
const readingPlansView = signal<ReadingPlansView>("list");

/**
 * Set when another screen opened the pane straight onto a plan, as tapping a
 * plan in "Your content" does. Back from that plan then returns to that
 * screen, not to a plans list the user never saw.
 */
const planBackLeavesPane = signal(false);

function showPlansList() {
  readingPlansView.value = "list";
  planBackLeavesPane.value = false;
}

/**
 * Called whenever the pane is opened, so a plan another screen opened on an
 * earlier visit doesn't send back there. A screen opening it onto a plan
 * marks that again afterwards (see `openReadingPlanDetail`).
 */
export function forgetReadingPlansPaneOpener() {
  planBackLeavesPane.value = false;
}

/**
 * Set when a plan fails to load, so the list can say so. A plan that can't be
 * fetched must leave the user on the list with an explanation — opening the
 * detail view on nothing just produces a blank screen titled "Untitled plan".
 */
const planLoadError = signal<string | null>(null);

/** The plan currently being opened, so its card can show it's working. */
const openingPlanId = signal<string | null>(null);

/** "Couldn't load this plan", shown in place of opening a dead screen. */
function PlanLoadError(props: { planId: string }) {
  const { t } = useI18n();
  return planLoadError.value === props.planId ? (
    <p className="sb-rp-card-error" role="alert">
      {t("reading-plan-load-failed", {
        defaultValue: "Couldn't load this plan. Please try again.",
      })}
    </p>
  ) : null;
}

/**
 * Opens a plan's detail view. The view only switches once the plan is actually
 * in hand: a plan whose record is missing or unreadable leaves the user on the
 * list with an error, rather than on an empty screen.
 *
 * Exported for the "Your content" screen, which lists the user's plans too and
 * hands a tapped one here after opening the pane.
 */
export async function openReadingPlanDetail(
  readingPlans: ReadingPlansManager,
  plan: ReadingPlanMetadata,
  options: OpenPlanOptions = {}
) {
  const planId = formatReadingPlanId(plan.recordName, plan.address);
  planLoadError.value = null;
  openingPlanId.value = planId;
  try {
    await readingPlans.selectReadingPlan(plan);
  } catch {
    planLoadError.value = planId;
    return;
  } finally {
    openingPlanId.value = null;
  }
  const progress = latestReadingPlanProgress(
    readingPlans.userReadingPlanProgresses.value,
    planId
  );
  await readingPlans.selectReadingPlanProgress(progress);
  showPlan("detail", options);
}

interface OpenPlanOptions {
  /** Another screen opened the pane onto this plan; back returns there. */
  fromAnotherScreen?: boolean;
}

function showPlan(view: "detail" | "edit", options: OpenPlanOptions) {
  readingPlansView.value = view;
  if (options.fromAnotherScreen) {
    planBackLeavesPane.value = true;
  }
}

/** Opens the detail screen for a plan that is already selected. */
export function showReadingPlanDetailView() {
  readingPlansView.value = "detail";
}

/**
 * Opens an existing plan in the editor, loading its contents if needed. A plan
 * still in draft picks up where it left off; a published one (or a Custom
 * Branding's that was published once) opens in edit mode, where backing out
 * changes nothing.
 *
 * Exported for the same reason as {@link openReadingPlanDetail}.
 */
export async function openReadingPlanEditor(
  readingPlans: ReadingPlansManager,
  meta: ReadingPlanMetadata,
  options: OpenPlanOptions = {}
) {
  // Already open in the editor — the author stepped out, to go read, say, and
  // is coming back. Their unsaved changes are kept rather than reloaded over.
  const current = readingPlans.editingReadingPlan.peek();
  if (
    current &&
    current.plan.recordName === meta.recordName &&
    current.plan.address === meta.address
  ) {
    showPlan("edit", options);
    return;
  }
  const planId = formatReadingPlanId(meta.recordName, meta.address);
  planLoadError.value = null;
  openingPlanId.value = planId;
  let full: ReadingPlan | null = null;
  try {
    full = await readingPlans.selectReadingPlan(meta);
  } catch {
    planLoadError.value = planId;
    return;
  } finally {
    openingPlanId.value = null;
  }
  if (!full) {
    planLoadError.value = planId;
    return;
  }
  if (full.status === "draft" && full.publishedAtMs === undefined) {
    readingPlans.resumeEditingReadingPlan(full);
  } else {
    readingPlans.editExistingReadingPlan(full);
  }
  showPlan("edit", options);
}

/**
 * Opens the editor on a new plan. An in-flight new plan is resumed rather than
 * thrown away — the user may have stepped out of the editor to go read and add
 * a passage from the verse toolbar. An edit to a published plan is not: the
 * user asked for a new plan, and the published copy is untouched until saved.
 *
 * Exported for the same reason as {@link openReadingPlanDetail}.
 */
export function openPlanCreate(
  readingPlans: ReadingPlansManager,
  options: OpenPlanOptions & {
    /** A Custom Branding's content library to save the plan to. */
    recordName?: string;
    /** The Custom Branding that library belongs to (`recordName.id`). */
    customizationLocator?: string;
  } = {}
) {
  const current = readingPlans.editingReadingPlan.peek();
  // The new plan in flight is only picked back up for the same place: one
  // started for a library isn't the user's own, and the other way around.
  const sameRecord =
    current?.plan.recordName ===
    (options.recordName ?? current?.plan.authorUserId);
  if (!current?.isNew || !sameRecord) {
    readingPlans.startEditingReadingPlan(
      options.recordName
        ? {
            recordName: options.recordName,
            customizationLocator: options.customizationLocator,
          }
        : undefined
    );
  }
  showPlan("edit", options);
}

/**
 * Returns to the plans list. Leaving the editor steps out of the plan (a new
 * one stays saved in the user's account, listed under "Drafts"); leaving the
 * detail view clears the plan selection.
 */
function backToPlansList(readingPlans: ReadingPlansManager) {
  if (readingPlansView.peek() === "edit") {
    readingPlans.cancelEditingReadingPlan();
  } else {
    void readingPlans.selectReadingPlan(null);
    void readingPlans.selectReadingPlanProgress(null);
  }
  showPlansList();
}

/**
 * Leaves a plan or the editor through `leave`, which shows the list. When
 * another screen opened the pane straight onto that plan, the user never saw
 * the list, so `onBack` then takes them back to that screen instead.
 */
function leavePlan(onBack: (() => void) | undefined, leave: () => void) {
  const leavesPane = !!onBack && planBackLeavesPane.peek();
  leave();
  if (leavesPane) {
    onBack();
  }
}

/**
 * Icon shown in the pane header. Deliberately the same book glyph the plan
 * cards in the list use, so a plan looks like itself wherever it appears.
 */
export function ReadingPlansPaneIcon() {
  return <MaterialIcon>menu_book</MaterialIcon>;
}

/**
 * Pane header title: the plan's own name while viewing one, otherwise the name
 * of the screen. Reads signals, so it re-renders as the view changes.
 */
export function ReadingPlansPaneTitle(props: {
  readingPlans: ReadingPlansManager;
}) {
  const { t } = useI18n();
  const view = readingPlansView.value;
  if (view === "edit") {
    const draft = props.readingPlans.editingReadingPlan.value;
    return (
      <>
        {draft && !draft.isNew
          ? t("edit-reading-plan", { defaultValue: "Edit plan" })
          : t("create-reading-plan-wizard", {
              defaultValue: "Create new plan",
            })}
      </>
    );
  }
  if (view === "detail") {
    const plan = props.readingPlans.selectedReadingPlan.value;
    return (
      <span dir="auto">
        {plan?.title ??
          t("untitled-reading-plan", { defaultValue: "Untitled plan" })}
      </span>
    );
  }
  return <>{t("reading-plans", { defaultValue: "Reading plans" })}</>;
}

/**
 * Pane header back button. Inside a plan or the editor it returns to the
 * list. On the list, and on a plan another screen opened directly, it calls
 * `onBack` to return to that screen; without `onBack` the list has no back.
 */
export function ReadingPlansPaneLeading(props: {
  readingPlans: ReadingPlansManager;
  onBack?: () => void;
}) {
  const { readingPlans, onBack } = props;
  const { t } = useI18n();
  const onList = readingPlansView.value === "list";
  const leavesPane = !!onBack && (onList || planBackLeavesPane.value);
  if (onList && !leavesPane) {
    return null;
  }
  return (
    <IconButton
      className="sb-rp-pane-back"
      icon="arrow_back"
      label={t("back", { defaultValue: "Back" })}
      onClick={() => {
        if (onList) {
          onBack?.();
        } else {
          leavePlan(onBack, () => backToPlansList(readingPlans));
        }
      }}
    />
  );
}

/** Pane header actions: the new-plan button, offered from the list. */
export function ReadingPlansPaneActions(props: {
  readingPlans: ReadingPlansManager;
}) {
  const { t } = useI18n();
  if (readingPlansView.value !== "list") {
    return null;
  }
  return (
    <Button
      variant="primary"
      size="sm"
      shape="pill"
      icon="add"
      className="sb-reading-plans-create"
      onClick={() => openPlanCreate(props.readingPlans)}
      aria-label={t("create-reading-plan", {
        defaultValue: "Create reading plan",
      })}
      title={t("create-reading-plan", { defaultValue: "Create reading plan" })}
    >
      {t("create-menu", { defaultValue: "Create" })}
    </Button>
  );
}

/**
 * Pane content for reading plans. Switches between the user's list of plans,
 * the plan editor, and a single-plan detail view. The chrome around it — back,
 * title and the new-plan button — is rendered by the pane header (see the
 * exports above), so this component renders only the body of each screen.
 */
function ReadingPlansPaneView(props: ReadingPlansPaneProps) {
  const {
    readingPlans,
    friends,
    books,
    modals,
    loadChapter,
    os,
    login,
    gallery,
    onOpenScripture,
    onPlayReadings,
    toast,
    app,
    onBack,
  } = props;
  // The view outlives this component, so closing the pane to go read and add a
  // passage brings the user back to the editor they were in, not to the list.
  const view = readingPlansView.value;
  const { t } = useI18n();

  const closeEditor = () => {
    showPlansList();
  };

  /**
   * Restarts a finished plan: creates a fresh progress (so the calendar starts
   * over from today) and opens the detail view on it. `openReadingPlanDetail` picks
   * the most recently started progress, which is the one just created.
   */
  const restartPlan = async (plan: ReadingPlanMetadata) => {
    try {
      await readingPlans.startReadingPlan(plan);
    } catch (error) {
      console.error("Failed to restart reading plan:", error);
      toast?.(
        t("reading-plan-start-failed", {
          defaultValue: "Couldn't start the reading plan. Please try again.",
        })
      );
      return;
    }
    await openReadingPlanDetail(readingPlans, plan);
  };

  const editPlan = (meta: ReadingPlanMetadata) =>
    openReadingPlanEditor(readingPlans, meta);

  if (view === "edit") {
    return (
      <ReadingPlanEditor
        readingPlans={readingPlans}
        books={books}
        modals={modals}
        loadChapter={loadChapter}
        os={os}
        login={login}
        gallery={gallery}
        onCancel={() => leavePlan(onBack, () => backToPlansList(readingPlans))}
        onSaved={() => leavePlan(onBack, closeEditor)}
      />
    );
  }

  if (view === "detail") {
    return (
      <ReadingPlanDetail
        readingPlans={readingPlans}
        books={books}
        modals={modals}
        onOpenScripture={onOpenScripture}
        onPlayReadings={onPlayReadings}
        toast={toast}
        app={app}
        login={login}
        onEdit={() => {
          const plan = readingPlans.selectedReadingPlan.peek();
          if (plan) {
            void editPlan(plan);
          }
        }}
        onDeleted={() => {
          showPlansList();
        }}
      />
    );
  }

  return (
    <ReadingPlansList
      readingPlans={readingPlans}
      friends={friends}
      books={books}
      modals={modals}
      onOpen={(plan) => void openReadingPlanDetail(readingPlans, plan)}
      onEdit={(plan) => void editPlan(plan)}
      onRestart={(plan) => void restartPlan(plan)}
      toast={toast}
      app={app}
    />
  );
}

/**
 * The pane's screens swap in place (list, a plan, the editor), and opening one
 * removes the card or button that had focus. The wrapper hands focus to the
 * new screen's first control, so a keyboard user carries on inside the pane
 * instead of ending up in the browser's toolbar.
 */
/**
 * Arrow keys move between the pane's buttons and links, to whichever is
 * nearest in that direction. Fields, menus and the like keep their own arrow
 * keys, and so does anything that already handled the key. The pane claims
 * the arrows even at its edges, so the reader's shortcuts (turning the
 * chapter, opening search) don't run from inside it.
 */
export function onPaneKeyDown(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.shiftKey ||
    hasShortcutModifier(event) ||
    !event.key.startsWith("Arrow")
  ) {
    return;
  }
  // After a mouse click the arrows still belong to the reader.
  if ((event.currentTarget as Element).hasAttribute(MOUSE_FOCUS_ATTRIBUTE)) {
    return;
  }
  const target = event.target as HTMLElement | null;
  if (
    !target?.matches("button, a[href]") ||
    target.closest(OWN_ARROWS_SELECTOR)
  ) {
    return;
  }
  // Long text under the focused button scrolls first, as the arrows always
  // did, rather than being jumped over to the next button.
  if (hasTextToScroll(target, event.key)) return;
  // The footer is pinned below the scrolling area, so Up from outside it must
  // never land on it, or the outline jumps down to "Start plan".
  // The footer is pinned to the bottom of the pane, so it is always below:
  // Up from outside it never lands there, even once the page has scrolled the
  // focused button far above the visible part.
  const itemSelector =
    event.key === "ArrowUp" && !target.closest(PINNED_FOOTER)
      ? `:is(button:not([disabled]), a[href]):not(:is(${PINNED_FOOTER}) *)`
      : "button:not([disabled]), a[href]";
  handleGridKeyNav(event, event.currentTarget as HTMLElement, { itemSelector });

  event.preventDefault();
  event.stopPropagation();
}

/** Whether Up/Down has more to scroll to before the next button comes into view. */
export function hasTextToScroll(target: HTMLElement, key: string): boolean {
  if (key !== "ArrowDown" && key !== "ArrowUp") return false;
  const area = findScrollContainer(target);
  if (!area) return false;
  const down = key === "ArrowDown";
  const left = down
    ? area.scrollHeight - area.clientHeight - area.scrollTop
    : area.scrollTop;
  if (left <= 1) return false;
  const view = area.getBoundingClientRect();
  const from = target.getBoundingClientRect();
  return !Array.from(
    area.querySelectorAll("button:not([disabled]), a[href]")
  ).some((el) => {
    const box = el.getBoundingClientRect();
    return down
      ? box.top >= from.bottom && box.top < view.bottom
      : box.bottom <= from.top && box.bottom > view.top;
  });
}

/** Records, as focus arrives, whether it came from the keyboard or a click. */
export function onPaneFocusIn(event: FocusEvent) {
  noteFocusOrigin(event.currentTarget as Element, event.target as Element);
}

/** Footers pinned to the bottom of the pane, always below the scrolling content. */
const PINNED_FOOTER = ".sb-rpd-footer, .sb-rp-editor-footer";

/** Widgets inside the pane that use the arrow keys themselves. */
const OWN_ARROWS_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="slider"], [role="dialog"], [role="radiogroup"]';

export function ReadingPlansPane(props: ReadingPlansPaneProps) {
  const scopeRef = useRef<HTMLDivElement>(null);
  useRestoreLostFocus(scopeRef, readingPlansView.value);
  // Not an `onFocusIn` prop: without preact/compat that wouldn't be the
  // bubbling `focusin` event.
  useEffect(() => {
    const scope = scopeRef.current;
    scope?.addEventListener("focusin", onPaneFocusIn);
    return () => scope?.removeEventListener("focusin", onPaneFocusIn);
  }, []);
  return (
    <div ref={scopeRef} className="sb-rp-focus-scope" onKeyDown={onPaneKeyDown}>
      <ReadingPlansPaneView {...props} />
    </div>
  );
}

interface PlanRow {
  meta: ReadingPlanMetadata;
  planId: string;
  full: ReadingPlan | null;
  progress: ReadingPlanProgress | null;
  summary: CalendarSummary | null;
  state: "active" | "notstarted" | "completed";
}

interface ReadingPlansListProps {
  readingPlans: ReadingPlansManager;
  /**
   * Powers the "Reading plans from your friends" section. Omitted entirely
   * when not provided.
   */
  friends?: FriendsManager;
  books: TranslationBook[];
  modals: ModalManager;
  onOpen: (plan: ReadingPlanMetadata) => void;
  onEdit: (plan: ReadingPlanMetadata) => void;
  /** Starts a completed plan over on a fresh progress, then opens it. */
  onRestart: (plan: ReadingPlanMetadata) => void;
  toast?: (message: string) => void;
  app?: AppState;
}

/** Resolves a book id to its display name, for reading labels/typeaheads. */
function resolveBookName(books: TranslationBook[], bookId: string): string {
  const book = books.find((b) => b.id === bookId);
  return book?.name ?? book?.commonName ?? bookId;
}

/** A short, comma-joined summary of a reading day's first few readings. */
function dayReadingsLabel(
  books: TranslationBook[],
  day: CalendarReadingDay
): string {
  return day.sessions
    .flatMap((cs) => cs.session.readings)
    .map((r) =>
      readingLabel(r.item, (bookId) => resolveBookName(books, bookId), "")
    )
    .filter(Boolean)
    .slice(0, 3)
    .join(", ");
}

function ReadingPlansList(props: ReadingPlansListProps) {
  const {
    readingPlans,
    friends,
    books,
    modals,
    onOpen,
    onEdit,
    onRestart,
    toast,
    app,
  } = props;
  const { t } = useI18n();
  // Deleting a plan erases it for good, so the button asks once first rather
  // than deleting on the tap that was meant to open it.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Reading `.value` during render subscribes the component to updates.
  const metas = readingPlans.userReadingPlans.value;
  const fullPlans = readingPlans.fullReadingPlans.value;
  const progresses = readingPlans.userReadingPlanProgresses.value;
  const openingId = openingPlanId.value;

  const dayReadingsLabelForBooks = (day: CalendarReadingDay): string =>
    dayReadingsLabel(books, day);

  const nowMs = Date.now();
  const fullById = new Map(
    fullPlans.map((p) => [formatReadingPlanId(p.recordName, p.address), p])
  );

  // Plans still being authored are kept out of the reading sections entirely —
  // there is nothing to read yet — and listed on their own to resume.
  const drafts = metas.filter((meta) => meta.status === "draft");

  const rows: PlanRow[] = metas
    .filter((meta) => meta.status !== "draft")
    .map((meta) => {
      const planId = formatReadingPlanId(meta.recordName, meta.address);
      const progress = latestReadingPlanProgress(progresses, planId);
      const full = fullById.get(planId) ?? null;
      let summary: CalendarSummary | null = null;
      let state: PlanRow["state"] = "notstarted";
      if (progress && full) {
        summary = summarizeCalendar(
          getReadingCalendar(full, progress, nowMs),
          nowMs,
          progress.timeZone
        );
        state =
          summary.totalDays > 0 && summary.doneDays === summary.totalDays
            ? "completed"
            : "active";
      } else if (progress) {
        state = "active";
      }
      return { meta, planId, full, progress, summary, state };
    });

  const active = rows.filter((r) => r.state === "active");
  const notStarted = rows.filter((r) => r.state === "notstarted");
  const completed = rows.filter((r) => r.state === "completed");

  // Today hero: the first active plan that has a next day due.
  const hero = active.find((r) => r.summary?.next != null) ?? null;

  const planTitle = (meta: ReadingPlanMetadata) =>
    meta.title ?? t("untitled-reading-plan", { defaultValue: "Untitled plan" });

  /** Share, edit, and delete, in the same menu a playlist row uses. */
  const optionsMenu = (row: PlanRow) => (
    <ReadingPlanOptionsMenu
      readingPlans={readingPlans}
      plan={row.meta}
      fullPlan={row.full}
      onEdit={() => onEdit(row.meta)}
      modals={modals}
      app={app}
      toast={toast}
    />
  );

  const resumeDraft = (meta: ReadingPlanMetadata) => {
    const full = fullById.get(
      formatReadingPlanId(meta.recordName, meta.address)
    );
    if (!full) {
      return;
    }
    readingPlans.resumeEditingReadingPlan(full);
    readingPlansView.value = "edit";
  };

  return (
    <div className="sb-reading-plans-pane">
      <div className="sb-reading-plans-scroll">
        {rows.length === 0 && drafts.length === 0 ? (
          <EmptyState className="sb-reading-plans-empty" size="panel">
            {t("reading-plans-empty", {
              defaultValue:
                "You don't have any reading plans yet. Create one to get started.",
            })}
          </EmptyState>
        ) : (
          <>
            {hero && hero.summary?.next ? (
              <button
                type="button"
                className="sb-rp-today"
                onClick={() => onOpen(hero.meta)}
                disabled={openingId === hero.planId}
              >
                {hero.meta.heroImageUrl ? (
                  <HeroImageThumb url={hero.meta.heroImageUrl} />
                ) : null}
                <div className="sb-rp-today-text">
                  <span className="sb-rp-today-eyebrow">
                    {t("reading-plan-today-eyebrow", {
                      defaultValue: "Today · Day {{day}}",
                      day: hero.summary.nextDayNumber ?? 1,
                    })}
                  </span>
                  <span className="sb-rp-today-title" dir="auto">
                    {planTitle(hero.meta)}
                  </span>
                  {hero.meta.description ? (
                    <span className="sb-rp-today-readings" dir="auto">
                      {hero.meta.description}
                    </span>
                  ) : null}
                  <span className="sb-rp-today-readings">
                    {dayReadingsLabelForBooks(hero.summary.next)}
                  </span>
                </div>
                <span className="sb-rp-today-go" aria-hidden="true">
                  {openingId === hero.planId ? (
                    <Spinner size="1.5rem" />
                  ) : (
                    <MaterialIcon>arrow_forward</MaterialIcon>
                  )}
                </span>
              </button>
            ) : null}

            {drafts.length > 0 ? (
              <PlanSection
                label={t("reading-plan-drafts", { defaultValue: "Drafts" })}
                count={drafts.length}
              >
                {drafts.map((meta) => {
                  const planId = formatReadingPlanId(
                    meta.recordName,
                    meta.address
                  );
                  const full = fullById.get(planId);
                  const readings =
                    full?.sessions.reduce(
                      (sum, session) => sum + session.readings.length,
                      0
                    ) ?? 0;
                  const confirming = confirmDeleteId === planId;
                  return (
                    <div key={planId} className="sb-rp-card sb-rp-card-static">
                      <button
                        type="button"
                        className="sb-rp-card-open"
                        onClick={() => resumeDraft(meta)}
                        disabled={!full}
                      >
                        {meta.heroImageUrl ? (
                          <HeroImageThumb url={meta.heroImageUrl} />
                        ) : null}
                        <span className="sb-rp-card-body">
                          <span className="sb-rp-card-title" dir="auto">
                            {planTitle(meta)}
                          </span>
                          {meta.description ? (
                            <span className="sb-rp-card-sub" dir="auto">
                              {meta.description}
                            </span>
                          ) : null}
                          <span className="sb-rp-card-sub">
                            {t("reading-plan-draft-summary", {
                              defaultValue: "Draft · {{count}} readings",
                              count: readings,
                            })}
                          </span>
                        </span>
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        tone={confirming ? "danger" : "neutral"}
                        className="sb-rp-restart"
                        onClick={() => {
                          if (!confirming) {
                            setConfirmDeleteId(planId);
                            return;
                          }
                          setConfirmDeleteId(null);
                          void readingPlans.deleteReadingPlan(meta);
                        }}
                      >
                        {confirming
                          ? t("reading-plan-discard-draft-confirm", {
                              defaultValue: "Delete for good?",
                            })
                          : t("reading-plan-discard-draft", {
                              defaultValue: "Discard",
                            })}
                      </Button>
                    </div>
                  );
                })}
              </PlanSection>
            ) : null}

            {active.length > 0 ? (
              <PlanSection
                label={t("reading-plan-active", { defaultValue: "Active" })}
                count={active.length}
              >
                {active.map((row) => (
                  <div key={row.planId} className="sb-rp-card-group">
                    <ActivePlanCard
                      row={row}
                      title={planTitle(row.meta)}
                      dayReadingsLabel={dayReadingsLabelForBooks}
                      opening={openingId === row.planId}
                      onOpen={() => onOpen(row.meta)}
                      menu={optionsMenu(row)}
                      t={t}
                    />
                    <PlanLoadError planId={row.planId} />
                  </div>
                ))}
              </PlanSection>
            ) : null}

            {notStarted.length > 0 ? (
              <PlanSection
                label={t("reading-plan-not-started", {
                  defaultValue: "Not started",
                })}
                count={notStarted.length}
              >
                {notStarted.map((row) => {
                  const opening = openingId === row.planId;
                  const open = () => {
                    if (!opening) {
                      onOpen(row.meta);
                    }
                  };
                  return (
                    <div key={row.planId} className="sb-rp-card-group">
                      <div
                        className={`sb-rp-card${
                          opening ? " sb-rp-card--opening" : ""
                        }`}
                        onClick={open}
                      >
                        <button
                          type="button"
                          className="sb-rp-card-open"
                          onClick={(e) => {
                            e.stopPropagation();
                            open();
                          }}
                          disabled={opening}
                        >
                          {row.meta.heroImageUrl ? (
                            <HeroImageThumb url={row.meta.heroImageUrl} />
                          ) : null}
                          <span className="sb-rp-card-body">
                            <span className="sb-rp-card-title" dir="auto">
                              {planTitle(row.meta)}
                            </span>
                            {row.meta.description ? (
                              <span className="sb-rp-card-sub" dir="auto">
                                {row.meta.description}
                              </span>
                            ) : null}
                            <span className="sb-rp-card-sub">
                              {opening
                                ? t("loading", { defaultValue: "Loading…" })
                                : t("reading-plan-not-started", {
                                    defaultValue: "Not started",
                                  })}
                            </span>
                          </span>
                        </button>
                        {opening ? (
                          <Spinner
                            size="1.5rem"
                            className="sb-rp-card-chevron"
                          />
                        ) : (
                          <MaterialIcon className="sb-rp-card-chevron">
                            arrow_forward
                          </MaterialIcon>
                        )}
                        {optionsMenu(row)}
                      </div>
                      <PlanLoadError planId={row.planId} />
                    </div>
                  );
                })}
              </PlanSection>
            ) : null}

            {completed.length > 0 ? (
              <PlanSection
                label={t("reading-plan-completed", {
                  defaultValue: "Completed",
                })}
                count={completed.length}
              >
                {completed.map((row) => {
                  const finishedMs =
                    row.summary?.lastDay?.completedAtMs ??
                    row.progress?.updatedAtMs ??
                    null;
                  return (
                    <div key={row.planId} className="sb-rp-card-group">
                      <div className="sb-rp-card sb-rp-card-static">
                        <button
                          type="button"
                          className="sb-rp-card-open"
                          onClick={() => onOpen(row.meta)}
                          disabled={openingId === row.planId}
                        >
                          {row.meta.heroImageUrl ? (
                            <HeroImageThumb url={row.meta.heroImageUrl} />
                          ) : null}
                          <span className="sb-rp-card-body">
                            <span className="sb-rp-card-title" dir="auto">
                              {planTitle(row.meta)}
                            </span>
                            {row.meta.description ? (
                              <span className="sb-rp-card-sub" dir="auto">
                                {row.meta.description}
                              </span>
                            ) : null}
                            <span className="sb-rp-card-sub">
                              {finishedMs != null
                                ? `${t("reading-plan-finished", {
                                    defaultValue: "Finished {{date}}",
                                    date: new Date(
                                      finishedMs
                                    ).toLocaleDateString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                    }),
                                  })} · ${row.summary?.doneDays ?? 0}/${row.summary?.totalDays ?? 0}`
                                : `${row.summary?.doneDays ?? 0}/${row.summary?.totalDays ?? 0}`}
                            </span>
                          </span>
                        </button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="sb-rp-restart"
                          onClick={() => onRestart(row.meta)}
                        >
                          {t("reading-plan-restart", {
                            defaultValue: "Restart",
                          })}
                        </Button>
                        {optionsMenu(row)}
                      </div>
                      <PlanLoadError planId={row.planId} />
                    </div>
                  );
                })}
              </PlanSection>
            ) : null}
          </>
        )}
        {friends ? (
          <FriendReadingPlansSection
            readingPlans={readingPlans}
            friends={friends}
            books={books}
            onOpen={onOpen}
            openingId={openingId}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * Reading plans the signed-in user's friends are currently going through —
 * one section per friend, showing their own progress. A friend's row always
 * has a progress record (that's how it was found), so it's always "active"
 * or "completed", never "not started" — there is nothing to bucket. Renders
 * nothing when no friend has any resolvable progress, mirroring
 * `FriendPlaylistsSection`'s reasoning:
 * there's no create-one call-to-action to fall back on for someone else's
 * reading.
 */
function FriendReadingPlansSection(props: {
  readingPlans: ReadingPlansManager;
  friends: FriendsManager;
  books: TranslationBook[];
  onOpen: (plan: ReadingPlanMetadata) => void;
  openingId: string | null;
}) {
  const { readingPlans, friends, books, onOpen, openingId } = props;
  const { t } = useI18n();
  const nowMs = Date.now();

  // Reading each friend's progress view (and each resolved plan's
  // `.value`) here — not just `friendIds` — subscribes this render to
  // their data arriving as it settles.
  const groups = friends.friends.value
    .map((friend) => {
      const progresses = readingPlans.getUserReadingPlanProgresses(
        friend.userId
      ).value;
      const rows: FriendReadingPlanRow[] = [];
      // Restarting a plan adds a progress and keeps the old one, so only the
      // latest per plan says where they are now, as in the user's own list.
      for (const planId of new Set(progresses.map((p) => p.planId))) {
        const progress = latestReadingPlanProgress(progresses, planId)!;
        const locator = parseReadingPlanId(planId);
        if (!locator) {
          continue; // malformed/legacy planId — skip rather than throw
        }
        const full = readingPlans.getReadingPlanByLocator(
          locator.recordName,
          locator.address
        ).value;
        if (!full) {
          continue; // not yet loaded (or unresolvable) — re-renders once settled
        }
        const summary = summarizeCalendar(
          getReadingCalendar(full, progress, nowMs),
          nowMs,
          progress.timeZone
        );
        rows.push({ full, progress, planId: progress.planId, summary });
      }
      return { friend, rows };
    })
    .filter((group) => group.rows.length > 0);

  if (groups.length === 0) {
    return null;
  }

  return (
    <PlanSection
      label={t("friends-reading-plans", {
        defaultValue: "Reading plans from your friends",
      })}
      count={groups.reduce((sum, group) => sum + group.rows.length, 0)}
    >
      <ul className="sb-rp-friend-groups">
        {groups.map((group) => (
          <FriendReadingPlanGroup
            key={group.friend.userId}
            friend={group.friend}
            rows={group.rows}
            books={books}
            onOpen={onOpen}
            openingId={openingId}
            t={t}
          />
        ))}
      </ul>
    </PlanSection>
  );
}

interface FriendReadingPlanRow {
  full: ReadingPlan;
  progress: ReadingPlanProgress;
  planId: string;
  summary: CalendarSummary;
}

/** One friend's in-progress reading plans: an avatar/name header plus its cards. */
function FriendReadingPlanGroup(props: {
  friend: Friend;
  rows: FriendReadingPlanRow[];
  books: TranslationBook[];
  onOpen: (plan: ReadingPlanMetadata) => void;
  openingId: string | null;
  t: ReturnType<typeof useI18n>["t"];
}) {
  const { friend, rows, books, onOpen, openingId, t } = props;

  const displayName = displayNameOf(friend, t);

  return (
    <li className="sb-rp-friend-group">
      <div className="sb-rp-friend-group-header">
        <Avatar
          imageUrl={friend.pictureUrl}
          visual={getUserAnimalVisual(friend.userId)}
          title={displayName}
        />
        <span className="sb-rp-friend-group-name">{displayName}</span>
      </div>
      <div className="sb-rp-section-cards">
        {rows.map((row) => (
          <div key={row.planId} className="sb-rp-card-group">
            <ActivePlanCard
              row={{ ...row, meta: row.full }}
              title={
                row.full.title ??
                t("untitled-reading-plan", { defaultValue: "Untitled plan" })
              }
              dayReadingsLabel={(day) => dayReadingsLabel(books, day)}
              opening={openingId === row.planId}
              onOpen={() => onOpen(row.full)}
              // The card shows their progress, but opening it shows the plan
              // with yours, so it says what it opens.
              openLabel={t("view-plan", { defaultValue: "View plan" })}
              t={t}
            />
            <PlanLoadError planId={row.planId} />
          </div>
        ))}
      </div>
    </li>
  );
}

function PlanSection(props: {
  label: string;
  count: number;
  children: ComponentChildren;
}) {
  return (
    <section className="sb-rp-section">
      <h3 className="sb-rp-section-label">
        {props.label} · {props.count}
      </h3>
      <div className="sb-rp-section-cards">{props.children}</div>
    </section>
  );
}

function ActivePlanCard(props: {
  // Only `summary`/`progress` and the plan's image and description are read
  // below, so this accepts both an owned plan's full `PlanRow` and a friend's
  // plan's row (see `FriendReadingPlanRow`, which passes its full plan as
  // `meta`) without either needing the other's fields (`planId`/`full`/`state`).
  row: Pick<PlanRow, "summary" | "progress"> & {
    meta: Pick<ReadingPlanMetadata, "heroImageUrl" | "description">;
  };
  title: string;
  dayReadingsLabel: (day: CalendarReadingDay) => string;
  opening: boolean;
  onOpen: () => void;
  /** The plan's options menu, when the reader owns the plan. */
  menu?: ComponentChildren;
  /** Words beside the arrow, for when opening the card isn't obvious. */
  openLabel?: string;
  t: ReturnType<typeof useI18n>["t"];
}) {
  const { row, title, dayReadingsLabel, opening, onOpen, menu, t } = props;
  const summary = row.summary;
  const total = summary?.totalDays ?? 0;
  const done = summary?.doneDays ?? 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const startedMs = row.progress?.startedAtMs ?? null;
  // A self-paced read has an order but no schedule, so it is counted in
  // sessions and never shown as behind.
  const selfPaced = row.progress?.selfPaced === true;

  return (
    <div
      className={`sb-rp-card sb-rp-card-lg${
        opening ? " sb-rp-card--opening" : ""
      }`}
      onClick={() => {
        if (!opening) {
          onOpen();
        }
      }}
    >
      <div className="sb-rp-card-row">
        <button
          type="button"
          className="sb-rp-card-open"
          onClick={(e) => {
            e.stopPropagation();
            if (!opening) {
              onOpen();
            }
          }}
          disabled={opening}
        >
          {row.meta.heroImageUrl ? (
            <HeroImageThumb url={row.meta.heroImageUrl} />
          ) : null}
          <span className="sb-rp-card-body">
            <span className="sb-rp-card-title" dir="auto">
              {title}
            </span>
            {row.meta.description ? (
              <span className="sb-rp-card-sub" dir="auto">
                {row.meta.description}
              </span>
            ) : null}
            <span className="sb-rp-card-sub">
              {selfPaced
                ? t("reading-plan-session-count-sessions", {
                    defaultValue: "{{count}} sessions",
                    count: total,
                  })
                : t("reading-plan-duration-days", {
                    defaultValue: "{{count}} days",
                    count: total,
                  })}
              {startedMs != null
                ? ` · ${t("reading-plan-started-on", {
                    defaultValue: "started {{date}}",
                    date: new Date(startedMs).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    }),
                  })}`
                : ""}
            </span>
          </span>
        </button>
        {props.openLabel ? (
          <span className="sb-rp-card-open-label">{props.openLabel}</span>
        ) : null}
        {opening ? (
          <Spinner size="1.5rem" className="sb-rp-card-chevron" />
        ) : (
          <MaterialIcon className="sb-rp-card-chevron">
            arrow_forward
          </MaterialIcon>
        )}
        {menu}
      </div>

      <div className="sb-rp-card-progress">
        <span className="sb-rp-card-progress-bar">
          <span
            className="sb-rp-card-progress-fill"
            style={{ width: `${percent}%` }}
          />
        </span>
        <span className="sb-rp-card-progress-label">
          {done}/{total}
        </span>
      </div>

      <div className="sb-rp-card-footer">
        {!selfPaced && summary && summary.behind > 0 ? (
          <span className="sb-rp-chip sb-rp-chip-warn">
            <MaterialIcon>warning</MaterialIcon>
            {t("reading-plan-days-behind", {
              defaultValue: "{{count}} days behind",
              count: summary.behind,
            })}
          </span>
        ) : !selfPaced && summary && summary.streak > 0 ? (
          <span className="sb-rp-chip sb-rp-chip-streak">
            🔥{" "}
            {t("reading-plan-streak", {
              defaultValue: "{{count}}-day streak",
              count: summary.streak,
            })}
          </span>
        ) : (
          <span />
        )}
        {summary?.next ? (
          <span className="sb-rp-card-next">
            {selfPaced
              ? t("reading-plan-next-session", {
                  defaultValue: "Next: Session {{day}} · {{readings}}",
                  day: summary.nextDayNumber ?? 1,
                  readings: dayReadingsLabel(summary.next),
                })
              : t("reading-plan-next", {
                  defaultValue: "Next: Day {{day}} · {{readings}}",
                  day: summary.nextDayNumber ?? 1,
                  readings: dayReadingsLabel(summary.next),
                })}
          </span>
        ) : null}
      </div>
    </div>
  );
}
