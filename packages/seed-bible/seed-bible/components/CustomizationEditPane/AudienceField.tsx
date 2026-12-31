import type { ComponentChildren } from "preact";
import type { ImportAudience } from "../../managers/customContent/importApi";
import type { ContentItemFilter } from "../../managers/customContent/schema";
import type { Translation } from "../../managers/FreeUseBibleAPI";
import { translationShortLabel } from "../../managers/translationGrouping";
import { useI18n } from "../../i18n/I18nManager";
import { ContextMenuWithButton } from "../ContextMenu/ContextMenu";
import { SelectField } from "../Select/Select";
import { TranslationPickerMenuContent } from "./TranslationPickerMenu";

/** A translation by its short name, or its id when Seed Bible doesn't offer it. */
export function translationName(
  id: string,
  translations: readonly Translation[]
): string {
  const translation = translations.find((tr) => tr.id === id);
  return translation ? translationShortLabel(translation) : id;
}

/** Whether an audience can be saved: the `translation` filter needs its translation. */
export function isAudienceComplete(audience: ImportAudience): boolean {
  return audience.filter !== "translation" || !!audience.translation;
}

/**
 * "Who sees it": the item filter (§4.4 of the design doc), and the
 * translation the `translation` filter shows things to. Used for one item,
 * and for everything an import brings in.
 */
export function AudienceField(props: {
  /** The dropdown's id; the translation status line's is derived from it. */
  id: string;
  value: ImportAudience;
  translations: Translation[];
  /** What the default filter does here, under the dropdown. */
  defaultHint: ComponentChildren;
  /** Wording for many items at once (an import) instead of one. */
  forImport?: boolean;
  disabled?: boolean;
  /** `picked` is the translation just chosen in the picker, if that's what changed. */
  onChange: (next: ImportAudience, picked?: Translation) => void;
}) {
  const { id, value, translations, forImport } = props;
  const { t } = useI18n();
  const filter = value.filter ?? "default";
  const picked = value.translation
    ? translations.find((tr) => tr.id === value.translation)
    : undefined;
  // The catalog loads after the editor can open; until it has, an id can't
  // be told apart from one Seed Bible doesn't offer.
  const unavailable =
    filter === "translation" &&
    !!value.translation &&
    translations.length > 0 &&
    !picked;
  const statusId = `${id}-translation-status`;

  return (
    <>
      <SelectField
        id={id}
        className="sb-ccl-field"
        label={t("custom-content-visibility", { defaultValue: "Who sees it" })}
        hint={
          filter === "translation"
            ? null
            : filter === "always"
              ? forImport
                ? t("custom-content-import-visibility-always-hint", {
                    defaultValue:
                      "Shown to everyone reading their passages, whatever their language.",
                  })
                : t("custom-content-visibility-always-hint", {
                    defaultValue:
                      "Shown to everyone reading its passages, whatever their language.",
                  })
              : props.defaultHint
        }
        value={filter}
        disabled={props.disabled}
        onValueChange={(next) =>
          props.onChange({
            ...value,
            filter: next as ContentItemFilter,
          })
        }
      >
        <option value="default">
          {forImport
            ? t("custom-content-import-visibility-default", {
                defaultValue: "Readers of each one's language (default)",
              })
            : t("custom-content-visibility-default", {
                defaultValue: "Readers of its language (default)",
              })}
        </option>
        <option value="translation">
          {t("custom-content-visibility-translation", {
            defaultValue: "Readers of one translation",
          })}
        </option>
        <option value="always">
          {t("custom-content-visibility-always", {
            defaultValue: "Always show",
          })}
        </option>
      </SelectField>
      {filter === "translation" && (
        <div className="sb-ccl-field">
          <ContextMenuWithButton
            buttonClassName="sb-cz-row"
            menuClassName="sb-customization-translation-picker-menu"
            trigger={({ buttonRef, ...menu }) => (
              <button
                {...menu}
                ref={buttonRef}
                type="button"
                disabled={props.disabled}
                aria-describedby={statusId}
              >
                <span className="sb-cz-row-label">
                  {t("custom-content-translation", {
                    defaultValue: "Translation",
                  })}
                </span>
                <span className="sb-cz-row-value">
                  {value.translation
                    ? translationName(value.translation, translations)
                    : t("custom-content-translation-pick", {
                        defaultValue: "Pick one",
                      })}
                </span>
                <span className="material-symbols-outlined" aria-hidden="true">
                  expand_more
                </span>
              </button>
            )}
          >
            <TranslationPickerMenuContent
              translations={translations}
              selectedId={value.translation || null}
              onPick={(translation) => {
                if (translation) {
                  props.onChange(
                    { ...value, translation: translation.id },
                    translation
                  );
                }
              }}
            />
          </ContextMenuWithButton>
          <p id={statusId} className="sb-cz-hint" aria-live="polite">
            {unavailable ? (
              <span className="sb-ccl-error">
                {t("custom-content-translation-unavailable", {
                  translation: value.translation,
                  defaultValue:
                    "Seed Bible doesn't offer {{translation}}, so no one would see this. Pick another translation.",
                })}
              </span>
            ) : picked ? (
              t("custom-content-visibility-translation-hint", {
                translation: picked.englishName,
                defaultValue:
                  "Shown only to readers of the {{translation}}, whatever their language.",
              })
            ) : (
              t("custom-content-translation-required", {
                defaultValue: "Pick the translation it's for.",
              })
            )}
          </p>
        </div>
      )}
    </>
  );
}

/** {@link AudienceField} for everything one import brings in. */
export function ImportAudienceField(props: {
  id: string;
  value: ImportAudience;
  translations: Translation[];
  disabled?: boolean;
  /** The import takes a CSV, whose translation column wins over this. */
  csv?: boolean;
  onChange: (next: ImportAudience) => void;
}) {
  const { csv, ...rest } = props;
  const { t } = useI18n();
  return (
    <AudienceField
      {...rest}
      forImport
      defaultHint={
        csv
          ? t("custom-content-import-visibility-default-csv-hint", {
              defaultValue:
                "Each one is shown to readers of its language, or to everyone when it has none. A CSV's translation column wins over this.",
            })
          : t("custom-content-import-visibility-default-hint", {
              defaultValue:
                "Each one is shown to readers of its language, or to everyone when it has none.",
            })
      }
    />
  );
}

/** How an audience other than the default reads in a list ("BSB only"), or null. */
export function audienceLabel(
  t: ReturnType<typeof useI18n>["t"],
  audience: ImportAudience,
  translations: readonly Translation[]
): string | null {
  if (audience.filter === "translation" && audience.translation) {
    return t("custom-content-item-translation-only", {
      translation: translationName(audience.translation, translations),
      defaultValue: "{{translation}} only",
    });
  }
  return audience.filter === "always"
    ? t("custom-content-audience-always", { defaultValue: "always shown" })
    : null;
}
