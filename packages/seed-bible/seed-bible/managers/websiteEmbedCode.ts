/**
 * Writes the code that links someone's website to Seed Bible, for the share
 * sheet's "Add to a website". The plain HTML is the same as the widget builder
 * on the docs site writes (bible-api's `docs/.vuepress/seedBibleEmbed.ts`), so
 * a change to how it looks belongs in both. `widget.js` and its attributes are
 * in `docs/website-widget.md`.
 */
import escapeHtml from "escape-html";
import { getContrastRatio } from "./colorContrast";
import { InterpolateHexColors } from "./Colors";
import type { WebsiteBranding, WebsitePalette } from "./websiteBranding";
import { WIDGET_BRANDING_PARAM } from "../widget/liveBranding";
import { DARK_WEBSITE_PALETTE, LIGHT_WEBSITE_PALETTE } from "./websiteBranding";
import { aroundName, SEED_BIBLE_NAME, withName } from "../widget/widgetWords";

/** What someone is putting on their website. */
export type WebsiteTarget =
  | {
      kind: "passage";
      bookId: string;
      bookName: string;
      chapter: number;
      /** The verses to highlight, like "28" or "1-4,9", or null. */
      verses: string | null;
      translationId: string;
    }
  | {
      kind: "playlist" | "readingPlan" | "profile";
      name: string;
      description: string | null;
      imageUrl: string | null;
    };

/** `corner-` ones float in the bottom corner of the window. */
export type HtmlLayout =
  | "badge"
  | "card"
  | "icon"
  | "text"
  | "corner-card"
  | "corner-icon";
export type ScriptLayout = "widget" | "inline" | "icon-widget" | "icon-inline";
/** What it sits on. `auto` follows the visitor's light or dark setting. */
export type WebsiteTheme = "light" | "dark" | "auto";

export interface WebsitePicture {
  url: string;
  style: "cover" | "round";
}

export interface HtmlEmbedOptions {
  layout: HtmlLayout;
  /** `auto` only where {@link canHtmlFollowTheme} says so. */
  theme: WebsiteTheme;
  animated: boolean;
  href: string;
  /** The card's own words. */
  heading: string;
  message: string;
  linkText: string;
  /** What it opens, such as "John 3", for screen readers and search engines. */
  subject: string;
  branding: WebsiteBranding | null;
  /** The card's picture in place of the logo, or null. */
  picture: WebsitePicture | null;
  words: {
    /** With `{{name}}` where the name goes. */
    open: string;
    openShort: string;
    dismiss: string;
  };
  isRtl: boolean;
}

export interface ScriptEmbedOptions {
  layout: ScriptLayout;
  theme: WebsiteTheme;
  animated: boolean;
  link: string;
  /** The card's words, or null for the widget's, in the page's language. */
  heading: string | null;
  message: string | null;
  /** Its look for when the widget can't load the current one. */
  branding: WebsiteBranding | null;
  /** The Custom Branding the widget looks up each time, or null. */
  brandingLocator: string | null;
  picture: WebsitePicture | null;
}

export const WIDGET_SCRIPT_URL = "https://seedbible.org/widget.js";
/** Where the docs site serves the badges, for other sites to show. */
export const BADGES_URL = "https://bible.helloao.org/docs/badges/";

/** The badge's own images have these words in them. */
const BADGE_IMAGE_WORDS = "Open in {{name}}";
/** Past this, a name is smaller so that it fits on one line of the card. */
const LONG_NAME_LENGTH = 20;

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const STILL = "(prefers-reduced-motion: reduce)";
/** If a website editor removes this, it shows where it was pasted. */
const CORNER =
  "position: fixed; inset: auto 16px 16px auto; z-index: 2147483000";
const POP =
  "@keyframes seed-bible-pop { from { opacity: 0; transform: scale(.4) } }";

type Named = (part: string) => string;

const brandName = (branding: WebsiteBranding | null) =>
  branding?.name ?? SEED_BIBLE_NAME;

const inkOn = (background: string) =>
  getContrastRatio("#ffffff", background) >=
  getContrastRatio("#111111", background)
    ? "white"
    : "black";

const mix = (from: string, to: string, amount: number) =>
  InterpolateHexColors(from, to, amount);

const isIconLayout = (layout: HtmlLayout) =>
  layout === "icon" || layout === "corner-icon";

/**
 * Whether it can be one of the ready-made images. Those have Seed Bible's icon
 * on them, and the badge's its English words.
 */
const usesImage = ({
  layout,
  branding,
  words,
}: Pick<HtmlEmbedOptions, "layout" | "branding" | "words">) =>
  isIconLayout(layout)
    ? !branding?.logo && !branding?.colors
    : layout === "badge" && !branding && words.open === BADGE_IMAGE_WORDS;

/**
 * Whether the plain HTML can follow the visitor's light or dark setting. Only
 * the images can: the rest is drawn with inline styles, which can't.
 */
export const canHtmlFollowTheme = usesImage;

/**
 * A logo pops up whole, so what follows needn't wait as long as it does for
 * Seed Bible's mark to grow.
 */
function timing(hasLogo: boolean) {
  const wait = hasLogo ? 0.6 : 1.05;
  return {
    wait,
    after: (seconds: number) => Number((wait + seconds).toFixed(2)),
    pop: hasLogo
      ? `
  .seed-bible-logo { animation: seed-bible-pop .4s cubic-bezier(.34,1.56,.64,1) .1s backwards }`
      : "",
  };
}

/** The widget's own animation of its card, with the same timings. */
function cardAnimation(isRtl: boolean, hasLogo: boolean): string {
  const { wait, after, pop } = timing(hasLogo);
  const start = hasLogo ? 34 : 39;
  const from = isRtl ? `${32 - start}px` : `calc(100% - ${start}px)`;
  return `@media (prefers-reduced-motion: no-preference) {
  .seed-bible-card { animation: seed-bible-fade .15s ease-out backwards, seed-bible-open 1s ${wait}s backwards }
  .seed-bible-mark { position: relative; animation: seed-bible-slide .55s cubic-bezier(.65,0,.2,1) ${wait}s backwards }
  .seed-bible-words, .seed-bible-arrow { animation: seed-bible-fade .35s ease-out ${after(0.4)}s backwards }${pop}
}
@keyframes seed-bible-fade { from { opacity: 0 } }
@keyframes seed-bible-slide { from { inset-inline-start: ${from} } to { inset-inline-start: 0 } }
@keyframes seed-bible-open {
  0% { clip-path: inset(calc(100% - 60px) 0 0 calc(100% - 64px) round 13px); animation-timing-function: cubic-bezier(.65,0,.2,1) }
  55% { clip-path: inset(calc(100% - 60px) 0 0 0 round 13px); animation-timing-function: cubic-bezier(.2,.8,.2,1) }
  100% { clip-path: inset(-40px round 13px) }
}`;
}

/**
 * On a phone the corner card is a slim bar, like the widget's, so it covers
 * less of the page. `!important` is what beats the inline styles.
 */
const SLIM_BAR = `@media (max-width: 600px) {
  .seed-bible-card[open] { display: flex; align-items: center }
  .seed-bible-top { flex: 1; align-items: center; min-width: 0; padding: 10px 12px !important }
  .seed-bible-top img { width: 36px !important; height: 36px !important }
  .seed-bible-top a { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; font-size: 14px !important }
  .seed-bible-message, .seed-bible-words, .seed-bible-mark, .seed-bible-arrow { display: none !important }
  .seed-bible-short, .seed-bible-brand { display: block !important }
  .seed-bible-bar { flex: none; min-height: 44px; box-sizing: border-box; padding: 0 18px !important; border-radius: 10px !important }
  .seed-bible-brand { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
  .seed-bible-close { position: static !important }
}`;

/** The slim bar widens from its icon instead. */
function slimBarAnimation(isRtl: boolean): string {
  const [right, left] = isRtl
    ? ["13px", "calc(100% - 49px)"]
    : ["calc(100% - 49px)", "13px"];
  return `@media (max-width: 600px) and (prefers-reduced-motion: no-preference) {
  .seed-bible-card { animation-name: seed-bible-fade, seed-bible-widen; animation-duration: .15s, .55s; animation-timing-function: ease-out, cubic-bezier(.65,0,.2,1) }
  .seed-bible-picture { animation: seed-bible-pop .4s cubic-bezier(.34,1.56,.64,1) .1s backwards }
}
@keyframes seed-bible-widen {
  from { clip-path: inset(calc(50% - 18px) ${right} calc(50% - 18px) ${left} round 8px) }
  to { clip-path: inset(-40px round 13px) }
}`;
}

function badgeAnimation(isIcon: boolean, hasLogo: boolean): string {
  const { wait, after, pop } = timing(hasLogo);
  const box = "seed-bible-box .25s cubic-bezier(.34,1.56,.64,1) backwards";
  const boxFrames =
    "@keyframes seed-bible-box { from { opacity: 0; transform: scale(.6) } }";
  const popFrames = hasLogo ? `\n${POP}` : "";
  if (isIcon) {
    return `@media (prefers-reduced-motion: no-preference) {
  .seed-bible-badge { animation: ${box} }${pop}
}
${boxFrames}${popFrames}`;
  }
  return `@media (prefers-reduced-motion: no-preference) {
  .seed-bible-badge { animation: ${box}, seed-bible-widen-badge .55s cubic-bezier(.65,0,.2,1) ${wait}s backwards }
  .seed-bible-badge .seed-bible-mark { position: relative; animation: seed-bible-slide-badge .55s cubic-bezier(.65,0,.2,1) ${wait}s backwards }
  .seed-bible-badge .seed-bible-words { animation: seed-bible-fade-badge .35s ease-out ${after(0.25)}s backwards }${pop}
}
${boxFrames}
@keyframes seed-bible-fade-badge { from { opacity: 0 } }
@keyframes seed-bible-slide-badge { from { inset-inline-start: calc(50% - ${hasLogo ? 17 : 22}px) } to { inset-inline-start: 0 } }
@keyframes seed-bible-widen-badge { from { clip-path: inset(0 calc(50% - 32px) round 10px) } to { clip-path: inset(0 0 round 10px) } }${popFrames}`;
}

const image = (
  file: string,
  width: number,
  height: number,
  { alt = "", style = "", attributes = "" } = {}
) =>
  `<img${attributes} src="${BADGES_URL}${file}.svg" alt="${escapeHtml(alt)}" width="${width}" height="${height}" style="display: block; flex: none; width: ${width}px; height: ${height}px; margin: 0${style}">`;

/**
 * Draws one of our images. When animated, it grows, except for those who want
 * less motion. `named` gives the class of a part that moves.
 */
const drawer =
  (animated: boolean, named: Named) =>
  (
    file: string,
    width: number,
    height: number,
    { part = "", alt = "" } = {}
  ): string[] => {
    const attributes = part && named(part);
    return animated
      ? [
          `<picture${attributes} style="flex: none">`,
          `  <source media="${STILL}" srcset="${BADGES_URL}${file}.svg">`,
          `  ${image(`${file}-animated`, width, height, { alt })}`,
          "</picture>",
        ]
      : [image(file, width, height, { alt, attributes })];
  };

const picture = (
  url: string,
  size: number,
  look: string,
  { alt = "", attributes = "" } = {}
) =>
  `<img${attributes} src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" width="${size}" height="${size}" referrerpolicy="no-referrer" style="display: block; flex: none; box-sizing: border-box; width: ${size}px; height: ${size}px; margin: 0; ${look}">`;

/** The logo on a button, on the color it was made for. */
const logoTile = (url: string, background: string, named: Named) => [
  `<span${named("mark")} style="flex: none">`,
  `  ${picture(url, 36, `padding: 4px; border-radius: 8px; background: ${background}; object-fit: contain`, { attributes: named("logo") })}`,
  "</span>",
];

/** "Open in" over "Seed Bible", say. */
function badgeWords(
  { words, branding }: Pick<HtmlEmbedOptions, "words" | "branding">,
  named: Named
): string[] {
  const name = brandName(branding);
  const { above, below } = aroundName(words.open);
  const small = (part: string) =>
    part && `<span style="font-size: 12px">${escapeHtml(part)}</span>`;
  return [
    `<span${named("words")} style="display: flex; flex-direction: column; gap: 1px; line-height: 1.2">`,
    ...[
      small(above),
      `<span${named("name")} style="font-size: ${name.length > LONG_NAME_LENGTH ? 15 : 19}px; font-weight: 700; line-height: 1.15; letter-spacing: -0.02em">${escapeHtml(name)}</span>`,
      small(below),
    ]
      .filter(Boolean)
      .map((line) => `  ${line}`),
    "</span>",
  ];
}

const logoFor = (branding: WebsiteBranding | null, isDark: boolean) =>
  (isDark && branding?.logo?.darkUrl) || (branding?.logo?.url ?? null);

const paletteFor = (
  branding: WebsiteBranding | null,
  isDark: boolean
): WebsitePalette =>
  branding?.colors?.[isDark ? "dark" : "light"] ??
  (isDark ? DARK_WEBSITE_PALETTE : LIGHT_WEBSITE_PALETTE);

const indent = (lines: string[], spaces: number) =>
  lines.map((line) => " ".repeat(spaces) + line);

function buildCard(options: HtmlEmbedOptions): string {
  const { animated, branding, heading, isRtl, message, words } = options;
  const href = escapeHtml(options.href);
  const inCorner = options.layout === "corner-card";
  const isDark = options.theme === "dark";
  const { background, text, button, buttonText } = paletteFor(branding, isDark);
  const [muted, border] = branding?.colors
    ? [mix(text, background, 0.25), mix(text, background, 0.8)]
    : isDark
      ? ["#bdbdbd", "#3f3f3f"]
      : ["#575757", "#dadada"];
  const named: Named = (name) =>
    animated || inCorner ? ` class="seed-bible-${name}"` : "";
  const ink = inkOn(button);
  const draw = drawer(animated, named);
  const logo = logoFor(branding, isDark);
  const name = brandName(branding);
  const icon = `seed-bible-icon-${isDark ? "white" : "black"}`;
  const attributes = named("picture");
  const top = options.picture
    ? [
        picture(
          options.picture.url,
          44,
          `border-radius: ${options.picture.style === "round" ? "50%" : "9px"}; object-fit: cover`,
          { attributes }
        ),
      ]
    : logo
      ? [picture(logo, 44, "object-fit: contain", { attributes })]
      : // Only the slim bar starts from this one.
        inCorner
        ? draw(icon, 44, 44)
        : [image(icon, 44, 44)];
  const css = [
    animated && cardAnimation(isRtl, logo !== null),
    inCorner && SLIM_BAR,
    inCorner && animated && slimBarAnimation(isRtl),
    animated && (logo || options.picture) && POP,
  ].filter((rules): rules is string => Boolean(rules));
  // A dialog can be closed without a script. This one is open from the start,
  // and leaves the rest of the page usable.
  const tag = inCorner
    ? `dialog open aria-label="${escapeHtml(heading)}"`
    : "div";
  const placement = inCorner
    ? `${CORNER}; width: calc(100% - 32px); height: auto; margin: 0; padding: 0; `
    : "";
  return [
    ...(css.length ? ["<style>", ...css, "</style>"] : []),
    `<${tag}${named("card")}${isRtl ? ' dir="rtl"' : ""} style="${placement}box-sizing: border-box; max-width: 360px; border: 1px solid ${border}; border-radius: 14px; background: ${background}; color: ${text}; font: 14px/1.4 ${FONT}; text-align: start; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18)">`,
    `  <div${named("top")} style="display: flex; gap: 12px; padding: 16px${inCorner ? "; padding-inline-end: 44px" : ""}">`,
    ...indent(top, 4),
    '    <div style="min-width: 0; overflow-wrap: anywhere">',
    // A link too, because search engines go by a link's own words.
    `      <a href="${href}" dir="auto" style="color: inherit; font-size: 16px; font-weight: 700; line-height: 1.25; text-decoration: none">${escapeHtml(heading)}</a>`,
    `      <div${named("message")} dir="auto" style="margin-top: 4px; color: ${muted}">${escapeHtml(message)}</div>`,
    // For the slim bar, whose button is too small for the name.
    ...(inCorner && !name.startsWith(heading)
      ? [
          `      <div class="seed-bible-brand" style="display: none; margin-top: 2px; color: ${muted}; font-size: 12px; font-weight: 600">${escapeHtml(name)}</div>`,
        ]
      : []),
    "    </div>",
    "  </div>",
    `  <a${named("bar")} href="${href}" style="display: flex; align-items: center; gap: 14px; padding: 12px 16px; border-radius: 0 0 13px 13px; background: ${button}; color: ${buttonText}; text-decoration: none">`,
    ...indent(
      logo
        ? logoTile(logo, background, named)
        : draw(`seed-bible-mark-${ink}`, 47, 25, { part: "mark" }),
      4
    ),
    ...indent(badgeWords(options, named), 4),
    ...(inCorner
      ? [
          `    <span class="seed-bible-short" style="display: none; font-size: 15px; font-weight: 700">${escapeHtml(words.openShort)}</span>`,
        ]
      : []),
    `    <span${named("arrow")} style="flex: none; margin-inline-start: auto">${image(`arrow-${ink}`, 18, 18, { style: isRtl ? "; transform: scaleX(-1)" : "" })}</span>`,
    "  </a>",
    ...(inCorner
      ? [
          `  <form${named("close")} method="dialog" style="position: absolute; top: 4px; inset-inline-end: 4px; margin: 0">`,
          `    <button aria-label="${escapeHtml(words.dismiss)}" style="width: 40px; height: 40px; margin: 0; padding: 0; border: 0; border-radius: 50%; background: transparent; color: ${muted}; font: 20px/1 system-ui, sans-serif; cursor: pointer">×</button>`,
          "  </form>",
        ]
      : []),
    `</${inCorner ? "dialog" : "div"}>`,
  ].join("\n");
}

/** What the badge or icon does and opens, starting with the badge's words. */
const labelOf = ({ words, branding, subject }: HtmlEmbedOptions) =>
  `${withName(words.open, brandName(branding))}: ${subject}`;

/** The badge or icon where there's no ready-made image of it. */
function buildDrawnBadge(options: HtmlEmbedOptions): string {
  const { animated, branding, isRtl, layout, words } = options;
  const isDark = options.theme === "dark";
  const { background, text, button, buttonText } = paletteFor(branding, isDark);
  const isCorner = layout === "corner-icon";
  const isIcon = isIconLayout(layout);
  const label = labelOf(options);
  const named: Named = (part) =>
    animated ? ` class="seed-bible-${part}"` : "";
  const draw = drawer(animated, named);
  const mark = `seed-bible-mark-${inkOn(button)}`;
  const size = isCorner ? 56 : 48;
  const logo = logoFor(branding, isDark);
  // A logo fills the icon, so that takes the color it was made for.
  const box =
    isIcon && logo
      ? `border: 1px solid ${mix(text, background, 0.8)}; background: ${background}`
      : `background: ${button}`;
  const style = [
    isCorner && CORNER,
    `display: inline-flex; align-items: center; ${isIcon ? "justify-content: center" : "gap: 14px"}; box-sizing: border-box`,
    isIcon
      ? `width: ${size}px; height: ${size}px`
      : "min-height: 64px; max-width: 100%; padding-block: 8px; padding-inline: 18px 20px",
    `border-radius: ${isCorner ? "50%" : "10px"}; ${box}; color: ${buttonText}`,
    isCorner && "box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18)",
    !isIcon &&
      `font: 14px/1.4 ${FONT}; text-align: start; text-decoration: none`,
  ]
    .filter(Boolean)
    .join("; ");
  const contents = isIcon
    ? logo
      ? [
          picture(logo, isCorner ? 34 : 32, "object-fit: contain", {
            alt: label,
            attributes: named("logo"),
          }),
        ]
      : draw(mark, 32, 17, { alt: label })
    : [
        ...(logo
          ? logoTile(logo, background, named)
          : draw(mark, 47, 25, { part: "mark" })),
        ...badgeWords(options, named),
      ];
  // An icon has no words, so its tooltip says what it does.
  const naming = isIcon
    ? ` title="${escapeHtml(withName(words.open, brandName(branding)))}"`
    : `${isRtl ? ' dir="rtl"' : ""} aria-label="${escapeHtml(label)}"`;
  return [
    ...(animated
      ? ["<style>", badgeAnimation(isIcon, logo !== null), "</style>"]
      : []),
    `<a${named("badge")} href="${escapeHtml(options.href)}"${naming} style="${style}">`,
    ...indent(contents, 2),
    "</a>",
  ].join("\n");
}

const BADGE_IMAGES = {
  badge: { file: "open-in-seed-bible", width: 194, height: 64 },
  icon: { file: "seed-bible-icon", width: 48, height: 48 },
  "corner-icon": { file: "seed-bible-icon-round", width: 56, height: 56 },
};

function buildImageBadge(
  options: HtmlEmbedOptions,
  { file, width, height }: { file: string; width: number; height: number }
): string {
  const { animated, branding, layout, theme, words } = options;
  const src = (ink: "black" | "white", moves = animated) =>
    `${BADGES_URL}${file}-${ink}${moves ? "-animated" : ""}.svg`;
  const ink = theme === "dark" ? "white" : "black";
  const isCorner = layout === "corner-icon";
  const shadow = isCorner
    ? ' style="display: block; filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.18))"'
    : "";
  const img = `<img src="${src(ink)}" alt="${escapeHtml(labelOf(options))}" width="${width}" height="${height}"${shadow}>`;
  const dark = "(prefers-color-scheme: dark)";
  // Browsers don't reliably tell an image that the visitor wants less motion,
  // so the page picks the still one. The first match is used.
  const sources: [media: string, file: string][] = [];
  if (animated) {
    if (theme === "auto") {
      sources.push([`${STILL} and ${dark}`, src("white", false)]);
    }
    sources.push([STILL, src(ink, false)]);
  }
  if (theme === "auto") {
    sources.push([dark, src("white")]);
  }
  const corner = isCorner
    ? ` title="${escapeHtml(withName(words.open, brandName(branding)))}" style="${CORNER}"`
    : "";
  return [
    `<a href="${escapeHtml(options.href)}"${corner}>`,
    ...(sources.length
      ? [
          "  <picture>",
          ...sources.map(
            ([media, source]) =>
              `    <source media="${media}" srcset="${source}">`
          ),
          `    ${img}`,
          "  </picture>",
        ]
      : [`  ${img}`]),
    "</a>",
  ].join("\n");
}

/** A link in plain HTML, with any styles inline, that needs no script. */
export function buildWebsiteHtml(options: HtmlEmbedOptions): string {
  const { layout } = options;
  switch (layout) {
    case "text":
      return `<a href="${escapeHtml(options.href)}">${escapeHtml(options.linkText)}</a>`;
    case "card":
    case "corner-card":
      return buildCard(options);
    default:
      return usesImage(options)
        ? buildImageBadge(options, BADGE_IMAGES[layout])
        : buildDrawnBadge(options);
  }
}

/** The `<script>` tag for `widget.js`. */
export function buildWebsiteScript(options: ScriptEmbedOptions): string {
  const { branding, layout, theme } = options;
  const isCard = layout === "widget";
  const paletteText = (palette: WebsitePalette | undefined) =>
    palette &&
    [palette.background, palette.text, palette.button, palette.buttonText].join(
      " "
    );
  const colors = paletteText(branding?.colors?.light);
  const darkColors = paletteText(branding?.colors?.dark);
  const attributes: [string, string | false | null | undefined][] = [
    [
      "src",
      options.brandingLocator
        ? `${WIDGET_SCRIPT_URL}?${new URLSearchParams({ [WIDGET_BRANDING_PARAM]: options.brandingLocator })}`
        : WIDGET_SCRIPT_URL,
    ],
    ["data-link", options.link],
    ["data-heading", isCard && options.heading],
    ["data-message", isCard && options.message],
    ["data-name", branding?.name],
    ["data-logo", branding?.logo?.url],
    ["data-dark-logo", branding?.logo?.darkUrl],
    ["data-image", isCard && options.picture?.url],
    ["data-image-style", isCard && options.picture?.style],
    ["data-colors", colors],
    ["data-dark-colors", darkColors !== colors && darkColors],
    ["data-layout", !isCard && layout],
    ["data-animate", options.animated && "true"],
    ["data-theme", theme !== "auto" && theme],
  ];
  return [
    "<script",
    ...attributes.flatMap(([name, value]) =>
      value ? [`  ${name}="${escapeHtml(value)}"`] : []
    ),
    "  async",
    "></script>",
  ].join("\n");
}
