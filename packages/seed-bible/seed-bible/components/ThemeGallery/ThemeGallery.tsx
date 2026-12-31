import "./ThemeGallery.css";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { handleGridKeyNav } from "../../app/keyboardNav";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  CHRISTMAS_THEME,
  DARK_THEME,
  LIGHT_THEME,
  SYSTEM_THEME_ID,
  type BibleTheme,
} from "../../managers/ThemeManager";
import { localizedThemeName } from "../SettingsPage/localizedThemeName";
import { useHorizontalScroll } from "../useHorizontalScroll";

type ThemeColors = BibleTheme["variables"];

/**
 * `grid` wraps wide cards with color swatches onto as many rows as they need.
 * `strip` keeps tall cards, each a miniature reader, in one row that scrolls
 * sideways.
 */
type ThemeGalleryLayout = "grid" | "strip";

interface ThemeGalleryProps {
  state: SeedBibleState;
  /** Defaults to `grid`. */
  layout?: ThemeGalleryLayout;
  className?: string;
  headingClassName?: string;
}

/**
 * The theme picker, in Display & Theme and in quick settings: the active
 * Custom Branding's own themes when there is one, the app's themes otherwise.
 */
export function ThemeGallery(props: ThemeGalleryProps) {
  const customization = props.state.customizations.activeCustomization.value;
  return customization ? (
    <CustomizationVariantGallery {...props} customization={customization} />
  ) : (
    <ThemesGallerySection {...props} />
  );
}

function ThemeCards(props: {
  layout: ThemeGalleryLayout;
  selectedId: string | undefined;
  children: ComponentChildren;
}) {
  const { layout, selectedId, children } = props;
  if (layout === "strip") {
    return <ThemeStrip selectedId={selectedId}>{children}</ThemeStrip>;
  }
  return (
    <div
      className="sb-theme-ready-gallery"
      role="radiogroup"
      onKeyDown={(event) => {
        handleGridKeyNav(event, event.currentTarget);
      }}
    >
      {children}
    </div>
  );
}

function ThemeStrip(props: {
  selectedId: string | undefined;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useHorizontalScroll(ref);

  // The chosen card can be past the strip's edge, check mark and all, both on
  // opening and when its visible part is tapped. Only the strip moves:
  // `scrollIntoView` would also scroll the sheet around it.
  useLayoutEffect(() => {
    const strip = ref.current;
    const card = strip?.querySelector(".sb-theme-ready-card-selected");
    if (!strip || !card) return;
    const stripRect = strip.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    strip.scrollLeft +=
      cardRect.left +
      cardRect.width / 2 -
      (stripRect.left + stripRect.width / 2);
  }, [props.selectedId]);

  return (
    <div
      ref={ref}
      className="sb-theme-ready-strip"
      role="radiogroup"
      onKeyDown={(event) => {
        handleGridKeyNav(event, event.currentTarget);
      }}
    >
      {props.children}
    </div>
  );
}

/** A chapter page in miniature, drawn in a theme's own reader colors. */
function ReaderSkeleton(props: { colors: ThemeColors; className?: string }) {
  const { colors, className } = props;
  return (
    <div
      className={`sb-theme-skeleton${className ? ` ${className}` : ""}`}
      style={{
        background: colors.readerBackground ?? colors.background,
        color: colors.verseFontColor,
      }}
    >
      <div
        className="sb-theme-skeleton-title"
        style={{ background: colors.bookTitleFontColor }}
      />
      <div className="sb-theme-skeleton-line" />
      <div className="sb-theme-skeleton-line" />
      <div
        className="sb-theme-skeleton-highlight"
        style={{ background: colors.secondaryColor }}
      >
        <div className="sb-theme-skeleton-line" />
      </div>
      <div className="sb-theme-skeleton-line" />
      <div className="sb-theme-skeleton-line" />
      <div className="sb-theme-skeleton-line" />
      <div className="sb-theme-skeleton-line sb-theme-skeleton-line-last" />
      <div
        className="sb-theme-skeleton-toolbar"
        style={{ background: colors.primaryColor }}
      />
    </div>
  );
}

/** The light page on one side and the dark one on the other. */
function SystemReaderSkeleton(props: {
  light: ThemeColors;
  dark: ThemeColors;
}) {
  return (
    <div className="sb-theme-ready-preview sb-theme-ready-preview-reader">
      <ReaderSkeleton colors={props.light} />
      <ReaderSkeleton
        colors={props.dark}
        className="sb-theme-skeleton-dark-half"
      />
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

function ThemesGallerySection(props: ThemeGalleryProps) {
  const { layout = "grid", className, headingClassName } = props;
  const { themes, selectedThemeId, setTheme } = props.state.theme;
  const { t } = useI18n();

  if (themes.value.length <= 1) {
    return null;
  }

  return (
    <section className={className}>
      <h3 className={headingClassName}>
        {t("themes", { defaultValue: "Themes" })}
      </h3>
      <ThemeCards layout={layout} selectedId={selectedThemeId.value}>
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
              {layout === "strip" ? (
                <div
                  className={`sb-theme-ready-preview sb-theme-ready-preview-reader${
                    theme.id === CHRISTMAS_THEME.id
                      ? " sb-theme-ready-preview-christmas"
                      : ""
                  }`}
                >
                  <ReaderSkeleton colors={vars} />
                </div>
              ) : (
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
              )}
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
          {layout === "strip" ? (
            <SystemReaderSkeleton
              light={LIGHT_THEME.variables}
              dark={DARK_THEME.variables}
            />
          ) : (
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
          )}
          <ThemeCardLabel
            name={localizedThemeName(t, {
              id: SYSTEM_THEME_ID,
              name: "System",
            })}
            isSelected={selectedThemeId.value === SYSTEM_THEME_ID}
          />
        </button>
      </ThemeCards>
    </section>
  );
}

function CustomizationVariantGallery(
  props: ThemeGalleryProps & { customization: SeedBibleCustomization }
) {
  const {
    state,
    customization,
    layout = "grid",
    className,
    headingClassName,
  } = props;
  const { customizations } = state;
  const { t } = useI18n();

  return (
    <section className={className}>
      <h3 className={headingClassName}>
        {t("variants", { defaultValue: "Themes" })}
      </h3>
      <ThemeCards
        layout={layout}
        selectedId={
          customizations.isFollowingSystemScheme.value
            ? SYSTEM_THEME_ID
            : customizations.activeVariant.value?.id
        }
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
              {layout === "strip" ? (
                <div className="sb-theme-ready-preview sb-theme-ready-preview-reader">
                  <ReaderSkeleton colors={colors} />
                </div>
              ) : (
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
              )}
              <ThemeCardLabel name={variant.name} isSelected={isSelected} />
            </button>
          );
        })}
        {customizations.canFollowSystemScheme.value && (
          <CustomizationSystemCard
            state={state}
            customization={customization}
            layout={layout}
          />
        )}
      </ThemeCards>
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
  layout: ThemeGalleryLayout;
}) {
  const { layout } = props;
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
      {layout === "strip" ? (
        <SystemReaderSkeleton
          light={halves[0]?.colors ?? LIGHT_THEME.variables}
          dark={halves[1]?.colors ?? DARK_THEME.variables}
        />
      ) : (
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
      )}
      <ThemeCardLabel
        name={localizedThemeName(t, { id: SYSTEM_THEME_ID, name: "System" })}
        isSelected={isSelected}
      />
    </button>
  );
}
