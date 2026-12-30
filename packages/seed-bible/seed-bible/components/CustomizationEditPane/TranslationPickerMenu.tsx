import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import {
  groupTranslationsByLanguage,
  filterTranslationGroups,
  type TranslationViewMode,
} from "../../managers/translationGrouping";
import { UI_TO_BIBLE_LANGUAGE_CODES } from "../../managers/defaultTranslation";
import type { Translation } from "../../managers/FreeUseBibleAPI";
import { useI18n } from "../../i18n/I18nManager";
import { FiltersIcon, TickIcon } from "../icons";
import { SearchBar } from "../SearchBar/SearchBar";
import { closeContextMenus } from "../ContextMenu/ContextMenu";
import { TranslationList } from "../TranslationList/TranslationList";
import { TranslationViewModeMenu } from "../TranslationList/TranslationViewModeMenu";

/** How many more language groups each "load more" reveals. */
const TRANSLATION_PAGE_SIZE = 50;

/**
 * Popover body for picking one translation in the editor — the same
 * searchable, grouped-by-language `TranslationList` the reader's own
 * translation picker and the Compare pane use, so translations are searched
 * and grouped identically everywhere. Search/view-mode/page-size state is
 * local: the editor has no "current reader" preference to speak for.
 * Single-select — picking applies it immediately and closes the popover.
 */
export function TranslationPickerMenuContent(props: {
  translations: Translation[];
  selectedId: string | null;
  onPick: (translation: Translation | null) => void;
  /** A first row that picks no translation. Absent: there's no such row. */
  noneLabel?: ComponentChildren;
  /** Extra content shown on a translation's row, such as a note about it. */
  renderActions?: (translation: Translation) => ComponentChildren;
}) {
  const { translations, selectedId } = props;
  const { t, language: uiLanguage } = useI18n();
  const query = useSignal("");
  const viewMode = useSignal<TranslationViewMode>("complete");
  const limit = useSignal(TRANSLATION_PAGE_SIZE);
  const showFilters = useSignal(false);

  const selectedTranslation = selectedId
    ? (translations.find((tr) => tr.id === selectedId) ?? null)
    : null;

  // Memoized so a keystroke in search (or an unrelated re-render) doesn't
  // redo the grouping/filtering pass over the whole catalog every time.
  const allGroups = useMemo(
    () => groupTranslationsByLanguage(translations),
    [translations]
  );
  const { groups, totalMatching } = useMemo(() => {
    // The UI language's own translations are the ones most likely wanted,
    // so they sort to the top — unless a translation in a different
    // language is already selected, in which case that one leads (it always
    // outranks `priorityLanguages` inside `filterTranslationGroups`) with
    // the UI language's group right behind it. Passed straight into
    // `filterTranslationGroups` so the priority sort runs *before* the list
    // is cut down to `limit` — sorting an already-sliced page can't recover
    // a language that didn't make the cut in the first place.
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

  const pick = (translation: Translation | null) => {
    props.onPick(translation);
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
        selectedTranslationIds={selectedId ? [selectedId] : []}
        expandedLanguage={selectedTranslation?.language?.toLowerCase() ?? null}
        onPick={pick}
        renderActions={props.renderActions}
        onShowAllTranslations={() => {
          viewMode.value = "all";
        }}
        canLoadMore={limit.value < totalMatching}
        totalGroupCount={totalMatching}
        onLoadMore={() => {
          limit.value += TRANSLATION_PAGE_SIZE;
        }}
        leadingItem={
          props.noneLabel === undefined ? undefined : (
            <div className="translation-option-row">
              <button
                type="button"
                className="translation-option sb-translation-pick flex-between-center-gap-md"
                onClick={() => pick(null)}
              >
                <span className="translation-title inline-flex-start-center-gap-sm">
                  {selectedId ? (
                    <span className="emptyCircle" aria-hidden="true" />
                  ) : (
                    <TickIcon height={15} width={15} />
                  )}
                  <span className="translation-description">
                    {props.noneLabel}
                  </span>
                </span>
              </button>
            </div>
          )
        }
      />
    </div>
  );
}
