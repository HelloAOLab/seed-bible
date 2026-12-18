import { parseReadingPath } from "@packages/seed-bible/seed-bible/managers/ReadingUrlPath";
import {
  buildShowcasePath,
  getLegacyShowcaseRedirect,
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
      getLegacyShowcaseRedirect(
        new URL(
          "https://seedbible.org/en/today?customization=s.c&showcase=tok&utm_source=email"
        ),
        "",
        "en"
      )
    ).toBe("/en/showcase/tok?utm_source=email");
    expect(
      getLegacyShowcaseRedirect(
        new URL("https://seedbible.org/?customization=s.c&showcase=tok"),
        "/preview",
        "fr"
      )
    ).toBe("/preview/fr/showcase/tok");
  });

  it("is left alone when it isn't one", () => {
    const at = (href: string) =>
      getLegacyShowcaseRedirect(new URL(href), "", "en");
    expect(at("https://seedbible.org/en/today?customization=s.c")).toBeNull();
    expect(at("https://seedbible.org/?showcase=%20")).toBeNull();
    expect(at("https://seedbible.org/en/showcase/tok?showcase=x")).toBeNull();
  });
});
