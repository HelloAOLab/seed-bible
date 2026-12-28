import { EmptyState } from "../EmptyState/EmptyState";
import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import "./SettingsPage.css";
import { localizedThemeName } from "./localizedThemeName";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { lazy, Suspense } from "preact/compat";
import {
  countUnlockTap,
  devToolsUnlocked,
} from "../../app/devTools/devToolsUnlock";
import { ScriptureLineHeightIcon } from "../icons";
import { SearchBar } from "../SearchBar/SearchBar";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  UI_SIZE_OPTIONS,
  VERSE_LINE_HEIGHT_OPTIONS,
  type BookOrientation,
  type TextSize,
  type UISize,
  type VerseSelectionEffects,
  type ViewingAreaIndicators,
} from "../../managers/SettingsManager";
import { VIEWING_AREA_HOSTS_ONLY_MIN_USERS } from "../../managers/SessionsManager";
import {
  DARK_THEME,
  LIGHT_THEME,
  CHRISTMAS_THEME,
  SYSTEM_THEME_ID,
} from "../../managers/ThemeManager";
import {
  CUSTOMIZATION_FONT_PRESETS,
  type SeedBibleCustomization,
} from "../../managers/CustomizationsManager";
import { UnusedSensitiveSettingsList } from "../ExtensionSettingsForm/SensitiveSettingsForm";
import {
  linkedExtensionsSupported,
  type ExtensionListEntry,
} from "../../managers/ExtensionManager";
import { useI18n } from "../../i18n/I18nManager";
import {
  ExtensionsIcon,
  InstallAppsIcon,
  MarginIcon,
  MaterialIcon,
  ThemeIcon,
} from "../../components/icons";
import { SearchableSelect } from "../SearchableSelect/SearchableSelect";
import { handleGridKeyNav } from "../../app/keyboardNav";
import { buildStaticPagePath } from "../../managers/StaticPagePath";
import type { RequestedSettingsView } from "../../managers/SidebarManager";

import { LANG_META } from "../../i18n/languageMeta";
import { useAppConfig } from "../../app/appConfig";
import { ExtensionInfoPage } from "./ExtensionInfoPage";
import { useExtensionCatalog } from "./useExtensionCatalog";

export { AddExtensionFromLink } from "./useExtensionCatalog";
import { ExtensionTile } from "../ExtensionConsentModal/ExtensionConsentModal";
import { Button } from "../Button/Button";
import { SEED_BIBLE_DOCS_URL } from "../../app/publicLinks";
import { nativeAppBuild } from "../../app/nativeAppBuild";
import { IconButton } from "../IconButton/IconButton";
import { SettingRow } from "../SettingRow/SettingRow";
import { Switch } from "../Switch/Switch";
import { SelectField } from "../Select/Select";

function FlagImg({ cc }: { cc: string }) {
  return (
    <img
      src={`https://flagcdn.com/w40/${cc}.png`}
      alt=""
      style={{
        width: "1.25rem",
        height: "1.25rem",
        borderRadius: "50%",
        objectFit: "cover",
        flexShrink: 0,
      }}
    />
  );
}

const FONT_SIZE_OPTIONS: TextSize[] = ["XS", "S", "M", "L", "XL", "XXL"];

// English only, like the rest of the developer tools: they're for the team,
// not for translators.
const DEVELOPER_VIEW_LABEL = "Developer";
const DEVELOPER_UNAVAILABLE_TITLE = "Couldn't load the developer tools";
const DEVELOPER_UNAVAILABLE_HINT =
  "Check your connection, then reload the page.";

// Its own chunk, fetched only when someone opens the view after unlocking the
// developer tools (see app/devTools/devToolsUnlock.ts). The native-build test
// is spelled out rather than using DEV_TOOLS_SUPPORTED: only a condition the
// bundler can read here lets it leave the chunk out of the native apps.
// A failed download (offline, or the file was removed by a deploy since the
// page loaded) shows a note instead of crashing Settings: nothing catches the
// error otherwise. `lazy` keeps the note until a reload.
const DeveloperSettingsView =
  import.meta.env.MODE !== "native"
    ? lazy(() =>
        import("./DeveloperSettingsView")
          .then((m) => ({ default: m.DeveloperSettingsView }))
          .catch(() => ({ default: DeveloperSettingsUnavailable }))
      )
    : null;

function DeveloperSettingsUnavailable(props: { state: SeedBibleState }) {
  const { t } = useI18n();
  return (
    <div className="sb-settings-page">
      <SettingsBreadcrumbs
        onBack={() => {
          props.state.sidebar.requestedSettingsView.value = "main";
        }}
        trail={[
          t("page-settings", { defaultValue: "Page settings" }),
          DEVELOPER_VIEW_LABEL,
        ]}
      />
      <EmptyState
        size="panel"
        icon="cloud_off"
        title={DEVELOPER_UNAVAILABLE_TITLE}
      >
        {DEVELOPER_UNAVAILABLE_HINT}
      </EmptyState>
    </div>
  );
}

export function SettingsBreadcrumbs(props: {
  onBack: () => void;
  trail: string[];
}) {
  const { t } = useI18n();
  return (
    <div className="sb-settings-breadcrumbs">
      <IconButton
        size="sm"
        className="sb-settings-breadcrumbs-back"
        icon="arrow_back"
        label={t("back", { defaultValue: "Back" })}
        onClick={props.onBack}
      />
      {props.trail.map((item, index) => (
        <span key={index} className="sb-settings-breadcrumbs-item">
          {index > 0 && (
            <span className="material-symbols-outlined sb-settings-breadcrumbs-sep rtl-mirror">
              chevron_right
            </span>
          )}
          <span
            className={`sb-settings-breadcrumbs-text${
              index === props.trail.length - 1
                ? " sb-settings-breadcrumbs-current"
                : ""
            }`}
          >
            {item}
          </span>
        </span>
      ))}
    </div>
  );
}

export function SettingsHero(props: {
  icon: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="sb-settings-hero">
      <div className="sb-settings-hero-title">
        <span
          className="material-symbols-outlined sb-settings-hero-icon"
          aria-hidden="true"
        >
          {props.icon}
        </span>
        <h1 className="sb-settings-hero-text">{props.title}</h1>
      </div>
      {props.description && (
        <p className="sb-settings-hero-description">{props.description}</p>
      )}
    </div>
  );
}

function ThemeCardLabel(props: { name: string; isSelected: boolean }) {
  const { t } = useI18n();
  return (
    <div className="sb-theme-ready-label">
      <span>{props.name}</span>
      <span
        className={`material-symbols-outlined sb-theme-ready-check${
          props.isSelected ? "" : " sb-theme-ready-check-hidden"
        }`}
        aria-hidden={!props.isSelected}
        aria-label={
          props.isSelected
            ? t("selected", { defaultValue: "Selected" })
            : undefined
        }
      >
        check_circle
      </span>
    </div>
  );
}

function ThemesGallerySection(props: { state: SeedBibleState }) {
  const { themes, selectedThemeId, setTheme } = props.state.theme;
  const { t } = useI18n();

  if (themes.value.length <= 1) {
    return null;
  }

  return (
    <section className="sb-settings-section">
      <h3 className="sb-settings-subheading">
        {t("themes", { defaultValue: "Themes" })}
      </h3>
      <div
        className="sb-theme-ready-gallery"
        role="radiogroup"
        onKeyDown={(event) => {
          handleGridKeyNav(event, event.currentTarget);
        }}
      >
        {themes.value.map((theme) => {
          const isSelected = theme.id === selectedThemeId.value;
          const vars = theme.variables;
          return (
            <button
              key={theme.id}
              type="button"
              className={`sb-theme-ready-card${
                isSelected ? " sb-theme-ready-card-selected" : ""
              }`}
              onClick={() => setTheme(theme.id)}
            >
              <div
                className={`sb-theme-ready-preview${
                  theme.id === CHRISTMAS_THEME.id
                    ? " sb-theme-ready-preview-christmas"
                    : ""
                }`}
                style={{
                  background: vars.readerBackground ?? vars.background,
                }}
              >
                <div
                  className="sb-theme-ready-swatch sb-theme-ready-swatch-a"
                  style={{ background: vars.primaryColor }}
                />
                <div
                  className="sb-theme-ready-swatch sb-theme-ready-swatch-b"
                  style={{ background: vars.secondaryColor }}
                />
                <div
                  className="sb-theme-ready-swatch sb-theme-ready-swatch-c"
                  style={{ background: vars.tertiaryColor }}
                />
              </div>
              <ThemeCardLabel
                name={localizedThemeName(t, theme)}
                isSelected={isSelected}
              />
            </button>
          );
        })}
        <button
          type="button"
          className={`sb-theme-ready-card${
            selectedThemeId.value === SYSTEM_THEME_ID
              ? " sb-theme-ready-card-selected"
              : ""
          }`}
          onClick={() => setTheme(SYSTEM_THEME_ID)}
        >
          <div className="sb-theme-ready-preview sb-theme-ready-preview-system">
            {[LIGHT_THEME, DARK_THEME].map((half) => (
              <div
                key={half.id}
                className="sb-theme-ready-system-half"
                style={{
                  background:
                    half.variables.readerBackground ??
                    half.variables.background,
                }}
              >
                <div
                  className="sb-theme-ready-swatch sb-theme-ready-swatch-a"
                  style={{ background: half.variables.primaryColor }}
                />
              </div>
            ))}
          </div>
          <ThemeCardLabel
            name={localizedThemeName(t, {
              id: SYSTEM_THEME_ID,
              name: "System",
            })}
            isSelected={selectedThemeId.value === SYSTEM_THEME_ID}
          />
        </button>
      </div>
    </section>
  );
}

export function CustomizationVariantGallery(props: {
  state: SeedBibleState;
  customization: SeedBibleCustomization;
}) {
  const { state, customization } = props;
  const { customizations } = state;
  const { t } = useI18n();

  return (
    <section className="sb-settings-section">
      <h3 className="sb-settings-subheading">
        {t("variants", { defaultValue: "Themes" })}
      </h3>
      <div
        className="sb-theme-ready-gallery"
        role="radiogroup"
        onKeyDown={(event) => {
          handleGridKeyNav(event, event.currentTarget);
        }}
      >
        {customization.variants.map((variant) => {
          const isSelected =
            !customizations.isFollowingSystemScheme.value &&
            variant.id === customizations.activeVariant.value?.id;
          // `variant.themes` holds only the fields this theme overrides;
          // everything else comes from the preset it's based on.
          const colors =
            customizations.resolveEditingVariantTheme(variant).variables;
          return (
            <button
              key={variant.id}
              type="button"
              className={`sb-theme-ready-card${
                isSelected ? " sb-theme-ready-card-selected" : ""
              }`}
              onClick={() =>
                void customizations.selectActiveVariant(variant.id)
              }
            >
              <div
                className="sb-theme-ready-preview"
                style={{ background: colors.tertiaryColor }}
              >
                <div
                  className="sb-theme-ready-swatch sb-theme-ready-swatch-a"
                  style={{ background: colors.primaryColor }}
                />
                <div
                  className="sb-theme-ready-swatch sb-theme-ready-swatch-b"
                  style={{ background: colors.secondaryColor }}
                />
                <div
                  className="sb-theme-ready-swatch sb-theme-ready-swatch-c"
                  style={{ background: colors.fontColor }}
                />
              </div>
              <ThemeCardLabel name={variant.name} isSelected={isSelected} />
            </button>
          );
        })}
        {customizations.canFollowSystemScheme.value && (
          <CustomizationSystemCard
            state={state}
            customization={customization}
          />
        )}
      </div>
    </section>
  );
}

/**
 * Follows the device between a customization's Light-based and Dark-based
 * variants instead of pinning one. Rendered only when it has both — see
 * `canFollowSystemScheme`.
 */
function CustomizationSystemCard(props: {
  state: SeedBibleState;
  customization: SeedBibleCustomization;
}) {
  const { customizations } = props.state;
  const { t } = useI18n();
  const isSelected = customizations.isFollowingSystemScheme.value;

  const halves = [
    {
      presetId: LIGHT_THEME.id,
      variantId: props.customization.defaultLightVariantId,
    },
    {
      presetId: DARK_THEME.id,
      variantId: props.customization.defaultDarkVariantId,
    },
  ].map(({ presetId, variantId }) => {
    const variant = props.customization.variants.find(
      (v) => v.id === variantId
    );
    return {
      presetId,
      colors: variant
        ? customizations.resolveEditingVariantTheme(variant).variables
        : undefined,
    };
  });

  return (
    <button
      type="button"
      className={`sb-theme-ready-card${
        isSelected ? " sb-theme-ready-card-selected" : ""
      }`}
      onClick={() => void customizations.selectActiveVariant(SYSTEM_THEME_ID)}
    >
      <div className="sb-theme-ready-preview sb-theme-ready-preview-system">
        {halves.map(({ presetId, colors }) => (
          <div
            key={presetId}
            className="sb-theme-ready-system-half"
            style={{ background: colors?.tertiaryColor }}
          >
            <div
              className="sb-theme-ready-swatch sb-theme-ready-swatch-a"
              style={{ background: colors?.primaryColor }}
            />
          </div>
        ))}
      </div>
      <ThemeCardLabel
        name={localizedThemeName(t, { id: SYSTEM_THEME_ID, name: "System" })}
        isSelected={isSelected}
      />
    </button>
  );
}

function DisplayAndThemeSettingsView(props: { state: SeedBibleState }) {
  const { state } = props;
  const settings = state.settings;
  const { setFontSize } = settings;
  const current = settings.settings.value;
  const selectedFontSize = current.fontSize;
  const isMobile = state.app.isMobile.value;

  const currentScriptureWidth = settings.settings.value.scriptureWidth;
  const currentLineHeight = settings.settings.value.verseLineHeight;
  const lineHeightIndex = (() => {
    const idx = VERSE_LINE_HEIGHT_OPTIONS.indexOf(currentLineHeight);
    return idx === -1 ? 0 : idx;
  })();
  const fontSizeIndex = FONT_SIZE_OPTIONS.indexOf(selectedFontSize);

  const onBack = () => {
    state.sidebar.requestedSettingsView.value = "main";
  };

  const handleDecreaseFontSize = () => {
    if (fontSizeIndex > 0) {
      const next = FONT_SIZE_OPTIONS[fontSizeIndex - 1];
      if (next) setFontSize(next);
    }
  };

  const handleIncreaseFontSize = () => {
    if (fontSizeIndex < FONT_SIZE_OPTIONS.length - 1) {
      const next = FONT_SIZE_OPTIONS[fontSizeIndex + 1];
      if (next) setFontSize(next);
    }
  };

  const handleCycleLineHeight = () => {
    const idx = VERSE_LINE_HEIGHT_OPTIONS.indexOf(
      settings.settings.value.verseLineHeight
    );
    const currentIdx = idx === -1 ? 0 : idx;
    const nextIndex = (currentIdx + 1) % VERSE_LINE_HEIGHT_OPTIONS.length;
    const next = VERSE_LINE_HEIGHT_OPTIONS[nextIndex];
    if (next !== undefined) settings.setVerseLineHeight(next);
  };

  const setScriptureWidth = (next: number) => {
    settings.setScriptureWidth(next);
  };

  const { t } = useI18n();

  return (
    <div className="sb-settings-page">
      <SettingsBreadcrumbs
        onBack={onBack}
        trail={[
          t("page-settings", { defaultValue: "Page settings" }),
          t("display-and-theme", { defaultValue: "Display & Theme" }),
        ]}
      />
      <SettingsHero
        icon="palette"
        title={t("display-and-theme", { defaultValue: "Display & Theme" })}
        description={t("display-and-theme-description", {
          defaultValue:
            "Pick a theme and tune how Scripture and the UI are displayed.",
        })}
      />

      {state.customizations.activeCustomization.value ? (
        <CustomizationVariantGallery
          state={state}
          customization={state.customizations.activeCustomization.value}
        />
      ) : (
        <ThemesGallerySection state={state} />
      )}

      <section className="sb-settings-section">
        <h3 className="sb-settings-subheading">
          {t("scripture-settings", { defaultValue: "Scripture settings" })}
        </h3>
        <div className="sb-scripture-quick-row">
          <button
            type="button"
            className="sb-scripture-quick-btn sb-scripture-quick-btn-a-small"
            onClick={handleDecreaseFontSize}
            disabled={fontSizeIndex <= 0}
            aria-label={t("decrease-scripture-font-size", {
              defaultValue: "Decrease scripture font size",
            })}
          >
            {t("scripture-settings-font-size-example", { defaultValue: "A" })}
          </button>
          <button
            type="button"
            className="sb-scripture-quick-btn sb-scripture-quick-btn-a-large"
            onClick={handleIncreaseFontSize}
            disabled={fontSizeIndex >= FONT_SIZE_OPTIONS.length - 1}
            aria-label={t("increase-scripture-font-size", {
              defaultValue: "Increase scripture font size",
            })}
          >
            {t("scripture-settings-font-size-example", { defaultValue: "A" })}
          </button>
          <TooltipTrigger
            label={t("line-spacing_lineHeight", {
              lineHeight: currentLineHeight,
              defaultValue: `Line spacing: ${currentLineHeight}`,
            })}
          >
            <button
              type="button"
              className="sb-scripture-quick-btn"
              onClick={handleCycleLineHeight}
              aria-label={t("change-line-spacing", {
                defaultValue: "Change line spacing",
              })}
            >
              <ScriptureLineHeightIcon index={lineHeightIndex} />
            </button>
          </TooltipTrigger>
        </div>

        {!isMobile && (
          <>
            <div className="sb-scripture-margins-label">
              <span className="sb-margin-icon-wrap">
                <MarginIcon />
              </span>
              {t("scripture-width", { defaultValue: "Scripture Width" })}
            </div>
            <div className="sb-scripture-margins-row">
              <button
                type="button"
                className="sb-scripture-margins-step"
                onClick={() => setScriptureWidth(currentScriptureWidth - 1)}
                aria-label={t("decrease-scripture-width", {
                  defaultValue: "Decrease scripture width",
                })}
              >
                −
              </button>
              <div className="sb-scripture-margins-value">
                <input
                  type="number"
                  className="sb-scripture-margins-input"
                  value={currentScriptureWidth}
                  min={24}
                  max={192}
                  onInput={(event: Event) => {
                    const target = event.currentTarget as HTMLInputElement;
                    const parsed = Number(target.value);
                    if (Number.isFinite(parsed)) setScriptureWidth(parsed);
                  }}
                />
                <span className="sb-scripture-margins-unit">
                  {t("scripture-width-unit", { defaultValue: "ch" })}
                </span>
              </div>
              <button
                type="button"
                className="sb-scripture-margins-step"
                onClick={() => setScriptureWidth(currentScriptureWidth + 1)}
                aria-label={t("increase-scripture-width", {
                  defaultValue: "Increase scripture width",
                })}
              >
                +
              </button>
            </div>
          </>
        )}

        <SelectField
          id="sb-font-select"
          className="sb-settings-select-field"
          label={t("scripture-font", { defaultValue: "Scripture Font" })}
          value={current.fontOverride ?? "default"}
          onValueChange={(value) => {
            if (value === "default") {
              settings.setFontOverride(undefined);
            } else {
              settings.setFontOverride(value);
            }
          }}
        >
          {[
            {
              value: "default",
              name: t("default", { defaultValue: "Default" }),
            },
            ...CUSTOMIZATION_FONT_PRESETS,
          ].map((option) => (
            <option key={option.value} value={option.value}>
              {option.name}
            </option>
          ))}
        </SelectField>

        <h3 className="sb-settings-subheading">
          {t("scripture-elements", { defaultValue: "Scripture elements" })}
        </h3>

        <SettingRow
          label={t("show-headings", { defaultValue: "Show headings" })}
        >
          <Switch
            checked={current.scriptureElements.showHeadings}
            onToggled={(checked) => {
              settings.setScriptureElements({
                showHeadings: checked,
              });
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("show-verse-numbers", {
            defaultValue: "Show verse numbers",
          })}
        >
          <Switch
            checked={current.scriptureElements.showVerseNumbers}
            onToggled={(checked) => {
              settings.setScriptureElements({
                showVerseNumbers: checked,
              });
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("show-footnotes", { defaultValue: "Show footnotes" })}
        >
          <Switch
            checked={current.scriptureElements.showFootnotes}
            onToggled={(checked) => {
              settings.setScriptureElements({
                showFootnotes: checked,
              });
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("show-highlights", { defaultValue: "Show highlights" })}
        >
          <Switch
            checked={current.scriptureElements.showHighlights}
            onToggled={(checked) => {
              settings.setScriptureElements({
                showHighlights: checked,
              });
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("show-red-lettering", {
            defaultValue: "Show red lettering",
          })}
        >
          <Switch
            checked={current.scriptureElements.showRedLettering}
            onToggled={(checked) => {
              settings.setScriptureElements({
                showRedLettering: checked,
              });
            }}
          />
        </SettingRow>

        <h3 className="sb-settings-subheading">
          {t("discovered-content", { defaultValue: "Discovered Content" })}
        </h3>

        <SettingRow
          label={t("show-discovered-content", {
            defaultValue: "Show discovered content",
          })}
        >
          <Switch
            checked={current.discoveredContent.showContent}
            onToggled={(checked) => {
              settings.setDiscoveredContent({
                showContent: checked,
              });
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("show-discovered-content-in-sessions", {
            defaultValue: "Show in shared sessions",
          })}
          description={t("show-discovered-content-in-sessions-description", {
            defaultValue: "Only you see it. Others in the session won't.",
          })}
        >
          <Switch
            checked={current.discoveredContent.showInSharedSessions}
            onToggled={(checked) => {
              settings.setDiscoveredContent({
                showInSharedSessions: checked,
              });
            }}
          />
        </SettingRow>
        <h3 className="sb-settings-subheading">
          {t("session", { defaultValue: "Session" })}
        </h3>
        <SelectField
          id="sb-verse-selection-effects"
          className="sb-settings-select-field"
          label={t("verse-selection-effects", {
            defaultValue: "Verse Selection Effects",
          })}
          value={current.verseSelectionEffects ?? "default"}
          onValueChange={(value) => {
            settings.setVerseSelectionEffects(value as VerseSelectionEffects);
          }}
        >
          <option value="default">
            {t("default", { defaultValue: "Default" })}
          </option>
          <option value="enabled">
            {t("enabled", { defaultValue: "Enabled" })}
          </option>
          <option value="disabled">
            {t("disabled", { defaultValue: "Disabled" })}
          </option>
        </SelectField>
        <SelectField
          id="sb-viewing-area-indicators"
          className="sb-settings-select-field"
          label={t("viewing-area-indicators", {
            defaultValue: "Viewing areas",
          })}
          hint={t("viewing-area-indicators-desc", {
            count: VIEWING_AREA_HOSTS_ONLY_MIN_USERS,
            defaultValue:
              "Default follows the session: everyone's place when fewer than {{count}} people are here, and only hosts at {{count}} or more. Hosts only hides the other bars on your screen, even when the session is showing everyone. Everyone cannot show those bars when the host has set the session to hosts only.",
          })}
          value={current.viewingAreaIndicators ?? "default"}
          onValueChange={(value) => {
            settings.setViewingAreaIndicators(value as ViewingAreaIndicators);
          }}
        >
          <option value="default">
            {t("default", { defaultValue: "Default" })}
          </option>
          <option value="everyone">
            {t("session-settings-viewing-areas-everyone", {
              defaultValue: "Everyone",
            })}
          </option>
          <option value="hosts-only">
            {t("session-settings-viewing-areas-hosts-only", {
              defaultValue: "Hosts only",
            })}
          </option>
        </SelectField>
        <h3 className="sb-settings-subheading">
          {t("display", { defaultValue: "Display" })}
        </h3>

        <SelectField
          id="sb-ui-size-select"
          className="sb-settings-select-field"
          label={t("ui-size", { defaultValue: "UI size" })}
          value={current.uiSize}
          onValueChange={(value) => {
            settings.setUISize(value as UISize);
          }}
        >
          {UI_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </SelectField>

        <SelectField
          id="sb-book-orientation-select"
          className="sb-settings-select-field"
          label={t("book-order", { defaultValue: "Book order" })}
          value={current.bookOrientation}
          onValueChange={(value) => {
            settings.setBookOrientation(value as BookOrientation);
          }}
        >
          <option value="traditional">
            {t("traditional", { defaultValue: "Traditional" })}
          </option>
          <option value="tanakh">
            {t("tanakh", { defaultValue: "Tanakh" })}
          </option>
        </SelectField>
        <SettingRow
          label={t("keep-screen-awake", { defaultValue: "Keep screen awake" })}
        >
          <Switch
            checked={current.keepScreenAwake}
            onToggled={(checked) => {
              settings.setKeepScreenAwake(checked);
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("quiet-mode", { defaultValue: "Quiet mode" })}
          description={t("quiet-mode-description", {
            defaultValue: "Fade buttons and menus away while you read",
          })}
        >
          <Switch
            checked={current.quietMode}
            onToggled={(checked) => {
              settings.setQuietMode(checked);
            }}
          />
        </SettingRow>

        {current.quietMode && (
          <SettingRow
            label={t("quiet-mode-hide-translation", {
              defaultValue: "Hide translation in quiet mode",
            })}
          >
            <Switch
              checked={current.quietModeHidesTranslation}
              onToggled={(checked) => {
                settings.setQuietModeHidesTranslation(checked);
              }}
            />
          </SettingRow>
        )}

        <SettingRow
          label={t("ask-to-switch-ui-language", {
            defaultValue: "Offer to switch language with translation",
          })}
        >
          <Switch
            checked={current.askToSwitchUiLanguage}
            onToggled={(checked) => {
              settings.setAskToSwitchUiLanguage(checked);
            }}
          />
        </SettingRow>

        <h3 className="sb-settings-subheading">
          {t("selection-ui", { defaultValue: "Selection UI" })}
        </h3>

        <SettingRow
          label={t("show-selected-items", {
            defaultValue: "Show selected items",
          })}
        >
          <Switch
            checked={current.selectionUI.showSelectedItems}
            onToggled={(checked) => {
              settings.setSelectionUI({
                showSelectedItems: checked,
              });
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("show-highlight-colors", {
            defaultValue: "Show highlight colors",
          })}
        >
          <Switch
            checked={current.selectionUI.showHighlightColors}
            onToggled={(checked) => {
              settings.setSelectionUI({
                showHighlightColors: checked,
              });
            }}
          />
        </SettingRow>

        <SettingRow
          label={t("show-icon-text", { defaultValue: "Show icon text" })}
        >
          <Switch
            checked={current.selectionUI.showIconText}
            onToggled={(checked) => {
              settings.setSelectionUI({
                showIconText: checked,
              });
            }}
          />
        </SettingRow>
      </section>
    </div>
  );
}

function ExtensionsSettingsView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { extensions, extensionSettings } = state;
  const { t } = useI18n();
  const catalog = useExtensionCatalog(state);
  const { activeCustomization, nameOf, descriptionOf } = catalog;
  const searchQuery = useSignal("");
  // The extension whose page is open, in place of the list.
  const openExtensionId = useSignal<string | null>(null);

  const onBack = () => {
    state.sidebar.requestedSettingsView.value = "main";
  };

  const renderExtensionRow = (extensionEntry: ExtensionListEntry) => {
    const { id } = extensionEntry;
    const name = nameOf(id);
    const description = descriptionOf(id);
    return (
      <li key={id}>
        <button
          type="button"
          className="sb-extensions-item"
          onClick={() => (openExtensionId.value = id)}
        >
          <ExtensionTile
            request={{
              extensionId: id,
              title: name,
              icon: extensionEntry.extension?.meta.icon,
            }}
          />
          <span className="sb-extensions-item-content">
            <span className="sb-extensions-item-title">
              <span className="sb-extensions-item-name">{name}</span>
              {catalog.isBuiltIn(extensionEntry) && (
                <span className="sb-extensions-item-tag">
                  {t("extension-info-built-in-tag")}
                </span>
              )}
              {catalog.installStateOf(extensionEntry) === "pending" && (
                <span className="sb-extensions-item-tag">
                  {t("extension-state-pending", {
                    defaultValue: "Installing…",
                  })}
                </span>
              )}
            </span>
            {description && (
              <span className="sb-extensions-item-description">
                {description}
              </span>
            )}
          </span>
          <span
            className="material-symbols-outlined sb-extensions-item-chevron rtl-mirror"
            aria-hidden="true"
          >
            chevron_right
          </span>
        </button>
      </li>
    );
  };

  const query = searchQuery.value.trim();
  const shownExtensions = catalog.entries.filter((entry) =>
    catalog.matches(entry, query)
  );
  const installedExtensions = shownExtensions.filter((e) => e.installed);
  const availableExtensions = shownExtensions.filter((e) => !e.installed);

  const renderSection = (
    key: "installed" | "available",
    title: string,
    entries: ExtensionListEntry[],
    emptyMessage: string
  ) => {
    // While searching, a section with no matches is left out.
    if (query && entries.length === 0) {
      return null;
    }
    return (
      <section
        className="sb-extensions-section"
        aria-labelledby={`sb-extensions-${key}-title`}
      >
        <h2
          id={`sb-extensions-${key}-title`}
          className="sb-extensions-section-title"
        >
          {title}
        </h2>
        {entries.length === 0 ? (
          <EmptyState className="sb-settings-empty-state">
            {emptyMessage}
          </EmptyState>
        ) : (
          <ul className="sb-extensions-group">
            {entries.map(renderExtensionRow)}
          </ul>
        )}
      </section>
    );
  };

  const openAddFromLink = () =>
    catalog.openAddFromLink((extensionId) => {
      searchQuery.value = "";
      openExtensionId.value = extensionId;
    });

  const openEntry = catalog.entries.find(
    (entry) => entry.id === openExtensionId.value
  );
  if (openEntry) {
    const name = nameOf(openEntry.id);
    return (
      <ExtensionInfoPage
        entry={openEntry}
        name={name}
        description={descriptionOf(openEntry.id)}
        installState={catalog.installStateOf(openEntry)}
        extensions={extensions}
        people={catalog.people}
        reviews={state.extensionReviews}
        modals={state.modals}
        builtIn={catalog.isBuiltIn(openEntry)}
        breadcrumbs={
          <SettingsBreadcrumbs
            onBack={() => (openExtensionId.value = null)}
            trail={[
              t("page-settings", { defaultValue: "Page settings" }),
              t("extensions", { defaultValue: "Extensions" }),
              name,
            ]}
          />
        }
        onInstall={() => void catalog.install(openEntry.id)}
        onUninstall={() => catalog.uninstall(openEntry.id)}
        settings={catalog.renderSettings(openEntry)}
      />
    );
  }

  return (
    <div className="sb-settings-page">
      <SettingsBreadcrumbs
        onBack={onBack}
        trail={[
          t("page-settings", { defaultValue: "Page settings" }),
          t("extensions", { defaultValue: "Extensions" }),
        ]}
      />
      <section className="sb-settings-section">
        {activeCustomization && (
          <p className="sb-settings-field-description">
            {t("extensions-for-active-customization-scoped", {
              defaultValue:
                "Showing extensions for {{name}}. Changes you make here only apply while you're using it.",
              name: activeCustomization.name,
            })}
          </p>
        )}
        {catalog.entries.length === 0 ? (
          <EmptyState className="sb-settings-empty-state">
            {t("no-extensions-available", {
              defaultValue: "No extensions available.",
            })}
          </EmptyState>
        ) : (
          <>
            <SearchBar
              value={searchQuery.value}
              onInput={(value) => {
                searchQuery.value = value;
              }}
              placeholder={t("extensions-search")}
            />
            {query && shownExtensions.length === 0 ? (
              <EmptyState className="sb-settings-empty-state" role="status">
                {t("extensions-search-no-matches", {
                  query: searchQuery.value.trim(),
                })}
              </EmptyState>
            ) : (
              <>
                {renderSection(
                  "installed",
                  t("installed-extensions", { defaultValue: "Installed" }),
                  installedExtensions,
                  t("no-installed-extensions", {
                    defaultValue: "You haven't installed any extensions yet.",
                  })
                )}
                {renderSection(
                  "available",
                  t("available-extensions", { defaultValue: "Available" }),
                  availableExtensions,
                  t("no-available-extensions", {
                    defaultValue:
                      "There are no more extensions available to install.",
                  })
                )}
              </>
            )}
          </>
        )}

        <UnusedSensitiveSettingsList
          unused={extensionSettings.getUnusedSensitiveProxies()}
          getExtensionTitle={(extensionId) =>
            // eslint-disable-next-line seed-bible-i18n/translation-missing-keys
            t("title", { ns: extensionId, defaultValue: extensionId })
          }
          onClear={(extensionId, proxyId) =>
            extensionSettings.clearSensitiveValues(extensionId, proxyId)
          }
          t={t}
        />

        {linkedExtensionsSupported() && (
          <Button
            size="lg"
            shape="pill"
            icon="link"
            className="sb-extensions-add-link-button"
            onClick={openAddFromLink}
          >
            {t("extension-add-link-label")}
          </Button>
        )}
        <Button
          size="lg"
          shape="pill"
          icon="menu_book"
          className="sb-extensions-add-link-button"
          href={SEED_BIBLE_DOCS_URL}
          target="_blank"
        >
          {t("docs-link-label", { defaultValue: "Docs" })}
        </Button>
      </section>
    </div>
  );
}

function SettingsVersionFooter() {
  const { t } = useI18n();
  const copied = useSignal(false);
  const build = nativeAppBuild.value;

  const onCopy = () => {
    const buildText = build ? ` build ${build}` : "";
    navigator.clipboard
      ?.writeText(`v${__APP_VERSION__}${buildText} (${__GIT_COMMIT__})`)
      .then(() => {
        copied.value = true;
        setTimeout(() => {
          copied.value = false;
        }, 1500);
      })
      .catch(() => {
        // Clipboard write was denied/unsupported — leave the label unchanged
        // rather than falsely reporting success.
      });
  };

  return (
    <button
      type="button"
      className="sb-settings-version"
      onClick={() => {
        onCopy();
        countUnlockTap();
      }}
      title={t("copy", { defaultValue: "Copy" })}
    >
      {copied.value
        ? t("copied", { defaultValue: "Copied" })
        : build
          ? t("app-version-native", {
              version: __APP_VERSION__,
              build,
              commit: __GIT_COMMIT__.slice(0, 7),
              defaultValue: "v{{version}} · build {{build}} · {{commit}}",
            })
          : t("app-version", {
              version: __APP_VERSION__,
              commit: __GIT_COMMIT__.slice(0, 7),
              defaultValue: "v{{version}} · {{commit}}",
            })}
    </button>
  );
}

function SettingsMainView(props: {
  state: SeedBibleState;
  showDeveloper: boolean;
}) {
  const { state, showDeveloper } = props;
  const { branding } = useAppConfig();
  const { t, language, availableLanguages, setLanguage } = useI18n();

  const onNavigate = (view: RequestedSettingsView) => {
    state.sidebar.requestedSettingsView.value = view;
  };
  const disabledSettings = branding?.disabledSettings ?? [];

  const isSettingDisabled = (id: string) => disabledSettings.includes(id);

  return (
    <div className="sb-settings-page">
      <section className="sb-settings-section">
        {/* <h2 className="sb-settings-title">
          {t("general-settings", { defaultValue: "General settings" })}
        </h2> */}
        <ul className="sb-settings-list">
          <li>
            <button
              className="sb-settings-nav-item"
              onClick={() => {
                // Beside the sidebar, Settings stays open, as for Extensions.
                if (!state.app.isMobile.value) {
                  state.openProfile();
                  return;
                }
                // On a phone Settings covers the screen, so it closes — in one
                // history entry, so Back from Profile returns to Settings.
                state.navigation.batchWrites(() => {
                  state.sidebar.closeSettings();
                  state.openProfile();
                });
              }}
            >
              <span className="sb-settings-nav-icon">
                <MaterialIcon>person</MaterialIcon>
              </span>
              <span className="sb-settings-nav-label">
                {t("account", { defaultValue: "Account" })}
              </span>
              <span className="material-symbols-outlined rtl-mirror">
                chevron_right
              </span>
            </button>
          </li>
          <li>
            <button
              className="sb-settings-nav-item"
              onClick={() => onNavigate("display-and-theme")}
            >
              <span className="sb-settings-nav-icon">
                <ThemeIcon />
              </span>
              <span className="sb-settings-nav-label">
                {t("display-and-theme", { defaultValue: "Display & Theme" })}
              </span>
              <span className="material-symbols-outlined rtl-mirror">
                chevron_right
              </span>
            </button>
          </li>
          <li>
            <button
              className="sb-settings-nav-item"
              onClick={() =>
                // A phone has no room beside the sidebar for the full page.
                state.app.isMobile.value
                  ? onNavigate("extensions")
                  : state.openExtensions()
              }
            >
              <span className="sb-settings-nav-icon">
                <ExtensionsIcon />
              </span>
              <span className="sb-settings-nav-label">
                {t("extensions", { defaultValue: "Extensions" })}
              </span>
              <span className="material-symbols-outlined rtl-mirror">
                chevron_right
              </span>
            </button>
          </li>
          {/* Shown in normal browser tabs when not already treated as installed.
              installed is session-only (standalone, or markInstalled this load) —
              not localStorage/profile — so uninstalling the PWA brings this back. */}
          {!state.onboarding.installed.value && (
            <li>
              <button
                className="sb-settings-nav-item"
                onClick={() => state.onboarding.openInstall()}
              >
                <span className="sb-settings-nav-icon">
                  <InstallAppsIcon size={24} />
                </span>
                <span className="sb-settings-nav-label">
                  {t("install-app", { defaultValue: "Install app" })}
                </span>
                <span className="material-symbols-outlined rtl-mirror">
                  chevron_right
                </span>
              </button>
            </li>
          )}
          <li>
            <button
              className="sb-settings-nav-item"
              onClick={() => {
                state.sidebar.closeSettings();
                state.tutorial.start();
              }}
            >
              <span className="sb-settings-nav-icon">
                <MaterialIcon>school</MaterialIcon>
              </span>
              <span className="sb-settings-nav-label">
                {t("launch-tutorial", { defaultValue: "Launch tutorial" })}
              </span>
              <span className="material-symbols-outlined rtl-mirror">
                chevron_right
              </span>
            </button>
          </li>
          {!isSettingDisabled("about-seed-bible") && (
            <li>
              <button
                className="sb-settings-nav-item"
                onClick={() => {
                  const path = buildStaticPagePath({
                    language: state.i18n.language.value,
                    page: "about",
                  });
                  // On a phone Settings covers the screen, so it closes.
                  if (state.app.isMobile.value) {
                    state.sidebar.closeSettings();
                    state.navigation.push(path);
                    return;
                  }
                  // Beside the sidebar Settings stays open, as for Extensions.
                  // Which Settings screen is showing lives in the URL, so it
                  // has to come along or the new page would close Settings.
                  const settingsView = state.navigation.currentUrl
                    .peek()
                    .searchParams.get("settingsView");
                  state.navigation.push(
                    settingsView
                      ? `${path}?${new URLSearchParams({ settingsView })}`
                      : path
                  );
                }}
              >
                <span className="sb-settings-nav-icon">
                  <MaterialIcon>info</MaterialIcon>
                </span>
                <span className="sb-settings-nav-label">
                  {/* Under a Custom Branding the page is about the brand
                      first, so the brand's name doesn't belong to Seed
                      Bible alone. */}
                  {state.customizations.activeCustomization.value
                    ? t("about-nav-label-branded", { defaultValue: "About" })
                    : t("about-title", { defaultValue: "About Seed Bible" })}
                </span>
                <span className="material-symbols-outlined rtl-mirror">
                  chevron_right
                </span>
              </button>
            </li>
          )}
          {showDeveloper && (
            <li>
              <button
                className="sb-settings-nav-item"
                onClick={() => onNavigate("developer")}
              >
                <span className="sb-settings-nav-icon">
                  <MaterialIcon>code</MaterialIcon>
                </span>
                <span className="sb-settings-nav-label">
                  {DEVELOPER_VIEW_LABEL}
                </span>
                <span className="material-symbols-outlined rtl-mirror">
                  chevron_right
                </span>
              </button>
            </li>
          )}
          <li>
            <div className="sb-settings-field-row">
              <SearchableSelect
                id="sb-language-select"
                label={t("language", { defaultValue: "Language" })}
                value={language}
                options={availableLanguages.map((languageCode) => {
                  const meta = LANG_META[languageCode];
                  return {
                    id: languageCode,
                    label: meta?.display ?? languageCode.toUpperCase(),
                    leading:
                      meta?.cc && meta.cc.length > 0 ? (
                        <FlagImg cc={meta.cc} />
                      ) : undefined,
                  };
                })}
                onChange={(languageCode) => {
                  void setLanguage(languageCode);
                }}
                searchPlaceholder={t("search-languages", {
                  defaultValue: "Search languages...",
                })}
                emptyLabel={t("no-languages-found", {
                  defaultValue: "No languages found",
                })}
              />
            </div>
          </li>
          <li>
            <div className="sb-settings-field-row">
              <Button
                href="https://docs.google.com/forms/d/e/1FAIpQLSejiuVM8xguEHKZ2Kv5DX-jE98zYwxFiPwpYrFSmvVgMejZzQ/viewform"
                target="_blank"
              >
                {t("report-a-bug", { defaultValue: "Report a bug" })}
              </Button>
            </div>
          </li>
        </ul>
        <SettingsVersionFooter />
      </section>
    </div>
  );
}

export function SettingsPage(props: { state: SeedBibleState }) {
  const { state } = props;
  // Honor a deep-link requested by the sidebar (e.g. `?settingsView=extensions`).
  const currentView = state.sidebar.requestedSettingsView;

  // Whether this browser unlocked the developer tools is something the server
  // can't know, so they wait for hydration (the main view shows until then).
  const hasMounted = useSignal(false);
  useEffect(() => {
    hasMounted.value = true;
  }, []);
  const showDeveloper =
    DeveloperSettingsView !== null &&
    hasMounted.value &&
    devToolsUnlocked.value;

  if (currentView.value === "developer" && showDeveloper) {
    return (
      <Suspense fallback={null}>
        <DeveloperSettingsView state={state} />
      </Suspense>
    );
  }

  if (currentView.value === "display-and-theme") {
    return <DisplayAndThemeSettingsView state={state} />;
  }

  if (currentView.value === "extensions") {
    return <ExtensionsSettingsView state={state} />;
  }

  return <SettingsMainView state={state} showDeveloper={showDeveloper} />;
}
