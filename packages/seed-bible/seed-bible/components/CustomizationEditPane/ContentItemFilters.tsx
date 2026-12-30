import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useId, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import { UNCATEGORIZED_ID } from "../../managers/CustomContentManager";
import type {
  ContentCategory,
  ContentItem,
} from "../../managers/customContent/schema";
import { Button } from "../Button/Button";
import { Checkbox } from "../Checkbox/Checkbox";
import { MaterialIcon } from "../icons";
import { Popover } from "../Popover/Popover";
import { SearchBar } from "../SearchBar/SearchBar";
import { TextField } from "../TextField/TextField";
import { contentFeatures } from "./contentFeatures";
import {
  countChipFilters,
  hasFilters,
  passageFilterSet,
  ITEM_SOURCES,
  ITEM_TYPES,
  itemSource,
  itemType,
  NO_FILTERS,
  type ItemFilters,
  type ItemFlag,
  type ItemSource,
  type ItemType,
  type PassageQuery,
} from "./itemFilterRules";

type TFunction = ReturnType<typeof useI18n>["t"];

function sourceLabel(t: TFunction, source: ItemSource): string {
  switch (source) {
    case "site":
      return t("custom-content-source-site", { defaultValue: "Website" });
    case "playlist":
      return t("custom-content-source-playlist", {
        defaultValue: "YouTube playlist",
      });
    case "feed":
      return t("custom-content-source-feed", { defaultValue: "RSS feed" });
    case "links":
      return t("custom-content-source-links", {
        defaultValue: "Imported links",
      });
    case "manual":
      return t("custom-content-source-manual", {
        defaultValue: "Added by hand",
      });
  }
}

function typeLabel(t: TFunction, type: ItemType): string {
  switch (type) {
    case "article":
      return t("custom-content-type-article", { defaultValue: "Article" });
    case "video":
      return t("custom-content-type-video", { defaultValue: "Video" });
    case "audio":
      return t("custom-content-type-audio", { defaultValue: "Audio" });
    case "note":
      return t("custom-content-note-kind", { defaultValue: "Note" });
  }
}

function flagLabel(t: TFunction, flag: ItemFlag): string {
  switch (flag) {
    case "no_image":
      return t("custom-content-flag-no-image", { defaultValue: "No image" });
    case "ai_failed":
      return t("custom-content-flag-ai-failed", {
        defaultValue: "The AI couldn't suggest anything",
      });
    case "suggested_category":
      return t("custom-content-flag-suggested-category", {
        defaultValue: "Has a suggested new category",
      });
  }
}

/** A copy of `set` with `value` in it or out of it. */
function toggled<T>(set: ReadonlySet<T>, value: T, on: boolean): Set<T> {
  const next = new Set(set);
  if (on) {
    next.add(value);
  } else {
    next.delete(value);
  }
  return next;
}

/**
 * The search box and filter chips above the content table. Each chip opens
 * a panel of choices; a chip that's set shows what it's set to and an ×
 * that turns it off.
 */
export function ContentItemFilters(props: {
  filters: ItemFilters;
  onChange: (next: ItemFilters) => void;
  categories: ContentCategory[];
  /** Every item in the library, for the counts beside each choice. */
  items: readonly ContentItem[];
  /** How many notes the library has, for the count beside Note. */
  noteCount: number;
  passage: PassageQuery;
}) {
  const { filters, onChange, categories, items } = props;
  const { t } = useI18n();
  // Whether a narrow pane shows the chips; a wide one always does.
  const chipsShown = useSignal(false);
  const chipsId = useId();
  const setCount = countChipFilters(filters, props.passage);
  const set = (change: Partial<ItemFilters>) =>
    onChange({ ...filters, ...change });

  const knownCategories = new Set(categories.map((c) => c.id));
  const categoryCount = (id: string) =>
    items.filter(
      (item) =>
        (item.categoryIds.find((c) => knownCategories.has(c)) ??
          UNCATEGORIZED_ID) === id
    ).length;
  const categoryChoices = [
    ...categories.map((c) => ({ id: c.id, name: c.name })),
    {
      id: UNCATEGORIZED_ID,
      name: t("custom-content-other", { defaultValue: "Other" }),
    },
  ];
  const typeCount = (type: ItemType) =>
    type === "note"
      ? props.noteCount
      : items.filter((item) => itemType(item) === type).length;

  const flags: ItemFlag[] = contentFeatures.aiSuggestions
    ? ["no_image", "ai_failed", "suggested_category"]
    : ["no_image"];

  /** "Sermons", or "Sermons, Videos" — or how many when that runs long. */
  const summary = (names: string[]) =>
    names.length === 0
      ? null
      : names.length <= 2
        ? names.join(", ")
        : t("custom-content-filter-count", {
            count: names.length,
            defaultValue: "{{count}} chosen",
          });

  return (
    <div
      className="sb-ccl-filter-bar"
      role="search"
      aria-label={t("custom-content-filters", {
        defaultValue: "Filter content",
      })}
    >
      <SearchBar
        className="sb-ccl-search"
        variant="panel"
        value={filters.search}
        onInput={(search) => set({ search })}
        placeholder={t("custom-content-search", {
          defaultValue: "Search title, link or author",
        })}
      />
      <Button
        className="sb-ccl-filter-toggle"
        icon="filter_list"
        aria-expanded={chipsShown.value}
        aria-controls={chipsId}
        onClick={() => {
          chipsShown.value = !chipsShown.value;
        }}
      >
        {setCount > 0
          ? t("custom-content-filters-set", {
              count: setCount,
              defaultValue: "Filters · {{count}}",
            })
          : t("custom-content-filters-button", { defaultValue: "Filters" })}
      </Button>
      <div
        id={chipsId}
        className={`sb-ccl-filter-chips${chipsShown.value ? " sb-ccl-filter-chips-shown" : ""}`}
      >
        <FilterChip
          label={t("custom-content-filter-type", { defaultValue: "Type" })}
          summary={summary(
            ITEM_TYPES.filter((type) => filters.types.has(type)).map((type) =>
              typeLabel(t, type)
            )
          )}
          onClear={() => set({ types: new Set() })}
        >
          {ITEM_TYPES.map((type) => (
            <Checkbox
              key={type}
              className="sb-ccl-filter-choice"
              checked={filters.types.has(type)}
              onToggled={(on) =>
                set({ types: toggled(filters.types, type, on) })
              }
              label={
                <span className="sb-ccl-filter-choice-text">
                  <span>{typeLabel(t, type)}</span>
                  <span className="sb-ccl-filter-count">{typeCount(type)}</span>
                </span>
              }
            />
          ))}
        </FilterChip>
        <FilterChip
          label={t("custom-content-category", { defaultValue: "Category" })}
          summary={summary(
            categoryChoices
              .filter((c) => filters.categories.has(c.id))
              .map((c) => c.name)
          )}
          onClear={() => set({ categories: new Set() })}
        >
          {categoryChoices.map((choice) => (
            <Checkbox
              key={choice.id}
              className="sb-ccl-filter-choice"
              checked={filters.categories.has(choice.id)}
              onToggled={(on) =>
                set({ categories: toggled(filters.categories, choice.id, on) })
              }
              label={
                <span className="sb-ccl-filter-choice-text">
                  <span dir="auto">{choice.name}</span>
                  <span className="sb-ccl-filter-count">
                    {categoryCount(choice.id)}
                  </span>
                </span>
              }
            />
          ))}
        </FilterChip>
        <FilterChip
          label={t("custom-content-filter-passage", {
            defaultValue: "Passage",
          })}
          summary={
            filters.noPassages
              ? t("custom-content-no-verses", {
                  defaultValue: "No passages yet",
                })
              : passageFilterSet(filters, props.passage)
                ? filters.passage.trim()
                : null
          }
          onClear={() => set({ passage: "", noPassages: false })}
        >
          <TextField
            id="sb-ccl-filter-passage"
            className="sb-ccl-filter-passage"
            label={t("custom-content-filter-passage-label", {
              defaultValue: "Shows on",
            })}
            hint={t("custom-content-filter-passage-hint", {
              defaultValue:
                "A book, chapter or range, e.g. John; Romans 5-8. Separate several with a semicolon.",
            })}
            error={
              props.passage.unrecognized.length > 0
                ? t("custom-content-verses-unrecognized", {
                    passages: props.passage.unrecognized.join("; "),
                    defaultValue: "Not a passage we recognize: {{passages}}",
                  })
                : undefined
            }
            value={filters.passage}
            disabled={filters.noPassages}
            onValueInput={(passage) => set({ passage })}
          />
          <Checkbox
            className="sb-ccl-filter-choice"
            checked={filters.noPassages}
            onToggled={(noPassages) => set({ noPassages })}
            label={
              <span className="sb-ccl-filter-choice-text">
                <span>
                  {t("custom-content-filter-no-passages", {
                    defaultValue: "Only items with no passages yet",
                  })}
                </span>
                <span className="sb-ccl-filter-count">
                  {items.filter((item) => item.references.length === 0).length}
                </span>
              </span>
            }
          />
        </FilterChip>
        <FilterChip
          label={t("custom-content-filter-source", { defaultValue: "Source" })}
          summary={summary(
            ITEM_SOURCES.filter((s) => filters.sources.has(s)).map((s) =>
              sourceLabel(t, s)
            )
          )}
          onClear={() => set({ sources: new Set() })}
        >
          {ITEM_SOURCES.map((source) => (
            <Checkbox
              key={source}
              className="sb-ccl-filter-choice"
              checked={filters.sources.has(source)}
              onToggled={(on) =>
                set({ sources: toggled(filters.sources, source, on) })
              }
              label={
                <span className="sb-ccl-filter-choice-text">
                  <span>{sourceLabel(t, source)}</span>
                  <span className="sb-ccl-filter-count">
                    {items.filter((item) => itemSource(item) === source).length}
                  </span>
                </span>
              }
            />
          ))}
        </FilterChip>
        <FilterChip
          label={t("custom-content-filter-attention", {
            defaultValue: "Needs attention",
          })}
          summary={summary(
            flags
              .filter((f) => filters.flags.has(f))
              .map((f) => flagLabel(t, f))
          )}
          onClear={() => set({ flags: new Set() })}
        >
          {flags.map((flag) => (
            <Checkbox
              key={flag}
              className="sb-ccl-filter-choice"
              checked={filters.flags.has(flag)}
              onToggled={(on) =>
                set({ flags: toggled(filters.flags, flag, on) })
              }
              label={flagLabel(t, flag)}
            />
          ))}
        </FilterChip>
        {hasFilters(filters) && (
          <Button variant="ghost" onClick={() => onChange(NO_FILTERS)}>
            {t("custom-content-clear-filters", {
              defaultValue: "Clear filters",
            })}
          </Button>
        )}
      </div>
    </div>
  );
}

function FilterChip(props: {
  label: string;
  /** What the filter is set to, or null when it's off. */
  summary: string | null;
  onClear: () => void;
  children: ComponentChildren;
}) {
  const { t } = useI18n();
  const open = useSignal(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const active = props.summary !== null;
  return (
    <span
      ref={anchorRef}
      className={`sb-ccl-filter-chip${active ? " sb-ccl-filter-chip-on" : ""}`}
    >
      <button
        ref={triggerRef}
        type="button"
        className="sb-ccl-filter-trigger"
        aria-haspopup="dialog"
        aria-expanded={open.value}
        onClick={() => {
          open.value = !open.value;
        }}
      >
        {props.label}
        {active && (
          <>
            {": "}
            <span className="sb-ccl-filter-summary" dir="auto">
              {props.summary}
            </span>
          </>
        )}
        <MaterialIcon aria-hidden="true">expand_more</MaterialIcon>
      </button>
      {active && (
        <button
          type="button"
          className="sb-ccl-filter-remove"
          aria-label={t("custom-content-remove-filter", {
            name: props.label,
            defaultValue: "Remove the {{name}} filter",
          })}
          onClick={props.onClear}
        >
          <MaterialIcon aria-hidden="true">close</MaterialIcon>
        </button>
      )}
      <Popover
        open={open.value}
        onClose={() => {
          open.value = false;
        }}
        anchorRef={anchorRef}
        returnFocusRef={triggerRef}
        role="dialog"
        aria-label={props.label}
        className="sb-ccl-filter-panel"
      >
        {props.children}
      </Popover>
    </span>
  );
}
