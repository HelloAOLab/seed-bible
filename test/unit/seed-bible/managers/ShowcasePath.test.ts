import { parseReadingPath } from "@packages/seed-bible/seed-bible/managers/ReadingUrlPath";
import {
  buildShowcasePath,
  getShowcaseRedirect,
  parseShowcasePath,
} from "@packages/seed-bible/seed-bible/managers/ShowcasePath";
import { isNonReadingPagePath } from "@packages/seed-bible/seed-bible/managers/StaticPagePath";

describe("a showcase page's path", () => {
  it("reads the language and token from /{lang}/showcase/{token}", () => {
    expect(parseShowcasePath("/es/showcase/tok_123", "")).toEqual({
      language: "es",
      token: "tok_123",
    });
    expect(
      parseShowcasePath("/b/some-branch/en/Showcase/tok_123", "/b/some-branch")
    ).toEqual({ language: "en", token: "tok_123" });
  });

  it("isn't any other path", () => {
    expect(parseShowcasePath("/en/showcase", "")).toBeNull();
    expect(parseShowcasePath("/en/showcase/%20", "")).toBeNull();
    expect(parseShowcasePath("/en/showcase/tok/more", "")).toBeNull();
    expect(parseShowcasePath("/en/today", "")).toBeNull();
    expect(parseShowcasePath("/AAB/genesis/1", "")).toBeNull();
  });

  it("round-trips a token with characters a path must escape", () => {
    const path = buildShowcasePath({ language: "en", token: "a b/c" });
    expect(path).toBe("/en/showcase/a%20b%2Fc");
    expect(parseShowcasePath(path, "")?.token).toBe("a b/c");
  });

  it("is a page of its own, not a reading position", () => {
    expect(isNonReadingPagePath("/en/showcase/123", "")).toBe(true);
    expect(parseReadingPath("/en/showcase/123", "")).toBeNull();
  });
});

describe("an old showcase link", () => {
  it("goes to the showcase's own page, without the params that opened it", () => {
    expect(
      getShowcaseRedirect(
        new URL(
          "https://seedbible.org/en/today?customization=s.c&showcase=tok&utm_source=email"
        ),
        "",
        "en"
      )
    ).toBe("/en/showcase/tok?utm_source=email");
    expect(
      getShowcaseRedirect(
        new URL("https://seedbible.org/?customization=s.c&showcase=tok"),
        "/preview",
        "fr"
      )
    ).toBe("/preview/fr/showcase/tok");
  });

  it("is left alone when it isn't one", () => {
    const at = (href: string) => getShowcaseRedirect(new URL(href), "", "en");
    expect(at("https://seedbible.org/en/today?customization=s.c")).toBeNull();
    expect(
      at("https://seedbible.org/?customization=s.c&showcase=%20")
    ).toBeNull();
    expect(
      at("https://seedbible.org/en/showcase/tok?customization=s.c&showcase=x")
    ).toBeNull();
    // Old showcase links always named the branding too.
    expect(at("https://seedbible.org/en/BSB/john/3?showcase=x")).toBeNull();
  });
});

describe("a showcase link that names no language", () => {
  it("is built without one", () => {
    expect(buildShowcasePath({ language: null, token: "tok_123" })).toBe(
      "/showcase/tok_123"
    );
  });

  it("goes to the showcase in the visitor's language, keeping its params", () => {
    expect(
      getShowcaseRedirect(
        new URL("https://seedbible.org/showcase/tok_123?utm_source=email"),
        "",
        "es"
      )
    ).toBe("/es/showcase/tok_123?utm_source=email");
    expect(
      getShowcaseRedirect(
        new URL("https://seedbible.org/preview/Showcase/tok_123"),
        "/preview",
        "fr"
      )
    ).toBe("/preview/fr/showcase/tok_123");
  });

  it("isn't a showcase page itself", () => {
    expect(parseShowcasePath("/showcase/tok_123", "")).toBeNull();
    expect(
      getShowcaseRedirect(new URL("https://seedbible.org/showcase/"), "", "en")
    ).toBeNull();
  });
});
