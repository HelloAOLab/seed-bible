import "./TranslationList.css";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { useSingleTabStop } from "./useSingleTabStop";
import { signal } from "@preact/signals";
import type { ComponentChild } from "preact";
import { useI18n } from "../../i18n/I18nContext";
import { TickIcon } from "../icons";
import { hasShortcutModifier } from "../../app/keyboardNav";
import type { Translation } from "../../managers/FreeUseBibleAPI";
import type {
  TranslationLanguageGroup,
  TranslationViewMode,
} from "../../managers/translationGrouping";
import { translationFullLabel } from "../../managers/translationGrouping";

export interface TranslationListProps {
  /** Language groups to show, already searched/filtered/limited. */
  groups: TranslationLanguageGroup[];
  /** Current search text. Drives whether groups start expanded. */
  query: string;
  /** Which slice of the catalog is being shown. */
  viewMode: TranslationViewMode;
  /** Ids rendered as chosen (ticked). One for the reader, many for Compare. */
  selectedTranslationIds: string[];
  /** Invoked when a translation row is activated. */
  onPick: (translation: Translation) => void;
  /**
   * Switches the view mode to "all". Shown as a button when a narrowed view
   * produced no results, so the reader can widen the search in place.
   */
  onShowAllTranslations: () => void;
  /** Reveals the next page of language groups. Omit to hide the control. */
  onLoadMore?: () => void;
  /** Whether more language groups exist beyond the current limit. */
  canLoadMore?: boolean;
  /**
   * How many language groups exist in total, shown alongside the load-more
   * control so the cap is visible rather than implied.
   */
  totalGroupCount?: number;
  /**
   * Language whose group starts expanded (typically the chosen translation's).
   * A group is also auto-expanded while searching, or when it is the only one.
   */
  expandedLanguage?: string | null;
  /** Extra controls rendered at the end of a translation row. */
  renderActions?: (translation: Translation) => ComponentChild;
  /** Shows the license/info affordance for translations that carry a notice. */
  onShowInfo?: (translation: Translation, event: MouseEvent) => void;
  /** Called when the list is scrolled — used to dismiss anchored popovers. */
  onScroll?: () => void;
  /**
   * An extra row rendered above every language group, inside the same
   * scrollable list — e.g. the customization picker's "Seed Bible's
   * default" option, which isn't a real `Translation` and so can't be a
   * language group entry itself. Shown regardless of search/view mode.
   */
  leadingItem?: ComponentChild;
}

/**
 * The translation picker's list: one collapsible section per language, with
 * that language's translations underneath.
 *
 * Shared by the reader's translation modal and the Compare pane so both search,
 * group, sort and render translations identically. Everything specific to a
 * surface stays outside: the reader supplies its offline/share row actions
 * through `renderActions` and keeps its own modal chrome, filter popover and
 * custom-translation form.
 */
export function TranslationList(props: TranslationListProps) {
  const {
    groups,
    query,
    viewMode,
    selectedTranslationIds,
    onPick,
    onShowAllTranslations,
    onLoadMore,
    canLoadMore = false,
    totalGroupCount,
    expandedLanguage = null,
    renderActions,
    onShowInfo,
    onScroll,
    leadingItem,
  } = props;
  const { t } = useI18n();

  const hasResults = groups.length > 0;
  const listRef = useRef<HTMLDivElement | null>(null);
  useSingleTabStop(listRef, hasResults);

  // A narrowed view with nothing in it offers to widen itself; "all" with
  // nothing in it has nowhere left to go.
  if (!hasResults) {
    if (viewMode === "complete" || viewMode === "popular") {
      return (
        <div className="sb-translation-list sb-translation-list-empty">
          {leadingItem}
          <span>
            {t("no-translation-results-found", {
              defaultValue:
                "No results found. Would you like to expand your search to include partial and incomplete translations as well?",
            })}
          </span>
          <button
            onClick={onShowAllTranslations}
            className="sb-translation-list-expand-button"
          >
            {t("show-all-translations", {
              defaultValue: "Show all translations",
            })}
          </button>
        </div>
      );
    }

    return (
      <div className="sb-translation-list sb-translation-list-empty">
        {leadingItem}
        <span>
          {t("no-results-found", { defaultValue: "No results found." })}
        </span>
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      className="sb-translation-list"
      onScroll={onScroll}
      onKeyDown={handleListArrowKeys}
    >
      {leadingItem}
      {groups.map((group) => (
        <TranslationLanguageSection
          key={group.language}
          group={group}
          query={query}
          viewMode={viewMode}
          groupCount={groups.length}
          selectedTranslationIds={selectedTranslationIds}
          expandedLanguage={expandedLanguage}
          onPick={onPick}
          renderActions={renderActions}
          onShowInfo={onShowInfo}
        />
      ))}
      {canLoadMore && onLoadMore && (
        // Spelled out rather than a bare chevron: the same glyph means
        // "expand this section" on every row above, so an unlabelled one here
        // reads as a stray control instead of "there are more languages".
        <button
          type="button"
          className="sb-translation-list-load-more"
          onClick={onLoadMore}
        >
          <span className="sb-translation-list-load-more-label">
            {t("show-more-languages", { defaultValue: "Show more languages" })}
          </span>
          {typeof totalGroupCount === "number" && (
            <span className="sb-translation-list-load-more-count">
              {t("showing-languages-count", {
                defaultValue: "Showing {{shown}} of {{total}}",
                shown: groups.length,
                total: totalGroupCount,
              })}
            </span>
          )}
          <span
            className="material-symbols-outlined sb-translation-list-chevron"
            aria-hidden="true"
          >
            expand_more
          </span>
        </button>
      )}
    </div>
  );
}

const LIST_STOP_SELECTOR =
  ".sb-translation-list-language, .sb-translation-pick, .sb-translation-list-load-more";

/**
 * Up/Down move between language headings and translations (Home/End jump to
 * the ends). From a row's share, download or info button they move to the
 * neighbouring row. Left/Right move along a row's own buttons (the name, info,
 * share, download); on a heading they open and close it, which the heading
 * handles itself.
 */
function handleListArrowKeys(event: KeyboardEvent) {
  const keys = [
    "ArrowUp",
    "ArrowDown",
    "Home",
    "End",
    "ArrowLeft",
    "ArrowRight",
  ];
  if (
    !keys.includes(event.key) ||
    event.defaultPrevented ||
    hasShortcutModifier(event)
  ) {
    return;
  }
  const list = event.currentTarget as HTMLElement;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !list.contains(active)) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const row = active.closest(".translation-option");
    if (!row) return;
    const controls = Array.from(
      row.querySelectorAll<HTMLElement>(
        ":is(button, a[href], [role='button']):not([disabled])"
      )
    ).filter((el) => el.offsetParent !== null);
    const index = controls.indexOf(active);
    if (index === -1) return;
    const rtl = getComputedStyle(list).direction === "rtl";
    const step = (event.key === "ArrowRight") !== rtl ? 1 : -1;
    event.preventDefault();
    controls[Math.min(Math.max(index + step, 0), controls.length - 1)]?.focus();
    return;
  }
  const stops = Array.from(
    list.querySelectorAll<HTMLElement>(LIST_STOP_SELECTOR)
  ).filter((el) => el.offsetParent !== null);
  if (stops.length === 0) return;
  const current =
    stops.find((el) => el === active) ??
    active
      .closest(".translation-option")
      ?.querySelector<HTMLElement>(".sb-translation-pick");
  const index = current ? stops.indexOf(current) : -1;
  let next = index;
  if (event.key === "ArrowDown") next = Math.min(index + 1, stops.length - 1);
  else if (event.key === "ArrowUp") next = Math.max(index - 1, 0);
  else if (event.key === "Home") next = 0;
  else next = stops.length - 1;
  event.preventDefault();
  stops[next]?.focus();
}

/** Books in the Protestant canon, the whole a translation is measured against. */
const CANON_BOOK_COUNT = 66;

/**
 * Ring showing how much of the canon a translation covers: the filled arc is
 * its share of the 66 books.
 *
 * It carries its own label, because a bare ring tells you nothing about what is
 * being measured — and told assistive tech nothing at all.
 */
function TranslationCompletion(props: {
  translation: Translation;
  /** Render the space but not the ring, keeping rows aligned across modes. */
  blank?: boolean;
}) {
  const { translation, blank = false } = props;
  const { t } = useI18n();

  if (blank) {
    return <span className="sb-translation-completion" aria-hidden="true" />;
  }

  const included = Math.min(translation.numberOfBooks, CANON_BOOK_COUNT);
  const percent = Math.ceil((included / CANON_BOOK_COUNT) * 100);
  const label = t("translation-book-coverage", {
    defaultValue: "{{included}} of {{total}} books",
    included,
    total: CANON_BOOK_COUNT,
  });

  return (
    <span
      className="sb-translation-completion sb-translation-completion--ring"
      // The percentage is the only thing that varies; the colours live in CSS
      // so they can follow the theme.
      style={{ "--sb-completion-percent": percent }}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}

function TranslationLanguageSection(props: {
  group: TranslationLanguageGroup;
  query: string;
  viewMode: TranslationViewMode;
  groupCount: number;
  selectedTranslationIds: string[];
  expandedLanguage: string | null;
  onPick: (translation: Translation) => void;
  renderActions?: (translation: Translation) => ComponentChild;
  onShowInfo?: (translation: Translation, event: MouseEvent) => void;
}) {
  const {
    group,
    query,
    viewMode,
    groupCount,
    selectedTranslationIds,
    expandedLanguage,
    onPick,
    renderActions,
    onShowInfo,
  } = props;
  const {
    language,
    languageName: nativeLanguageName,
    languageEnglishName,
    translations,
  } = group;
  const { t } = useI18n();

  const showRef = useRef<ReturnType<typeof signal<boolean>> | null>(null);
  if (!showRef.current) showRef.current = signal(false);
  const showSig = showRef.current;

  useEffect(() => {
    if (query.length > 0) {
      showSig.value = true;
    } else if (groupCount === 1) {
      showSig.value = true;
    } else if (expandedLanguage === language.toLowerCase()) {
      showSig.value = true;
    } else {
      showSig.value = false;
    }
  }, [query, groupCount, expandedLanguage, language]);

  const firstSelectedId = selectedTranslationIds[0];
  const sortedTranslations = useMemo(() => {
    if (!showSig.value) {
      return [];
    }
    return [...translations].sort((a, b) => {
      if (a.id === firstSelectedId) return -1;
      if (b.id === firstSelectedId) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [translations, firstSelectedId, showSig.value]);

  return (
    <>
      <div
        className="sb-translation-list-language"
        role="button"
        tabIndex={0}
        aria-expanded={showSig.value}
        onClick={() => {
          showSig.value = !showSig.value;
        }}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.target !== event.currentTarget) return;
          if (hasShortcutModifier(event)) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            showSig.value = !showSig.value;
          } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            // Always claimed, even with nothing to open or close: left to
            // bubble, the reader would turn it into a chapter change.
            event.preventDefault();
            showSig.value = event.key === "ArrowRight";
          }
        }}
        style={{
          backgroundColor: showSig.value ? "" : "var(--sb-background)",
          marginBottom: showSig.value ? "0px" : "0.625rem",
          gap: "0.5rem",
        }}
      >
        <span style={{ textTransform: "capitalize", flex: "1 1 auto" }}>
          {nativeLanguageName}
        </span>
        {language !== "eng" &&
          nativeLanguageName !== languageEnglishName &&
          languageEnglishName && (
            <span className="sb-language-english-name">
              ({languageEnglishName})
            </span>
          )}
        <span
          className={`material-symbols-outlined sb-translation-list-chevron ${
            showSig.value ? "sb-translation-list-chevron--open" : ""
          }`}
          // eslint-disable-next-line seed-bible-i18n/i18n-untranslated-content
        >
          expand_more
        </span>
      </div>
      {showSig.value && (
        <div style={{ margin: "0.3125rem 0.3125rem" }}>
          {sortedTranslations.map((value) => {
            const isSelected = selectedTranslationIds.includes(value.id);

            return (
              <div
                key={value.id}
                onClick={() => onPick(value)}
                style={{
                  background: isSelected
                    ? "color-mix(in srgb, var(--pageBookBackground) 50%, transparent)"
                    : "var(--sb-background)",
                }}
                className="translation-option"
              >
                <span className="translation-title">
                  {isSelected ? (
                    <TickIcon height={15} width={15} />
                  ) : (
                    // Only meaningful outside "complete" mode, where every
                    // translation is a full canon by definition — but the
                    // blank still renders, so rows stay aligned across modes.
                    <TranslationCompletion
                      translation={value}
                      blank={viewMode === "complete"}
                    />
                  )}
                  {/* A real button so the keyboard can pick the translation;
                      its click bubbles to the row's onClick above. */}
                  <button
                    type="button"
                    className="translation-description sb-translation-pick"
                    aria-pressed={isSelected}
                  >
                    {translationFullLabel(value)}
                  </button>
                  {value?.licenseNotice && onShowInfo && (
                    <button
                      type="button"
                      className="sb-translation-info-button"
                      onClick={(event: MouseEvent) => {
                        event.stopPropagation();
                        onShowInfo(value, event);
                      }}
                      title={t("information-about-this-translation", {
                        defaultValue: "Information about this translation",
                      })}
                      aria-label={t("information-about-this-translation", {
                        defaultValue: "Information about this translation",
                      })}
                    >
                      <span
                        style={{ fontSize: "1.125rem" }}
                        className="material-symbols-outlined"
                        aria-hidden="true"
                      >
                        info
                      </span>
                    </button>
                  )}
                </span>
                {renderActions && (
                  <span className="sb-translation-list-actions">
                    {renderActions(value)}
                  </span>
                )}
              </div>
            );
          })}
          <div
            className="sb-translation-list-separator"
            style={{ width: "100%" }}
          ></div>
        </div>
      )}
    </>
  );
}
