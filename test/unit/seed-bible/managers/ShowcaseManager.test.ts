import {
  showcaseBibleUrl,
  showcaseFrameUrl,
  showcaseTokenFrom,
} from "@packages/seed-bible/seed-bible/managers/ShowcaseManager";

describe("showcaseTokenFrom", () => {
  it("reads the token only from a link that also names the branding", () => {
    expect(
      showcaseTokenFrom(
        new URL("https://seedbible.org/?customization=s.c&showcase=tok")
      )
    ).toBe("tok");
    expect(
      showcaseTokenFrom(new URL("https://seedbible.org/?showcase=tok"))
    ).toBeNull();
    expect(
      showcaseTokenFrom(
        new URL("https://seedbible.org/?customization=s.c&showcase=%20")
      )
    ).toBeNull();
  });
});

describe("showcase links", () => {
  it("keep the deployment's base path", () => {
    expect(
      showcaseFrameUrl({
        basePath: "/preview",
        language: "es",
        passage: {
          translation: "RVR",
          book: "PSA",
          chapter: 23,
          verses: null,
          label: "Salmos 23",
        },
        themeId: "dark",
        customizationLocator: "s.c",
      })
    ).toBe(
      "/preview/es/RVR/psalms/23?embed=minimal&app.themeId=dark&customization=s.c"
    );
    expect(showcaseBibleUrl("/preview", "s.c", { claim: true })).toBe(
      "/preview/?customization=s.c&claim=1"
    );
  });
});
