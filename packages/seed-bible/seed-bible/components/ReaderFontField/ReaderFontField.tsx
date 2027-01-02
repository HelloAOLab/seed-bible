import { useI18n } from "../../i18n/I18nManager";
import { CUSTOMIZATION_FONT_PRESETS } from "../../managers/CustomizationsManager";
import type { SettingsManager } from "../../managers/SettingsManager";
import { SelectField } from "../Select/Select";

const DEFAULT_FONT_VALUE = "default";

/**
 * The reader's one font choice: it replaces every font in the reader, a
 * Custom Branding's included. "Default" hands them back to the theme.
 */
export function ReaderFontField(props: {
  settings: SettingsManager;
  id: string;
  className?: string;
}) {
  const { settings, id, className } = props;
  const { t } = useI18n();

  return (
    <SelectField
      id={id}
      className={className}
      label={t("scripture-font", { defaultValue: "Font" })}
      hint={t("scripture-font-description", {
        defaultValue:
          "Used for everything you read: book names, chapter numbers, headings and Scripture.",
      })}
      value={settings.settings.value.fontOverride ?? DEFAULT_FONT_VALUE}
      onValueChange={(value) => {
        settings.setFontOverride(
          value === DEFAULT_FONT_VALUE ? undefined : value
        );
      }}
    >
      <option value={DEFAULT_FONT_VALUE}>
        {t("default", { defaultValue: "Default" })}
      </option>
      {CUSTOMIZATION_FONT_PRESETS.map((preset) => (
        <option key={preset.value} value={preset.value}>
          {preset.name}
        </option>
      ))}
    </SelectField>
  );
}
