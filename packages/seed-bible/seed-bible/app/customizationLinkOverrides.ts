import { useSignalEffect } from "@preact/signals";
import type { SeedBibleState } from "../managers/SeedBibleStateManager";
import { drawRoundFavicon } from "./roundFavicon";

/** `rel` of the browser tab's favicon `<link>`. */
export const FAVICON_LINK_REL = "icon";
/** `rel` of the "Add to Home Screen" icon `<link>`. */
export const APPLE_TOUCH_ICON_LINK_REL = "apple-touch-icon";

export const LIGHT_SCHEME_MEDIA = "(prefers-color-scheme: light)";
export const DARK_SCHEME_MEDIA = "(prefers-color-scheme: dark)";

/** One favicon `<link>`: its `href`, and the `media` query it's for, if only some devices should use it. */
export interface CustomizationFavicon {
  href: string;
  media?: string;
}

/**
 * The favicon links for a customization whose default Light and Dark themes
 * show these logos: one link when they're the same, else one per device
 * color scheme, so the browser picks by the device's setting. A scheme with
 * no logo uses the other's. Null when neither has one. The light one, or
 * the only one, is first.
 */
export function getCustomizationFavicons(
  logos: { light: string | null; dark: string | null } | null
): CustomizationFavicon[] | null {
  const light = logos?.light || logos?.dark;
  const dark = logos?.dark || logos?.light;
  if (!light || !dark) {
    return null;
  }
  if (light === dark) {
    return [{ href: light }];
  }
  return [
    { href: light, media: LIGHT_SCHEME_MEDIA },
    { href: dark, media: DARK_SCHEME_MEDIA },
  ];
}

/**
 * Each `rel`'s original default `href`, captured the first time
 * `applyCustomizationLinkOverride` runs for it — always index.html's real
 * default at that point, since nothing else in the app ever touches these
 * two elements. Remembered so clearing an active customization can restore
 * it without hardcoding index.html's asset paths here too.
 */
const defaultHrefByRel = new Map<string, string>();

/**
 * Points the page's one `<link rel="{rel}">` at `url`, or restores its
 * original default when `url` is null. Selects by `rel`, not by an id or
 * element reference, and mutates that single element's `href` in place
 * rather than adding a second `<link>` of the same `rel` — mirrors
 * `entry-ssr.tsx`'s `stripDefaultFaviconLinks`/`stripDefaultOgImageMeta`
 * "replace, don't append" fix: browsers do not reliably prefer the *last*
 * declared icon link when there are two of the same `rel` (some use
 * whichever they fetch or parse first), so there must only ever be one to
 * begin with. SSR's own override — same `rel`, no default left in the
 * document to conflict with it (see `stripDefaultFaviconLinks`) — is exactly
 * that one element, so hydrating onto it just updates it in place too.
 */
export function applyCustomizationLinkOverride(
  rel: string,
  url: string | null
): void {
  const link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!link) {
    return;
  }
  if (!defaultHrefByRel.has(rel)) {
    defaultHrefByRel.set(rel, link.getAttribute("href") ?? "");
  }
  link.href = url ?? defaultHrefByRel.get(rel)!;
}

/**
 * Makes the page's `<link rel="icon">` tags match `favicons`, or restores the
 * original default when it's null. The first existing tag is reused (and
 * its default `href` remembered, like `applyCustomizationLinkOverride`),
 * a second is added for a second favicon, and any extra is removed, so
 * there's never a leftover default beside an override.
 */
export function applyCustomizationFavicons(
  favicons: CustomizationFavicon[] | null
): void {
  const links = Array.from(
    document.querySelectorAll<HTMLLinkElement>(
      `link[rel="${FAVICON_LINK_REL}"]`
    )
  );
  const first = links[0];
  if (!first) {
    return;
  }
  if (!defaultHrefByRel.has(FAVICON_LINK_REL)) {
    defaultHrefByRel.set(FAVICON_LINK_REL, first.getAttribute("href") ?? "");
  }
  const wanted = favicons ?? [
    { href: defaultHrefByRel.get(FAVICON_LINK_REL)! },
  ];
  let previous: HTMLLinkElement | undefined;
  wanted.forEach((favicon, index) => {
    let link = links[index];
    if (!link) {
      link = document.createElement("link");
      link.rel = FAVICON_LINK_REL;
      previous!.after(link);
    }
    link.href = favicon.href;
    if (favicon.media) {
      link.media = favicon.media;
    } else {
      link.removeAttribute("media");
    }
    previous = link;
  });
  links.slice(wanted.length).forEach((link) => link.remove());
}

/**
 * Keeps the browser tab's favicon and apple-touch-icon in sync with the
 * active customization's logos on the client. `entry-ssr.tsx`'s meta block
 * only covers the initial SSR response — without this, the tab icon would
 * stay stuck on whatever that first response had (or the site default)
 * through any later change: previewing a logo in the customization editor,
 * or a `?customization=` link whose SSR load timed out and only resolved
 * after the client made its own attempt.
 *
 * A no-op during SSR (`preact-render-to-string` never runs effects, so this
 * never touches a nonexistent `document` there), which is also why
 * entry-ssr.tsx still needs its own separate meta-block override for the
 * initial response.
 */
export function useCustomizationLinkOverrides(state: SeedBibleState): void {
  useSignalEffect(() => {
    const favicons = state.app.customizationFavicons.value;
    applyCustomizationFavicons(favicons);
    const logos = state.customizations.activeSchemeLogoUrls.value;
    const backdrops = state.customizations.activeSchemeLogoBackdrops.value;
    if (!favicons || !logos || !backdrops) {
      return;
    }
    // The square favicon shows until the round one is drawn, and stays if it
    // can't be.
    let current = true;
    void getRoundFavicons(logos, backdrops).then((round) => {
      if (current && round) {
        applyCustomizationFavicons(round);
      }
    });
    return () => {
      current = false;
    };
  });
  useSignalEffect(() => {
    applyCustomizationLinkOverride(
      APPLE_TOUCH_ICON_LINK_REL,
      state.app.customizationAppleTouchIcon.value
    );
  });
}

/** Each logo and backdrop's round favicon, drawn once a page. */
const roundFaviconCache = new Map<string, Promise<string | null>>();

function roundFaviconFor(
  logoUrl: string,
  backdrop: string[]
): Promise<string | null> {
  const key = JSON.stringify([logoUrl, backdrop]);
  let favicon = roundFaviconCache.get(key);
  if (!favicon) {
    favicon = drawRoundFavicon(logoUrl, backdrop);
    roundFaviconCache.set(key, favicon);
  }
  return favicon;
}

/**
 * The round favicons for each device color scheme (see `drawRoundFavicon`),
 * or null when either can't be drawn, so the scheme pair never mixes round
 * and square.
 */
async function getRoundFavicons(
  logos: { light: string | null; dark: string | null },
  backdrops: { light: string[]; dark: string[] }
): Promise<CustomizationFavicon[] | null> {
  const light = logos.light || logos.dark;
  const dark = logos.dark || logos.light;
  if (!light || !dark) {
    return null;
  }
  const [lightFavicon, darkFavicon] = await Promise.all([
    roundFaviconFor(light, backdrops.light),
    roundFaviconFor(dark, backdrops.dark),
  ]);
  return lightFavicon && darkFavicon
    ? getCustomizationFavicons({ light: lightFavicon, dark: darkFavicon })
    : null;
}
