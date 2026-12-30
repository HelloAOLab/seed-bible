// @vitest-environment jsdom
import {
  acceptLanguageRedirect,
  blockOnAppStylesheets,
  legacyReadingUrlRedirect,
  showcaseLinkRedirect,
  sharedPageQueryRedirect,
  render,
  stripDefaultOgImageMeta,
  todayPageRedirect,
} from "../../../standalone/entry-ssr";
import { DEFAULT_APP_CONFIG } from "@packages/seed-bible/seed-bible/app/appConfig";
import {
  aabBooks,
  createDefaultManagerResponseMap,
  createResponse,
  makeChapter,
  makeUrl,
} from "../seed-bible/managers/testUtils/mockBibleApiData";
import { makeStylesheetsNonBlocking } from "../../../script/lib/inlineCriticalCss";
import { buildChapterUrl } from "../../../script/lib/sitemap";
import { resetSsrTranslationsCacheForTests } from "../../../standalone/ssrTranslationsCache";
import { resetSsrApiResponseCacheForTests } from "../../../standalone/ssrApiResponseCache";
import i18n from "i18next";

describe("blockOnAppStylesheets", () => {
  it("undoes the build's non-blocking load for the app's own stylesheets only", () => {
    const built = makeStylesheetsNonBlocking(
      '<link rel="stylesheet" crossorigin href="https://assets.test/assets/index-abc.css">'
    );
    expect(built).toContain('rel="preload"');
    const font =
      '<link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Roboto" onload="this.onload=null;this.rel=\'stylesheet\'" />';
    const fontFile =
      '<link rel="preload" as="font" type="font/woff2" href="/font.woff2" />';

    const html = blockOnAppStylesheets(`${font}${fontFile}${built}`);

    expect(html).toContain(`${font}${fontFile}`);
    expect(html.slice(font.length + fontFile.length)).toMatch(
      /^<link rel="stylesheet" crossorigin href="https:\/\/assets\.test\/assets\/index-abc\.css" onerror="[^"]*">/
    );
  });
});

describe("showcaseLinkRedirect", () => {
  it("sends an old showcase link to the showcase's own page", () => {
    expect(
      showcaseLinkRedirect(
        "/en/today?customization=owner.customization_grace&showcase=tok_123",
        "",
        []
      )
    ).toBe("/en/showcase/tok_123");
  });

  it("picks the visitor's language when the link names none", () => {
    expect(
      showcaseLinkRedirect(
        "/?customization=owner.customization_grace&showcase=tok_123",
        "",
        ["es-MX", "en"]
      )
    ).toBe("/es/showcase/tok_123");
  });

  it("sends a link that names no language to the visitor's", () => {
    expect(showcaseLinkRedirect("/showcase/tok_123", "", ["es-MX", "en"])).toBe(
      "/es/showcase/tok_123"
    );
    expect(showcaseLinkRedirect("/showcase/tok_123", "", [])).toBe(
      "/en/showcase/tok_123"
    );
  });

  it("leaves every other link alone", () => {
    expect(
      showcaseLinkRedirect("/en/today?customization=owner.c", "", [])
    ).toBeNull();
    expect(
      showcaseLinkRedirect("/en/BSB/john/3?showcase=tok_123", "", [])
    ).toBeNull();
    expect(showcaseLinkRedirect("/en/showcase/tok_123", "", [])).toBeNull();
  });
});

describe("sharedPageQueryRedirect", () => {
  it("sends an old playlist share link to the playlist's own page", () => {
    expect(
      sharedPageQueryRedirect(
        "/en/AAB/genesis/1?playlist=user-1.playlist_abc",
        ""
      )
    ).toBe("/en/playlist/user-1.playlist_abc");
  });

  it("keeps the language the link was shared in", () => {
    expect(
      sharedPageQueryRedirect("/es/spa_onbv/john/3?playlist=u.p", "")
    ).toBe("/es/playlist/u.p");
  });

  it("uses the translation's language when the path names none", () => {
    expect(sharedPageQueryRedirect("/spa_onbv/john/3?playlist=u.p", "")).toBe(
      "/es/playlist/u.p"
    );
  });

  it("falls back to English for a bare root link", () => {
    expect(sharedPageQueryRedirect("/?playlist=u.p", "")).toBe(
      "/en/playlist/u.p"
    );
  });

  it("uses ?lang= on a legacy query-param link", () => {
    expect(
      sharedPageQueryRedirect("/?book=JHN&chapter=3&lang=fr&playlist=u.p", "")
    ).toBe("/fr/playlist/u.p");
  });

  it("keeps the deployment prefix and unrelated params, dropping reading-position ones", () => {
    expect(
      sharedPageQueryRedirect(
        "/b/dev/en/AAB/genesis/1?playlist=u.p&customization=o.c&translation=NIV",
        "/b/dev"
      )
    ).toBe("/b/dev/en/playlist/u.p?customization=o.c");
  });

  it("sends an old playback URL to the playing path, with the step made 1-based", () => {
    expect(
      sharedPageQueryRedirect(
        "/en/AAB/exodus/2?playlist=u.p&playlistStep=3",
        ""
      )
    ).toBe("/en/playlist/u.p/-/4");
  });

  it("starts an old playback URL with an unreadable step at the first step", () => {
    expect(
      sharedPageQueryRedirect(
        "/en/AAB/exodus/2?playlist=u.p&playlistStep=x",
        ""
      )
    ).toBe("/en/playlist/u.p/-/1");
  });

  it("sends an old reading plan share link to the plan's own page", () => {
    expect(
      sharedPageQueryRedirect("/es/spa_onbv/john/3?readingPlan=u.plan_1", "")
    ).toBe("/es/reading-plan/u.plan_1");
  });

  it("leaves a URL without ?playlist= or ?readingPlan= alone", () => {
    expect(sharedPageQueryRedirect("/en/AAB/genesis/1", "")).toBeNull();
    expect(
      sharedPageQueryRedirect("/en/AAB/genesis/1?playlist=", "")
    ).toBeNull();
    expect(
      sharedPageQueryRedirect("/en/AAB/genesis/1?readingPlan=", "")
    ).toBeNull();
  });
});

describe("legacyReadingUrlRedirect", () => {
  describe("already the canonical shape", () => {
    it("leaves an already-explicit 4-segment path alone", () => {
      expect(legacyReadingUrlRedirect("/en/NIV/john/3", "")).toBeNull();
      expect(legacyReadingUrlRedirect("/es/spa_onbv/john/3", "")).toBeNull();
    });

    it("declines a 3-segment path — it has no explicit language to correct deterministically", () => {
      // That's `acceptLanguageRedirect`'s job (a 302), even when the book
      // is already an exact match.
      expect(legacyReadingUrlRedirect("/AAB/john/3", "")).toBeNull();
    });

    it("corrects a typo in an already-explicit 4-segment path without disturbing its language", () => {
      expect(legacyReadingUrlRedirect("/en/AAB/senesis/1", "")).toBe(
        "/en/AAB/genesis/1"
      );
      expect(legacyReadingUrlRedirect("/en/AAB/john/3", "")).toBeNull();
    });

    // Aliases and casing still canonicalize. Junk prefixes that used to match
    // via the old "typed text starts with book key" fallback (luke-skywalker,
    // genocide, …) no longer resolve — they 404 instead of being indexed.
    it.each([
      ["/en/AAB/gen/1", "/en/AAB/genesis/1"],
      ["/en/AAB/Genesis/1", "/en/AAB/genesis/1"],
    ])("canonicalizes %s -> %s", (from, to) => {
      expect(legacyReadingUrlRedirect(from, "")).toBe(to);
    });

    it.each([
      "/en/AAB/luke-skywalker/1",
      "/en/AAB/genocide/1",
      "/en/AAB/mark-twain/1",
      "/en/AAB/acts-of-congress/1",
    ])("does not resolve junk book prefix %s", (from) => {
      expect(legacyReadingUrlRedirect(from, "")).toBeNull();
    });

    it("canonicalizes a zero-padded chapter and a trailing slash", () => {
      expect(legacyReadingUrlRedirect("/en/AAB/john/03", "")).toBe(
        "/en/AAB/john/3"
      );
      expect(legacyReadingUrlRedirect("/en/AAB/john/3/", "")).toBe(
        "/en/AAB/john/3"
      );
    });

    it("lowercases the language segment", () => {
      expect(legacyReadingUrlRedirect("/EN/NIV/john/3", "")).toBe(
        "/en/NIV/john/3"
      );
    });

    it("does not redirect a book it cannot resolve at all", () => {
      // Falls through to render()'s 404 instead of guessing a target.
      expect(legacyReadingUrlRedirect("/en/AAB/notabook/1", "")).toBeNull();
    });

    // Regression for the review at #1547: decodeURIComponent throws a
    // URIError on a malformed percent-escape rather than returning a
    // best-effort string. Same fallthrough as any other unresolved book —
    // no redirect, no thrown exception.
    it("does not throw for a malformed percent-escape, and does not redirect it", () => {
      expect(() => legacyReadingUrlRedirect("/en/AAB/%/1", "")).not.toThrow();
      expect(legacyReadingUrlRedirect("/en/AAB/%/1", "")).toBeNull();
    });

    it("preserves unrelated query params", () => {
      expect(legacyReadingUrlRedirect("/en/AAB/senesis/1?verse=5", "")).toBe(
        "/en/AAB/genesis/1?verse=5"
      );
    });

    it("strips and re-applies the deployment basePath", () => {
      expect(
        legacyReadingUrlRedirect("/b/branch-x/en/AAB/senesis/1", "/b/branch-x")
      ).toBe("/b/branch-x/en/AAB/genesis/1");
      expect(
        legacyReadingUrlRedirect("/b/branch-x/en/AAB/genesis/1", "/b/branch-x")
      ).toBeNull();
    });
  });

  describe("legacy shapes", () => {
    it("declines a legacy shape with no explicit ?lang= — acceptLanguageRedirect negotiates it instead", () => {
      expect(legacyReadingUrlRedirect("/john/3", "")).toBeNull();
      expect(legacyReadingUrlRedirect("/?book=GEN&chapter=2", "")).toBeNull();
      expect(
        legacyReadingUrlRedirect("/?book=MAT&chapter=1&translation=NIV", "")
      ).toBeNull();
    });

    it("folds a legacy ?translation=&?lang= into the path, keeping the explicit language", () => {
      expect(
        legacyReadingUrlRedirect(
          "/?book=MAT&chapter=1&translation=NIV&lang=en",
          ""
        )
      ).toBe("/en/NIV/matthew/1");
    });

    it("folds bare-root legacy query params (with ?lang=) into the path", () => {
      expect(legacyReadingUrlRedirect("/?book=GEN&chapter=2&lang=en", "")).toBe(
        "/en/AAB/genesis/2"
      );
    });

    it("keeps query params that aren't part of the reading position", () => {
      expect(
        legacyReadingUrlRedirect("/?book=GEN&chapter=2&lang=en&verse=5", "")
      ).toBe("/en/AAB/genesis/2?verse=5");
    });

    it("leaves a bare root with no reading params alone", () => {
      expect(legacyReadingUrlRedirect("/", "")).toBeNull();
    });

    it("does not throw for a malformed percent-escape in the legacy 2-segment shape", () => {
      expect(() => legacyReadingUrlRedirect("/%E0/1", "")).not.toThrow();
      expect(legacyReadingUrlRedirect("/%E0/1", "")).toBeNull();
    });
  });

  // The whole rule rests on this: the path it redirects to must itself be
  // canonical, or the server would redirect forever. Every `BOOK_SLUGS` entry
  // round-tripping through `getBookId` is what guarantees it (see
  // BibleDataManager.test.ts) — this checks the property end-to-end.
  it.each([
    "/en/AAB/luke-skywalker/1",
    "/en/AAB/genocide/1",
    "/en/AAB/gen/1",
    "/en/AAB/Genesis/1",
    "/en/AAB/senesis/1",
    "/en/AAB/john/03",
    "/en/AAB/john/3/",
    "/EN/NIV/john/3",
    "/en/AAB/john/3",
    "/es/spa_onbv/john/3",
    "/?book=GEN&chapter=2&lang=en",
  ])("settles after at most one redirect: %s", (from) => {
    const once = legacyReadingUrlRedirect(from, "");
    if (once === null) {
      return;
    }
    expect(legacyReadingUrlRedirect(once, "")).toBeNull();
  });

  // A static page's 2-segment "/{lang}/about" shape happens to be the same
  // segment count as the legacy "/{book}/{chapter}" reading shape; this pins
  // that the numeric-chapter check keeps them from colliding.
  it("declines a static page path", () => {
    expect(legacyReadingUrlRedirect("/en/about", "")).toBeNull();
  });
});

describe("acceptLanguageRedirect", () => {
  describe("translation given (3-segment path, or ?translation= on a bare root)", () => {
    it("uses the hardcoded per-language-default table without consulting Accept-Language", () => {
      // AAB is English's hardcoded default translation, so this is
      // deterministic regardless of the header.
      expect(acceptLanguageRedirect("/AAB/john/3", "", ["fr-FR"])).toBe(
        "/en/AAB/john/3"
      );
      expect(acceptLanguageRedirect("/AAB/john/3", "", [])).toBe(
        "/en/AAB/john/3"
      );
    });

    it("falls back to Accept-Language when the translation isn't a known language default", () => {
      // NIV isn't any language's hardcoded default.
      expect(acceptLanguageRedirect("/NIV/john/3", "", ["fr-FR"])).toBe(
        "/fr/NIV/john/3"
      );
    });

    it("falls back to English when neither the table nor Accept-Language resolves it", () => {
      expect(acceptLanguageRedirect("/NIV/john/3", "", [])).toBe(
        "/en/NIV/john/3"
      );
      expect(acceptLanguageRedirect("/NIV/john/3", "", ["xx-XX"])).toBe(
        "/en/NIV/john/3"
      );
    });

    it("also corrects a typo in the book segment, in the same redirect", () => {
      // "senesis" only resolves via the fuzzy fallback (see
      // ReadingUrlPath.test.ts) — unlike the old design, this function
      // handles fuzzy matches too, so there's no second redirect.
      expect(acceptLanguageRedirect("/AAB/senesis/1", "", [])).toBe(
        "/en/AAB/genesis/1"
      );
    });

    it("folds ?translation= (no ?lang=) on a bare root the same way", () => {
      expect(
        acceptLanguageRedirect("/?book=MAT&chapter=1&translation=NIV", "", [
          "fr-FR",
        ])
      ).toBe("/fr/NIV/matthew/1");
    });

    it("preserves other query params and the deployment basePath", () => {
      expect(acceptLanguageRedirect("/AAB/john/3?verse=5", "", [])).toBe(
        "/en/AAB/john/3?verse=5"
      );
      expect(
        acceptLanguageRedirect("/d/branch-x/AAB/john/3", "/d/branch-x", [])
      ).toBe("/d/branch-x/en/AAB/john/3");
    });
  });

  describe("no translation given (legacy /{book}/{chapter} path, or a bare root with no ?translation=)", () => {
    it("picks the language from Accept-Language, then that language's default translation", () => {
      expect(acceptLanguageRedirect("/genesis/1", "", ["es-ES"])).toBe(
        "/es/spa_onbv/genesis/1"
      );
      expect(
        acceptLanguageRedirect("/?book=GEN&chapter=1", "", ["es-ES"])
      ).toBe("/es/spa_onbv/genesis/1");
    });

    it("falls back to English/AAB when nothing in Accept-Language is supported", () => {
      expect(acceptLanguageRedirect("/genesis/1", "", [])).toBe(
        "/en/AAB/genesis/1"
      );
      expect(acceptLanguageRedirect("/genesis/1", "", ["xx-XX"])).toBe(
        "/en/AAB/genesis/1"
      );
      expect(acceptLanguageRedirect("/?book=GEN&chapter=1", "", [])).toBe(
        "/en/AAB/genesis/1"
      );
    });
  });

  it("does not redirect anything that already has an explicit language", () => {
    expect(acceptLanguageRedirect("/en/AAB/john/3", "", ["fr-FR"])).toBeNull();
    expect(
      acceptLanguageRedirect("/?book=GEN&chapter=1&lang=en", "", ["fr-FR"])
    ).toBeNull();
  });

  it("does not redirect an unresolved book", () => {
    expect(acceptLanguageRedirect("/AAB/notabook/3", "", ["fr-FR"])).toBeNull();
    expect(acceptLanguageRedirect("/notabook/3", "", ["fr-FR"])).toBeNull();
    expect(
      acceptLanguageRedirect("/?book=notabook&chapter=3", "", ["fr-FR"])
    ).toBeNull();
  });

  it("leaves a bare root with no reading params alone", () => {
    expect(acceptLanguageRedirect("/", "", ["fr-FR"])).toBeNull();
  });

  it("does not throw for a malformed percent-escape, in either shape", () => {
    expect(() =>
      acceptLanguageRedirect("/AAB/%/1", "", ["fr-FR"])
    ).not.toThrow();
    expect(() => acceptLanguageRedirect("/%E0/1", "", ["fr-FR"])).not.toThrow();
  });

  // Mirrors `legacyReadingUrlRedirect`'s own property: the target this
  // returns must be something neither function redirects again.
  it.each([
    "/AAB/john/3",
    "/NIV/john/3",
    "/AAB/senesis/1",
    "/genesis/1",
    "/?book=GEN&chapter=1",
    "/?book=MAT&chapter=1&translation=NIV",
  ])("settles after at most one redirect: %s", (from) => {
    const once = acceptLanguageRedirect(from, "", []);
    if (once === null) {
      return;
    }
    expect(legacyReadingUrlRedirect(once, "")).toBeNull();
    expect(acceptLanguageRedirect(once, "", [])).toBeNull();
  });

  it("declines a static page path", () => {
    expect(acceptLanguageRedirect("/en/about", "", ["en"])).toBeNull();
  });
});

describe("todayPageRedirect", () => {
  it("sends a bare root to the Today page in the visitor's language", () => {
    expect(todayPageRedirect("/", "", ["es-ES"])).toBe("/es/today");
  });

  it("falls back to English when no Accept-Language preference is supported", () => {
    expect(todayPageRedirect("/", "", [])).toBe("/en/today");
    expect(todayPageRedirect("/", "", ["xx-YY"])).toBe("/en/today");
  });

  it("keeps the deployment's base path", () => {
    expect(todayPageRedirect("/b/some-branch/", "/b/some-branch", [])).toBe(
      "/b/some-branch/en/today"
    );
  });

  it("sends ?today=open on a reading path to the Today page in that path's language", () => {
    expect(
      todayPageRedirect("/es/spa_onbv/john/3?today=open", "", ["fr-FR"])
    ).toBe("/es/today");
  });

  it("drops reading-only params but keeps the rest of the query", () => {
    expect(
      todayPageRedirect(
        "/en/AAB/john/3?today=open&verse=16&customization=owner.theme",
        "",
        []
      )
    ).toBe("/en/today?customization=owner.theme");
  });

  it("sends ?today=open on a static page to the Today page", () => {
    expect(todayPageRedirect("/fr/about?today=open", "", [])).toBe("/fr/today");
  });

  it.each([
    ["a reading path", "/en/AAB/john/3"],
    ["a static page", "/en/about"],
    ["a shared playlist page", "/en/playlist/owner.playlist_shared"],
    ["a shared-session invite", "/?sessionId=abc"],
    ["a shared profile", "/?person=abc"],
    ["a legacy ?book= link", "/?book=GEN&chapter=1"],
    ["?today=closed on a bare root", "/?today=closed"],
    ["any other ?today= value", "/?today=maybe"],
    ["a compact embed", "/?embed=minimal"],
    ["a compact embed asking for Today", "/?embed=true&today=open"],
    ["the Today page itself", "/en/today"],
    ["the Today page with a stray ?today=open", "/en/today?today=open"],
  ])("leaves %s alone", (_, path) => {
    expect(todayPageRedirect(path, "", ["es-ES"])).toBeNull();
  });
});

describe("stripDefaultOgImageMeta", () => {
  const DEFAULT_OG_IMAGE_BLOCK = [
    '<meta property="og:type" content="website" />',
    // Mirrors index.html: `og:image` itself spans multiple lines.
    '<meta\n      property="og:image"\n      content="/standalone/img/SeedBibleLogoBlackOnWhiteBackground.jpg"\n    />',
    '<meta property="og:image:type" content="image/jpeg" />',
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="Seed Bible Logo" />',
  ].join("\n");

  it("removes every og:image/:type/:width/:height/:alt tag, including one split across lines", () => {
    const result = stripDefaultOgImageMeta(DEFAULT_OG_IMAGE_BLOCK);

    expect(result).not.toContain("og:image");
    // Untouched neighbor, to prove this isn't just wiping the whole block.
    expect(result).toContain('<meta property="og:type" content="website" />');
  });

  it("leaves other og:*/twitter:* tags alone while stripping only the og:image family", () => {
    const html = [
      '<meta property="og:title" content="Hello" />',
      '<meta property="og:image" content="/default.jpg" />',
      '<meta name="twitter:card" content="summary_large_image" />',
    ].join("\n");

    const result = stripDefaultOgImageMeta(html);

    expect(result).toContain('<meta property="og:title" content="Hello" />');
    expect(result).toContain(
      '<meta name="twitter:card" content="summary_large_image" />'
    );
    expect(result).not.toContain("og:image");
  });

  it("is a no-op when there is nothing to strip", () => {
    const html = "<head><title>Test</title></head>";

    expect(stripDefaultOgImageMeta(html)).toBe(html);
  });
});

describe("render() redirect wiring", () => {
  // These resolve before any network call (the redirect checks run ahead of
  // `createSeedBibleState`), so no fetch mocking is needed.

  it("returns a 302 with Vary: Accept-Language for a negotiated redirect", async () => {
    const result = await render({
      path: "/AAB/john/3",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: ["fr-FR"] },
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/en/AAB/john/3",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });

  it("returns a 302 for a 3-segment URL even when it also needed a typo correction", async () => {
    const result = await render({
      path: "/AAB/senesis/3",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/en/AAB/genesis/3",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });

  it("returns a plain 301 (no redirectStatus/vary) for a correction that already has an explicit language", async () => {
    const result = await render({
      path: "/en/AAB/senesis/3",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({ redirectTo: "/en/AAB/genesis/3" });
  });

  it("sends a showcase link that names no language to the visitor's, varying on it", async () => {
    const result = await render({
      path: "/showcase/tok_123",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: ["es"] },
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/es/showcase/tok_123",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });

  it("returns a plain 301 from an old ?playlist= share link to the playlist page", async () => {
    const result = await render({
      path: "/en/AAB/genesis/1?playlist=owner.playlist_shared",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/en/playlist/owner.playlist_shared",
    });
  });

  it("returns a plain 301 from an old ?readingPlan= share link to the plan page", async () => {
    const result = await render({
      path: "/en/AAB/genesis/1?readingPlan=owner.plan_shared",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/en/reading-plan/owner.plan_shared",
    });
  });

  it("returns a plain 301 from an old playback URL to the playing path", async () => {
    const result = await render({
      path: "/es/spa_onbv/john/3?playlist=owner.playlist_shared&playlistStep=0",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/es/playlist/owner.playlist_shared/-/1",
    });
  });

  it("redirects an old ?playlist= link in one hop, even when its chapter also needed correcting", async () => {
    const result = await render({
      path: "/AAB/senesis/3?playlist=owner.playlist_shared",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: ["fr-FR"] },
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/en/playlist/owner.playlist_shared",
    });
  });

  it("returns a plain 301 for a legacy query-param URL that already names an explicit ?lang=", async () => {
    const result = await render({
      path: "/?translation=AAB&book=GEN&chapter=1&lang=en",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({ redirectTo: "/en/AAB/genesis/1" });
  });

  it("returns a 302 for the legacy /{book}/{chapter} shape, Accept-Language driven", async () => {
    const result = await render({
      path: "/genesis/1",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: ["es-ES"] },
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/es/spa_onbv/genesis/1",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });

  it("returns a 302 for a bare root with legacy query params and no translation", async () => {
    const result = await render({
      path: "/?book=GEN&chapter=1",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/en/AAB/genesis/1",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });

  it("returns a 302 with Vary: Accept-Language from a bare root to the Today page", async () => {
    const result = await render({
      path: "/",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: ["es-ES"] },
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/es/today",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });

  it("returns a 302 from a legacy ?today=open link to the Today page", async () => {
    const result = await render({
      path: "/en/AAB/john/3?today=open",
      config: DEFAULT_APP_CONFIG,
      html: "",
    });

    expect(result).toEqual({
      redirectTo: "/en/today",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });

  it("returns a 302 for a bare root with an explicit ?translation= and no ?lang=", async () => {
    const result = await render({
      path: "/?translation=AAB&book=GEN&chapter=1",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: ["fr-FR"] },
      html: "",
    });

    expect(result).toEqual({
      // AAB is the hardcoded English default, so Accept-Language is never
      // consulted even though a header was sent.
      redirectTo: "/en/AAB/genesis/1",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
  });
});

// Everything above stops at a redirect, which `render()` decides before it
// builds any state. These go the whole way through to HTML, because the
// canonical link is only wired up at the very end (the meta block in
// `render()`) and a regression there — or in the ordering that lets the meta
// tags render before the chapter suspension settles — would be invisible to a
// test that only reads `state.app.canonicalUrl`.
describe("render() server-rendered meta tags", () => {
  const TEMPLATE = [
    '<!doctype html><html lang="<!-- HTML_LANG -->" data-sb-app-layout="<!-- HTML_LAYOUT -->"><head>',
    '<meta property="og:type" content="website" />',
    // Mirrors index.html: `og:image` itself spans multiple lines (its
    // `property`/`content` attributes on separate lines), the rest don't —
    // `stripDefaultOgImageMeta` has to handle both shapes.
    '<meta\n      property="og:image"\n      content="/standalone/img/SeedBibleLogoBlackOnWhiteBackground.jpg"\n    />',
    '<meta property="og:image:type" content="image/jpeg" />',
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="Seed Bible Logo" />',
    // The real default icon links (index.html:15-16) — a `.ico` favicon and a
    // `.png` apple-touch-icon, matching what a real browser sees, so the
    // "override wins" tests below assert against an actual ordering effect
    // rather than a template with nothing to override in the first place.
    '<link rel="icon" href="/standalone/img/favicon.ico" />',
    '<link rel="apple-touch-icon" href="/standalone/img/apple-touch-icon.png" />',
    '<style id="sb-theme-styles"><!-- THEME_STYLE_TAG --></style>',
    '<script type="application/json" id="sb-theme-presets"><!-- THEME_PRESETS_JSON --></script>',
    `<link rel="preload" as="style" href="/assets/index.css" onload="this.onload=null;this.rel='stylesheet'">`,
    "<!-- META -->",
    '</head><body><script type="application/json" id="app-config"><!-- CONFIG_JSON --></script>',
    '<script type="application/json" id="app-seed-data"><!-- SEED_JSON --></script>',
    '<script type="application/json" id="app-customization-seed"><!-- CUSTOMIZATION_JSON --></script>',
    '<script type="application/json" id="app-playlist-page-seed"><!-- PLAYLIST_PAGE_JSON --></script>',
    '<script type="application/json" id="app-reading-plan-page-seed"><!-- READING_PLAN_PAGE_JSON --></script>',
    '<script type="application/json" id="app-friend-link-seed"><!-- FRIEND_LINK_JSON --></script>',
    '<script type="application/json" id="app-showcase-seed"><!-- SHOWCASE_JSON --></script>',
    '<div id="app"><!-- APP_HTML --></div></body></html>',
  ].join("");

  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    // `render()` builds its state against `http://ssr.local<path>`. Real SSR
    // has no `window`, so the URL-writing effects no-op; under jsdom `window`
    // exists, so they try a real history write and jsdom rejects it as
    // cross-origin. Matching the origin lets those writes land harmlessly —
    // the assertions below read the returned HTML, not `window.location`.
    jsdom.reconfigure({ url: "http://ssr.local/" });
    // Same jsdom caveat for stored tab state: real SSR has no `localStorage`,
    // so nothing is restored, but under jsdom one render's persisted tabs would
    // otherwise decide where the next render opens.
    localStorage.clear();
    originalFetch = globalThis.fetch;
    // `?useFreeBibleAPI=true` points the app at the endpoint this map is keyed
    // on (see `getDefaultAPIEndpoint`), so no network is touched.
    const responses = createDefaultManagerResponseMap();
    globalThis.fetch = (async (url: string) => {
      const response = responses[url];
      if (!response) {
        throw new Error(`No mocked response for ${url}`);
      }
      return response;
    }) as typeof globalThis.fetch;
    // The reader only suspends on the chapter load when it believes it is on
    // the server, and that suspension is what makes the meta tags render with
    // content rather than an empty shell.
    import.meta.env.SSR = true;
    // The SSR translations cache is a module-level singleton shared across
    // every `render()` call in the real server process (that's the point —
    // see ssrTranslationsCache.ts). Reset it so one test's cached response
    // can't leak into the next.
    resetSsrTranslationsCacheForTests();
    resetSsrApiResponseCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete import.meta.env.SSR;
  });

  const renderResult = async (
    path: string
  ): Promise<{
    html: string;
    notFound?: true;
    headers?: Record<string, string>;
  }> => {
    const result = (await render({
      path,
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
      html: TEMPLATE,
    })) as {
      html: string;
      notFound?: true;
      headers?: Record<string, string>;
      redirectTo?: string;
    };
    if ("redirectTo" in result) {
      throw new Error(`Expected HTML, got a redirect to ${result.redirectTo}`);
    }
    return result;
  };

  const renderHtml = async (
    path: string,
    config: Partial<typeof DEFAULT_APP_CONFIG> = {}
  ): Promise<string> => {
    const result = (await render({
      path,
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [], ...config },
      html: TEMPLATE,
    })) as { html: string; notFound?: true; redirectTo?: string };
    if ("redirectTo" in result) {
      throw new Error(`Expected HTML, got a redirect to ${result.redirectTo}`);
    }
    return result.html;
  };

  /** The address of the first link with `className`, as the server sent it. */
  const linkAddress = (html: string, className: string) => {
    const link = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelector(`a.${className}`);
    return link && new URL(link.getAttribute("href")!, "http://ssr.local");
  };

  it("links Read John 1 to a tab of its own, so it can't replace a saved one", async () => {
    const address = linkAddress(
      await renderHtml("/en/today?useFreeBibleAPI=true"),
      "sb-today-welcome-screen-start-button"
    );

    expect(address?.pathname).toMatch(/^\/en\/AAB\/[^/]+\/1$/);
    expect(address?.searchParams.get("newTab")).toBe("1");
  });

  it("reads Bible text from the Free Use Bible API on a Custom Branding's own domain", async () => {
    // No `?useFreeBibleAPI`: only the domain sends the app to the endpoint the
    // mocked responses are keyed on. The private API's would be refused.
    const html = await renderHtml("/en/AAB/genesis/1", {
      customDomain: {
        hostname: "bible.grace.test",
        customization: "studio-1.customization_1",
        mainSiteOrigin: "https://seedbible.org",
      },
    });

    expect(html).toContain("Verse 1");
  });

  // The SSR host calls render() for every request in one long-lived process,
  // so anything a render leaves registered keeps that request's whole app
  // state in memory until the process exits.
  describe("leaves nothing behind once it returns", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("leaves no interval running after rendering a chapter", async () => {
      const active = new Set<unknown>();
      const realSetInterval = globalThis.setInterval;
      const realClearInterval = globalThis.clearInterval;
      vi.spyOn(globalThis, "setInterval").mockImplementation(((
        ...args: Parameters<typeof setInterval>
      ) => {
        const id = realSetInterval(...args);
        active.add(id);
        return id;
      }) as typeof setInterval);
      vi.spyOn(globalThis, "clearInterval").mockImplementation(((
        id: Parameters<typeof clearInterval>[0]
      ) => {
        active.delete(id);
        realClearInterval(id);
      }) as typeof clearInterval);

      const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

      // A failed chapter load would skip the reading-time effect entirely
      // and make this pass vacuously.
      expect(html).toContain("Verse 1");
      const leftRunning = [...active];
      leftRunning.forEach((id) => realClearInterval(id as number));
      expect(leftRunning).toEqual([]);
    });

    it("removes every languageChanged listener it adds to the shared i18next instance", async () => {
      const added = new Set<unknown>();
      const realOn = i18n.on.bind(i18n);
      const realOff = i18n.off.bind(i18n);
      vi.spyOn(i18n, "on").mockImplementation(((
        event: string,
        listener: (...args: unknown[]) => void
      ) => {
        if (event === "languageChanged") added.add(listener);
        realOn(event, listener);
      }) as typeof i18n.on);
      vi.spyOn(i18n, "off").mockImplementation(((
        event: string,
        listener?: (...args: unknown[]) => void
      ) => {
        if (event === "languageChanged") added.delete(listener);
        realOff(event, listener);
      }) as typeof i18n.off);

      await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");
      await renderHtml("/en/AAB/john/3?useFreeBibleAPI=true");

      expect(added.size).toBe(0);
    });
  });

  it("emits the reading position as the canonical URL and og:url", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    // Guards against a silently empty render making the assertions below
    // vacuous: the chapter text has to actually be in the document.
    expect(html).toContain("Verse 1");

    expect(html).toContain('<link rel="canonical" href="/en/AAB/genesis/1"');
    expect(html).toContain(
      '<meta property="og:url" content="/en/AAB/genesis/1"'
    );
    expect(html).not.toContain('<link rel="canonical" href="/"');
  });

  // Any stylesheet in the app's markup holds up the first paint until Google
  // answers, so it's only for a Custom Branding's own font.
  it("asks for no extra font stylesheet with the default theme", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");
    const app = html.slice(html.indexOf('<div id="app">'));

    expect(app).toContain("Verse 1");
    expect(app).not.toContain("fonts.googleapis.com");
  });

  it("includes the deployment basePath in the canonical URL", async () => {
    const html = await renderHtml(
      "/b/branch-x/en/AAB/genesis/1?useFreeBibleAPI=true",
      { basePath: "/b/branch-x" }
    );

    expect(html).toContain(
      '<link rel="canonical" href="/b/branch-x/en/AAB/genesis/1"'
    );
  });

  it("injects the config into the #app-config JSON script tag", async () => {
    const config = { basePath: "/b/branch-x", assetHost: "https://cdn.test" };
    const html = await renderHtml(
      "/b/branch-x/en/AAB/genesis/1?useFreeBibleAPI=true",
      config
    );

    const injected = html.match(
      /<script type="application\/json" id="app-config">([^<]*)<\/script>/
    )?.[1];
    expect(injected).toBeDefined();
    expect(JSON.parse(injected as string)).toMatchObject(config);
  });

  it("injects the exact request path as renderedForPath, ssrChapterContentSettled true, and this bundle's own commit as renderedByCommit, for the hydration gate", async () => {
    const path = "/en/AAB/genesis/1?useFreeBibleAPI=true";
    const html = await renderHtml(path);

    const injected = html.match(
      /<script type="application\/json" id="app-config">([^<]*)<\/script>/
    )?.[1];
    expect(injected).toBeDefined();
    const config = JSON.parse(injected as string) as {
      renderedForPath: string;
      ssrChapterContentSettled: boolean;
      renderedByCommit: string;
    };
    expect(config.renderedForPath).toBe(path);
    expect(config.ssrChapterContentSettled).toBe(true);
    // This bundle's own build identity, not anything derived from the
    // request — see AppConfig.renderedByCommit.
    expect(config.renderedByCommit).toBe(__GIT_COMMIT__);
  });

  it("injects ssrChapterContentSettled false when the initial chapter fetch fails, not just on an SSR timeout", async () => {
    // Genesis 2 is a real chapter the fixture has no response for, so the
    // position resolves but the fetch fails outright — no timeout involved.
    // A real client hitting the same failure would not necessarily see it too
    // (a network blip specific to the server's own request path), so the
    // client must not hydrate onto whatever this render produced — including
    // any next/previous-chapter availability computed off the missing data.
    const html = await renderHtml("/en/AAB/genesis/2?useFreeBibleAPI=true");

    const injected = html.match(
      /<script type="application\/json" id="app-config">([^<]*)<\/script>/
    )?.[1];
    expect(injected).toBeDefined();
    const config = JSON.parse(injected as string) as {
      ssrChapterContentSettled: boolean;
    };
    expect(config.ssrChapterContentSettled).toBe(false);
  });

  it("does not disable the mobile floating nav's chapter buttons for a genuine mid-book chapter", async () => {
    // `<BibleReaderToolbar>` (which renders the mobile floating nav) is a
    // sibling of `<TabsLayout>`/`<BibleReader>`, not a descendant of it, so
    // `BibleReader`'s own SSR suspend-on-chapter-load doesn't defer it too.
    // Exodus has 40 chapters in the fixture catalog, so chapter 2 has both a
    // previous and next chapter — the buttons must not render disabled.
    const html = await renderHtml("/en/AAB/exodus/2?useFreeBibleAPI=true", {
      renderedAsMobile: true,
    });

    // Matched by `data-tool-id` (stable) rather than `aria-label`
    // (translatable, user-facing copy that can change independently of the
    // button's behavior), and via `hasAttribute` on the parsed element rather
    // than a `disabled[^>]*data-tool-id=...` regex, so the assertion doesn't
    // depend on attribute order in the serialized tag.
    const doc = new DOMParser().parseFromString(html, "text/html");
    const prevButton = doc.querySelector('[data-tool-id="previous-chapter"]');
    const nextButton = doc.querySelector('[data-tool-id="next-chapter"]');

    expect(prevButton).not.toBeNull();
    expect(nextButton).not.toBeNull();
    expect(prevButton?.hasAttribute("disabled")).toBe(false);
    expect(nextButton?.hasAttribute("disabled")).toBe(false);
  });

  it("injects the active theme's CSS into the #sb-theme-styles tag", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const injected = html.match(
      /<style id="sb-theme-styles">([^<]*)<\/style>/
    )?.[1];
    expect(injected).toBeDefined();
    expect(injected).toContain("body {");
    expect(injected).toContain("--sb-");
  });

  // The pre-hydration script in `index.html` corrects `#sb-theme-styles` to
  // the device's saved or System theme. A `body` rule anywhere later in the
  // document would beat it, and the server only knows the Light default, so
  // the page would show Light until the app mounted.
  it("keeps theme colors out of the app markup when no customization is linked", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const doc = new DOMParser().parseFromString(html, "text/html");
    const themeStyles = Array.from(doc.querySelectorAll("style"))
      .filter((style) => style.id !== "sb-theme-styles")
      .filter((style) => style.textContent?.includes("--sb-background"));
    expect(themeStyles).toEqual([]);
  });

  it("injects the built-in theme presets into the #sb-theme-presets tag, for the pre-hydration script", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const injected = html.match(
      /<script type="application\/json" id="sb-theme-presets">([^<]*)<\/script>/
    )?.[1];
    expect(injected).toBeDefined();
    const presets = JSON.parse(injected as string) as Record<string, string>;
    expect(presets.light).toContain("body {");
    expect(presets.dark).toContain("body {");
  });

  it("does not inject prefers-color-scheme theme-color tags that would ignore the in-app theme", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    expect(html).not.toMatch(/name="theme-color"[^>]*media=/);
    expect(html).not.toMatch(
      /media="\(prefers-color-scheme:[^"]*\)"[^>]*name="theme-color"/
    );
  });

  describe("chapter response cache", () => {
    const countChapterFetches = () => {
      const inner = globalThis.fetch;
      const urls: string[] = [];
      globalThis.fetch = (async (url: string) => {
        urls.push(url);
        return inner(url);
      }) as typeof globalThis.fetch;
      return () => urls.filter((url) => url.endsWith("/AAB/GEN/1.json")).length;
    };
    const path = "/en/AAB/genesis/1?useFreeBibleAPI=true";

    it("does not refetch the chapter on a second render", async () => {
      const chapterFetches = countChapterFetches();

      const first = await renderHtml(path);
      const second = await renderHtml(path);

      expect(chapterFetches()).toBe(1);
      expect(second).toContain("app-seed-data");
      expect(
        JSON.parse(second.match(/id="app-seed-data">([^<]*)</)?.[1] as string)
      ).toEqual(
        JSON.parse(first.match(/id="app-seed-data">([^<]*)</)?.[1] as string)
      );
    });

    it("shares one fetch between concurrent renders of the same chapter", async () => {
      const chapterFetches = countChapterFetches();

      await Promise.all([renderHtml(path), renderHtml(path), renderHtml(path)]);

      expect(chapterFetches()).toBe(1);
    });

    it("does not cache a failed chapter fetch", async () => {
      const inner = globalThis.fetch;
      let fail = true;
      let chapterFetches = 0;
      globalThis.fetch = (async (url: string) => {
        if (url.endsWith("/AAB/GEN/1.json")) {
          chapterFetches++;
          if (fail) {
            throw new Error("upstream down");
          }
        }
        return inner(url);
      }) as typeof globalThis.fetch;

      // One failing render's fetch count is the baseline; two concurrent
      // failing renders must not exceed it, proving they shared the request.
      await renderHtml(path);
      const singleRenderFetches = chapterFetches;
      resetSsrApiResponseCacheForTests();
      chapterFetches = 0;
      await Promise.all([renderHtml(path), renderHtml(path)]);
      expect(chapterFetches).toBe(singleRenderFetches);

      fail = false;
      chapterFetches = 0;
      const html = await renderHtml(path);

      expect(chapterFetches).toBeGreaterThan(0);
      const config = JSON.parse(
        html.match(/id="app-config">([^<]*)</)?.[1] as string
      ) as { ssrChapterContentSettled: boolean };
      expect(config.ssrChapterContentSettled).toBe(true);
    });

    it("recovers on the next render after a chapter fetch hangs past the deadline", async () => {
      const inner = globalThis.fetch;
      let hang = true;
      let chapterFetches = 0;
      globalThis.fetch = (async (
        url: string,
        init?: { signal?: AbortSignal }
      ) => {
        if (url.endsWith("/AAB/GEN/1.json")) {
          chapterFetches++;
          if (hang) {
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("aborted", "AbortError"))
              );
            });
          }
        }
        return inner(url);
      }) as unknown as typeof globalThis.fetch;

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        let hungHtml: string | undefined;
        const hungRender = renderHtml(path).then((html) => {
          hungHtml = html;
        });
        while (hungHtml === undefined) {
          await vi.advanceTimersByTimeAsync(500);
        }
        await hungRender;
        expect(chapterFetches).toBeGreaterThan(0);
      } finally {
        vi.useRealTimers();
      }

      hang = false;
      chapterFetches = 0;
      const html = await renderHtml(path);

      expect(chapterFetches).toBeGreaterThan(0);
      const config = JSON.parse(
        html.match(/id="app-config">([^<]*)</)?.[1] as string
      ) as { ssrChapterContentSettled: boolean };
      expect(config.ssrChapterContentSettled).toBe(true);
    });
  });

  it("injects the fetched API responses into the #app-seed-data JSON script tag", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const injected = html.match(
      /<script type="application\/json" id="app-seed-data">([^<]*)<\/script>/
    )?.[1];
    expect(injected).toBeDefined();

    const seedData = JSON.parse(injected as string) as Record<string, unknown>;
    const urls = Object.keys(seedData);
    // The render fetches (at least) the chapter it displays — everything
    // else the client would otherwise refetch on top of that.
    expect(urls.some((url) => url.includes("/AAB/GEN/1.json"))).toBe(true);
  });

  it("excludes the full translation catalog from the #app-seed-data JSON script tag", async () => {
    // An unrecognized translation ID still forces the render to fetch the
    // full catalog internally, to confirm there's genuinely nothing to fall
    // back to — that's exactly the large response that must never be
    // embedded in the page, even when the render does fetch it itself. A
    // returning visitor likely already has it in their browser's own HTTP
    // cache; the point of this exclusion is to stop paying for it again on
    // every single page load's inlined HTML.
    const html = await renderHtml("/en/NOPE/genesis/1?useFreeBibleAPI=true");

    const injected = html.match(
      /<script type="application\/json" id="app-seed-data">([^<]*)<\/script>/
    )?.[1];
    expect(injected).toBeDefined();

    const seedData = JSON.parse(injected as string) as Record<string, unknown>;
    const urls = Object.keys(seedData);
    expect(
      urls.some((url) => url.endsWith("/available_translations.json"))
    ).toBe(false);
  });

  // Regression: the placeholder substitutions in render()'s final `return`
  // used to be a chain of `String.replace(literalPlaceholder, value)` calls.
  // `replace`'s *replacement* argument treats `$1`, `$&`, etc. specially even
  // when the search argument is a plain string — so live translation text
  // containing one of those sequences (a footnote citing a dollar amount, for
  // instance) would have silently corrupted the substitution instead of
  // throwing. This fetches a chapter engineered to contain exactly that, and
  // checks it survives all the way through the HTML back out to
  // `JSON.parse`.
  it("preserves a literal $1 in fetched chapter content through the SEED_JSON placeholder", async () => {
    const riskyChapter = makeChapter(aabBooks, "GEN", 1);
    riskyChapter.chapter.content = [
      { type: "verse", number: 1, content: ["This costs $1, or so it says."] },
    ];
    globalThis.fetch = (async (url: string) => {
      if (url === makeUrl("/api/AAB/GEN/1.json")) {
        return createResponse(riskyChapter);
      }
      const responses = createDefaultManagerResponseMap();
      const response = responses[url];
      if (!response) {
        throw new Error(`No mocked response for ${url}`);
      }
      return response;
    }) as typeof globalThis.fetch;

    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const injected = html.match(
      /<script type="application\/json" id="app-seed-data">([^<]*)<\/script>/
    )?.[1];
    expect(injected).toBeDefined();

    const seedData = JSON.parse(injected as string) as Record<
      string,
      { chapter: { content: { content: string[] }[] } }
    >;
    const chapterEntry = seedData[makeUrl("/api/AAB/GEN/1.json")];
    expect(chapterEntry?.chapter.content[0]?.content[0]).toBe(
      "This costs $1, or so it says."
    );
  });

  // The review's complaint about the sitemap was not just that its URLs
  // redirected, but that "each one disagrees with its target page's own
  // rel=canonical". Both sides are otherwise pinned to the same literal in two
  // separate test files, which would keep passing if only one drifted. This
  // compares the published URL against the one the served page actually
  // declares.
  it("publishes exactly the URL the served page declares canonical", async () => {
    const origin = "https://seedbible.org";
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const served = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
    expect(served).toBeDefined();

    expect(
      buildChapterUrl(origin, {
        translationId: "AAB",
        bookId: "GEN",
        chapter: 1,
        uiLocale: "en",
      })
    ).toBe(`${origin}${served}`);
  });

  it("quotes the chapter's own text in the description and og:description", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    // The fixture chapter is two short verses, so the whole excerpt fits inside
    // the snippet budget and no ellipsis is appended.
    const expected = "Genesis 1 (AAB): Verse 1 Verse 2";
    expect(html).toContain(`<meta name="description" content="${expected}"`);
    expect(html).toContain(
      `<meta property="og:description" content="${expected}"`
    );
  });

  it("describes the app, not just its name, when the chapter fails to load", async () => {
    // Genesis 2 is a real chapter the fixture has no response for, so the
    // position resolves but the text never arrives.
    const html = await renderHtml("/en/AAB/genesis/2?useFreeBibleAPI=true");

    expect(html).not.toContain('<meta name="description" content="Seed Bible"');
    expect(html).toContain("study the Bible online");
  });

  it("escapes verse text exactly once", async () => {
    // The i18n layer is configured with `escapeValue: false`, so Preact's
    // renderToStringAsync is the only thing escaping the attribute. Double
    // escaping here would surface as `&amp;quot;` in the served HTML.
    const responses = createDefaultManagerResponseMap();
    responses[makeUrl("/api/AAB/GEN/1.json")] = createResponse(
      makeChapter(aabBooks, "GEN", 1, [
        { type: "verse", number: 1, content: ['He said "peace" & love'] },
      ])
    );
    globalThis.fetch = (async (url: string) => {
      const response = responses[url];
      if (!response) {
        throw new Error(`No mocked response for ${url}`);
      }
      return response;
    }) as typeof globalThis.fetch;

    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    expect(html).toContain(
      '<meta name="description" content="Genesis 1 (AAB): He said &quot;peace&quot; &amp; love"'
    );
    expect(html).not.toContain("&amp;quot;");
  });

  it("emits Twitter card tags and Open Graph tags with the property attribute", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    expect(html).toContain(
      '<meta name="twitter:card" content="summary_large_image"'
    );
    expect(html).toContain(
      '<meta name="twitter:title" content="Read Genesis 1"'
    );
    expect(html).toContain(
      '<meta name="twitter:description" content="Genesis 1 (AAB):'
    );

    // Open Graph parsers only read `property=`, so these were being ignored.
    expect(html).toContain('<meta property="og:site_name"');
    expect(html).toContain('<meta property="og:locale"');
    expect(html).not.toContain('<meta name="og:site_name"');
    expect(html).not.toContain('<meta name="og:locale"');
  });

  it("emits a content-language meta tag matching the page's og:locale", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const locale = html.match(
      /<meta property="og:locale" content="([^"]+)"/
    )?.[1];
    expect(locale).toBeDefined();
    expect(html).toContain(
      `<meta http-equiv="content-language" content="${locale}"`
    );
  });

  // The conforming, accessibility-relevant signal — screen readers pick
  // pronunciation from `<html lang>`, not from a `content-language` meta tag.
  it("sets the root <html lang> to match the page's detected language", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const locale = html.match(
      /<meta property="og:locale" content="([^"]+)"/
    )?.[1];
    expect(locale).toBeDefined();
    expect(html).toContain(`<html lang="${locale}" `);
  });

  it("HTML-escapes the <html lang> value instead of splicing it in raw", async () => {
    // The language segment is decoded straight off the URL path and isn't
    // validated against known language codes (see `parseReadingPath`), and
    // unlike the <meta> tags above — rendered through Preact, which escapes
    // attribute values — `<html lang>` is filled in by a raw string
    // substitution into the static template. A quote in the language segment
    // must not be able to break out of the attribute.
    const html = await renderHtml(
      "/%22%3E%3Cscript%3E/AAB/genesis/1?useFreeBibleAPI=true"
    );

    // The decoded language segment is `"><script>` — escaping just the quote
    // keeps it a single, well-formed `lang="..."` attribute instead of one
    // that terminates early and lets `<script>` become a real tag.
    expect(html).toContain('<html lang="&quot;><script>" data-sb-app-layout=');
  });

  // Every phone-vs-desktop style rule keys off `<html data-sb-app-layout>`, so the
  // first paint only matches the markup if the server writes the same layout
  // it rendered.
  it("marks <html> with the desktop layout for a desktop visitor", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true", {
      renderedAsMobile: false,
    });

    expect(html).toContain('data-sb-app-layout="desktop">');
  });

  it("marks <html> with the mobile layout for a phone visitor", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true", {
      renderedAsMobile: true,
    });

    expect(html).toContain('data-sb-app-layout="mobile">');
  });

  it("still emits the real canonical URL when the chapter fails to load", async () => {
    // Regression for `<link rel="canonical" href="/">` on every SSR'd page.
    // Genesis 2 is a real chapter the fixture has no response for, so the
    // position resolves but the fetch fails — which used to collapse the
    // canonical to the site root and point the whole site at its front page.
    const html = await renderHtml("/en/AAB/genesis/2?useFreeBibleAPI=true");

    expect(html).toContain('<link rel="canonical" href="/en/AAB/genesis/2"');
    expect(html).not.toContain('<link rel="canonical" href="/"');
  });

  it("renders the bare root directly when ?today=closed keeps it on the reader, with no notFound", async () => {
    const result = (await render({
      path: "/?today=closed&useFreeBibleAPI=true",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
      html: TEMPLATE,
    })) as { html: string; notFound?: true; redirectTo?: string };

    if ("redirectTo" in result) {
      throw new Error(`Expected HTML, got a redirect to ${result.redirectTo}`);
    }
    expect(result.notFound).toBeFalsy();
    // Guards against a silently empty render: the default reading position
    // (Genesis 1) actually loaded and rendered.
    expect(result.html).toContain("Verse 1");
  });

  it("returns notFound: true (the server's 404 signal) for an unresolved book", async () => {
    const result = (await render({
      path: "/en/AAB/notabook/1?useFreeBibleAPI=true",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
      html: TEMPLATE,
    })) as { html: string; notFound?: true; redirectTo?: string };

    if ("redirectTo" in result) {
      throw new Error(`Expected HTML, got a redirect to ${result.redirectTo}`);
    }
    expect(result.notFound).toBe(true);
  });

  // Regression for the review at #1547: a malformed percent-escape (a lone
  // "%") in the book segment used to make decodeURIComponent throw an
  // uncaught URIError, which server/index.ts's try/catch turned into a
  // confusing 200-with-unrendered-shell instead of the clean 404 the rest of
  // this suite exercises above.
  it("returns notFound: true, not a thrown error, for a malformed percent-escape in the book segment", async () => {
    const result = (await render({
      path: "/en/AAB/%/1?useFreeBibleAPI=true",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
      html: TEMPLATE,
    })) as { html: string; notFound?: true; redirectTo?: string };

    if ("redirectTo" in result) {
      throw new Error(`Expected HTML, got a redirect to ${result.redirectTo}`);
    }
    expect(result.notFound).toBe(true);
  });

  it("renders the About page's own title, description, and canonical URL, with no notFound", async () => {
    const result = (await render({
      path: "/en/about?useFreeBibleAPI=true",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
      html: TEMPLATE,
    })) as { html: string; notFound?: true; redirectTo?: string };

    if ("redirectTo" in result) {
      throw new Error(`Expected HTML, got a redirect to ${result.redirectTo}`);
    }
    expect(result.notFound).toBeFalsy();
    expect(result.html).toContain(
      "<title>About Seed Bible | Seed Bible</title>"
    );
    expect(result.html).toContain('<link rel="canonical" href="/en/about"');
    expect(result.html).toContain(
      '<meta property="og:url" content="/en/about"'
    );
    expect(result.html).not.toContain('<link rel="canonical" href="/"');
  });

  it("renders the Today screen itself on the Today page, with its own title and canonical URL", async () => {
    const result = (await render({
      path: "/en/today?useFreeBibleAPI=true",
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
      html: TEMPLATE,
    })) as { html: string; notFound?: true; redirectTo?: string };

    if ("redirectTo" in result) {
      throw new Error(`Expected HTML, got a redirect to ${result.redirectTo}`);
    }
    expect(result.notFound).toBeFalsy();
    // The server can't see a session, so it renders the signed-out Welcome.
    expect(result.html).toContain("sb-today-welcome-screen");
    expect(result.html).toContain("<title>Today | Seed Bible</title>");
    expect(result.html).toContain('<link rel="canonical" href="/en/today"');
    expect(result.html).toContain(
      '<meta property="og:url" content="/en/today"'
    );
  });

  // Regression: every `render()` used to build a brand-new, empty-cache
  // FreeUseBibleAPI and unconditionally re-fetch the translations list, so a
  // long-running SSR process fetched `available_translations.json` fresh on
  // every single HTTP request. The shared, TTL-based `ssrTranslationsCache`
  // fixes that — two renders sharing an endpoint should hit the network for
  // it only once.
  //
  // Uses unrecognized translation IDs rather than AAB/NIV: an ordinary
  // request for a known translation resolves entirely off its own (much
  // smaller) `books.json` and never touches the catalog at all (see
  // `BibleReadingManager.loadInitialData`), so it wouldn't exercise the
  // catalog cache this test is about. An unresolved translation is exactly
  // the case that still falls through to the full catalog fetch.
  it("shares one available_translations.json fetch across multiple SSR renders", async () => {
    const responses = createDefaultManagerResponseMap();
    const fetchMock = vi.fn(async (url: string) => {
      const response = responses[url];
      if (!response) {
        throw new Error(`No mocked response for ${url}`);
      }
      return response;
    });
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    await renderHtml("/en/NOPE/genesis/1?useFreeBibleAPI=true");
    await renderHtml("/en/NOPE2/matthew/1?useFreeBibleAPI=true");

    const translationsCalls = fetchMock.mock.calls.filter(([url]) =>
      (url as string).endsWith("/api/available_translations.json")
    );
    expect(translationsCalls).toHaveLength(1);
  });

  // These are the tests that actually exercise the SSR customization fix:
  // `CustomizationsManager`'s `?customization=` fetch used to race
  // `renderToStringAsync` instead of blocking it, so the served HTML always
  // carried the visitor's own default theme, then flashed to the
  // customization's colors once the client-side fetch resolved after
  // hydration. `ExternalResourceDependencies` now throws
  // `initialCustomizationLoadPromise` during SSR until that fetch settles,
  // so the customization's CSS variables must already be present in the
  // HTML this test reads back.
  describe("?customization= share link", () => {
    const CALL_PROCEDURE_URL =
      "https://auth.seedbible.org/api/v3/callProcedure";

    // A real (short) delay, not just an extra microtask tick: `render()`
    // also blocks on the initial chapter's own load before ever attempting
    // to render (see `entry-ssr.tsx`), so a customization response that
    // resolves on the same tick as everything else the mocked fetch serves
    // would settle before rendering starts regardless of whether
    // `ExternalResourceDependencies` actually suspends on it — which would
    // make this test pass even with that suspend removed. Delaying it past
    // that first render attempt is what actually exercises the suspend.
    function mockFetchWithCustomizationResponse(
      customizationResponse: unknown,
      extraResponses: Record<
        string,
        () => Response | ReturnType<typeof createResponse>
      > = {}
    ) {
      const responses = createDefaultManagerResponseMap();
      globalThis.fetch = (async (input: string | URL) => {
        const url = String(input);
        if (url === CALL_PROCEDURE_URL) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return createResponse(customizationResponse);
        }
        if (extraResponses[url]) {
          // Slower than the branding, so the render has to wait for it.
          await new Promise((resolve) => setTimeout(resolve, 60));
          return extraResponses[url]();
        }
        const response = responses[url];
        if (!response) {
          throw new Error(`No mocked response for ${url}`);
        }
        return response;
      }) as typeof globalThis.fetch;
    }

    it("includes the linked customization's theme colors in the SSR'd HTML", async () => {
      mockFetchWithCustomizationResponse({
        success: true,
        data: {
          id: "customization_shared",
          name: "Shared",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: { primaryColor: "#abc123" },
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
        },
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(html).toContain("Verse 1");
      expect(html).toContain("--sb-primary-color: #abc123;");
    });

    function brandingResponse(extra: Record<string, unknown> = {}) {
      return {
        success: true,
        data: {
          id: "customization_shared",
          name: "Grace Fellowship",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: {},
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
          ...extra,
        },
      };
    }

    describe("link preview description", () => {
      function readDescriptions(html: string): (string | undefined)[] {
        return [
          /<meta name="description" content="([^"]*)"/,
          /<meta property="og:description" content="([^"]*)"/,
          /<meta name="twitter:description" content="([^"]*)"/,
        ].map((pattern) => pattern.exec(html)?.[1]);
      }

      // jsdom's window starts at "/", and the app syncs its address from the
      // window while the branding loads. Real SSR has no window to sync from.
      function renderPage(path: string): Promise<string> {
        jsdom.reconfigure({ url: `http://ssr.local${path}` });
        return renderHtml(path);
      }

      it.each(["today", "about"])(
        "names the branding instead of Seed Bible on the %s page",
        async (page) => {
          mockFetchWithCustomizationResponse(brandingResponse());

          const html = await renderPage(
            `/en/${page}?useFreeBibleAPI=true&customization=owner.customization_shared`
          );

          for (const description of readDescriptions(html)) {
            expect(description).toMatch(
              /^The Grace Fellowship Bible is a free Bible app/
            );
            expect(description).not.toContain("Seed Bible");
          }
        }
      );

      it("names the branding when the chapter has no text to quote", async () => {
        mockFetchWithCustomizationResponse(brandingResponse(), {
          [makeUrl("/api/AAB/GEN/1.json")]: () =>
            createResponse(makeChapter(aabBooks, "GEN", 1, [])),
        });

        const html = await renderPage(
          "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
        );

        for (const description of readDescriptions(html)) {
          expect(description).toBe(
            "Read Genesis 1 in the Grace Fellowship Bible"
          );
        }
      });

      it("doesn't add a second Bible to a name that ends in one", async () => {
        mockFetchWithCustomizationResponse(
          brandingResponse({ name: "Grace Study Bible" })
        );

        const html = await renderPage(
          "/en/today?useFreeBibleAPI=true&customization=owner.customization_shared"
        );

        for (const description of readDescriptions(html)) {
          expect(description).toMatch(
            /^The Grace Study Bible is a free Bible app/
          );
        }
      });

      it('says "The" once for a name that starts with it', async () => {
        mockFetchWithCustomizationResponse(
          brandingResponse({ name: "The Chapel" })
        );

        const html = await renderPage(
          "/en/today?useFreeBibleAPI=true&customization=owner.customization_shared"
        );

        for (const description of readDescriptions(html)) {
          expect(description).toMatch(/^The Chapel Bible is a free Bible app/);
        }
      });

      it("stays in the page's language when the branded sentence isn't translated yet", async () => {
        mockFetchWithCustomizationResponse(brandingResponse());

        const html = await renderPage(
          "/es/today?useFreeBibleAPI=true&customization=owner.customization_shared"
        );

        for (const description of readDescriptions(html)) {
          expect(description).toMatch(
            /^Grace Fellowship es una aplicación bíblica gratuita/
          );
        }
      });

      it("names no app in a language that translates Seed Bible's name", async () => {
        mockFetchWithCustomizationResponse(brandingResponse());

        const html = await renderPage(
          "/hi/today?useFreeBibleAPI=true&customization=owner.customization_shared"
        );

        for (const description of readDescriptions(html)) {
          expect(description).toBe(
            "बाइबल को ऑनलाइन पढ़ें, खोजें और अध्ययन करें। कई भाषाओं में निःशुल्क अनुवाद, हाइलाइट्स, नोट्स, बुकमार्क और पठन योजनाएँ उपलब्ध हैं।"
          );
        }
      });
    });

    it("keeps a sample branding's page out of search results and sends no referrer", async () => {
      mockFetchWithCustomizationResponse(
        brandingResponse({
          sample: {
            preparedFor: "Grace Fellowship",
            domain: "gracefellowship.org",
            createdBy: "craig",
            createdAt: 1,
          },
        })
      );

      const result = await renderResult(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(result.headers).toEqual({
        "x-robots-tag": "noindex, nofollow",
        "referrer-policy": "no-referrer",
      });
      expect(result.html).toContain('<meta name="robots" content="noindex"');
    });

    const SHOWCASE_URL = "https://import.test/showcases/tok_123";
    const SHOWCASE_PATH = "/en/showcase/tok_123?useFreeBibleAPI=true";
    const sampleBranding = (extra: Record<string, unknown> = {}) =>
      brandingResponse({
        studioId: "owner",
        sample: {
          preparedFor: "Grace Fellowship Church",
          domain: "gracefellowship.org",
          createdBy: "craig",
          createdAt: 1,
        },
        ...extra,
      });
    const showcaseBody = () => ({
      token: "tok_123",
      studioId: "owner",
      brandingId: "customization_shared",
      preparedFor: "Grace Fellowship Church",
      noteHeading: null,
      note: "Pastor Dan, we built this from your sermons on John.",
      contact: {
        name: "Craig",
        email: null,
        userId: null,
        title: null,
        signatureUrl: null,
      },
      passage: {
        translation: "BSB",
        book: "JHN",
        chapter: 3,
        verses: "16-17",
        label: "John 3:16-17",
      },
      playlist: null,
      readingPlan: null,
      claimed: false,
      createdAt: 1,
      updatedAt: 1,
    });
    const showcaseSeedFrom = (html: string) => {
      const match = /id="app-showcase-seed">([\s\S]*?)<\/script>/.exec(html);
      return JSON.parse(match?.[1] ?? "");
    };

    async function renderShowcase(
      showcaseAnswer: () => Response,
      branding: Record<string, unknown> = {}
    ) {
      vi.stubEnv("VITE_CONTENT_IMPORT_URL", "https://import.test");
      onTestFinished(() => void vi.unstubAllEnvs());
      mockFetchWithCustomizationResponse(sampleBranding(branding), {
        [SHOWCASE_URL]: showcaseAnswer,
      });
      // The showcase follows the address, and a leftover write from an
      // earlier test's app would otherwise put this window's on it.
      const before = window.location.href;
      jsdom.reconfigure({ url: `http://ssr.local${SHOWCASE_PATH}` });
      onTestFinished(() => jsdom.reconfigure({ url: before }));
      return renderResult(SHOWCASE_PATH);
    }

    it("renders a showcase page in the sample's name, kept out of search results", async () => {
      const result = await renderShowcase(() => Response.json(showcaseBody()));

      expect(result.headers).toEqual({
        "x-robots-tag": "noindex, nofollow",
        "referrer-policy": "no-referrer",
      });
      expect(result.html).toContain('<meta name="robots" content="noindex"');
      const description =
        "A private preview prepared for Grace Fellowship Church by AO Lab: your name, your colors and your teaching beside the text.";
      expect(result.html).toContain(
        "<title>Meet the Grace Fellowship Bible</title>"
      );
      expect(result.html).toContain(
        '<meta property="og:title" content="Meet the Grace Fellowship Bible"'
      );
      expect(result.html).toContain(
        '<meta name="twitter:title" content="Meet the Grace Fellowship Bible"'
      );
      expect(result.html).toContain(
        `<meta name="description" content="${description}"`
      );
      expect(result.html).toContain(
        `<meta property="og:description" content="${description}"`
      );
      expect(result.html).toContain(
        `<meta name="twitter:description" content="${description}"`
      );
      // The showcase's own address, not the reader's chapter.
      expect(result.html).toContain(
        '<meta property="og:url" content="/en/showcase/tok_123"'
      );
      expect(result.html).toContain(
        '<link rel="canonical" href="/en/showcase/tok_123"'
      );
      expect(result.html).toContain(
        "A private preview for Grace Fellowship Church"
      );
      expect(result.html).toContain(`class="sb-showcase"`);
      expect(result.html).not.toContain(`class="sb-main-content"`);
    });

    // Its CSS isn't inlined like the reader's, so painting before it arrives
    // would show the page unstyled and then jump.
    it("waits for the stylesheet on a showcase page, but not on a reading page", async () => {
      const showcase = await renderShowcase(() =>
        Response.json(showcaseBody())
      );
      expect(showcase.html).toContain(
        '<link rel="stylesheet" href="/assets/index.css">'
      );

      jsdom.reconfigure({ url: "http://ssr.local/" });
      const reader = await renderResult(
        "/en/AAB/genesis/1?useFreeBibleAPI=true"
      );
      expect(reader.html).toContain(
        '<link rel="preload" as="style" href="/assets/index.css"'
      );
    });

    // Suspending on the branding would wrap the styles in marker comments,
    // and hydration then moves the font's stylesheet, dropping the font.
    it("has the branding before drawing, so its font isn't inside suspense markers", async () => {
      const { html } = await renderShowcase(
        () => Response.json(showcaseBody()),
        {
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: { fontFamily: "'Lobster', cursive" },
              createdAt: 1,
              updatedAt: 1,
            },
          ],
        }
      );
      const app = html.slice(html.indexOf('<div id="app">'));

      expect(app).toMatch(
        /^<div id="app"><div[^>]*class="sb-app-root[^>]*><link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\//
      );
      expect(app).not.toContain("<!--$s");
    });

    it("draws the whole showcase on the server and sends its record with the page", async () => {
      const result = await renderShowcase(() => Response.json(showcaseBody()));

      const html = result.html.replaceAll("&amp;", "&");
      expect(html).toContain(
        "Pastor Dan, we built this from your sermons on John."
      );
      expect(html).toContain("Read together, on Sunday and all week");
      expect(html).toContain("See your church growing in the Word");
      expect(html).toContain(
        "/en/BSB/john/3?verse=16-17&embed=showcase-desktop&app.themeId=light&customization=owner.customization_shared"
      );
      expect(html).not.toContain("sb-showcase-loading");
      expect(showcaseSeedFrom(result.html)).toEqual({
        token: "tok_123",
        status: "ready",
        showcase: showcaseBody(),
        playlist: null,
        readingPlan: null,
        contactPicture: null,
        complete: true,
      });
    });

    it("draws a showcase that doesn't exist as not found, and says so in the page", async () => {
      const result = await renderShowcase(() =>
        Response.json(
          { error: "showcase_not_found", message: "No showcase." },
          { status: 404 }
        )
      );

      expect(result.html).toContain(
        "It may have been removed, or the link may be incomplete."
      );
      expect(result.html).toContain(
        "<title>This preview isn't available | Seed Bible</title>"
      );
      expect(result.html).toContain(
        '<meta name="description" content="It may have been removed, or the link may be incomplete."'
      );
      expect(result.html).toContain(
        '<link rel="canonical" href="/en/showcase/tok_123"'
      );
      expect(showcaseSeedFrom(result.html)).toEqual({
        token: "tok_123",
        status: "notFound",
        showcase: null,
        playlist: null,
        readingPlan: null,
        contactPicture: null,
        complete: true,
      });
    });

    it("leaves the showcase for the browser to read when the worker fails", async () => {
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => quiet.mockRestore());
      const result = await renderShowcase(() =>
        Response.json({ error: "internal" }, { status: 502 })
      );

      // Drawn loading, as the browser will start, not as a failure the
      // browser's own read may not repeat.
      expect(result.html).toContain("sb-showcase-loading");
      expect(result.html).not.toContain("Try again");
      expect(result.html).toContain(
        '<meta property="og:title" content="A private preview"'
      );
      expect(result.html).toContain(
        '<meta name="description" content="A private preview prepared by AO Lab"'
      );
      expect(showcaseSeedFrom(result.html)).toBeNull();
    });

    it("lets an ordinary branding's page be indexed", async () => {
      mockFetchWithCustomizationResponse(brandingResponse());

      const result = await renderResult(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(result.html).toContain("Verse 1");
      expect(result.headers).toBeUndefined();
      expect(result.html).not.toContain('<meta name="robots"');
    });

    // Unlike the test above, this one doesn't actually exercise the SSR
    // suspend: a `data_not_found` response makes `loadByLocator` return
    // before it ever sets `linkedCustomization`, so `--sb-primary-color`
    // would be absent from the HTML whether or not the suspend/settle path
    // works. Kept because it proves a missing record doesn't crash SSR or
    // inject phantom colors — just not as regression coverage for the fix
    // itself.
    it("renders normally, with no customization CSS, when the record isn't found", async () => {
      mockFetchWithCustomizationResponse({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "Data not found",
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_missing"
      );

      expect(html).toContain("Verse 1");
      expect(html).not.toContain("--sb-primary-color: #abc123;");
    });

    // Asserts a true replacement, not merely an override tag added after the
    // default: browsers do not reliably prefer the *last* declared icon link
    // when several share a `rel` (some use whichever they fetch or parse
    // first), so relying on document order — as an earlier version of this
    // fix did — can't be trusted. There must be exactly one tag per `rel`,
    // with the default href gone entirely.
    it("replaces the favicon and apple-touch-icon with the linked customization's uploaded logo", async () => {
      mockFetchWithCustomizationResponse({
        success: true,
        data: {
          id: "customization_shared",
          name: "Shared",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: {},
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: "https://example.com/logo.png",
          createdAt: 1,
          updatedAt: 1,
        },
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(html.match(/<link rel="icon"/g)).toHaveLength(1);
      expect(html).toContain(
        '<link rel="icon" href="https://example.com/logo.png"/>'
      );
      expect(html).not.toContain("/standalone/img/favicon.ico");

      expect(html.match(/<link rel="apple-touch-icon"/g)).toHaveLength(1);
      expect(html).toContain(
        '<link rel="apple-touch-icon" href="https://example.com/logo.png"/>'
      );
      expect(html).not.toContain("/standalone/img/apple-touch-icon.png");
    });

    const savedIcons = (logoUrl: string) => ({
      logoUrl,
      files: {
        "icon-192.png": "https://example.com/icon-192.png",
        "icon-512.png": "https://example.com/icon-512.png",
        "maskable-192.png": "https://example.com/maskable-192.png",
        "maskable-512.png": "https://example.com/maskable-512.png",
        "apple-touch-icon.png": "https://example.com/apple-touch-icon.png",
      },
    });

    const brandingWithIcons = (appIcons: unknown) => ({
      success: true,
      data: {
        id: "customization_shared",
        name: "Shared",
        variants: [
          {
            id: "variant_shared",
            name: "Shared variant",
            themes: {},
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        defaultVariantId: "variant_shared",
        logoUrl: "https://example.com/logo.png",
        appIcons,
        createdAt: 1,
        updatedAt: 1,
      },
    });

    it("uses the app icons saved for the logo, on the branding's own domain", async () => {
      mockFetchWithCustomizationResponse(
        brandingWithIcons(savedIcons("https://example.com/logo.png"))
      );

      const html = await renderHtml("/en/AAB/genesis/1", {
        customDomain: {
          hostname: "bible.grace.test",
          customization: "owner.customization_shared",
          mainSiteOrigin: "https://seedbible.org",
        },
      });

      expect(html.match(/<link rel="icon"/g)).toHaveLength(1);
      expect(html).toContain(
        '<link rel="icon" href="https://example.com/icon-192.png"/>'
      );
      expect(html.match(/<link rel="apple-touch-icon"/g)).toHaveLength(1);
      expect(html).toContain(
        '<link rel="apple-touch-icon" href="https://example.com/apple-touch-icon.png"/>'
      );
      expect(html).not.toContain("/standalone/img/favicon.ico");
    });

    it("uses the app icon only for the scheme that shows the main logo, and a dark theme's own logo as it is", async () => {
      const branding = brandingWithIcons(
        savedIcons("https://example.com/logo.png")
      );
      branding.data.variants.push({
        id: "variant_dark",
        name: "Dark",
        baseTheme: "dark",
        logoUrl: "https://example.com/dark-logo.png",
        themes: {},
        createdAt: 1,
        updatedAt: 1,
      } as (typeof branding.data.variants)[number]);
      Object.assign(branding.data, { defaultDarkVariantId: "variant_dark" });
      mockFetchWithCustomizationResponse(branding);

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(html).toContain(
        '<link rel="icon" href="https://example.com/icon-192.png" media="(prefers-color-scheme: light)"/>'
      );
      expect(html).toContain(
        '<link rel="icon" href="https://example.com/dark-logo.png" media="(prefers-color-scheme: dark)"/>'
      );
      expect(html).toContain(
        '<link rel="apple-touch-icon" href="https://example.com/apple-touch-icon.png"/>'
      );
      // A link preview shows the logo as uploaded, not the square icon.
      expect(html).toContain(
        '<meta property="og:image" content="https://example.com/logo.png"/>'
      );
    });

    it("uses the logo itself when the saved icons are for an earlier logo", async () => {
      mockFetchWithCustomizationResponse(
        brandingWithIcons(savedIcons("https://example.com/old-logo.png"))
      );

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(html).toContain(
        '<link rel="icon" href="https://example.com/logo.png"/>'
      );
      expect(html).toContain(
        '<link rel="apple-touch-icon" href="https://example.com/logo.png"/>'
      );
    });

    it("leaves the default favicon and apple-touch-icon alone when the linked customization has no uploaded logo", async () => {
      mockFetchWithCustomizationResponse({
        success: true,
        data: {
          id: "customization_shared",
          name: "Shared",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: {},
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
        },
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      // Exactly one of each — the default, with no override tag alongside it.
      expect(html.match(/<link rel="icon"/g)).toHaveLength(1);
      expect(html).toContain(
        '<link rel="icon" href="/standalone/img/favicon.ico" />'
      );
      expect(html.match(/<link rel="apple-touch-icon"/g)).toHaveLength(1);
      expect(html).toContain(
        '<link rel="apple-touch-icon" href="/standalone/img/apple-touch-icon.png" />'
      );
    });

    it("replaces og:image with the linked customization's uploaded logo, dropping the stale type/width/height", async () => {
      mockFetchWithCustomizationResponse({
        success: true,
        data: {
          id: "customization_shared",
          name: "Shared",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: {},
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: "https://example.com/logo.png",
          createdAt: 1,
          updatedAt: 1,
        },
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(html).toContain(
        '<meta property="og:image" content="https://example.com/logo.png"/>'
      );
      // Only one og:image tag — the default was removed, not merely
      // shadowed, since a crawler can't be relied on to prefer the last of
      // two.
      expect(html.match(/property="og:image"/g)).toHaveLength(1);
      expect(html).not.toContain("SeedBibleLogoBlackOnWhiteBackground");
      expect(html).not.toContain('property="og:image:type"');
      expect(html).not.toContain('property="og:image:width"');
      expect(html).not.toContain('property="og:image:height"');
    });

    it("leaves the default og:image (and its type/width/height) alone when the linked customization has no uploaded logo", async () => {
      mockFetchWithCustomizationResponse({
        success: true,
        data: {
          id: "customization_shared",
          name: "Shared",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: {},
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
        },
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(html).toContain("SeedBibleLogoBlackOnWhiteBackground");
      expect(html).toContain('property="og:image:type"');
      expect(html.match(/property="og:image"/g)).toHaveLength(1);
    });

    // Regression coverage for the SSR->client customization re-fetch: before
    // `getInitialCustomizationSeed` existed, nothing was embedded here, so the
    // client's own `CustomizationsManager` always repeated the same
    // `os.getData()` round trip the server had just made, even though the
    // page already reflects its result.
    function readEmbeddedCustomizationSeed(html: string): unknown {
      const match = /id="app-customization-seed">([\s\S]*?)<\/script>/.exec(
        html
      );
      if (!match) {
        throw new Error("app-customization-seed script tag not found");
      }
      return JSON.parse(match[1]!);
    }

    it("embeds the resolved customization as a seed for the client to reuse", async () => {
      mockFetchWithCustomizationResponse({
        success: true,
        data: {
          id: "customization_shared",
          name: "Shared",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: { primaryColor: "#abc123" },
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
        },
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_shared"
      );

      expect(readEmbeddedCustomizationSeed(html)).toMatchObject({
        locator: "owner.customization_shared",
        customization: { id: "customization_shared", name: "Shared" },
      });
    });

    it("embeds a resolved-missing seed when the record isn't found, instead of leaving the client to retry", async () => {
      mockFetchWithCustomizationResponse({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "Data not found",
      });

      const html = await renderHtml(
        "/en/AAB/genesis/1?useFreeBibleAPI=true&customization=owner.customization_missing"
      );

      expect(readEmbeddedCustomizationSeed(html)).toEqual({
        locator: "owner.customization_missing",
        customization: null,
      });
    });
  });

  describe("shared playlist page", () => {
    const CALL_PROCEDURE_URL =
      "https://auth.seedbible.org/api/v3/callProcedure";
    const PAGE_PATH =
      "/en/playlist/owner.playlist_shared/psalms-for-hard-days?useFreeBibleAPI=true";

    const PLAYLIST = {
      id: "playlist_shared",
      recordName: "owner",
      authorUserId: "author-1",
      title: "Psalms for Hard Days",
      description: "Five psalms to read slowly.",
      heroImageUrl: "https://files.example/hero.jpg",
      items: [{ type: "bible-verse", ref: { bookId: "PSA", chapter: 23 } }],
      createdAtMs: 1,
      updatedAtMs: 1,
    };

    /** Answers `getData` calls by `{recordName}/{address}`; anything else is "not found". */
    function mockRecords(
      records: Record<string, unknown>,
      options: { slowUrlSuffix?: string } = {}
    ) {
      const responses = createDefaultManagerResponseMap();
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (options.slowUrlSuffix && url.endsWith(options.slowUrlSuffix)) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (url === CALL_PROCEDURE_URL) {
          const body = JSON.parse(String(init?.body));
          const key = `${body.input?.recordName}/${body.input?.address}`;
          if (body.procedure === "getData" && key in records) {
            return createResponse({ success: true, data: records[key] });
          }
          return createResponse({
            success: false,
            errorCode: "data_not_found",
            errorMessage: "Data not found",
          });
        }
        const response = responses[url];
        if (!response) {
          throw new Error(`No mocked response for ${url}`);
        }
        return response;
      }) as typeof globalThis.fetch;
    }

    function readEmbeddedPlaylistSeed(html: string): unknown {
      const match = /id="app-playlist-page-seed">([\s\S]*?)<\/script>/.exec(
        html
      );
      if (!match) {
        throw new Error("app-playlist-page-seed script tag not found");
      }
      return JSON.parse(match[1]!);
    }

    it("titles and describes the page after the playlist and its author", async () => {
      mockRecords({
        "owner/playlist_shared": PLAYLIST,
        "author-1/profile": { name: "Ruth" },
      });

      const { html, notFound } = await renderResult(PAGE_PATH);

      expect(notFound).toBeUndefined();
      expect(html).toContain(
        "<title>Psalms for Hard Days by Ruth | Seed Bible</title>"
      );
      expect(html).toContain(
        '<meta name="description" content="Five psalms to read slowly."'
      );
      expect(html).toContain(
        '<meta property="og:title" content="Psalms for Hard Days by Ruth"'
      );
      expect(html).toContain(
        '<meta property="og:description" content="Five psalms to read slowly."'
      );
      expect(html).toContain(
        '<link rel="canonical" href="/en/playlist/owner.playlist_shared/psalms-for-hard-days"'
      );
    });

    it("renders a playing path at its step's chapter, without the playlist's modal", async () => {
      // Its own locator: every render in this file shares jsdom's one
      // `window`, and states from earlier tests stay subscribed to it. One
      // that had `owner.playlist_shared` cached would start playing it too
      // when this render writes that playlist's step into the URL, and pull
      // this render's step along with it. Real SSR has no `window`.
      mockRecords(
        {
          "owner/playlist_steps": {
            ...PLAYLIST,
            id: "playlist_steps",
            items: [
              {
                type: "bible-verse",
                translationId: "AAB",
                ref: { bookId: "GEN", chapter: 1 },
              },
              {
                type: "bible-verse",
                translationId: "AAB",
                ref: { bookId: "EXO", chapter: 2 },
              },
            ],
          },
        },
        // A step's chapter that takes a moment to arrive, as a real one does:
        // the render has to wait for the reader to reach it.
        { slowUrlSuffix: "/EXO/2.json" }
      );

      const { html, notFound } = await renderResult(
        "/en/playlist/owner.playlist_steps/psalms-for-hard-days/2?useFreeBibleAPI=true"
      );

      expect(notFound).toBeUndefined();
      expect(html).toMatch(/<title>[^<]*Exodus 2/);
      expect(html).not.toContain("sb-playlist-page-modal");
    });

    it("names the active branding when the playlist has no description", async () => {
      mockRecords({
        "owner/playlist_shared": { ...PLAYLIST, description: "" },
        "studio/customization_shared": {
          id: "customization_shared",
          name: "Grace Fellowship",
          variants: [
            {
              id: "variant_shared",
              name: "Shared variant",
              themes: {},
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_shared",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
        },
      });

      const { html } = await renderResult(
        `${PAGE_PATH}&customization=studio.customization_shared`
      );

      expect(html).toContain(
        '<meta property="og:description" content="A Bible reading playlist on the Grace Fellowship Bible."'
      );
    });

    it("opens a link whose title slug is out of date, pointing the canonical URL at the current title", async () => {
      mockRecords({ "owner/playlist_shared": PLAYLIST });

      const { html, notFound } = await renderResult(
        "/en/playlist/owner.playlist_shared/an-old-title?useFreeBibleAPI=true"
      );

      expect(notFound).toBeUndefined();
      expect(html).toContain("Start Reading");
      expect(html).toContain(
        '<link rel="canonical" href="/en/playlist/owner.playlist_shared/psalms-for-hard-days"'
      );
    });

    it("keeps the playlist's preview, canonical link and indexing when a friend link is added to it", async () => {
      const friendId = "35160ebe-fcea-4883-8b6c-7e8ae6035aff";
      mockRecords({
        "owner/playlist_shared": PLAYLIST,
        "author-1/profile": { name: "Ruth" },
        [`${friendId}/profile`]: { name: "Ana" },
      });

      const { html } = await renderResult(
        `/en/playlist/owner.playlist_shared/psalms-for-hard-days?addFriend=${friendId}&useFreeBibleAPI=true`
      );

      expect(html).toContain(
        '<meta property="og:title" content="Psalms for Hard Days by Ruth"'
      );
      expect(html).toContain(
        '<link rel="canonical" href="/en/playlist/owner.playlist_shared/psalms-for-hard-days"'
      );
      expect(html).not.toMatch(/<(meta|link)\b[^>]*addFriend/);
      expect(html).not.toContain('name="robots"');
    });

    it("uses the playlist's cover as the only og:image", async () => {
      mockRecords({ "owner/playlist_shared": PLAYLIST });

      const { html } = await renderResult(PAGE_PATH);

      expect(html).toContain(
        '<meta property="og:image" content="https://files.example/hero.jpg"'
      );
      expect(html).not.toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
      expect(html).not.toContain('property="og:image:width"');
      // The cover is a social image, not a favicon.
      expect(html).toContain(
        '<link rel="icon" href="/standalone/img/favicon.ico"'
      );
    });

    it("keeps the default og:image for a playlist without a cover", async () => {
      mockRecords({
        "owner/playlist_shared": { ...PLAYLIST, heroImageUrl: null },
      });

      const { html } = await renderResult(PAGE_PATH);

      expect(html).toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
    });

    it("renders the playlist's page, with its items, Start and Back", async () => {
      mockRecords({
        "owner/playlist_shared": PLAYLIST,
        "author-1/profile": { name: "Ruth" },
      });

      const { html } = await renderResult(PAGE_PATH);

      expect(html).toContain("sb-playlist-page");
      expect(html).not.toContain("sb-shared-page-modal");
      expect(html).toContain('aria-label="Back"');
      expect(html).toContain("By Ruth");
      expect(html).toContain("Start Reading");
      expect(html).toContain("1 item");
    });

    it("links Start Reading to the first step", async () => {
      mockRecords({ "owner/playlist_shared": PLAYLIST });

      const { html } = await renderResult(PAGE_PATH);

      expect(linkAddress(html, "sb-playlist-page-start")?.pathname).toBe(
        "/en/playlist/owner.playlist_shared/psalms-for-hard-days/1"
      );
    });

    it("leaves the author out of the title when they have no profile", async () => {
      mockRecords({ "owner/playlist_shared": PLAYLIST });

      const { html } = await renderResult(PAGE_PATH);

      expect(html).toContain(
        "<title>Psalms for Hard Days | Seed Bible</title>"
      );
    });

    it("embeds the loaded playlist as a seed for the client to reuse", async () => {
      mockRecords({
        "owner/playlist_shared": PLAYLIST,
        "author-1/profile": { name: "Ruth" },
      });

      const { html } = await renderResult(PAGE_PATH);

      expect(readEmbeddedPlaylistSeed(html)).toEqual({
        locator: "owner.playlist_shared",
        item: PLAYLIST,
        authorName: "Ruth",
      });
    });

    it("answers 404 when the playlist doesn't exist", async () => {
      mockRecords({});

      const { html, notFound } = await renderResult(PAGE_PATH);

      expect(notFound).toBe(true);
      expect(html).toContain("<title>Playlist not found | Seed Bible</title>");
      expect(html).toContain("sb-shared-page-modal--not-found");
      expect(html).toContain("This playlist doesn't exist");
      expect(html).not.toContain("Start Reading");
      expect(readEmbeddedPlaylistSeed(html)).toEqual({
        locator: "owner.playlist_shared",
        item: null,
        authorName: null,
      });
    });

    it("is not mistaken for a reading path when the title slug is a number", async () => {
      mockRecords({ "owner/playlist_shared": { ...PLAYLIST, title: "2024" } });

      const { notFound, html } = await renderResult(
        "/en/playlist/owner.playlist_shared/2024?useFreeBibleAPI=true"
      );

      expect(notFound).toBeUndefined();
      expect(html).toContain("<title>2024 | Seed Bible</title>");
    });
  });

  describe("shared reading plan page", () => {
    const CALL_PROCEDURE_URL =
      "https://auth.seedbible.org/api/v3/callProcedure";
    const PAGE_PATH =
      "/en/reading-plan/owner.plan_shared/advent-readings?useFreeBibleAPI=true";

    const PLAN = {
      address: "plan_shared",
      recordName: "owner",
      authorUserId: "author-1",
      locale: "en",
      title: "Advent Readings",
      description: "Four weeks toward Christmas.",
      heroImageUrl: "https://files.example/advent.jpg",
      cadenceOptions: [
        {
          id: "daily",
          label: "Daily",
          cadence: { segments: [{ type: "read", days: 1 }] },
        },
      ],
      defaultCadenceId: "daily",
      status: "complete",
      schemaVersion: 1,
      sessions: [
        {
          id: "s1",
          readings: [
            {
              id: "r1",
              item: { type: "bible-verse", ref: { bookId: "ISA", chapter: 9 } },
            },
          ],
        },
        { id: "s2", readings: [] },
      ],
      createdAtMs: 1,
      updatedAtMs: 1,
    };

    function mockRecords(records: Record<string, unknown>) {
      const responses = createDefaultManagerResponseMap();
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (url === CALL_PROCEDURE_URL) {
          const body = JSON.parse(String(init?.body));
          const key = `${body.input?.recordName}/${body.input?.address}`;
          if (body.procedure === "getData" && key in records) {
            return createResponse({ success: true, data: records[key] });
          }
          return createResponse({
            success: false,
            errorCode: "data_not_found",
            errorMessage: "Data not found",
          });
        }
        const response = responses[url];
        if (!response) {
          throw new Error(`No mocked response for ${url}`);
        }
        return response;
      }) as typeof globalThis.fetch;
    }

    function readEmbeddedPlanSeed(html: string): unknown {
      const match = /id="app-reading-plan-page-seed">([\s\S]*?)<\/script>/.exec(
        html
      );
      if (!match) {
        throw new Error("app-reading-plan-page-seed script tag not found");
      }
      return JSON.parse(match[1]!);
    }

    it("titles, describes and illustrates the page after the plan", async () => {
      mockRecords({
        "owner/plan_shared": PLAN,
        "author-1/profile": { name: "Ruth" },
      });

      const { html, notFound } = await renderResult(PAGE_PATH);

      expect(notFound).toBeUndefined();
      expect(html).toContain(
        "<title>Advent Readings by Ruth | Seed Bible</title>"
      );
      expect(html).toContain(
        '<meta name="description" content="Four weeks toward Christmas."'
      );
      expect(html).toContain(
        '<meta property="og:title" content="Advent Readings by Ruth"'
      );
      expect(html).toContain(
        '<meta property="og:image" content="https://files.example/advent.jpg"'
      );
      expect(html).not.toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
      expect(html).toContain(
        '<link rel="canonical" href="/en/reading-plan/owner.plan_shared/advent-readings"'
      );
    });

    it("renders the plan modal with Start Reading Plan and Close", async () => {
      mockRecords({
        "owner/plan_shared": PLAN,
        "author-1/profile": { name: "Ruth" },
      });

      const { html } = await renderResult(PAGE_PATH);

      expect(html).toContain("sb-shared-page-modal");
      expect(html).toContain("By Ruth");
      expect(html).toMatch(/2 sessions · About \d+ min per session/);
      expect(html).toContain("Start Reading Plan");
    });

    it("embeds the loaded plan as a seed for the client to reuse", async () => {
      mockRecords({ "owner/plan_shared": PLAN });

      const { html } = await renderResult(PAGE_PATH);

      expect(readEmbeddedPlanSeed(html)).toEqual({
        locator: "owner.plan_shared",
        item: PLAN,
        authorName: null,
      });
    });

    it("answers 404 when the plan doesn't exist", async () => {
      mockRecords({});

      const { html, notFound } = await renderResult(PAGE_PATH);

      expect(notFound).toBe(true);
      expect(html).toContain(
        "<title>Reading plan not found | Seed Bible</title>"
      );
      expect(html).toContain("sb-shared-page-modal--not-found");
      expect(html).toContain("This reading plan doesn't exist");
      expect(html).not.toContain("Start Reading Plan");
    });

    it("is not mistaken for a reading path when the title slug is a number", async () => {
      mockRecords({ "owner/plan_shared": { ...PLAN, title: "2024" } });

      const { notFound, html } = await renderResult(
        "/en/reading-plan/owner.plan_shared/2024?useFreeBibleAPI=true"
      );

      expect(notFound).toBeUndefined();
      expect(html).toContain("<title>2024 | Seed Bible</title>");
    });
  });

  describe("friend link", () => {
    const CALL_PROCEDURE_URL =
      "https://auth.seedbible.org/api/v3/callProcedure";
    const USER_ID = "35160ebe-fcea-4883-8b6c-7e8ae6035aff";
    // The link people share, and the Today page it redirects to.
    const SHARED_LINK_PATH = `/?addFriend=${USER_ID}&useFreeBibleAPI=true`;
    const LINK_PATH = `/en/today?addFriend=${USER_ID}&useFreeBibleAPI=true`;
    const PICTURE_URL = "https://files.example/ana.png";

    /**
     * Answers `getData` for `{userId}/profile` from `profiles`. An ID in
     * `missingAccounts` answers `record_not_found` (no such account); any
     * other key answers `data_not_found` (an account that never saved one).
     */
    function mockProfiles(
      profiles: Record<string, unknown>,
      missingAccounts: string[] = []
    ) {
      const responses = createDefaultManagerResponseMap();
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (url === CALL_PROCEDURE_URL) {
          const body = JSON.parse(String(init?.body));
          const recordName = body.input?.recordName;
          const key = `${recordName}/${body.input?.address}`;
          if (body.procedure === "getData" && key in profiles) {
            return createResponse({ success: true, data: profiles[key] });
          }
          if (missingAccounts.includes(recordName)) {
            return createResponse({
              success: false,
              errorCode: "record_not_found",
              errorMessage: "Record not found",
            });
          }
          return createResponse({
            success: false,
            errorCode: "data_not_found",
            errorMessage: "Data not found",
          });
        }
        const response = responses[url];
        if (!response) {
          throw new Error(`No mocked response for ${url}`);
        }
        return response;
      }) as typeof globalThis.fetch;
    }

    function readEmbeddedFriendLinkSeed(html: string): unknown {
      const match = /id="app-friend-link-seed">([\s\S]*?)<\/script>/.exec(html);
      if (!match) {
        throw new Error("app-friend-link-seed script tag not found");
      }
      return JSON.parse(match[1]!);
    }

    it("redirects the shared link to the Today page, keeping the friend param", async () => {
      const result = await render({
        path: SHARED_LINK_PATH,
        config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
        html: TEMPLATE,
      });

      expect(result).toEqual({
        redirectTo: `/en/today?addFriend=${USER_ID}&useFreeBibleAPI=true`,
        redirectStatus: 302,
        vary: "Accept-Language",
      });
    });

    it("titles, describes and illustrates the preview after the linked person", async () => {
      mockProfiles({
        [`${USER_ID}/profile`]: { name: "Ana", pictureUrl: PICTURE_URL },
      });

      const html = await renderHtml(LINK_PATH);

      expect(html).toContain(
        '<meta property="og:title" content="Add Ana as a friend"'
      );
      expect(html).toContain(
        '<meta name="twitter:title" content="Add Ana as a friend"'
      );
      expect(html).toContain(
        '<meta name="description" content="Ana wants to be your friend on Seed Bible"'
      );
      expect(html).toContain(
        '<meta property="og:description" content="Ana wants to be your friend on Seed Bible"'
      );
      expect(html).toContain(
        `<meta property="og:image" content="${PICTURE_URL}"`
      );
      expect(html).toContain('<meta property="og:image:alt" content="Ana"');
      expect(html).not.toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
    });

    it("points og:url and the canonical link at the Today page's friend link, and keeps it out of search results", async () => {
      mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

      const html = await renderHtml(LINK_PATH);

      expect(html).toContain(
        `<meta property="og:url" content="/en/today?addFriend=${USER_ID}"`
      );
      expect(html).toContain(
        `<link rel="canonical" href="/en/today?addFriend=${USER_ID}"`
      );
      expect(html).toContain('<meta name="robots" content="noindex"');
    });

    it("previews a friend link added to a reading page, pointing at the Today page's friend link", async () => {
      mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

      const html = await renderHtml(
        `/en/AAB/genesis/1?addFriend=${USER_ID}&useFreeBibleAPI=true`
      );

      expect(html).toContain(
        '<meta property="og:title" content="Add Ana as a friend"'
      );
      expect(html).toContain(
        `<link rel="canonical" href="/en/today?addFriend=${USER_ID}"`
      );
      expect(html).toContain('<meta name="robots" content="noindex"');
    });

    it("names the Today page in the page's language", async () => {
      mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

      const html = await renderHtml(
        `/es/today?addFriend=${USER_ID}&useFreeBibleAPI=true`
      );

      expect(html).toContain(
        `<meta property="og:url" content="/es/today?addFriend=${USER_ID}"`
      );
      expect(html).toContain(
        `<link rel="canonical" href="/es/today?addFriend=${USER_ID}"`
      );
    });

    it("titles the page after the linked person", async () => {
      mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

      const html = await renderHtml(LINK_PATH);

      expect(html).toContain(
        "<title>Add Ana as a friend on Seed Bible</title>"
      );
    });

    it("keeps the default image when the person has no picture", async () => {
      mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

      const html = await renderHtml(LINK_PATH);

      expect(html).toContain(
        '<meta property="og:title" content="Add Ana as a friend"'
      );
      expect(html).toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
    });

    describe("on a white-label deployment", () => {
      const BRANDING = {
        appName: "Acme Reader",
        shortName: "Acme",
        logo: "https://brand.example/acme-logo.png",
        icon: "https://brand.example/acme-icon.png",
        websiteUrl: "https://brand.example",
      };

      it("names the brand in the title and description", async () => {
        mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

        const html = await renderHtml(LINK_PATH, { branding: BRANDING });

        expect(html).toContain(
          "<title>Add Ana as a friend on Acme Reader</title>"
        );
        expect(html).toContain(
          '<meta property="og:description" content="Ana wants to be your friend on Acme Reader"'
        );
        expect(html).toContain(
          '<meta property="og:title" content="Add Ana as a friend"'
        );
      });

      it("illustrates the preview with the brand's logo when the person has no picture", async () => {
        mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

        const html = await renderHtml(LINK_PATH, { branding: BRANDING });

        expect(html).toContain(
          `<meta property="og:image" content="${BRANDING.logo}"`
        );
        expect(html).toContain(
          '<meta property="og:image:alt" content="Acme Reader"'
        );
        expect(html).not.toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
      });

      it("prefers the person's picture over the brand's logo", async () => {
        mockProfiles({
          [`${USER_ID}/profile`]: { name: "Ana", pictureUrl: PICTURE_URL },
        });

        const html = await renderHtml(LINK_PATH, { branding: BRANDING });

        expect(html).toContain(
          `<meta property="og:image" content="${PICTURE_URL}"`
        );
        expect(html).not.toContain(
          `<meta property="og:image" content="${BRANDING.logo}"`
        );
      });

      it("keeps the default image when the brand's logo isn't an absolute URL", async () => {
        mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

        const html = await renderHtml(LINK_PATH, {
          branding: { ...BRANDING, logo: "/img/acme-logo.png" },
        });

        expect(html).not.toContain(
          '<meta property="og:image" content="/img/acme-logo.png"'
        );
        expect(html).toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
      });

      it("doesn't use the brand's logo outside a friend link", async () => {
        const html = await renderHtml("/en/today?useFreeBibleAPI=true", {
          branding: BRANDING,
        });

        expect(html).not.toContain(
          `<meta property="og:image" content="${BRANDING.logo}"`
        );
        expect(html).toContain("SeedBibleLogoBlackOnWhiteBackground.jpg");
      });
    });

    it("embeds the loaded profile as a seed, without its private config", async () => {
      mockProfiles({
        [`${USER_ID}/profile`]: {
          name: "Ana",
          pictureUrl: PICTURE_URL,
          config: { themeId: "dark", tutorialSeen: true },
        },
      });

      const html = await renderHtml(LINK_PATH);

      expect(readEmbeddedFriendLinkSeed(html)).toEqual({
        userId: USER_ID,
        profile: { name: "Ana", pictureUrl: PICTURE_URL, config: null },
      });
      expect(html).not.toContain("tutorialSeen");
    });

    it("can't be broken out of by a name that closes the script tag", async () => {
      const name = "</script><script>alert(1)</script>";
      mockProfiles({ [`${USER_ID}/profile`]: { name } });

      const html = await renderHtml(LINK_PATH);

      expect(html).not.toContain("<script>alert(1)");
      expect(readEmbeddedFriendLinkSeed(html)).toEqual({
        userId: USER_ID,
        profile: { name, config: null },
      });
    });

    it("falls back to the Today page preview for an account that never saved a profile", async () => {
      mockProfiles({});

      const html = await renderHtml(LINK_PATH);

      expect(html).toContain('<meta property="og:title" content="Today"');
      expect(html).toContain('<link rel="canonical" href="/en/today"');
      expect(html).not.toContain('name="robots"');
    });

    it("falls back to the Today page preview and seeds a missing account when no one has that ID", async () => {
      mockProfiles({}, [USER_ID]);

      const html = await renderHtml(LINK_PATH);

      expect(html).toContain('<meta property="og:title" content="Today"');
      expect(html).toContain('<link rel="canonical" href="/en/today"');
      expect(html).not.toContain('name="robots"');
      expect(readEmbeddedFriendLinkSeed(html)).toEqual({
        userId: USER_ID,
        profile: null,
      });
    });

    it("leaves a page without a friend link indexable and unseeded", async () => {
      const html = await renderHtml("/en/today?useFreeBibleAPI=true");

      expect(html).not.toContain('name="robots"');
      expect(readEmbeddedFriendLinkSeed(html)).toBeNull();
    });

    it("leaves the about page's preview, canonical link and indexing to it when a friend link is added", async () => {
      mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

      const html = await renderHtml(
        `/en/about?addFriend=${USER_ID}&useFreeBibleAPI=true`
      );

      expect(html).not.toMatch(/<title>[^<]*Ana/);
      expect(html).not.toMatch(/<meta [^>]*Ana/);
      expect(html).toContain('<link rel="canonical" href="/en/about"');
      expect(html).not.toMatch(/<(meta|link)\b[^>]*addFriend/);
      expect(html).not.toContain('name="robots"');
    });

    it("leaves a missing shared playlist's preview, canonical link and indexing to it when a friend link is added", async () => {
      mockProfiles({ [`${USER_ID}/profile`]: { name: "Ana" } });

      const html = await renderHtml(
        `/en/playlist/owner.missing/old-title?addFriend=${USER_ID}&useFreeBibleAPI=true`
      );

      expect(html).toContain("<title>Playlist not found");
      expect(html).not.toMatch(/<title>[^<]*Ana/);
      expect(html).not.toMatch(/<meta [^>]*Ana/);
      expect(html).not.toMatch(/<(meta|link)\b[^>]*addFriend/);
      expect(html).not.toContain('name="robots"');
    });
  });

  it("embeds no customization seed when there's no ?customization= link", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    const match = /id="app-customization-seed">([\s\S]*?)<\/script>/.exec(html);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1]!)).toBeNull();
  });

  it("leaves the default favicon and apple-touch-icon alone with no customization active", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    expect(html.match(/<link rel="icon"/g)).toHaveLength(1);
    expect(html).toContain(
      '<link rel="icon" href="/standalone/img/favicon.ico" />'
    );
    expect(html.match(/<link rel="apple-touch-icon"/g)).toHaveLength(1);
    expect(html).toContain(
      '<link rel="apple-touch-icon" href="/standalone/img/apple-touch-icon.png" />'
    );
  });

  it("leaves the default og:image alone with no customization active", async () => {
    const html = await renderHtml("/en/AAB/genesis/1?useFreeBibleAPI=true");

    expect(html).toContain("SeedBibleLogoBlackOnWhiteBackground");
    expect(html.match(/property="og:image"/g)).toHaveLength(1);
  });
});
