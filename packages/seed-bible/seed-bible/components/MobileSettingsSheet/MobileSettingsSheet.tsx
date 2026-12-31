import "./MobileSettingsSheet.css";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { VERSE_LINE_HEIGHT_OPTIONS } from "../../managers/SettingsManager";
import { useI18n } from "../../i18n/I18nManager";
import { ScriptureLineHeightIcon, SettingsIcon } from "../icons";
import { BottomSheet } from "../BottomSheet/BottomSheet";
import { ReaderFontField } from "../ReaderFontField/ReaderFontField";
import { SettingRow } from "../SettingRow/SettingRow";
import { Switch } from "../Switch/Switch";
import { ThemeGallery } from "../ThemeGallery/ThemeGallery";

const FONT_SIZE_OPTIONS = ["XS", "S", "M", "L", "XL", "XXL"] as const;

interface MobileSettingsSheetProps {
  state: SeedBibleState;
  onClose: () => void;
  onOpenAllSettings: () => void;
}

export function MobileSettingsSheet(props: MobileSettingsSheetProps) {
  const { state, onClose, onOpenAllSettings } = props;
  const { t } = useI18n();
  const settings = state.settings;
  const current = settings.settings.value;
  const fontSize = current.fontSize;
  const fontSizeIndex = FONT_SIZE_OPTIONS.indexOf(
    fontSize as (typeof FONT_SIZE_OPTIONS)[number]
  );
  const currentLineHeight = current.verseLineHeight;
  const lineHeightIndex = (() => {
    const idx = VERSE_LINE_HEIGHT_OPTIONS.indexOf(currentLineHeight);
    return idx === -1 ? 0 : idx;
  })();

  const handleDecreaseFontSize = () => {
    if (fontSizeIndex > 0) {
      const next = FONT_SIZE_OPTIONS[fontSizeIndex - 1];
      if (next) settings.setFontSize(next);
    }
  };
  const handleIncreaseFontSize = () => {
    if (fontSizeIndex < FONT_SIZE_OPTIONS.length - 1 && fontSizeIndex >= 0) {
      const next = FONT_SIZE_OPTIONS[fontSizeIndex + 1];
      if (next) settings.setFontSize(next);
    }
  };
  const handleCycleLineHeight = () => {
    const nextIndex = (lineHeightIndex + 1) % VERSE_LINE_HEIGHT_OPTIONS.length;
    const next = VERSE_LINE_HEIGHT_OPTIONS[nextIndex];
    if (next !== undefined) settings.setVerseLineHeight(next);
  };

  const title = t("theme-and-text", { defaultValue: "Theme & text" });

  return (
    <BottomSheet
      className="sb-mobile-settings-sheet"
      label={title}
      title={title}
      titleIcon="auto_stories"
      onClose={onClose}
    >
      <div className="sb-mobile-settings-sheet-section-label">
        {t("scripture-settings", { defaultValue: "Scripture settings" })}
      </div>
      <div className="sb-mobile-settings-sheet-scripture-row">
        <button
          type="button"
          className="sb-mobile-settings-sheet-scripture-button"
          onClick={handleDecreaseFontSize}
          disabled={fontSizeIndex <= 0}
          aria-label={t("decrease-scripture-font-size", {
            defaultValue: "Decrease scripture font size",
          })}
          style={{ fontSize: "var(--sb-font-size-14)" }}
          // eslint-disable-next-line seed-bible-i18n/i18n-untranslated-content
        >
          A
        </button>
        <button
          type="button"
          className="sb-mobile-settings-sheet-scripture-button"
          onClick={handleIncreaseFontSize}
          disabled={fontSizeIndex >= FONT_SIZE_OPTIONS.length - 1}
          aria-label={t("increase-scripture-font-size", {
            defaultValue: "Increase scripture font size",
          })}
          style={{ fontSize: "var(--sb-font-size-20)", fontWeight: 500 }}
          // eslint-disable-next-line seed-bible-i18n/i18n-untranslated-content
        >
          A
        </button>
        <button
          type="button"
          className="sb-mobile-settings-sheet-scripture-button"
          onClick={handleCycleLineHeight}
          aria-label={t("change-line-spacing", {
            defaultValue: "Change line spacing",
          })}
        >
          <ScriptureLineHeightIcon index={lineHeightIndex} />
        </button>
      </div>
      <ReaderFontField
        id="sb-mobile-font-select"
        className="sb-mobile-settings-sheet-font"
        settings={settings}
      />
      {/* An embed's look belongs to the site showing it, so it has no theme
          picker. */}
      {!state.app.isMinimalEmbed?.value && (
        <ThemeGallery
          state={state}
          layout="strip"
          className="sb-mobile-settings-sheet-themes"
          headingClassName="sb-mobile-settings-sheet-section-label"
        />
      )}

      <SettingRow
        className="sb-mobile-settings-sheet-toggle-row"
        label={t("keep-screen-awake", { defaultValue: "Keep screen awake" })}
      >
        <Switch
          checked={current.keepScreenAwake}
          onToggled={(checked) => {
            settings.setKeepScreenAwake(checked);
          }}
        />
      </SettingRow>

      {!state.app.isMinimalEmbed?.value && (
        <>
          <div className="sb-mobile-settings-sheet-divider" />

          <button
            type="button"
            className="sb-mobile-settings-sheet-all-settings"
            onClick={onOpenAllSettings}
          >
            <SettingsIcon aria-hidden="true" />
            <span>
              {t("go-to-all-settings", {
                defaultValue: "Go to all settings",
              })}
            </span>
            <span className="material-symbols-outlined sb-mobile-settings-sheet-all-settings-chevron rtl-mirror">
              chevron_right
            </span>
          </button>
        </>
      )}
    </BottomSheet>
  );
}
