import "./WebsiteEmbed.css";
import "../visuallyHidden.inline.css";
import type { ComponentChildren } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import { readInjectedConfig } from "../../app/appConfig";
import { SEED_BIBLE_DOCS_URL } from "../../app/publicLinks";
import { shareViaDevice } from "../../app/shareViaDevice";
import { useI18n } from "../../i18n/I18nManager";
import {
  buildEmbedIframeHtml,
  buildEmbedUrl,
  EMBED_CUSTOMIZATION_QUERY_PARAM,
  withCustomizationParam,
  type EmbedThemeChoice,
} from "../../managers/EmbedMode";
import { truncateForMeta } from "../../managers/ChapterText";
import type { AppState } from "../../managers/SeedBibleStateManager";
import { SYSTEM_THEME_ID } from "../../managers/ThemeManager";
import {
  websiteImageUrl,
  type WebsiteBranding,
} from "../../managers/websiteBranding";
import {
  buildWebsiteHtml,
  buildWebsiteScript,
  canHtmlFollowTheme,
  WIDGET_SCRIPT_URL,
  type HtmlLayout,
  type ScriptLayout,
  type WebsitePicture,
  type WebsiteTarget,
  type WebsiteTheme,
} from "../../managers/websiteEmbedCode";
import { ENGLISH_BOOK_NAMES } from "../../widget/englishBookNames";
import { SEED_BIBLE_NAME, withPassage } from "../../widget/widgetWords";
import { Button } from "../Button/Button";
import { Checkbox } from "../Checkbox/Checkbox";
import { IconButton } from "../IconButton/IconButton";
import { MaterialIcon } from "../icons";
import { Popover } from "../Popover/Popover";
import { SelectField } from "../Select/Select";
import { localizedThemeName } from "../SettingsPage/localizedThemeName";
import { TextInput } from "../TextField/TextField";
import { EmbedKindPicture } from "./EmbedKindPicture";

export type EmbedKind = "reader" | "card" | "badge" | "icon" | "text";
type EmbedFormat = "html" | "script";
type Translate = ReturnType<typeof useI18n>["t"];

const WIDGET_BUILDER_URL = `${SEED_BIBLE_DOCS_URL}integrate/#add-a-badge-or-widget-to-your-website`;

const SAMPLE_ADDRESS = "your-website.org";

/** What the widget cuts its card's words to, so both cards look alike. */
const MAX_HEADING_LENGTH = 60;
const MAX_MESSAGE_LENGTH = 140;

/** What the screen for `target` is called. */
export function websiteEmbedTitle(target: WebsiteTarget, t: Translate): string {
  switch (target.kind) {
    case "passage":
      return t("website-embed-title-passage", {
        name: targetName(target),
        defaultValue: "Add {{name}} to a website",
      });
    case "playlist":
      return t("website-embed-title-playlist", {
        defaultValue: "Add this playlist to a website",
      });
    case "readingPlan":
      return t("website-embed-title-plan", {
        defaultValue: "Add this plan to a website",
      });
    case "profile":
      return t("website-embed-title-profile", {
        defaultValue: "Add your profile to a website",
      });
  }
}

/** "John 3:16", or the title of a playlist or plan. */
function targetName(target: WebsiteTarget): string {
  if (target.kind !== "passage") {
    return target.name;
  }
  const { bookName, chapter, verses } = target;
  return `${bookName} ${chapter}${verses ? `:${verses}` : ""}`;
}

/**
 * The words that go on the website, in the language the app is in. All of them
 * are in English until that language has the badge's, rather than some of each.
 */
function wordsFor(
  target: WebsiteTarget,
  branding: WebsiteBranding | null,
  translate: Translate,
  language: string
) {
  const isEnglish =
    language === "en" ||
    translate("widget-badge-open", { name: "{{name}}" }) ===
      translate("widget-badge-open", { name: "{{name}}", lng: "en" });
  const t = (key: string, options: Record<string, string>) =>
    translate(key, isEnglish ? { ...options, lng: "en" } : options);
  const inBrandsName = (phrase: string) =>
    phrase.replaceAll(SEED_BIBLE_NAME, () => branding?.name ?? SEED_BIBLE_NAME);
  const usualMessage = inBrandsName(
    t("widget-description", {
      defaultValue:
        "Seed Bible is a free, open-source Bible reader and study tool.",
    })
  );
  const buttons = {
    // The name is left as a placeholder, since it's drawn on its own.
    open: t("widget-badge-open", {
      name: "{{name}}",
      defaultValue: "Open in {{name}}",
    }),
    openShort: t("widget-open-short", { defaultValue: "Open" }),
    dismiss: t("widget-dismiss", { defaultValue: "Dismiss" }),
  };
  if (target.kind === "passage") {
    const bookName =
      isEnglish && language !== "en"
        ? (ENGLISH_BOOK_NAMES[target.bookId] ?? target.bookName)
        : target.bookName;
    const subject = targetName({ ...target, bookName });
    return {
      buttons,
      isEnglish,
      subject,
      heading: withPassage(
        t("read-book-chapter-button", {
          bookName: "{{bookName}}",
          chapterNumber: "{{chapterNumber}}",
          defaultValue: "Read {{bookName}} {{chapterNumber}}",
        }),
        bookName,
        { chapter: String(target.chapter), verses: target.verses }
      ),
      message: usualMessage,
      linkText: inBrandsName(
        t("widget-read-named-passage", {
          passage: subject,
          defaultValue: "Read {{passage}} in Seed Bible",
        })
      ),
    };
  }
  const description = target.description?.trim();
  const message =
    description ||
    (target.kind === "playlist"
      ? inBrandsName(
          t("playlist-page-meta-description", {
            defaultValue: "A Bible reading playlist on Seed Bible.",
          })
        )
      : target.kind === "readingPlan"
        ? inBrandsName(
            t("reading-plan-page-meta-description", {
              defaultValue: "A Bible reading plan on Seed Bible.",
            })
          )
        : usualMessage);
  return {
    buttons,
    isEnglish,
    subject: target.name,
    heading: truncateForMeta(target.name, MAX_HEADING_LENGTH),
    message: truncateForMeta(message, MAX_MESSAGE_LENGTH),
    linkText: target.name,
  };
}

/**
 * The link for the script. A passage is spelled out in the query, because
 * that's where the widget reads it from to name it in the page's language.
 */
function scriptLink(url: string, target: WebsiteTarget): string {
  if (target.kind !== "passage") {
    return url;
  }
  const link = new URL(`${readInjectedConfig().basePath}/`, url);
  link.searchParams.set("book", target.bookId);
  link.searchParams.set("chapter", String(target.chapter));
  if (target.verses) {
    link.searchParams.set("verse", target.verses);
  }
  link.searchParams.set("translation", target.translationId);
  return link.href;
}

function pictureOf(target: WebsiteTarget): WebsitePicture | null {
  const url =
    target.kind === "passage" ? null : websiteImageUrl(target.imageUrl);
  return url
    ? { url, style: target.kind === "profile" ? "round" : "cover" }
    : null;
}

export interface WebsiteEmbedProps {
  app: AppState;
  /** The link being shared. */
  url: string;
  target: WebsiteTarget;
  /** Themes an embedded reader can have besides System. */
  themes?: readonly EmbedThemeChoice[];
}

/**
 * Makes the code that puts something from Seed Bible on a website: pick what
 * it looks like, see it on a sample page, and copy it.
 */
export function WebsiteEmbed({ app, url, target, themes }: WebsiteEmbedProps) {
  const { t, isRtl, language } = useI18n();
  const isMobile = app.isMobile.value;
  const [kind, setKind] = useState<EmbedKind>("card");
  const [inCorner, setInCorner] = useState(true);
  const [chosenTheme, setTheme] = useState<WebsiteTheme | null>(null);
  const [chosenFormat, setFormat] = useState<EmbedFormat | null>(null);
  const [animates, setAnimates] = useState(true);
  const [readerThemeId, setReaderThemeId] = useState(SYSTEM_THEME_ID);

  // A library's playlist opens in the branding it's from, which isn't always
  // the one on screen. Only the one on screen has its look loaded.
  const active = app.websiteBranding.value;
  const linkLocator = new URL(url).searchParams.get(
    EMBED_CUSTOMIZATION_QUERY_PARAM
  );
  const branding =
    linkLocator && linkLocator !== active?.locator ? null : active;
  const href = linkLocator
    ? url
    : withCustomizationParam(url, branding?.locator);

  const words = wordsFor(target, branding, t, language);
  const name = targetName(target);

  const canPlace = kind === "card" || kind === "icon";
  const isCorner = canPlace && inCorner;
  // The widget has no card for the middle of a page.
  const canScript =
    kind === "badge" || kind === "icon" || (kind === "card" && isCorner);
  const brandingLocator = linkLocator ?? branding?.locator ?? null;
  // Only the script keeps up with a customization's name, logo and colors.
  const usualFormat = brandingLocator ? "script" : "html";
  const format = canScript ? (chosenFormat ?? usualFormat) : "html";
  const htmlLayout: HtmlLayout =
    kind === "reader" ? "text" : isCorner ? `corner-${kind}` : kind;
  const canBeAutomatic =
    format === "script" ||
    canHtmlFollowTheme({ layout: htmlLayout, branding, words: words.buttons });
  const theme: WebsiteTheme =
    chosenTheme === "auto" && !canBeAutomatic
      ? "light"
      : (chosenTheme ?? (format === "script" ? "auto" : "light"));
  const animated = animates && kind !== "text";

  const code = (() => {
    if (kind === "reader") {
      return buildEmbedIframeHtml(
        buildEmbedUrl(new URL(href), {
          themeId: readerThemeId,
          customizationLocator: brandingLocator,
        }),
        app.siteName.value.trim() || SEED_BIBLE_NAME
      );
    }
    if (format === "script") {
      const layout: ScriptLayout =
        kind === "card"
          ? "widget"
          : kind === "badge"
            ? "inline"
            : isCorner
              ? "icon-widget"
              : "icon-inline";
      const isPassage = target.kind === "passage";
      return buildWebsiteScript({
        layout,
        theme,
        animated,
        link: isPassage
          ? withCustomizationParam(scriptLink(url, target), branding?.locator)
          : href,
        heading: isPassage ? null : words.heading,
        // Our own sentence has the branding's name in it, which goes out of date
        // when it changes. The widget says one with the current name.
        message:
          isPassage || (brandingLocator && !target.description?.trim())
            ? null
            : words.message,
        branding,
        brandingLocator,
        picture: pictureOf(target),
      });
    }
    return buildWebsiteHtml({
      layout: htmlLayout,
      theme,
      animated,
      href,
      heading: words.heading,
      message: words.message,
      linkText: words.linkText,
      subject: words.subject,
      branding,
      picture: pictureOf(target),
      words: words.buttons,
      isRtl: isRtl && !words.isEnglish,
    });
  })();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      app.toast(t("copied", { defaultValue: "Copied" }));
    } catch (error) {
      console.error("Failed to copy the website code.", error);
      app.toast(
        t("share-embed-copy-failed", {
          defaultValue: "Couldn't copy the embed code",
        })
      );
    }
  };
  // On a phone the code is usually for whoever looks after the website, or
  // for pasting later on a computer.
  const canSend =
    isMobile &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function";

  const kinds: Choice<EmbedKind>[] = [
    {
      value: "reader" as const,
      label: t("website-embed-reader", { defaultValue: "Reader" }),
    },
    {
      value: "card" as const,
      label: t("website-embed-card", { defaultValue: "Card" }),
    },
    {
      value: "badge" as const,
      label: t("website-embed-badge", { defaultValue: "Badge" }),
    },
    {
      value: "icon" as const,
      label: t("website-embed-icon", { defaultValue: "Icon" }),
    },
    {
      value: "text" as const,
      label: t("website-embed-text", { defaultValue: "Text link" }),
    },
  ].filter(({ value }) => value !== "reader" || target.kind === "passage");

  return (
    <div className="sb-website-embed">
      <div className="sb-website-embed-scroll">
        <RadioGroup
          className="sb-website-embed-kinds"
          label={t("website-embed-kind", { defaultValue: "What to add" })}
          hideLabel
          value={kind}
          onChange={setKind}
          options={kinds.map((choice) => ({
            value: choice.value,
            label: (
              <>
                <EmbedKindPicture kind={choice.value} />
                {choice.label}
              </>
            ),
          }))}
        />
        <div className="sb-website-embed-main">
          <SamplePage
            kind={kind}
            code={code}
            theme={theme}
            isRtl={isRtl && !words.isEnglish}
            isZoomedOut={kind === "card" && isCorner && !isMobile}
          />
          <div className="sb-website-embed-controls">
            {canPlace && (
              <RadioGroup
                className="sb-website-embed-segments"
                label={t("website-embed-place", {
                  defaultValue: "Where it sits",
                })}
                value={inCorner ? "corner" : "page"}
                onChange={(place) => setInCorner(place === "corner")}
                options={[
                  {
                    value: "page",
                    label: t("website-embed-place-page", {
                      defaultValue: "In the page",
                    }),
                  },
                  {
                    value: "corner",
                    label: t("website-embed-place-corner", {
                      defaultValue: "In the corner",
                    }),
                  },
                ]}
              />
            )}
            {kind === "reader" && (
              <>
                <SelectField
                  label={t("share-embed-theme", { defaultValue: "Theme" })}
                  value={readerThemeId}
                  onValueChange={setReaderThemeId}
                >
                  <option value={SYSTEM_THEME_ID}>
                    {localizedThemeName(t, {
                      id: SYSTEM_THEME_ID,
                      name: "System",
                    })}
                  </option>
                  {(themes ?? [])
                    .filter(({ id }) => id !== SYSTEM_THEME_ID)
                    .map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {localizedThemeName(t, choice)}
                      </option>
                    ))}
                </SelectField>
                <p className="sb-website-embed-hint">
                  {t("website-embed-reader-hint", {
                    name,
                    defaultValue:
                      "Visitors read {{name}} without leaving your site. It opens at this chapter each time.",
                  })}
                </p>
              </>
            )}
            {kind === "text" && (
              <p className="sb-website-embed-hint">
                {t("website-embed-text-hint", {
                  defaultValue:
                    "An ordinary link in your own font and color. The best choice inside a sentence.",
                })}
              </p>
            )}
            {kind !== "reader" && kind !== "text" && (
              <>
                <RadioGroup
                  className="sb-website-embed-segments"
                  label={t("website-embed-background", {
                    defaultValue: "Your page's background",
                  })}
                  value={theme}
                  onChange={setTheme}
                  options={[
                    {
                      value: "light" as const,
                      label: t("website-embed-background-light", {
                        defaultValue: "Light",
                      }),
                    },
                    {
                      value: "dark" as const,
                      label: t("website-embed-background-dark", {
                        defaultValue: "Dark",
                      }),
                    },
                    ...(canBeAutomatic
                      ? [
                          {
                            value: "auto" as const,
                            label: t("website-embed-background-auto", {
                              defaultValue: "Automatic",
                            }),
                          },
                        ]
                      : []),
                  ]}
                />
                <Checkbox
                  checked={animates}
                  onToggled={setAnimates}
                  label={t("website-embed-animate", {
                    defaultValue: "Animate when it appears",
                  })}
                />
              </>
            )}
            {canScript && (
              <RadioGroup
                className="sb-website-embed-formats"
                label={t("website-embed-format", {
                  defaultValue: "How it's added",
                })}
                info={{
                  label: t("website-embed-format-info", {
                    defaultValue: "Compare plain HTML and the script",
                  }),
                  content: <FormatInfo />,
                }}
                value={format}
                onChange={setFormat}
                options={[
                  {
                    value: "html",
                    label: t("website-embed-format-html", {
                      defaultValue: "Plain HTML",
                    }),
                    hint: t("website-embed-format-html-hint", {
                      defaultValue:
                        "Works on any site. Search engines can follow it.",
                    }),
                  },
                  {
                    value: "script",
                    label: t("website-embed-format-script", {
                      defaultValue: "Script",
                    }),
                    hint:
                      kind === "card"
                        ? t("website-embed-format-script-card-hint", {
                            defaultValue:
                              "Can follow light and dark, and matches the page's language. Stays closed once closed.",
                          })
                        : t("website-embed-format-script-hint", {
                            defaultValue:
                              "Can follow light and dark, and matches the page's language.",
                          }),
                  },
                ]}
              />
            )}
          </div>
        </div>
        <TextInput
          multiline
          className="sb-website-embed-code"
          readOnly
          dir="ltr"
          rows={4}
          spellcheck={false}
          aria-label={t("share-embed-code", { defaultValue: "Embed code" })}
          value={code}
        />
        <a
          className="sb-website-embed-more"
          href={WIDGET_BUILDER_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("website-embed-more", {
            defaultValue:
              "More options: your own words, languages and extensions",
          })}
          <span className="sb-visually-hidden">
            {" "}
            {t("opens-in-new-tab", { defaultValue: "(opens in a new tab)" })}
          </span>
        </a>
      </div>
      <footer className="sb-website-embed-footer">
        {canSend && (
          <Button
            size="lg"
            icon="mail"
            onClick={() => void shareViaDevice({ text: code })}
          >
            {t("website-embed-send", { defaultValue: "Send code…" })}
          </Button>
        )}
        <Button
          variant="primary"
          size="lg"
          icon="content_copy"
          onClick={() => void copy()}
        >
          {t("website-embed-copy", { defaultValue: "Copy code" })}
        </Button>
      </footer>
    </div>
  );
}

interface Choice<V extends string> {
  value: V;
  label: ComponentChildren;
  hint?: string;
}

/** Radio buttons drawn as tiles, a segmented bar or a list of cards. */
function RadioGroup<V extends string>(props: {
  className: string;
  label: string;
  hideLabel?: boolean;
  /** Explains the choice, behind a button beside the label. */
  info?: { label: string; content: ComponentChildren };
  value: V;
  onChange: (value: V) => void;
  options: readonly Choice<V>[];
}) {
  const name = useId();
  const labelId = useId();
  const infoButtonRef = useRef<HTMLButtonElement>(null);
  // Lined up with the label, so it fits on a phone.
  const legendRef = useRef<HTMLLegendElement>(null);
  const [isInfoOpen, setInfoOpen] = useState(false);
  const { info } = props;
  return (
    <fieldset
      className={`sb-website-embed-group ${props.className}`}
      // Or its name would have the info button's in it.
      aria-labelledby={labelId}
    >
      <legend
        ref={legendRef}
        className={props.hideLabel ? "sb-visually-hidden" : undefined}
      >
        <span id={labelId}>{props.label}</span>
        {info && (
          <IconButton
            icon="info"
            size="sm"
            label={info.label}
            buttonRef={infoButtonRef}
            aria-haspopup="dialog"
            aria-expanded={isInfoOpen}
            onClick={() => setInfoOpen(!isInfoOpen)}
          />
        )}
      </legend>
      {info && (
        <Popover
          open={isInfoOpen}
          onClose={() => setInfoOpen(false)}
          anchorRef={legendRef}
          returnFocusRef={infoButtonRef}
          role="dialog"
          aria-label={info.label}
          className="sb-website-embed-info"
        >
          {info.content}
        </Popover>
      )}
      <div className="sb-website-embed-options">
        {props.options.map(({ value, label, hint }) => (
          <label key={value} className="sb-website-embed-option">
            <input
              type="radio"
              className={hint ? undefined : "sb-visually-hidden"}
              name={name}
              value={value}
              checked={value === props.value}
              onChange={() => props.onChange(value)}
            />
            <span className="sb-website-embed-option-text">
              <span className="sb-website-embed-option-label">{label}</span>
              {hint && <span className="sb-website-embed-hint">{hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What's good and bad about each way to add it. */
function FormatInfo() {
  const { t } = useI18n();
  return (
    <>
      <strong>
        {t("website-embed-format-html", { defaultValue: "Plain HTML" })}
      </strong>
      <ul>
        <li>
          {t("website-embed-format-info-html-fast", {
            defaultValue: "Loads faster.",
          })}
        </li>
        <li>
          {t("website-embed-format-info-html-stale", {
            defaultValue:
              "Doesn't update by itself. If your branding's name, colors or logo change, you'll need to copy the code again.",
          })}
        </li>
      </ul>
      <strong>
        {t("website-embed-format-script", { defaultValue: "Script" })}
      </strong>
      <ul>
        <li>
          {t("website-embed-format-info-script-live", {
            defaultValue:
              "Updates by itself when your branding's name, colors or logo change.",
          })}
        </li>
        <li>
          {t("website-embed-format-info-script-slow", {
            defaultValue:
              "Takes a little longer to appear, and some website editors don't allow scripts.",
          })}
        </li>
      </ul>
    </>
  );
}

/** The code running on a made-up web page. */
function SamplePage(props: {
  kind: EmbedKind;
  code: string;
  theme: WebsiteTheme;
  isRtl: boolean;
  /**
   * Shows the page smaller than it is, so it's wide enough for the corner card
   * a computer gets rather than a phone's slim bar.
   */
  isZoomedOut: boolean;
}) {
  const { kind, code, theme, isRtl } = props;
  const { t } = useI18n();
  const title = t("share-embed-preview", { defaultValue: "Preview" });
  const readerUrl =
    kind === "reader"
      ? new DOMParser()
          .parseFromString(code, "text/html")
          .querySelector("iframe")?.src
      : null;
  return (
    <div
      className="sb-website-embed-page"
      data-theme={kind === "reader" ? undefined : theme}
    >
      <div className="sb-website-embed-page-bar" aria-hidden="true">
        <MaterialIcon>public</MaterialIcon>
        {SAMPLE_ADDRESS}
      </div>
      {readerUrl ? (
        <iframe key={readerUrl} src={readerUrl} title={title} />
      ) : (
        <div className="sb-website-embed-page-view">
          <iframe
            // A new frame for each choice, so its animation plays again.
            key={code}
            className={
              props.isZoomedOut ? "sb-website-embed-zoomed-out" : undefined
            }
            srcdoc={samplePage(code, theme, isRtl)}
            sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
            title={title}
          />
        </div>
      )}
    </div>
  );
}

const line = (width: number) => `<i style="width:${width}%"></i>`;

function samplePage(code: string, theme: WebsiteTheme, isRtl: boolean): string {
  const { basePath, publicOrigin } = readInjectedConfig();
  // This build's own widget, so a preview deployment shows what it has. The
  // native apps don't come with one.
  const widgetUrl = publicOrigin
    ? WIDGET_SCRIPT_URL
    : `${window.location.origin}${basePath}/widget.js`;
  const dark =
    ":root{color-scheme:dark}body{background:#151515;color:#f4f4f4}i{background:#383838}";
  const page = [
    "*{box-sizing:border-box}body{margin:0;padding:20px;min-height:100vh;background:#fff;color:#222;font:16px/1.5 system-ui,sans-serif}",
    "a{color:inherit}i{display:block;height:8px;margin:0 0 14px;border-radius:4px;background:#dedede}.here{margin:20px 0}",
    theme === "dark"
      ? dark
      : theme === "auto"
        ? `@media(prefers-color-scheme:dark){${dark}}`
        : "",
  ].join("");
  // The widget counts how often it's shown to visitors, which this isn't, so
  // it may only reach the sites it gets books' names and brandings from.
  return `<!doctype html><html dir="${isRtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="connect-src https://bible.helloao.org https://auth.seedbible.org"><base target="_blank"><style>${page}</style></head><body>${line(46)}${line(88)}<div class="here">${code.replace(WIDGET_SCRIPT_URL, () => widgetUrl)}</div>${line(92)}${line(78)}${line(84)}</body></html>`;
}
