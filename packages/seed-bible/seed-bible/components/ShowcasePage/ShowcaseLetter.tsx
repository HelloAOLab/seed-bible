import "./ShowcaseLetter.css";
import { useId } from "preact/hooks";
import { SHOWCASE_LETTER_FONT_STYLESHEET } from "../../app/fontStylesheets";
import { useI18n } from "../../i18n/I18nManager";
import type { ShowcaseContact } from "../../managers/customContent/importApi";
import {
  getReadableTextColor,
  mixColors,
  toHexColor,
} from "../../managers/customizationModel";
import type { CustomizationsManager } from "../../managers/CustomizationsManager";
import { DARK_THEME, type BibleTheme } from "../../managers/ThemeManager";
import { IconButton } from "../IconButton/IconButton";

/** How far the contact's title fades from the text color into the page. */
const MUTED_AMOUNT = 0.25;

/**
 * The letter's two softer text colors, from the sample's own theme and kept
 * readable on its background. Undefined for a color that can't be measured
 * (one that's partly see-through), and the CSS then uses the text color.
 */
function letterColors(theme: BibleTheme | null) {
  const background = toHexColor(theme?.variables.background);
  const text = toHexColor(theme?.variables.fontColor);
  if (!background || !text) {
    return {};
  }
  const accent = toHexColor(theme?.variables.primaryColor);
  return {
    "--sb-showcase-letter-accent": accent
      ? getReadableTextColor(accent, text, background)
      : undefined,
    "--sb-showcase-letter-muted": getReadableTextColor(
      mixColors(text, background, MUTED_AMOUNT),
      text,
      background
    ),
  };
}

/**
 * A showcase page's opening when it has a greeting and a note: a letter from
 * the person who prepared the sample, signed with their signature, name and
 * title.
 */
export function ShowcaseLetter({
  greeting,
  note,
  contact,
  ministry,
  theme,
}: {
  greeting: string;
  note: string;
  contact: ShowcaseContact | null;
  ministry: string;
  theme: BibleTheme | null;
}) {
  const { t } = useI18n();
  const paragraphs = note.split(/\n\s*\n/).filter((text) => text.trim());

  return (
    <section className="sb-showcase-letter" style={letterColors(theme)}>
      <link rel="stylesheet" href={SHOWCASE_LETTER_FONT_STYLESHEET} />
      {ministry && (
        <p className="sb-showcase-letter-eyebrow">
          {t("showcase-eyebrow", {
            ministry,
            defaultValue: "A private preview for {{ministry}}",
          })}
        </p>
      )}
      <h1 className="sb-showcase-letter-greeting">{greeting}</h1>
      {paragraphs.map((text, index) => (
        <p key={index} className="sb-showcase-letter-paragraph">
          {text.trim()}
        </p>
      ))}
      {contact && (
        <div className="sb-showcase-letter-signature">
          {contact.signatureUrl && (
            <SignatureInk url={contact.signatureUrl} name={contact.name} />
          )}
          <p className="sb-showcase-letter-name">{contact.name}</p>
          {contact.title && (
            <p className="sb-showcase-letter-title">{contact.title}</p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The signature, redrawn in the theme's text color. An SVG filter rather than
 * a CSS mask: uploaded files are served without the CORS headers a mask from
 * another origin needs, so a mask would draw nothing.
 */
function SignatureInk({ url, name }: { url: string; name: string }) {
  const { t } = useI18n();
  const filterId = `sb-showcase-ink-${useId()}`;
  return (
    <>
      <svg
        className="sb-showcase-letter-ink-filter"
        width="0"
        height="0"
        aria-hidden="true"
      >
        <filter
          id={filterId}
          x="0"
          y="0"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feFlood className="sb-showcase-letter-ink-color" />
          <feComposite in2="SourceAlpha" operator="in" />
        </filter>
      </svg>
      <img
        className="sb-showcase-letter-ink"
        src={url}
        alt={t("showcase-signature-alt", {
          name,
          defaultValue: "Signature of {{name}}",
        })}
        style={{ filter: `url(#${filterId})` }}
      />
    </>
  );
}

/**
 * Switches the page between the sample's own light and dark themes. A sample
 * is always drawn in its own themes rather than the app's, so this picks one
 * of them, as the theme cards in Settings do. Left out when it has only one.
 */
export function ShowcaseThemeSwitch({
  customizations,
}: {
  customizations: CustomizationsManager;
}) {
  const { t } = useI18n();
  const customization = customizations.activeCustomization.value;
  if (!customization || !customizations.canFollowSystemScheme.value) {
    return null;
  }
  const isDark =
    customizations.activeVariant.value?.baseTheme === DARK_THEME.id;
  const otherId = isDark
    ? customization.defaultLightVariantId
    : customization.defaultDarkVariantId;
  if (!otherId) {
    return null;
  }
  return (
    <IconButton
      className="sb-showcase-theme-switch"
      size="lg"
      icon={isDark ? "light_mode" : "dark_mode"}
      label={
        isDark
          ? t("showcase-switch-to-light", {
              defaultValue: "Switch to light theme",
            })
          : t("showcase-switch-to-dark", {
              defaultValue: "Switch to dark theme",
            })
      }
      onClick={() => void customizations.selectActiveVariant(otherId)}
    />
  );
}
