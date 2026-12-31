import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import "./BibleSelector.inline.css";
import "./BibleSelector.css";
import {
  type BibleSelectorBookItem,
  type BibleSelectorPsalmsGroups,
  type BibleSelectorState,
} from "../../managers/BibleSelectorManager";
import { useI18n } from "../../i18n/I18nManager";
import { useOverlayDismiss } from "../useOverlayDismiss";
import {
  FiltersIcon,
  AddIcon,
  MinusIcon,
  ShareIcon,
  SbTabsIcon,
} from "../../components/icons";
import type { Translation } from "../../managers/FreeUseBibleAPI";
import { TranslationList } from "../TranslationList/TranslationList";
import { TranslationViewModeMenu } from "../TranslationList/TranslationViewModeMenu";
import { computed, signal, useSignalEffect } from "@preact/signals";
import {
  computePopover,
  TutorialPopoverContent,
  useTutorialFocus,
  type Rect,
} from "../Tutorial/Tutorial";
import type { JSX } from "preact";
import type { BibleDataManager, BookId } from "../../managers/BibleDataManager";
import {
  DEFAULT_BOOK_ID,
  DEFAULT_CHAPTER_NUMBER,
  bibleLanguageToUiLocale,
  uiLocaleForDefaultTranslation,
} from "../../managers/BibleReadingManager";
import {
  buildReadingUrl,
  parseReadingPath,
} from "../../managers/ReadingUrlPath";
import { readInjectedConfig } from "../../app/appConfig";
import {
  formatBytes,
  type OfflineTranslationsManager,
} from "../../managers/OfflineTranslationsManager";
import { downloadTranslationWithToast } from "../OfflineDownloadPrompt/downloadTranslationWithToast";
import {
  INTRODUCTION_TUTORIAL_ID,
  type TutorialManager,
} from "../../managers/TutorialManager";
import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  useCallback,
} from "preact/hooks";
import { handleGridKeyNav, hasShortcutModifier } from "../../app/keyboardNav";
import { FOCUSABLE_SELECTOR, useModalLayer } from "../useModalFocus";
import type { AppState } from "../../managers/SeedBibleStateManager";
import { toShareableUrl } from "../../app/publicLinks";
import { SearchBar as SearchField } from "../SearchBar/SearchBar";
import { CloseButton } from "../CloseButton/CloseButton";
import { Button } from "../Button/Button";
import { Spinner } from "../Spinner/Spinner";
import { Select } from "../Select/Select";
import { MenuSelect } from "../MenuSelect/MenuSelect";
import { TextInput } from "../TextField/TextField";
import { IconButton } from "../IconButton/IconButton";

/**
 * CSS-only spotlight: the huge translucent box-shadow dims everything around
 * the element. Clipped by the selector panel's own overflow, so it fades the
 * rest of the panel while this element stays bright. Combined with the dimmed
 * overlay behind the panel, the whole UI fades except this element. No DOM
 * measurement is involved — the selector's nodes live in a CasualOS shadow
 * root that `getBoundingClientRect`/`querySelector` can't reliably reach, so
 * the tour is driven purely by class/style toggled off the (portal-reactive)
 * tutorial signals.
 */
const SPOTLIGHT_STYLE = {
  position: "relative",
  zIndex: 2,
  borderRadius: "var(--sb-radius-md)",
  boxShadow: "0 0 0 9999px rgba(0,0,0,0.6)",
} as const;

/**
 * The `highlight: "glow"` treatment: the page stays as it is and the target
 * wears the accent instead — a filled circle with a soft ring around it.
 */
const GLOW_STYLE = {
  position: "relative",
  zIndex: 2,
  borderRadius: "50%",
  background: "var(--sb-secondary-color)",
  color: "var(--sb-primary-color)",
  boxShadow:
    "0 0 0 0.375rem color-mix(in srgb, var(--sb-primary-color), transparent 86%)",
} as const;

/**
 * Where the glow-highlighted control sits on screen, in viewport coordinates,
 * published by the row that owns it so the tour popover can sit beside it.
 *
 * A module-level signal because the button is four layers below the popover
 * (row → list → translation modal → selector) and only ever one selector is on
 * screen. Null whenever no glow step is showing.
 */
const tourAnchorRect = signal<Rect | null>(null);

interface BibleSelectorProps {
  isOpen: boolean;
  onClose: () => void;
  selectorState: BibleSelectorState;
  bibleDataManager: BibleDataManager;
  app: AppState;
  className?: string;
  tutorial?: TutorialManager;
}

/**
 * Down from a book tile goes into the open book's chapters when they sit
 * directly below it, instead of jumping over them to the next book. Returns
 * whether it moved focus.
 */
function enterChaptersBelow(grid: HTMLElement): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.matches("button.sidebar-itm"))
    return false;
  const panel = grid.querySelector<HTMLElement>(".show-sidebar-chapter");
  if (!panel) return false;
  const a = active.getBoundingClientRect();
  const p = panel.getBoundingClientRect();
  if (p.top < a.bottom - 1) return false;
  // Another book in the same column between the tile and the chapters means
  // the chapters aren't what's below.
  const blocked = Array.from(
    grid.querySelectorAll<HTMLElement>("button.sidebar-itm")
  ).some((tile) => {
    if (tile === active || tile.offsetParent === null) return false;
    const t = tile.getBoundingClientRect();
    return (
      t.top >= a.bottom - 1 &&
      t.top < p.top - 1 &&
      t.left < a.right &&
      t.right > a.left
    );
  });
  if (blocked) return false;
  const target = chapterEntryPoint(panel, { preferCurrent: true });
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

/**
 * Scrolls every scrolling ancestor (inside the picker panel) just enough that
 * `target` has about a row of room above and below it, so the neighbours stay
 * in view. The browser's own focus scroll stops at the edge and leaves the
 * focused item flush against it.
 */
function scrollIntoViewWithMargin(target: HTMLElement): void {
  let node = target.parentElement;
  while (node) {
    const { overflowY } = window.getComputedStyle(node);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      const scroller = node.getBoundingClientRect();
      const item = target.getBoundingClientRect();
      const margin = Math.min(item.height, scroller.height / 4);
      let delta = 0;
      if (item.top - margin < scroller.top) {
        delta = item.top - margin - scroller.top;
      } else if (item.bottom + margin > scroller.bottom) {
        delta = item.bottom + margin - scroller.bottom;
      }
      if (Math.abs(delta) > 1) {
        // "instant" overrides the list's `scroll-behavior: smooth` ("auto"
        // would follow it), so the ancestors measured next are already settled.
        node.scrollTo?.({ top: node.scrollTop + delta, behavior: "instant" });
      }
    }
    if (node.classList.contains("sb-selector-panel")) break;
    node = node.parentElement;
  }
}

/**
 * The book tile `offset` places from book `bookId` in book order (not page
 * order: in a multi-column grid the open book's chapters sit in the page after
 * the last book of its row).
 */
function bookTileFrom(
  from: HTMLElement,
  bookId: string,
  offset: number
): HTMLElement | undefined {
  const tiles = Array.from(
    from
      .closest(".sb-selector-panel")
      ?.querySelectorAll<HTMLElement>('button.sidebar-itm[id^="booktab-"]') ??
      []
  ).filter((tile) => tile.offsetParent !== null);
  const index = tiles.findIndex((tile) => tile.id === `booktab-${bookId}`);
  return index === -1 ? undefined : tiles[index + offset];
}

/**
 * Where the keyboard lands when it enters an open book's chapters: a chapter
 * that is showing (the current one when `preferCurrent`, else the first), or,
 * when none is (every Psalms group closed), the first group heading. The
 * headings are only reachable by arrow keys, so without that fallback the
 * keyboard could not get back in.
 */
function chapterEntryPoint(
  root: ParentNode | null | undefined,
  options: { preferCurrent?: boolean } = {}
): HTMLElement | undefined {
  const showing = (selector: string) =>
    Array.from(root?.querySelectorAll<HTMLElement>(selector) ?? []).filter(
      (el) => el.offsetParent !== null
    );
  const chapters = showing("button.chapter-btn:not([disabled])");
  return (
    (options.preferCurrent
      ? chapters.find((button) => button.querySelector(".highlight"))
      : undefined) ??
    chapters[0] ??
    showing("button.psalms-btn")[0]
  );
}

/** The entry point of the open book's chapters, from the book's grid. */
function firstVisibleChapter(
  booksItem: HTMLElement | null | undefined
): HTMLElement | undefined {
  return chapterEntryPoint(booksItem?.querySelector(".show-sidebar-chapter"));
}

/**
 * True while the picker focuses the open chapter itself as it opens. That
 * focus must not scroll: the view is placed deliberately right after (and left
 * alone when the chapter is already showing).
 */
let focusingOnOpen = false;

/**
 * The book a keyboard press (Enter/Space) just opened. Focus stays on that
 * book's tile so the same key closes it again and Down enters the chapters;
 * a mouse click on a tile still moves focus into the chapters.
 */
let keyboardOpenedBookId: string | null = null;

function focusOnOpen(target: HTMLElement): void {
  focusingOnOpen = true;
  try {
    target.focus({ preventScroll: true });
  } finally {
    focusingOnOpen = false;
  }
}

/**
 * Whether `target`'s focus came from the keyboard. A mouse press also focuses
 * a chapter, and scrolling the list then moves it from under the pointer, so
 * the release lands elsewhere and the click is lost.
 */
function focusIsFromKeyboard(target: HTMLElement): boolean {
  try {
    return target.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** Focuses `target` and scrolls it into view with a row of room around it. */
function focusWithMargin(target: HTMLElement | null | undefined): void {
  if (!target) return;
  target.focus({ preventScroll: true });
  scrollIntoViewWithMargin(target);
}

export function BibleSelector(props: BibleSelectorProps) {
  const {
    isOpen,
    onClose,
    selectorState,
    bibleDataManager,
    app,
    className,
    tutorial,
  } = props;
  const { isRtl } = useI18n();
  const overlayDismiss = useOverlayDismiss(onClose);

  // The active tour step, but only when it's a selector-group step — otherwise
  // this overlay must stay out of the way (the main tour handles the rest, and
  // rendering here too would double the popover).
  const runningStep =
    tutorial && tutorial.running.value ? tutorial.currentStep.value : null;
  const tourStep =
    runningStep && runningStep.group === "selector" ? runningStep : null;
  const tourStepId = tourStep?.id ?? null;
  const isLastStep = tutorial ? tutorial.isLast.value : false;
  const canGoBack = tutorial ? tutorial.canGoBack.value : false;

  // A glow step keeps the page visible, so nothing behind the panel is dimmed
  // and the card sits against the control it's describing rather than pinned to
  // the bottom of the screen.
  const glowing = tourStep?.highlight === "glow";
  const anchor = glowing ? tourAnchorRect.value : null;

  const panelRef = useRef<HTMLDivElement | null>(null);

  // Records the opener and gives focus back to it on close, keeps Tab inside
  // the panel, and closes on Escape.
  useModalLayer(panelRef, { enabled: isOpen, onEscape: onClose });

  // A tip that points into the picker (the download tip over the translation
  // list) has nothing left to point at once the picker closes, and would sit
  // over the toolbar holding the keyboard. End it then. Not the introduction
  // tour: it opens the picker again by itself.
  const wasOpenRef = useRef(isOpen);
  useEffect(() => {
    if (
      wasOpenRef.current &&
      !isOpen &&
      tourStep &&
      tutorial &&
      tutorial.activeTutorialId.value !== INTRODUCTION_TUTORIAL_ID
    ) {
      // A tip's last step finishes it; the bound keeps a multi-step one from
      // looping forever.
      for (let i = 0; i < 10 && tutorial.running.value; i++) tutorial.next();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  // The tip is drawn outside the panel, so it's its own layer on top of it:
  // Tab reaches its buttons, and Escape no longer closes the picker under a
  // tour step (Skip is the way out).
  const tipId = useId();
  const initialFocusRef = useTutorialFocus(tutorial, tourStep, popoverRef);
  useModalLayer(popoverRef, {
    enabled: !!tourStep,
    initialFocusRef,
  });
  const [popoverSize, setPopoverSize] = useState<{
    w: number;
    h: number;
  } | null>(null);

  // Feed the card's real height back into placement, so a wrapped body can't
  // leave it sitting over the button. Guarded so it settles instead of looping.
  useEffect(() => {
    const element = popoverRef.current;
    if (!element) {
      return;
    }
    const box = element.getBoundingClientRect();
    const w = Math.round(box.width);
    const h = Math.round(box.height);
    if (!w && !h) {
      return;
    }
    if (
      !popoverSize ||
      Math.abs(popoverSize.w - w) > 1 ||
      Math.abs(popoverSize.h - h) > 1
    ) {
      setPopoverSize({ w, h });
    }
  });

  // Padded so the card clears the glow ring rather than butting against it.
  const anchorPad = 8;
  const layout = anchor
    ? computePopover(
        {
          top: anchor.top - anchorPad,
          left: anchor.left - anchorPad,
          width: anchor.width + anchorPad * 2,
          height: anchor.height + anchorPad * 2,
        },
        tourStep?.placement,
        null,
        popoverSize,
        12
      )
    : null;

  return (
    <>
      <div
        {...overlayDismiss}
        className={`sb-selector-overlay ${isOpen ? "open" : ""}${
          className ? ` ${className}` : ""
        }`}
        dir={isRtl ? "rtl" : "ltr"}
        // A spotlight tour step dims the app behind the panel further.
        style={
          tourStepId && !glowing ? { background: "rgba(0,0,0,0.6)" } : undefined
        }
        // Desktop hides the closed panel only with opacity:0, so its controls
        // would otherwise still take Tab focus.
        inert={!isOpen}
      >
        <div
          ref={panelRef}
          // tabIndex={-1} lets panelRef.current.focus() work as a focus
          // recovery target (e.g. when TranslationModal closes on mobile and
          // there is no translation chip to return to — issue 6).
          tabIndex={-1}
          onClick={(event: Event) => {
            event.stopPropagation();
          }}
          onKeyDown={(event: KeyboardEvent) => {
            // Block arrow keys from reaching the reader behind the overlay.
            // The book grid and chapter panel already preventDefault on their
            // own arrow keys; this catches any that escape those handlers
            // (translation chip, filters icon, close X, etc.) — issue 2.
            if (
              !event.defaultPrevented &&
              !hasShortcutModifier(event) &&
              (event.key === "ArrowLeft" ||
                event.key === "ArrowRight" ||
                event.key === "ArrowUp" ||
                event.key === "ArrowDown")
            ) {
              const target = event.target as HTMLElement;
              if (
                target.tagName !== "INPUT" &&
                target.tagName !== "TEXTAREA" &&
                // A dropdown needs its own arrow keys to open and to move
                // between options.
                target.tagName !== "SELECT" &&
                !target.isContentEditable &&
                // Only controls: arrows on the panel or a list container
                // should still scroll it.
                target.closest("button, a[href]")
              ) {
                event.preventDefault();
              }
            }
            // Tab containment and Escape are handled by useModalLayer's
            // DOM listener (registered in its useLayoutEffect above).
          }}
          className="sb-selector-panel"
        >
          <SearchBar
            app={app}
            bibleSelectorState={selectorState}
            bibleDataManager={bibleDataManager}
            tourStepId={tourStepId}
            tutorial={tutorial}
            panelRef={panelRef}
          />
        </div>
      </div>

      {tourStep && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={tipId + "-title"}
          aria-describedby={tipId + "-body"}
          tabIndex={-1}
          className={`sb-tour-popover${className ? ` ${className}` : ""}`}
          style={
            // Beside the control it describes when we know where that is;
            // otherwise pinned to the bottom, which is where every spotlight
            // step sits and where a glow step lands if its target scrolled out
            // of the list.
            layout
              ? {
                  position: "fixed",
                  boxSizing: "border-box",
                  zIndex: "calc(var(--sb-layer-tour) + 1)",
                  ...layout.style,
                }
              : {
                  position: "fixed",
                  bottom: "1.75rem",
                  left: "50%",
                  transform: "translateX(-50%)",
                  width: "100%",
                  maxWidth: "28.625rem",
                  boxSizing: "border-box",
                  zIndex: "calc(var(--sb-layer-tour) + 1)",
                }
          }
          onClick={(event: MouseEvent) => event.stopPropagation()}
        >
          {layout?.side && (
            <span
              className={`sb-tour-arrow sb-tour-arrow-${layout.side}`}
              style={layout.arrowStyle}
              aria-hidden="true"
            />
          )}

          {tutorial && (
            <TutorialPopoverContent
              tipId={tipId}
              step={tourStep}
              tutorial={tutorial}
              isLastStep={isLastStep}
              canGoBack={canGoBack}
            />
          )}
        </div>
      )}
    </>
  );
}

const SearchBar = (props: {
  app: AppState;
  bibleSelectorState: BibleSelectorState;
  bibleDataManager: BibleDataManager;
  /** Active selector-group tour step id, or null when no step is active. */
  tourStepId?: string | null;
  tutorial?: TutorialManager;
  /** Panel root — used as focus-recovery fallback when the translation chip
   *  isn't rendered (mobile layout or picking mode). */
  panelRef: { current: HTMLDivElement | null };
}) => {
  const {
    app,
    bibleSelectorState,
    bibleDataManager,
    tourStepId,
    tutorial,
    panelRef,
  } = props;
  const { t } = useI18n();
  const {
    search,
    setSearch,
    selectedTranslationBooks,
    selectedTranslation,
    openTabs,
    booksStatus,
  } = bibleSelectorState;

  // Ref kept so Escape inside TranslationModal can return focus here.
  const translationChipRef = useRef<HTMLButtonElement>(null);

  const selectedTestament = bibleSelectorState.selectedTestament;
  const apocryphaAvailable = bibleSelectorState.apocryphaAvailable;
  const selectingTranslation = bibleSelectorState.selectingTranslation;
  const isMobile = app.isMobile;
  const selectedTestamentData = bibleSelectorState.selectedTestamentData;
  const handleEnter = bibleSelectorState.handleEnter;
  const setOpen = bibleSelectorState.setOpen;

  const testamentOptions = [
    { value: "2", label: t("allBooks", { defaultValue: "All Books" }) },
    {
      value: "0",
      label: !isMobile.value
        ? t("old-testament", { defaultValue: "Old Testament" })
        : t("old-testament_short", { defaultValue: "OT" }),
    },
    {
      value: "1",
      label: !isMobile.value
        ? t("new-testament", { defaultValue: "New Testament" })
        : t("new-testament_short", { defaultValue: "NT" }),
    },
    ...(apocryphaAvailable.value
      ? [{ value: "3", label: t("apocrypha", { defaultValue: "Apocrypha" }) }]
      : []),
  ];

  return (
    <>
      {(!selectingTranslation.value || !isMobile.value) && (
        <div class="testament-selection starterAnimation">
          {!isMobile.value && (
            <>
              {!bibleSelectorState.picking.value && (
                <button
                  ref={translationChipRef}
                  type="button"
                  class="sidebar-translation-selector flex-between-center"
                  aria-expanded={selectingTranslation.value}
                  aria-label={t("change-translation", {
                    defaultValue: "Change translation ({{name}})",
                    name: selectedTranslation?.value?.shortName ?? "",
                  })}
                  style={
                    tourStepId === "selector-translation"
                      ? SPOTLIGHT_STYLE
                      : undefined
                  }
                  onClick={() => {
                    selectingTranslation.value = !selectingTranslation.value;
                    setSearch("");
                  }}
                >
                  <span class="sidebar-selected-title flex-align-center">
                    {selectedTranslation?.value?.shortName}
                  </span>
                  <span
                    style={{
                      transition: "transform var(--sb-duration-slow)",
                    }}
                    class={`material-symbols-outlined ${selectingTranslation.value ? "upside-down" : ""}`}
                    // eslint-disable-next-line seed-bible-i18n/i18n-untranslated-content
                  >
                    expand_more
                  </span>
                </button>
              )}

              <div
                className="sb-selector-book-search"
                style={
                  tourStepId === "selector-search" ? SPOTLIGHT_STYLE : undefined
                }
              >
                <SearchField
                  value={search.value}
                  onInput={setSearch}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.keyCode === 13) {
                      handleEnter();
                    }
                  }}
                  placeholder={t("search-books", {
                    defaultValue: "Search books...",
                  })}
                />
              </div>
              <div
                class="dropdown"
                style={
                  tourStepId === "selector-testament"
                    ? SPOTLIGHT_STYLE
                    : undefined
                }
              >
                {/* A phone gets the browser's own picker; with a keyboard the
                    list is ours, so Escape and Space behave. */}
                {isMobile.value ? (
                  <Select
                    size="sm"
                    aria-label={t("testament", { defaultValue: "Testament" })}
                    value={String(selectedTestament.value)}
                    onValueChange={(value) => {
                      selectedTestament.value = Number(value);
                    }}
                  >
                    {testamentOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <MenuSelect
                    size="sm"
                    aria-label={t("testament", { defaultValue: "Testament" })}
                    value={String(selectedTestament.value)}
                    options={testamentOptions}
                    onValueChange={(value) => {
                      selectedTestament.value = Number(value);
                    }}
                  />
                )}
              </div>
            </>
          )}
          {isMobile.value && (
            <>
              <CloseButton
                size="lg"
                onClose={() => {
                  setOpen(false);
                  selectingTranslation.value = false;
                }}
              />
              <span class="sb-bible-reader-mobile-header-title">
                {t("books", { defaultValue: "Books" })}
              </span>
              <IconButton
                size="lg"
                class="sb-selector-mobile-tabs"
                icon={<SbTabsIcon />}
                label={t("tabs", { defaultValue: "Tabs" })}
                onClick={() => openTabs()}
              />
            </>
          )}
        </div>
      )}
      <div
        class="sidebar-results starterAnimation flex-wrap-start"
        style={tourStepId === "selector-books" ? SPOTLIGHT_STYLE : undefined}
      >
        {(!selectingTranslation.value || !isMobile.value) &&
          (booksStatus.value === "ready" ? (
            selectedTranslationBooks.value?.books &&
            selectedTestamentData.value &&
            selectedTranslation.value && (
              <SideBarBooks app={app} bibleSelectorState={bibleSelectorState} />
            )
          ) : (
            <BooksStatusMessage bibleSelectorState={bibleSelectorState} />
          ))}
        {selectingTranslation.value && (
          <TranslationModal
            app={app}
            bibleSelectorState={bibleSelectorState}
            bibleDataManager={bibleDataManager}
            tourStepId={tourStepId}
            tutorial={tutorial}
            onEscape={() =>
              // On desktop the chip is always rendered; on mobile/picking mode
              // it isn't, so fall back to the panel itself (tabIndex={-1})
              // so focus stays inside the picker rather than dropping to body.
              (translationChipRef.current ?? panelRef.current)?.focus({
                preventScroll: true,
              })
            }
          />
        )}
      </div>
    </>
  );
};

/** Stands in for the book grid while its books load, or after they failed to. */
const BooksStatusMessage = (props: {
  bibleSelectorState: BibleSelectorState;
}) => {
  const { booksStatus, retryBooks } = props.bibleSelectorState;
  const { t } = useI18n();

  if (booksStatus.value === "loading") {
    return (
      <LoadingStatus className="sb-selector-status sb-selector-status--loading">
        {t("loading-books", { defaultValue: "Loading books…" })}
      </LoadingStatus>
    );
  }

  return (
    <div className="sb-selector-status" role="alert">
      <p>
        {t("books-load-failed", {
          defaultValue:
            "The books couldn't be loaded. Check your connection and try again.",
        })}
      </p>
      <Button
        variant="secondary"
        shape="pill"
        className="sb-selector-retry"
        onClick={() => void retryBooks()}
      >
        {t("try-again", { defaultValue: "Try again" })}
      </Button>
    </div>
  );
};

/**
 * Shown above the translation list while it can't be trusted to be complete:
 * the full catalog is still downloading or failed to, or a translation the
 * user picked is loading or failed to load.
 */
const TranslationListStatus = (props: {
  bibleSelectorState: BibleSelectorState;
}) => {
  const {
    catalogStatus,
    retryCatalog,
    translationLoad,
    selectTranslation,
    availableTranslations,
    downloadedOnly,
  } = props.bibleSelectorState;
  const { t } = useI18n();

  const load = translationLoad.value;
  if (load) {
    const translation = availableTranslations.value.find(
      (candidate) => candidate.id === load.translationId
    );
    const name = translation?.shortName ?? load.translationId;
    if (load.status === "loading") {
      return (
        <LoadingStatus className="sb-selector-status sb-selector-status--loading">
          {t("loading-translation", {
            defaultValue: "Loading {{name}}…",
            name,
          })}
        </LoadingStatus>
      );
    }
    return (
      <div className="sb-selector-status" role="alert">
        <p>
          {t("translation-load-failed", {
            defaultValue: "{{name}} couldn't be loaded.",
            name,
          })}
        </p>
        <Button
          variant="secondary"
          shape="pill"
          className="sb-selector-retry"
          onClick={() => void selectTranslation(load.translationId)}
        >
          {t("try-again", { defaultValue: "Try again" })}
        </Button>
      </div>
    );
  }

  // The saved-on-device list comes from the device itself, so it is complete
  // without the catalog.
  if (downloadedOnly.value) {
    return null;
  }

  if (catalogStatus.value === "loading") {
    return (
      <LoadingStatus className="sb-selector-status sb-selector-status--loading">
        {t("loading-translations", {
          defaultValue: "Loading translations…",
        })}
      </LoadingStatus>
    );
  }

  if (catalogStatus.value === "failed") {
    return (
      <div className="sb-selector-status" role="alert">
        <p>
          {t("translations-load-failed", {
            defaultValue:
              "Couldn't load the full list of translations, so some may be missing.",
          })}
        </p>
        <Button
          variant="secondary"
          shape="pill"
          className="sb-selector-retry"
          onClick={() => retryCatalog()}
        >
          {t("try-again", { defaultValue: "Try again" })}
        </Button>
      </div>
    );
  }

  return null;
};

const SideBarBooks = (props: {
  app: AppState;
  bibleSelectorState: BibleSelectorState;
}) => {
  const { app, bibleSelectorState } = props;

  const { t } = useI18n();

  const { viewportWidth, isMobile } = app;

  const {
    lastBookClicked,
    bookData,
    chT,
    localSelectedTestament,
    groupedBooks,
    handleChapterClick: handleClick,
    isBook,
    ghostArray,
    apocryphaAvailable,
    openApocryphaInfo,
  } = bibleSelectorState;

  // The one book tile that Tab stops on; arrow keys move around the rest.
  // Moves to whichever tile last had focus.
  const tabStopRef = useRef<ReturnType<typeof signal<string | null>> | null>(
    null
  );
  if (!tabStopRef.current) tabStopRef.current = signal<string | null>(null);
  const lastFocusedBook = tabStopRef.current;
  // Whether a book has been tapped since the picker opened, for
  // `SideBarChapters`, which is made anew for each book that opens.
  const bookTappedRef = useRef(false);
  // The list stays mounted while the picker is closed, so without this the
  // next open would start with what the last one left behind.
  useSignalEffect(() => {
    if (bibleSelectorState.isOpen.value) return;
    lastFocusedBook.value = null;
    bookTappedRef.current = false;
  });

  const RenderBooksByTestament = computed(() => {
    const ws = viewportWidth.value;
    const mobile = isMobile.value;
    const lbc = lastBookClicked.value;
    const bd = bookData.value;
    const cht = chT.value;
    const lst = localSelectedTestament.value;

    // Dual OT+NT: desktop 3+2, tablet 2+1, mobile 1+1
    // Single testament: desktop 5, tablet 3, mobile 1
    let otColumns = 3;
    let ntColumns = 2;
    let singleColumns = 5;
    let otWidthPercent = 60;
    let ntWidthPercent = 40;
    if (mobile) {
      otColumns = 1;
      ntColumns = 1;
      singleColumns = 1;
      otWidthPercent = 100;
      ntWidthPercent = 100;
    } else if (ws < 1200) {
      otColumns = 2;
      ntColumns = 1;
      singleColumns = 3;
      otWidthPercent = 66.66;
      ntWidthPercent = 33.33;
    }

    const getBooksGridClass = (columns: number) =>
      columns > 1 ? "grid-column-wrap-around" : "books-item-vertical";

    // Column-major: fill down each column, then move to the next.
    // rows = ceil(books / columns); DOM index i → col = floor(i / rows), row = i % rows.
    const getColumnRows = (itemCount: number, columns: number) =>
      columns <= 1 ? itemCount : Math.max(1, Math.ceil(itemCount / columns));

    const getBooksGridStyle = (
      columns: number,
      rows: number,
      chaptersOpen: boolean
    ) => {
      if (columns <= 1) return undefined;
      return {
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows + (chaptersOpen ? 1 : 0)}, auto)`,
      };
    };

    const getItemGridStyle = (
      index: number,
      rows: number,
      columns: number,
      openVisualRow: number | null
    ) => {
      if (columns <= 1) return undefined;
      const visualRow = index % rows;
      const visualCol = Math.floor(index / rows);
      const gridRow =
        openVisualRow !== null && visualRow > openVisualRow
          ? visualRow + 2
          : visualRow + 1;
      return {
        gridColumn: visualCol + 1,
        gridRow,
      };
    };

    // Last DOM index in the visual row that contains `index` (for chapter insert point).
    const calcColumnMajorChapterPos = (
      index: number,
      rows: number,
      columns: number
    ) => {
      if (index < 0 || columns <= 1) return index;
      const visualRow = index % rows;
      return visualRow + (columns - 1) * rows;
    };

    const { oldTestament, newTestament, apocrypha } = groupedBooks.value;

    // Books and Tab: the whole panel, Old and New Testament together, is one
    // tab stop. It is the tile last focused, else the open book, else the
    // first one on screen. (Tab from inside the chapters is the exception: it
    // goes on to the next book.)
    const shownBookIds = (
      lst === 0
        ? oldTestament
        : lst === 1
          ? newTestament
          : lst === 3
            ? apocrypha
            : [
                ...oldTestament,
                ...newTestament,
                ...(mobile && apocryphaAvailable.value ? apocrypha : []),
              ]
    )
      .filter(isBook)
      .map((book) => book.id);
    const tabStopBookId =
      [lastFocusedBook.value, bd?.id].find(
        (id) => id && shownBookIds.includes(id)
      ) ?? shownBookIds[0];

    // Renders a single book entry (or ghost) with optional column-major grid
    // placement. Chapters insert as a full-width grid row between visual rows.
    const renderBook = (
      book: BibleSelectorBookItem,
      index: number,
      chapterPos: number,
      separator: number,
      chapterColumnPosition: "start" | "middle" | "end",
      chapterHint?: number,
      itemStyle?: JSX.CSSProperties,
      narrowChapterStyle?: boolean,
      itemGridStyle?: JSX.CSSProperties,
      chapterGridStyle?: JSX.CSSProperties
    ) => {
      const isSelected = isBook(book) && index === lbc && bd?.id === book.id;
      return (
        <>
          {isBook(book) ? (
            <button
              type="button"
              class={`sidebar-itm flex-between-center ${isSelected ? "sidebar-selected-itm" : ""}`}
              aria-current={isSelected ? "true" : undefined}
              aria-expanded={isSelected}
              tabIndex={book.id === tabStopBookId ? 0 : -1}
              onFocus={() => {
                lastFocusedBook.value = book.id;
              }}
              onClick={(event: MouseEvent) => {
                bookTappedRef.current = true;
                const isOpening = !isSelected;
                // A click from Enter or Space has no pointer, so detail is 0.
                const fromKeyboard = event.detail === 0;
                keyboardOpenedBookId =
                  isOpening && fromKeyboard ? book.id : null;
                handleClick({ book });
                if (isOpening && !fromKeyboard) {
                  // After the chapter panel renders, move keyboard focus into it
                  // so arrow keys work immediately without an extra Tab press.
                  // setTimeout(0) lets Preact commit the signal-driven render first.
                  window.setTimeout(() => {
                    firstVisibleChapter(
                      document
                        .getElementById(`booktab-${book.id}`)
                        ?.closest<HTMLElement>(".books-item")
                    )?.focus({ preventScroll: true });
                  }, 0);
                }
              }}
              // find-the-verse-extension greys ruled-out books with #booktab-${id}.sidebar-itm. Renaming this id or class stops that grey with no type error.
              id={`booktab-${book.id}`}
              style={itemGridStyle}
            >
              <span
                style={{
                  display: "flex",
                  gap: "0.1875rem",
                  width: "100%",
                  justifyContent: "space-between",
                  ...itemStyle,
                }}
              >
                {book.commonName}
              </span>
              <span
                style={{
                  transition: "transform var(--sb-duration-slow)",
                  color: isSelected ? "var(--sb-primary-color)" : "",
                }}
                class={`material-symbols-outlined ${isSelected ? "upside-down" : ""}`}
                // eslint-disable-next-line seed-bible-i18n/i18n-untranslated-content
              >
                expand_more
              </span>
            </button>
          ) : (
            <div
              class="sidebar-ghost-itm"
              aria-hidden="true"
              style={itemGridStyle}
            />
          )}
          {chapterPos === index &&
            bd &&
            (chapterHint === undefined || cht === chapterHint) && (
              <div
                class="sidebar-chapters show-sidebar-chapter"
                onFocusCapture={(event: FocusEvent) => {
                  const target = event.target;
                  if (
                    !focusingOnOpen &&
                    target instanceof HTMLElement &&
                    target.matches("button.chapter-btn, button.psalms-btn") &&
                    focusIsFromKeyboard(target)
                  ) {
                    scrollIntoViewWithMargin(target);
                  }
                }}
                style={{
                  ...chapterGridStyle,
                  justifyContent: mobile
                    ? "flex-start"
                    : bd.numberOfChapters < 4 * separator
                      ? chapterColumnPosition === "end"
                        ? "flex-end"
                        : chapterColumnPosition === "middle"
                          ? "center"
                          : "flex-start"
                      : "space-between",
                }}
                onKeyDown={(event) => {
                  if (
                    !hasShortcutModifier(event) &&
                    (event.key === "ArrowUp" ||
                      event.key === "ArrowDown" ||
                      event.key === "ArrowLeft" ||
                      event.key === "ArrowRight" ||
                      event.key === "Home" ||
                      event.key === "End")
                  ) {
                    // Prevent bubbling to the book-grid handler above, which
                    // would snap focus back to the first book tile because a
                    // chapter button is not a .sidebar-itm.
                    event.stopPropagation();
                    event.preventDefault();
                    const panel = event.currentTarget as HTMLElement;
                    const items = Array.from(
                      panel.querySelectorAll<HTMLElement>(
                        "button.chapter-btn:not([disabled]), button.psalms-btn"
                      )
                    ).filter((item) => item.offsetParent !== null);
                    const active = document.activeElement as HTMLElement | null;
                    // A Psalms group button spans the whole row, so a sideways
                    // move would jump to whichever chapter sits on that side of
                    // its middle; Up and Down are how you leave it.
                    const sidewaysOnGroup =
                      (event.key === "ArrowLeft" ||
                        event.key === "ArrowRight") &&
                      active?.matches("button.psalms-btn");
                    // The nearest-item search would send Right from a last row
                    // that isn't full back up to a chapter in the row above;
                    // the ends always go on to the neighbouring book instead.
                    // Chapters run right to left in an RTL translation.
                    const rtl =
                      window.getComputedStyle(panel).direction === "rtl";
                    const nextKey = rtl ? "ArrowLeft" : "ArrowRight";
                    const previousKey = rtl ? "ArrowRight" : "ArrowLeft";
                    const pastEnd =
                      (event.key === nextKey &&
                        active === items[items.length - 1]) ||
                      (event.key === previousKey && active === items[0]);
                    const moved =
                      sidewaysOnGroup || pastEnd
                        ? false
                        : handleGridKeyNav(event, panel, {
                            itemSelector:
                              "button.chapter-btn:not([disabled]), button.psalms-btn",
                          });
                    if (!moved) {
                      // Nowhere further to go inside the chapters: Down from
                      // the last row, or Right from the last chapter, goes on
                      // to the next book; Up from the first row, or Left from
                      // the first chapter, goes back to this book.
                      const forward =
                        event.key === "ArrowDown" ||
                        (event.key === nextKey &&
                          active === items[items.length - 1]);
                      const backward =
                        event.key === "ArrowUp" ||
                        (event.key === previousKey && active === items[0]);
                      if (forward) {
                        focusWithMargin(bookTileFrom(panel, bd.id, 1));
                      } else if (backward) {
                        focusWithMargin(
                          document.getElementById(`booktab-${bd.id}`)
                        );
                      }
                    }
                  } else if (event.key === "Tab" && !event.defaultPrevented) {
                    // In a multi-column grid the chapters sit in the page after
                    // the last book of the row, so the browser's own Tab would
                    // skip ahead past the books in between. Go by book order.
                    const target = bookTileFrom(
                      event.currentTarget as HTMLElement,
                      bd.id,
                      event.shiftKey ? 0 : 1
                    );
                    if (target) {
                      event.preventDefault();
                      focusWithMargin(target);
                    } else if (!event.shiftKey) {
                      // Last book: chapters aren't Tab stops, so the panel's
                      // Tab trap can't tell we're at the end. Wrap ourselves.
                      event.preventDefault();
                      (event.currentTarget as HTMLElement)
                        .closest<HTMLElement>(".sb-selector-panel")
                        ?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
                        ?.focus();
                    }
                  } else if (event.key === "Escape") {
                    // Return focus to the book tile so the user can collapse
                    // it or move to another book with arrow keys.
                    event.stopPropagation();
                    event.preventDefault();
                    focusWithMargin(
                      document.getElementById(`booktab-${bd.id}`)
                    );
                  }
                }}
              >
                {narrowChapterStyle && ntColumns === 2 && (
                  <style>{`.show-sidebar-chapter{width: calc(100% - 5px);}`}</style>
                )}
                <SideBarChapters
                  app={app}
                  bibleSelectorState={bibleSelectorState}
                  bookTappedRef={bookTappedRef}
                />
              </div>
            )}
        </>
      );
    };

    const renderBooksGrid = (
      books: BibleSelectorBookItem[],
      columns: number,
      chapterHint?: number,
      itemStyle?: JSX.CSSProperties,
      narrowChapterStyle?: boolean
    ) => {
      const rows = getColumnRows(books.length, columns);
      const chaptersOpen =
        !!bd && lbc >= 0 && (chapterHint === undefined || cht === chapterHint);
      const openVisualRow = chaptersOpen && columns > 1 ? lbc % rows : null;
      const chapterPos =
        columns <= 1 ? lbc : calcColumnMajorChapterPos(lbc, rows, columns);
      const chapterGridStyle =
        openVisualRow !== null
          ? { gridColumn: "1 / -1", gridRow: openVisualRow + 2 }
          : undefined;
      const openVisualCol = columns > 1 ? Math.floor(lbc / rows) : 0;
      const chapterColumnPosition: "start" | "middle" | "end" =
        columns <= 1 || openVisualCol === 0
          ? "start"
          : openVisualCol === columns - 1
            ? "end"
            : "middle";

      return (
        <div
          class={`books-item ${getBooksGridClass(columns)}`}
          style={getBooksGridStyle(columns, rows, chaptersOpen && columns > 1)}
          onKeyDown={(event) => {
            if (
              !hasShortcutModifier(event) &&
              (event.key === "ArrowUp" ||
                event.key === "ArrowDown" ||
                event.key === "ArrowLeft" ||
                event.key === "ArrowRight" ||
                event.key === "Home" ||
                event.key === "End")
            ) {
              // Always consume arrow/home/end keys so they don't bubble to the
              // global TabsLayout handler (ArrowUp → open search, ArrowLeft/Right
              // → chapter navigation) while focus is inside the book grid.
              event.preventDefault();
              const grid = event.currentTarget as HTMLElement;
              if (event.key === "ArrowDown" && enterChaptersBelow(grid)) return;
              const moved = handleGridKeyNav(event, grid, {
                itemSelector: "button.sidebar-itm",
              });
              // At the edge of one testament, Left/Right carry on into the
              // next one (All Books shows them as separate grids side by side).
              // Stacked on a phone, Up/Down do too; side by side they would
              // jump across from the last Old Testament row.
              if (
                !moved &&
                (mobile ||
                  event.key === "ArrowLeft" ||
                  event.key === "ArrowRight")
              ) {
                const all = grid.closest<HTMLElement>(".books-container");
                if (all && all !== grid) {
                  handleGridKeyNav(event, all, {
                    itemSelector: "button.sidebar-itm",
                  });
                }
              }
            }
          }}
        >
          {books.map((book: BibleSelectorBookItem, index: number) =>
            renderBook(
              book,
              index,
              chapterPos,
              columns,
              chapterColumnPosition,
              chapterHint,
              itemStyle,
              narrowChapterStyle,
              getItemGridStyle(index, rows, columns, openVisualRow),
              chapterGridStyle
            )
          )}
        </div>
      );
    };

    if (lst === 2) {
      const OTBooks = ghostArray(oldTestament, otColumns);
      const NTBooks = ghostArray(newTestament, ntColumns);
      const APBooks = ghostArray(apocrypha, ntColumns);
      // Hint 2 is reserved for the Apocrypha.
      // On desktop, an expanded Apocrypha book simply shows no open chapters under All Books.
      return (
        <div
          class="books-container flex-gap-md"
          dir={
            bibleSelectorState.selectedTranslation.value?.textDirection ?? "ltr"
          }
        >
          <div
            class="testament-container flex-col-gap-sm"
            style={{ width: `${otWidthPercent}%` }}
          >
            <span class="testament-title">
              {t("old-testament", { defaultValue: "Old Testament" })}
            </span>
            {renderBooksGrid(OTBooks, otColumns, 0, {
              textTransform: "capitalize",
            })}
          </div>
          <div className="separator" />
          <div
            class="testament-container flex-col-gap-sm"
            style={{ width: `${ntWidthPercent}%` }}
          >
            <span class="testament-title">
              {t("new-testament", { defaultValue: "New Testament" })}
            </span>
            {renderBooksGrid(NTBooks, ntColumns, 1, undefined, true)}
          </div>
          {mobile && apocryphaAvailable.value && (
            <>
              <div className="separator" style={{ display: "flex" }} />
              <div
                class="testament-container flex-col-gap-sm"
                style={{
                  width: "100%",
                  color: "var(--sb-font-color)",
                  opacity: "0.7",
                }}
              >
                <span class="testament-title">
                  {t("apocrypha", { defaultValue: "Apocrypha" })}
                  <ApocryphaInfoButton onOpen={openApocryphaInfo} />
                </span>
                {renderBooksGrid(APBooks, ntColumns, 2, undefined, true)}
              </div>
            </>
          )}
        </div>
      );
    }

    // Single-testament views (OT=0, NT=1, Apocrypha=3) — use full column budget
    const singleTestamentConfig: Record<
      number,
      {
        books: ReturnType<typeof ghostArray>;
        title: string;
        alwaysShowTitle: boolean;
      }
    > = {
      0: {
        books: ghostArray(oldTestament, singleColumns),
        title: t("old-testament", { defaultValue: "Old Testament" }),
        alwaysShowTitle: false,
      },
      1: {
        books: ghostArray(newTestament, singleColumns),
        title: t("new-testament", { defaultValue: "New Testament" }),
        alwaysShowTitle: false,
      },
      3: {
        books: ghostArray(apocrypha, singleColumns),
        title: t("apocrypha", { defaultValue: "Apocrypha" }),
        alwaysShowTitle: true,
      },
    };

    const config = singleTestamentConfig[lst];
    if (!config) return null;

    return (
      <div
        class="books-container flex-gap-md"
        dir={
          bibleSelectorState.selectedTranslation.value?.textDirection ?? "ltr"
        }
      >
        <div
          class="testament-container flex-col-gap-sm"
          style={{ width: "100%" }}
        >
          {(config.alwaysShowTitle || !mobile) && (
            <span class="testament-title testament-title--with-action">
              {config.title}

              {lst === 3 && <ApocryphaInfoButton onOpen={openApocryphaInfo} />}
            </span>
          )}
          {renderBooksGrid(config.books, singleColumns)}
        </div>
      </div>
    );
  });

  return <>{RenderBooksByTestament}</>;
};

const SideBarChapters = (props: {
  app: AppState;
  bibleSelectorState: BibleSelectorState;
  /** Whether a book has been tapped since the picker opened. */
  bookTappedRef: { readonly current: boolean };
}) => {
  const { app, bibleSelectorState, bookTappedRef } = props;

  const { t } = useI18n();

  const { isMobile } = app;
  const {
    bookData,
    highLightedButtonsID,
    currentPsalms,
    selectChapter,
    isOpen,
    currentChapterNumber,
    currentBookId,
  } = bibleSelectorState;

  const psalmsPartName = (props: {
    chapterNumber: number;
  }): BibleSelectorPsalmsGroups => {
    const { chapterNumber } = props;
    if (chapterNumber <= 41) {
      return "1-psalms";
    } else if (chapterNumber <= 72) {
      return "2-psalms";
    } else if (chapterNumber <= 89) {
      return "3-psalms";
    } else if (chapterNumber <= 106) {
      return "4-psalms";
    } else {
      return "5-psalms";
    }
  };

  const openBookId = bookData.value?.id ?? null;
  const activeChapter =
    openBookId && openBookId === currentBookId.value
      ? currentChapterNumber.value
      : null;
  // Center the current chapter only on the closed→open transition. Expanding
  // another book while the selector stays open should keep develop's gentler
  // "scroll into view if needed" behavior. The pending flag survives effect
  // cleanups (e.g. openBookId updating right after open) until the open
  // center scroll actually runs.
  const wasSelectorOpenRef = useRef(false);
  const centerOnOpenPendingRef = useRef(false);

  useEffect(() => {
    if (isOpen.value && !wasSelectorOpenRef.current) {
      centerOnOpenPendingRef.current = true;
    } else if (!isOpen.value) {
      centerOnOpenPendingRef.current = false;
    }
    wasSelectorOpenRef.current = isOpen.value;

    if (!openBookId || !isOpen.value) return;

    // Ensure the Psalm book-group containing the current chapter is expanded
    // so the chapter button is visible for highlight + scroll-into-view.
    // This must stay in the same effect as the scroll/focus logic below
    // (rather than a separate effect keyed off `currentPsalms.value`) —
    // `currentPsalms` is also written when the user manually opens/closes a
    // Psalms section, and re-running the scroll/focus effect off that same
    // signal would snap the view back to the current chapter every time,
    // undoing the user's manual browsing.
    if (openBookId === "PSA" && activeChapter != null) {
      const partName = psalmsPartName({ chapterNumber: activeChapter });
      if (!currentPsalms.value.includes(partName)) {
        currentPsalms.value = [...currentPsalms.value, partName];
      }
    }

    const shouldCenter = centerOnOpenPendingRef.current;
    // Consume immediately rather than inside the timeout below: if a second
    // effect run (e.g. expanding another book) lands before the timeout
    // fires, cleanup clears the timeout without ever running its callback,
    // so a deferred reset would leak `shouldCenter: true` into that next,
    // non-opening pass.
    centerOnOpenPendingRef.current = false;

    const timeout = window.setTimeout(() => {
      const bookTab = document.getElementById(`booktab-${openBookId}`);
      const booksItem = bookTab?.closest(".books-item");
      if (!bookTab || !booksItem) return;

      const active = document.activeElement as HTMLElement | null;

      const chapterPanel = booksItem.querySelector(".show-sidebar-chapter");
      const currentChapterButton =
        activeChapter != null
          ? booksItem.querySelector<HTMLElement>(
              `.show-sidebar-chapter #chapter-btn-${activeChapter}`
            )
          : null;
      // Psalms hide chapters outside the expanded group (`display: none`);
      // those have a zero-size rect and must not be used as the scroll target.
      const visibleChapterButton =
        currentChapterButton &&
        currentChapterButton.style.display !== "none" &&
        currentChapterButton.offsetParent !== null
          ? currentChapterButton
          : null;
      // Focus that stays on the book's tile (opened with Enter) is what the
      // view must keep in sight, not the possibly far-off current chapter.
      const keptOnBookTile =
        keyboardOpenedBookId === openBookId && active === bookTab;
      keyboardOpenedBookId = null;
      const target = keptOnBookTile
        ? bookTab
        : (visibleChapterButton ??
          (chapterPanel as HTMLElement | null) ??
          bookTab);

      // Focus management:
      // - Search bar focused → don't steal focus (user is typing to filter books).
      // - Focus is on or inside the books grid (keyboard Enter on book tile, or
      //   mouse click on the tile) → move focus into the chapter panel so arrow
      //   keys work immediately without an extra Tab.
      // - Focus is elsewhere → put it on the book tab (original behavior, e.g.
      //   programmatic open on first selector load).
      const focusIsInsideGrid =
        active &&
        booksItem.closest(".books-item") !== null &&
        (booksItem.contains(active) || active.id === `booktab-${openBookId}`);
      if (active?.closest(".sb-search-bar, .modal-overlay, .sb-tour-popover")) {
        // Focus is in the search field, or in a window on top of the picker
        // (the translation list, a tutorial tip): leave it there.
      } else if (keptOnBookTile) {
        // Opened with Enter/Space: leave focus on the book tile.
      } else if (focusIsInsideGrid || active === bookTab) {
        // Move focus into the chapter grid: current chapter, or first visible one.
        focusOnOpen(
          visibleChapterButton ??
            firstVisibleChapter(booksItem as HTMLElement) ??
            bookTab
        );
      } else {
        // Opened (by keyboard or otherwise) with focus on the panel or an
        // opener: land on the current chapter of the open book, so Enter keeps
        // the place and arrows move from it. The book tile is the fallback.
        focusOnOpen(visibleChapterButton ?? bookTab);
      }

      // Scroll every overflow-y ancestor through the selector panel.
      // Desktop usually only needs `.books-item`. On mobile both
      // `.books-container` and `.sidebar-results` are `overflow: auto`, so
      // either (or both) may need to scroll.
      const scrollTargetInto = (scroller: HTMLElement) => {
        const scrollerRect = scroller.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        // On first open, center so neighboring chapters stay in view.
        // `scrollTo` clamps to the scroll range, so near the start/end the
        // chapter sits as close to center as possible without empty space.
        // While browsing expanded books, only nudge when clipped (develop).
        // Tall targets only chase the top — centering a full chapter grid
        // would scroll past the book title above it.
        const targetFits = targetRect.height <= scrollerRect.height;
        // Reopening on a chapter that is still showing leaves the view as it
        // is; only a chapter scrolled away (or never reached) is brought back.
        const alreadyInView =
          targetRect.top >= scrollerRect.top &&
          targetRect.bottom <= scrollerRect.bottom;
        let delta = 0;
        if (shouldCenter && targetFits && !alreadyInView) {
          const targetCenter = targetRect.top + targetRect.height / 2;
          const scrollerCenter = scrollerRect.top + scrollerRect.height / 2;
          delta = targetCenter - scrollerCenter;
        } else if (targetRect.top < scrollerRect.top) {
          delta = -(scrollerRect.top - targetRect.top + 8);
        } else if (targetFits && targetRect.bottom > scrollerRect.bottom) {
          delta = targetRect.bottom - scrollerRect.bottom + 8;
        }
        if (Math.abs(delta) > 1) {
          // "instant" overrides `.sidebar-results { scroll-behavior: smooth }`
          // so opening the picker never shows a scroll. Tapping a book keeps
          // the smooth scroll ("auto" follows the CSS), so the tapped book is
          // easy to follow as it moves.
          scroller.scrollTo({
            top: scroller.scrollTop + delta,
            behavior: bookTappedRef.current ? "auto" : "instant",
          });
        }
      };

      let node: HTMLElement | null = target.parentElement;
      while (node) {
        const { overflowY } = window.getComputedStyle(node);
        if (
          (overflowY === "auto" ||
            overflowY === "scroll" ||
            overflowY === "overlay") &&
          node.scrollHeight > node.clientHeight + 1
        ) {
          scrollTargetInto(node);
        }
        if (node.classList.contains("sb-selector-panel")) break;
        node = node.parentElement;
      }
    }, 50);

    return () => window.clearTimeout(timeout);
    // Deliberately excludes `currentPsalms.value` — see comment above.
  }, [openBookId, activeChapter, isOpen.value]);

  const renderChapters = computed(() => {
    const bd = bookData.value;
    if (!bd) return [];
    const hlb = highLightedButtonsID.value;
    const cp = currentPsalms.value;
    const renderJSX = [];

    const togglePsalmPart = (partName: BibleSelectorPsalmsGroups) => {
      currentPsalms.value = cp.includes(partName)
        ? cp.filter((psalm) => psalm !== partName)
        : [...cp, partName];
    };

    const renderPsalmPartToggle = (partName: BibleSelectorPsalmsGroups) => (
      <button
        style={{ width: "100%" }}
        tabIndex={-1}
        onClick={() => togglePsalmPart(partName)}
        class={`psalms-btn flex-start-start ${cp.includes(partName) ? "sidebar-selected-itm" : ""}`}
      >
        <span style={{ width: "100%" }} class="">
          {t(partName, { defaultValue: `${partName.slice(0, 1)} Psalms` })}
        </span>
      </button>
    );

    const renderChapterButton = (props: {
      chapterNumber: number;
      isVisible?: boolean;
      isLast?: boolean;
    }) => {
      const { chapterNumber, isVisible, isLast } = props;
      const isCurrentChapter = Boolean(hlb[chapterNumber]);
      const { cancel, ...chapterPressHandler } = useLongPress(() => {
        if (!isMobile.value) return;
        bibleSelectorState.forceNewTab.value = true;
        selectChapter(bd.id, chapterNumber);
        app.closeFullscreenPanes();
        bibleSelectorState.forceNewTab.value = false;
        bibleSelectorState.isOpen.value = false;
      }, 1000);
      return (
        <button
          // find-the-verse-extension greys ruled-out chapters with #chapter-btn-${n}.chapter-btn.
          id={`chapter-btn-${chapterNumber}`}
          tabIndex={-1}
          style={
            isVisible === undefined
              ? undefined
              : { display: isVisible ? "flex" : "none" }
          }
          class={`chapter-btn flex-center ${isLast ? "lastOne" : ""} ${
            isCurrentChapter ? "chapter-btn-current" : ""
          }`}
          aria-current={isCurrentChapter ? "true" : undefined}
          onClick={() => {
            cancel();
            selectChapter(bd.id, chapterNumber);
            app.closeFullscreenPanes();
            isOpen.value = false;
          }}
          {...chapterPressHandler}
        >
          <span
            className={`sidebar-chapter-itm ${isCurrentChapter ? "highlight" : "un-highlight"}`}
          >
            {chapterNumber}
          </span>
        </button>
      );
    };

    const psalmPartByStartIndex: Record<number, BibleSelectorPsalmsGroups> = {
      1: "1-psalms",
      42: "2-psalms",
      73: "3-psalms",
      90: "4-psalms",
      107: "5-psalms",
    };

    if (bd.id === "PSA") {
      for (let i = 1; i <= bd.numberOfChapters; i++) {
        const partToggle = psalmPartByStartIndex[i];
        if (partToggle) {
          renderJSX.push(renderPsalmPartToggle(partToggle));
        }

        const partName = psalmsPartName({ chapterNumber: i });
        renderJSX.push(
          renderChapterButton({
            chapterNumber: i,
            isVisible: cp.includes(partName),
            isLast: i === bd.numberOfChapters,
          })
        );
      }
    } else {
      for (let i = 1; i <= bd.numberOfChapters; i++) {
        renderJSX.push(
          renderChapterButton({
            chapterNumber: i,
            isLast: i === bd.numberOfChapters,
          })
        );
      }
    }
    return renderJSX;
  });
  return (
    <>
      {renderChapters.value.map((jsx) => {
        return jsx;
      })}
    </>
  );
};

/**
 * The per-translation offline download controls shown in the translation list.
 *
 * Renders at most two buttons:
 *
 * - an **update** button, only while the API reports a newer version than the
 *   copy on this device; and
 * - a **download / remove** button, which downloads the translation, shows live
 *   progress (tap to cancel) while it downloads, and offers to remove it once
 *   it's stored.
 *
 * Renders nothing at all when the device can't store downloads (server-side
 * rendering, or a browser with IndexedDB blocked).
 */
const OfflineTranslationControls = (props: {
  translation: Translation;
  offline: OfflineTranslationsManager;
  bibleSelectorState: BibleSelectorState;
  app: AppState;
  /** Active selector-group tour step id, or null when no step is active. */
  tourStepId?: string | null;
}) => {
  const { translation, offline, bibleSelectorState, app, tourStepId } = props;
  const { pendingOfflineDelete } = bibleSelectorState;
  const { t } = useI18n();

  // The offline tip highlights one button, not every row's: the translation the
  // reader is actually in, which is the row the user came here already using.
  const isTourTarget =
    tourStepId === "offline-download" &&
    bibleSelectorState.selectedTranslation.value?.id === translation.id;

  const buttonRef = useRef<HTMLButtonElement | null>(null);

  // Publish where the button is so the tour card can sit against it. The list
  // scrolls and the selector opens with an animation, so this keeps measuring
  // for as long as the tip is up rather than trusting one reading.
  useEffect(() => {
    if (!isTourTarget) {
      return;
    }
    const measure = () => {
      const box = buttonRef.current?.getBoundingClientRect();
      if (!box || (!box.width && !box.height)) {
        return;
      }
      // Only publish real movement. Writing an equal-but-new object every tick
      // would re-render the whole translation list four times a second.
      const previous = tourAnchorRect.value;
      if (
        previous &&
        Math.abs(previous.top - box.top) < 0.5 &&
        Math.abs(previous.left - box.left) < 0.5 &&
        Math.abs(previous.width - box.width) < 0.5 &&
        Math.abs(previous.height - box.height) < 0.5
      ) {
        return;
      }
      tourAnchorRect.value = {
        top: box.top,
        left: box.left,
        width: box.width,
        height: box.height,
      };
    };

    measure();
    const interval = window.setInterval(measure, 150);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      tourAnchorRect.value = null;
    };
  }, [isTourTarget]);

  if (!offline.supported) {
    return null;
  }

  const highlightStyle = isTourTarget ? GLOW_STYLE : undefined;

  const progress = offline.downloads.value.get(translation.id) ?? null;
  const summary = offline.downloaded.value.get(translation.id) ?? null;
  const error = offline.errors.value.get(translation.id) ?? null;

  const startDownload = async () => {
    await downloadTranslationWithToast(offline, translation, app.toast, t);
  };

  if (progress) {
    // The download phase usually has no percentage to show: the API doesn't send
    // `Access-Control-Expose-Headers: Content-Length`, so a cross-origin page
    // can't read the total size. Rather than fake a percentage, that case spins
    // an indeterminate ring and reports the bytes received so far in the
    // tooltip. The saving phase always knows its total (a chapter count), so it
    // fills the ring properly.
    const percent =
      progress.ratio === null ? null : Math.round(progress.ratio * 100);
    const label =
      progress.phase === "saving"
        ? t("saving-translation-to-device", {
            percent: percent ?? 0,
            defaultValue: "Saving to this device… {{percent}}% — tap to cancel",
          })
        : percent === null
          ? t("cancel-translation-download-unknown-size", {
              size: formatBytes(progress.receivedBytes),
              defaultValue: "Downloading {{size}} so far — tap to cancel",
            })
          : t("cancel-translation-download", {
              percent,
              defaultValue: "Downloading {{percent}}% — tap to cancel",
            });

    // Same shape as the idle return below (an update slot, then the main
    // button), so the main button is the same element through download, saving
    // and done. A different tree would replace it, and focus on it with it.
    return (
      <>
        {null}
        <TooltipTrigger>
          <button
            type="button"
            class="sb-offline-btn downloading flex-center"
            aria-label={label}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              offline.cancelDownload(translation.id);
            }}
          >
            <span
              class={`sb-offline-progress${percent === null ? " indeterminate" : ""}`}
              style={{ "--sb-offline-progress": `${percent ?? 0}%` }}
            >
              {percent !== null && (
                <span class="sb-offline-progress-label">{percent}</span>
              )}
            </span>
          </button>
        </TooltipTrigger>
      </>
    );
  }

  const downloadTitle = error
    ? t("retry-translation-download", {
        error,
        defaultValue: "Download failed ({{error}}) — tap to retry",
      })
    : t("download-translation-offline", {
        defaultValue: "Download for offline use",
      });

  const updateLabel = t("update-offline-translation", {
    defaultValue: "A newer version is available — tap to update",
  });
  const downloadedLabel = summary
    ? t("translation-available-offline", {
        size: formatBytes(summary.sizeBytes),
        defaultValue: "Available offline ({{size}}) — tap to remove",
      })
    : "";

  // Every button carries its label as both `title` and `aria-label`: `title`
  // alone gives a mouse tooltip but isn't reliably announced by screen readers,
  // and these buttons have no visible text of their own. The icon glyphs are
  // hidden from assistive tech so they can't be read out as stray words.
  return (
    <>
      {summary?.updateAvailable && (
        <TooltipTrigger>
          <button
            type="button"
            class="sb-offline-btn update flex-center"
            aria-label={updateLabel}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              void startDownload();
            }}
          >
            <span class="material-symbols-outlined" aria-hidden="true">
              sync
            </span>
          </button>
        </TooltipTrigger>
      )}
      {summary ? (
        <TooltipTrigger>
          <button
            type="button"
            ref={buttonRef}
            class="sb-offline-btn downloaded flex-center"
            style={highlightStyle}
            aria-label={downloadedLabel}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              pendingOfflineDelete.value = translation;
            }}
          >
            <span class="material-symbols-outlined" aria-hidden="true">
              offline_pin
            </span>
          </button>
        </TooltipTrigger>
      ) : (
        <TooltipTrigger>
          <button
            type="button"
            ref={buttonRef}
            class={`sb-offline-btn flex-center${error ? " has-error" : ""}`}
            style={highlightStyle}
            aria-label={downloadTitle}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              void startDownload();
            }}
          >
            <span class="material-symbols-outlined" aria-hidden="true">
              download
            </span>
          </button>
        </TooltipTrigger>
      )}
    </>
  );
};

/**
 * Confirmation shown before removing a downloaded translation from the device.
 *
 * Rendered as a sibling of the translation modal (like the info and filter
 * popovers) so it layers above the list without being clipped by it.
 */
const ConfirmOfflineDelete = (props: {
  bibleSelectorState: BibleSelectorState;
  offline: OfflineTranslationsManager;
  app: AppState;
  translation: Translation;
}) => {
  const { bibleSelectorState, offline, app, translation } = props;
  const { pendingOfflineDelete } = bibleSelectorState;
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const initialFocusRef = useRef<HTMLElement | null>(null);

  const close = () => {
    pendingOfflineDelete.value = null;
  };

  // Focus lands on Cancel, the safe choice, so Enter can't remove by accident.
  useLayoutEffect(() => {
    initialFocusRef.current =
      dialogRef.current?.querySelector<HTMLElement>("button") ?? null;
  }, []);
  // Tab stays on its two buttons, Escape closes it alone, and focus goes back
  // to the button that opened it.
  useModalLayer(dialogRef, { initialFocusRef, onEscape: close });

  const confirm = async () => {
    close();
    try {
      await offline.deleteTranslation(translation.id);
      app.toast(
        t("translation-removed-from-device", {
          name: translation.shortName,
          defaultValue: "{{name}} was removed from this device",
        })
      );
    } catch {
      app.toast(
        t("remove-offline-translation-failed", {
          defaultValue: "Couldn't remove the download.",
        })
      );
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="alertdialog"
      aria-labelledby="sb-offline-delete-title"
      aria-describedby="sb-offline-delete-message"
      className="modal translationDeleteModal"
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
      }}
    >
      <p id="sb-offline-delete-title" className="sb-offline-delete-title">
        {t("remove-offline-translation-title", {
          defaultValue: "Remove download?",
        })}
      </p>
      <p id="sb-offline-delete-message" className="sb-offline-delete-message">
        {t("remove-offline-translation-message", {
          name: `${translation.name} (${translation.shortName})`,
          defaultValue:
            'Remove "{{name}}" from this device? You\'ll need a connection to read it again.',
        })}
      </p>
      <div className="sb-offline-delete-actions">
        <Button
          variant="secondary"
          className="sb-offline-delete-cancel"
          onClick={close}
        >
          {t("cancel")}
        </Button>
        <Button
          variant="primary"
          tone="danger"
          className="sb-offline-delete-confirm"
          onClick={() => void confirm()}
        >
          {t("remove", { defaultValue: "Remove" })}
        </Button>
      </div>
    </div>
  );
};

const TranslationModal = (props: {
  app: AppState;
  bibleSelectorState: BibleSelectorState;
  bibleDataManager: BibleDataManager;
  /** Active selector-group tour step id, or null when no step is active. */
  tourStepId?: string | null;
  tutorial?: TutorialManager;
  /** Called when Escape is pressed to return focus to the chip that opened this. */
  onEscape?: () => void;
}) => {
  const { app, bibleSelectorState, bibleDataManager, tourStepId, tutorial } =
    props;
  const { isMobile } = app;
  const {
    languageQuery,
    selectingTranslation,
    downloadedOnly,
    showCustomTranslation,
    allowedTranslationLimit,
    showAllLanguages,
    listViewMode,
    showTranslationSettings,
    showTranslationInfo,
    pendingOfflineDelete,
    filteredApiTranslations,
    matchingTranslationGroupCount,
    selectedTranslation,
    pickTranslation,
    setOpen,
  } = bibleSelectorState;

  const { t } = useI18n();
  const layerRef = useRef<HTMLDivElement | null>(null);
  const filtersButtonRef = useRef<HTMLButtonElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const initialFocusRef = useRef<HTMLElement | null>(null);

  // Chosen before useModalLayer moves focus. Opened from the keyboard, focus
  // goes straight into the search field; opened by a tap, it goes to the
  // window itself so a tablet's on-screen keyboard stays down.
  useLayoutEffect(() => {
    let byKeyboard = true;
    try {
      const opener = document.activeElement;
      byKeyboard =
        opener instanceof HTMLElement && opener.matches(":focus-visible");
    } catch {
      // :focus-visible unsupported: treat it as a keyboard open.
    }
    initialFocusRef.current =
      (byKeyboard
        ? modalRef.current?.querySelector<HTMLElement>("input")
        : null) ?? modalRef.current;
  }, []);

  // While the list is open Tab stays inside it, not on the search bar or book
  // grid behind it, and Escape closes just the list.
  // Not during a tour step: the tip is the layer the keyboard belongs to then.
  useModalLayer(layerRef, {
    enabled: !tourStepId,
    initialFocusRef,
    onEscape: () => {
      // The information box is the topmost layer: Escape closes only it.
      if (showTranslationInfo.value) {
        showTranslationInfo.value = null;
        return;
      }
      selectingTranslation.value = false;
      showTranslationSettings.value = false;
      showTranslationInfo.value = null;
      props.onEscape?.();
    },
  });

  // However the list closes (Escape, X, picking a translation), focus ends on
  // the chip. A passive-effect cleanup runs after useModalLayer's own hand-back,
  // which would otherwise win and send focus to wherever it was at open.
  const onClosedRef = useRef(props.onEscape);
  onClosedRef.current = props.onEscape;
  const tourStepRef = useRef(tourStepId);
  tourStepRef.current = tourStepId;
  useEffect(
    () => () => {
      // Not when the whole picker is closing with it: focus is on its way
      // back to the button that opened the picker, and the chip is about to
      // be hidden.
      // Nor while a tip is showing: focus belongs to the tip's buttons.
      if (bibleSelectorState.isOpen.value && !tourStepRef.current) {
        onClosedRef.current?.();
      }
    },
    []
  );

  // The custom translations footer is drawn over the bottom of the list, and
  // grows when its form opens. Tell the list how much of it is covered so the
  // last rows can still scroll clear of it, and so a row focused with the
  // keyboard isn't left underneath.
  useLayoutEffect(() => {
    const modal = modalRef.current;
    const footer = modal?.querySelector<HTMLElement>(".footer");
    const list = modal?.querySelector<HTMLElement>(".sb-translation-list");
    if (!modal || !footer || !list || typeof ResizeObserver === "undefined") {
      return;
    }
    const measure = () => {
      const covered = Math.max(
        0,
        list.getBoundingClientRect().bottom - footer.getBoundingClientRect().top
      );
      modal.style.setProperty(
        "--sb-translation-footer-covered",
        `${Math.ceil(covered)}px`
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    observer.observe(list);
    return () => observer.disconnect();
  });

  const overlayDismiss = useOverlayDismiss(() => {
    selectingTranslation.value = false;
    showTranslationSettings.value = false;
    showTranslationInfo.value = null;
    pendingOfflineDelete.value = null;
  });

  // Opening the list is the moment a stale download matters, so this is where we
  // re-read the API's hashes. It's a no-op when nothing is downloaded or the
  // device is offline.
  useEffect(() => {
    void bibleDataManager.offline.checkForUpdates();

    // Opening the list is also the first time the download control is on
    // screen, so it's where we teach it. Skipped where downloads aren't
    // supported, since then there's no control to point at.
    if (bibleDataManager.offline.supported) {
      tutorial?.startContextual("offline-download");
    }
  }, []);

  // Judged against how many groups actually match the current search and view
  // mode, not the size of the whole catalog: in "complete" mode most of the
  // catalog's languages have no complete translation, so comparing against the
  // catalog total left a control on screen that could not reveal anything.
  const shouldShowLoadMoreButton = (
    allowedLimit: number,
    matchingCount: number
  ): boolean => allowedLimit < matchingCount;

  // The list itself is the shared `TranslationList`, so the reader and the
  // Compare pane group, search and render translations the same way. Only the
  // reader's own row actions (offline downloads, share) are passed in.
  const LanguageList = computed(() => (
    <TranslationList
      groups={filteredApiTranslations.value}
      query={languageQuery.value}
      viewMode={listViewMode.value}
      selectedTranslationIds={
        selectedTranslation.value ? [selectedTranslation.value.id] : []
      }
      expandedLanguage={
        selectedTranslation.value?.language?.toLowerCase() ?? null
      }
      onPick={(translation) => {
        pickTranslation(translation.id);
      }}
      onShowAllTranslations={() => {
        showAllLanguages.value = "all";
      }}
      canLoadMore={shouldShowLoadMoreButton(
        allowedTranslationLimit.value,
        matchingTranslationGroupCount.value
      )}
      totalGroupCount={matchingTranslationGroupCount.value}
      onLoadMore={() => {
        allowedTranslationLimit.value = allowedTranslationLimit.value + 50;
      }}
      onShowInfo={(translation, event) => {
        if (showTranslationInfo.value?.translation.id === translation.id) {
          showTranslationInfo.value = null;
          return;
        }
        showTranslationInfo.value = {
          translation,
          // A click made with Enter or Space has no mouse position (0, 0), so
          // anchor to the button instead.
          position:
            event.detail === 0
              ? (() => {
                  const rect = (
                    event.currentTarget as HTMLElement
                  ).getBoundingClientRect();
                  return { x: rect.left, y: rect.bottom };
                })()
              : { x: event.clientX, y: event.clientY },
        };
      }}
      onScroll={() => {
        showTranslationInfo.value = null;
        showTranslationSettings.value = false;
      }}
      renderActions={(translation) => (
        <TranslationRowActions
          app={app}
          translation={translation}
          bibleSelectorState={bibleSelectorState}
          bibleDataManager={bibleDataManager}
          tourStepId={tourStepId}
        />
      )}
    />
  ));

  return (
    // display: contents keeps the layout as it was while still giving the
    // layer one element that holds the list and its popups (view menu,
    // license info, delete confirmation), so Tab can reach them.
    <div ref={layerRef} style={{ display: "contents" }}>
      <div className="modal-overlay flex-center" {...overlayDismiss}>
        <div
          ref={modalRef}
          tabIndex={-1}
          className="modal"
          // A newly focused row scrolls into view even where the browser
          // would have left it under the header or footer.
          onKeyDown={(e: KeyboardEvent) => {
            // From the search field, Down goes to the first heading.
            if (
              e.key === "ArrowDown" &&
              !e.defaultPrevented &&
              (e.target as HTMLElement).closest(
                ".sb-selector-translation-search"
              )
            ) {
              const first = modalRef.current?.querySelector<HTMLElement>(
                ".sb-translation-list-language, .sb-translation-pick"
              );
              if (first) {
                e.preventDefault();
                first.focus();
              }
            }
          }}
          onFocusCapture={(e: FocusEvent) =>
            (e.target as HTMLElement).scrollIntoView?.({ block: "nearest" })
          }
          onClick={(e) => {
            e.stopPropagation();
            showTranslationSettings.value = false;
            showTranslationInfo.value = null;
            pendingOfflineDelete.value = null;
          }}
        >
          <div
            class="sidebar-book-selector flex-between-center-gap-md"
            style={{ padding: "0.9375rem 0.3125rem" }}
          >
            {isMobile.value && (
              <button
                type="button"
                class="close-icon material-symbols-outlined"
                aria-label={t("close", { defaultValue: "Close" })}
                onClick={() => {
                  selectingTranslation.value = false;
                  showTranslationSettings.value = false;
                  showTranslationInfo.value = null;
                  setOpen(false);
                }}
              >
                close
              </button>
            )}
            <SearchField
              id="translation-search-input"
              className="sb-selector-translation-search"
              value={languageQuery.value}
              onInput={(value) => {
                languageQuery.value = value;
              }}
              placeholder={t("search-translation", {
                defaultValue: "Search Translation",
              })}
            />
            <button
              ref={filtersButtonRef}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                showTranslationSettings.value = !showTranslationSettings.value;
                showTranslationInfo.value = null;
              }}
              className="filters-icon"
              aria-label={t("filters", { defaultValue: "Filters" })}
              aria-expanded={showTranslationSettings.value}
            >
              <FiltersIcon />
            </button>
            {!isMobile.value && (
              <button
                type="button"
                class="close-icon material-symbols-outlined"
                aria-label={t("close", { defaultValue: "Close" })}
                // Closes the list only, like Escape; the picker stays open.
                onClick={() => {
                  selectingTranslation.value = false;
                  showTranslationSettings.value = false;
                  showTranslationInfo.value = null;
                  props.onEscape?.();
                }}
              >
                close
              </button>
            )}
          </div>
          {/* Hidden until it has focus: the language list is long, so this is
              the one-press way to the custom translations at the bottom. */}
          <button
            type="button"
            className="sb-translation-skip"
            onClick={() => {
              showCustomTranslation.value = true;
              modalRef.current
                ?.querySelector<HTMLElement>(".custom-translation-header")
                ?.focus();
            }}
          >
            {t("skip-to-custom-translations", {
              defaultValue: "Skip to custom translations",
            })}
          </button>
          {downloadedOnly.value && (
            <div className="sb-translation-downloaded-filter">
              <span className="sb-translation-downloaded-filter-label">
                <span className="material-symbols-outlined" aria-hidden="true">
                  offline_pin
                </span>
                {t("translations-saved-on-device", {
                  defaultValue: "Saved on this device",
                })}
              </span>
              <button
                type="button"
                className="sb-translation-downloaded-filter-show-all"
                onClick={() => {
                  downloadedOnly.value = false;
                }}
              >
                {t("show-all-translations", {
                  defaultValue: "Show all translations",
                })}
              </button>
            </div>
          )}
          <TranslationListStatus bibleSelectorState={bibleSelectorState} />
          {LanguageList}
          <div className="footer">
            <button
              type="button"
              className="custom-translation-header flex-between"
              aria-expanded={showCustomTranslation.value}
              onClick={() => {
                showCustomTranslation.value = !showCustomTranslation.value;
              }}
            >
              <span>
                {t("custom-translations", {
                  defaultValue: "Custom Translations",
                })}
              </span>
              <span aria-hidden="true">
                {!showCustomTranslation.value ? (
                  <AddIcon height={20} width={20} />
                ) : (
                  <MinusIcon height={20} width={20} />
                )}
              </span>
            </button>
            {showCustomTranslation.value && (
              <CustomTranslation
                app={app}
                bibleSelectorState={bibleSelectorState}
              />
            )}
          </div>
        </div>
      </div>
      {showTranslationSettings.value && (
        <TranslationSettings
          bibleSelectorState={bibleSelectorState}
          returnFocusRef={filtersButtonRef}
        />
      )}
      {showTranslationInfo.value && (
        <TranslationInfo
          translation={showTranslationInfo.value.translation}
          position={showTranslationInfo.value.position}
          isMobile={isMobile.value}
        />
      )}
      {pendingOfflineDelete.value && (
        <ConfirmOfflineDelete
          bibleSelectorState={bibleSelectorState}
          offline={bibleDataManager.offline}
          app={app}
          translation={pendingOfflineDelete.value}
        />
      )}
    </div>
  );
};

/**
 * The reader-only controls at the end of a translation row in the shared
 * `TranslationList`: offline download management and a share link. Compare's
 * picker renders the same list without these.
 */
const TranslationRowActions = (props: {
  app: AppState;
  translation: Translation;
  bibleSelectorState: BibleSelectorState;
  bibleDataManager: BibleDataManager;
  /** Active selector-group tour step id, or null when no step is active. */
  tourStepId?: string | null;
}) => {
  const { app, translation, bibleSelectorState, bibleDataManager, tourStepId } =
    props;
  const { t } = useI18n();

  const shareTranslatation = async (props: { translation: Translation }) => {
    const { translation } = props;
    const current = new URL(location.href);
    const { basePath } = readInjectedConfig();
    const parsed = parseReadingPath(current.pathname, basePath);
    // The translation is a path segment now, so setting `?translation=` next
    // to a path that names a different one handed out a link that opened the
    // *current* translation — the path wins. It has to be written into the
    // path instead.
    //
    // This used to clear book/chapter so the link opened at the translation's
    // default position; the path form has nowhere to put "no position", so it
    // keeps whatever the reader is on. That is the more useful link anyway,
    // and a book the shared translation happens to lack lands on the reader's
    // not-found state, which offers its first book — where the old link went.
    const translationId = bibleDataManager.buildTranslationId(translation.id);
    const url = buildReadingUrl({
      currentUrl: current,
      basePath,
      translationId,
      bookId: (parsed?.bookId ?? DEFAULT_BOOK_ID) as BookId,
      chapter: parsed?.chapter ?? DEFAULT_CHAPTER_NUMBER,
      // Only used when the page has no language in its path to inherit — the
      // shared translation's own language beats defaulting to English.
      fallbackLanguage:
        uiLocaleForDefaultTranslation(translationId) ??
        bibleLanguageToUiLocale(translation.language) ??
        undefined,
    });
    navigator.clipboard.writeText(toShareableUrl(url).href);

    app.toast(
      t("copied-translation-share-link", {
        defaultValue: "Copied translation share link",
      })
    );
  };

  return (
    <>
      <OfflineTranslationControls
        translation={translation}
        offline={bibleDataManager.offline}
        bibleSelectorState={bibleSelectorState}
        app={app}
        tourStepId={tourStepId}
      />
      <button
        onClick={(e) => {
          e.stopPropagation();
          shareTranslatation({ translation });
        }}
        class="share-btn flex-center"
      >
        <ShareIcon height={18} width={22} />
      </button>
    </>
  );
};

const CustomTranslation = (props: {
  app: AppState;
  bibleSelectorState: BibleSelectorState;
}) => {
  const { bibleSelectorState } = props;
  const { inputValue, handleTranslationAddition, customTranslationStatus } =
    bibleSelectorState;
  const { t } = useI18n();
  const status = customTranslationStatus.value;
  const loading = status === "loading";
  return (
    <div class="custom-translation-container flex-col-gap-md">
      <div class="custom-tr-api flex-col-gap-md">
        <div class="custom-tr-in-con flex-start-center-gap-sm">
          <TextInput
            value={inputValue.value}
            onValueInput={(url) => {
              inputValue.value = url;
              if (customTranslationStatus.value !== "loading") {
                customTranslationStatus.value = "idle";
              }
            }}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Enter" && inputValue.value.trim() !== "") {
                event.preventDefault();
                void handleTranslationAddition();
              }
            }}
            class="custom-tr-in"
            aria-label={t("enter-url", { defaultValue: "Enter URL" })}
            placeholder={t("enter-url", { defaultValue: "Enter URL" })}
            aria-invalid={status === "none" || status === "failed"}
          />
          <button
            type="button"
            // With no address there is nothing to import: disabled, so it is
            // dimmed and Tab skips it instead of stopping on a dead button.
            // While it reads the address it is only aria-disabled: a disabled
            // button can't hold focus, so the keyboard would lose its place.
            // A second press is ignored by handleTranslationAddition.
            disabled={inputValue.value.trim() === ""}
            aria-disabled={loading}
            aria-busy={loading}
            onClick={() => void handleTranslationAddition()}
            class="import-btn flex-center"
          >
            {loading ? (
              <Spinner
                size="1rem"
                label={t("importing", { defaultValue: "Importing" })}
              />
            ) : (
              t("import", { defaultValue: "Import" })
            )}
          </button>
        </div>
        {(status === "none" || status === "failed") && (
          <p class="custom-tr-error" role="alert">
            {status === "none"
              ? t("custom-translation-none", {
                  defaultValue: "No translations were found at that address.",
                })
              : t("custom-translation-failed", {
                  defaultValue:
                    "Couldn't load translations from that address. Check it and try again.",
                })}
          </p>
        )}
      </div>
    </div>
  );
};

const TranslationSettings = (props: {
  bibleSelectorState: BibleSelectorState;
  /** The Filters button, where focus goes back to when this closes. */
  returnFocusRef: { current: HTMLElement | null };
}) => {
  const { bibleSelectorState, returnFocusRef } = props;
  const { showAllLanguages, showTranslationSettings } = bibleSelectorState;
  const menuRef = useRef<HTMLDivElement | null>(null);
  const initialFocusRef = useRef<HTMLElement | null>(null);

  // The current filter gets focus first, so Enter keeps it and arrows move away.
  useLayoutEffect(() => {
    initialFocusRef.current =
      menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ??
      menuRef.current?.querySelector<HTMLElement>("button") ??
      null;
  }, []);

  useModalLayer(menuRef, {
    initialFocusRef,
    onEscape: () => {
      showTranslationSettings.value = false;
      returnFocusRef.current?.focus();
    },
  });

  return (
    <div ref={menuRef} tabIndex={-1} className="modal translationSettingsModal">
      <TranslationViewModeMenu
        viewMode={showAllLanguages.value}
        onChange={(mode) => {
          showAllLanguages.value = mode;
          showTranslationSettings.value = false;
          returnFocusRef.current?.focus();
        }}
      />
    </div>
  );
};

const TranslationInfo = (props: {
  translation: Translation;
  position: { x: number; y: number };
  isMobile: boolean;
}) => {
  const { translation, position, isMobile } = props;
  const [textArray, setTextArray] = useState<string[]>([]);

  useEffect(() => {
    if (translation?.licenseNotice) {
      const regex = /(https?:\/\/[^\s]+|\n)/g;
      const urlRegex = /(https?:\/\/[^\s]+)/g;
      const parts = translation.licenseNotice.split(regex);
      const formattedParts: string[] = [];
      for (const part of parts) {
        if (part !== "\n" && part.trim() !== "") {
          if (urlRegex.test(part)) {
            formattedParts.push(
              `<a href="${part}" target="_blank" style="color: var(--sb-primary-color)">${part}</a>`
            );
          } else {
            formattedParts.push(part);
          }
        }
      }
      setTextArray(formattedParts);
    }
  }, [translation]);

  return (
    <div
      style={
        !isMobile
          ? {
              top: `calc(${position.y}px - 35px - 10dvh)`,
              left: `calc(${position.x}px - (50dvw - 565px))`,
            }
          : {
              top: `calc(${position.y}px)`,
              left: `calc(${position.x}px - 16.5625rem)`,
            }
      }
      className="modal translationInfoModal"
    >
      {textArray.map((part: string, index: number) => (
        <span
          style={{ display: "block" }}
          key={index}
          dangerouslySetInnerHTML={{ __html: part }}
        ></span>
      ))}
    </div>
  );
};

const ApocryphaInfoButton = (props: { onOpen: () => void }) => {
  const { t } = useI18n();

  return (
    <button
      class="material-symbols-outlined apocrypha-info-button"
      role="button"
      tabindex={0}
      aria-label={t("about-apocrypha", {
        defaultValue: "About the Apocrypha",
      })}
      onClick={() => {
        props.onOpen();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          props.onOpen();
        }
      }}
    >
      info
    </button>
  );
};

export function useLongPress(onLongPress: () => void, duration = 1500) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const start = useCallback(
    (e: MouseEvent | TouchEvent) => {
      timerRef.current = setTimeout(() => {
        e.preventDefault();
        onLongPress();
      }, duration);
    },
    [onLongPress, duration]
  );

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  return {
    onMouseDown: start,
    onMouseUp: cancel,
    onMouseLeave: cancel,
    onTouchStart: start,
    onTouchMove: cancel,
    onTouchEnd: cancel,
    onTouchCancel: cancel,
    cancel,
  };
}

export default SearchBar;
