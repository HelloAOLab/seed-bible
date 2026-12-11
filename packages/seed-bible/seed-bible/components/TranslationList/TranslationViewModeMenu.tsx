import "./TranslationList.css";
import { useI18n } from "../../i18n/I18nContext";
import { SelectedIcon } from "../icons";
import type { TranslationViewMode } from "../../managers/translationGrouping";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Labels are written as literal `t("…")` calls rather than looked up from a
 * key string, so the i18n lint rule can still see the keys as used.
 */
const VIEW_MODES: {
  mode: TranslationViewMode;
  label: (t: Translate) => string;
}[] = [
  {
    mode: "complete",
    label: (t) =>
      t("complete-translations", { defaultValue: "Complete translations" }),
  },
  {
    mode: "all",
    label: (t) => t("all-translations", { defaultValue: "All translations" }),
  },
  {
    mode: "popular",
    label: (t) =>
      t("popular-translations", { defaultValue: "Popular translations" }),
  },
];

/**
 * Chooses how much of the translation catalog the picker shows.
 *
 * Only the options themselves — each surface positions them itself, since the
 * reader anchors this under its modal's filter icon and the Compare pane
 * anchors it under its own.
 */
export function TranslationViewModeMenu(props: {
  viewMode: TranslationViewMode;
  onChange: (mode: TranslationViewMode) => void;
}) {
  const { viewMode, onChange } = props;
  const { t } = useI18n();

  return (
    <div
      className="sb-translation-view-mode-menu"
      role="menu"
      onKeyDown={(event: KeyboardEvent) => {
        const keys = ["ArrowUp", "ArrowDown", "Home", "End"];
        if (!keys.includes(event.key) || event.defaultPrevented) return;
        const options = Array.from(
          event.currentTarget instanceof HTMLElement
            ? event.currentTarget.querySelectorAll<HTMLElement>(
                '[role="menuitemradio"]'
              )
            : []
        );
        const index = options.indexOf(document.activeElement as HTMLElement);
        let next: number;
        if (event.key === "Home") next = 0;
        else if (event.key === "End") next = options.length - 1;
        else if (event.key === "ArrowDown")
          next = Math.min(index + 1, options.length - 1);
        else next = Math.max(index - 1, 0);
        event.preventDefault();
        options[next]?.focus();
      }}
    >
      {VIEW_MODES.map(({ mode, label }) => {
        const isSelected = viewMode === mode;
        return (
          <button
            key={mode}
            type="button"
            role="menuitemradio"
            aria-checked={isSelected}
            className={
              "translation-option sb-translation-view-mode-option" +
              (isSelected ? " sb-translation-view-mode-option--selected" : "")
            }
            onClick={() => onChange(mode)}
          >
            <span className="translation-title">
              {isSelected ? (
                <SelectedIcon height={17} width={17} />
              ) : (
                <span className="emptyCircle sb-translation-view-mode-bullet" />
              )}
              <span className="translation-description">{label(t)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
