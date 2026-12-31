// @vitest-environment jsdom
import { readWebsiteBranding } from "../../../../packages/seed-bible/seed-bible/managers/websiteBranding";
import {
  buildWidgetLink,
  findWidgetExtension,
  readWidgetConfig,
  startWidget,
  type WidgetConfig,
} from "@packages/seed-bible/seed-bible/widget/widgetCore";
import type { WidgetWords } from "@packages/seed-bible/seed-bible/widget/widgetWords";
import en from "@packages/seed-bible/seed-bible/i18n/en.json";
import { readLaunchStates } from "@packages/seed-bible/seed-bible/managers/ExtensionLaunchState";

const ENGLISH: WidgetWords = {
  code: "en",
  open: en["widget-badge-open"],
  add: en["widget-badge-add"],
  openShort: en["widget-open-short"],
  addShort: en["widget-add-short"],
  readChapter: en["read-book-chapter-button"],
  readPassage: en["widget-read-passage"],
  readBible: en["read-the-bible"],
  description: en["widget-description"],
  dismiss: en["widget-dismiss"],
  newTab: en["opens-in-new-tab"],
};
const words = (language: string, open: string): WidgetWords => ({
  code: language,
  open,
  add: `${language} add {{name}}`,
  openShort: `${language} open`,
  addShort: `${language} add`,
  readChapter: `${language} read {{bookName}} {{chapterNumber}}`,
  readPassage: `${language} read passage`,
  readBible: `${language} read Bible`,
  description: `${language} description`,
  dismiss: `${language} dismiss`,
  newTab: `(${language} new tab)`,
});
const WORDS = {
  en: ENGLISH,
  es: { ...words("es", "Abrir en {{name}}"), bible: "spa_onbv" },
  ja: words("ja", "{{name}}アプリで開く"),
  he: words("iw", "פתיחה ב-{{name}}"),
};

const PAGE = "https://example.org/articles/romans-8";
const SET_URL = "https://example.org/seed-bible/extensions.json";

const SET = {
  id: "example",
  extensions: [
    {
      url: "bundle.js",
      meta: {
        id: "example-commentary",
        icon: "icon.png",
        translations: {
          en: {
            title: "Example Commentary",
            description: "Notes on every chapter.",
          },
          es: {
            title: "Comentario de ejemplo",
            description: "Notas en cada capítulo.",
          },
        },
      },
    },
  ],
};

function makeScript(data: Record<string, string>) {
  const script = document.createElement("script");
  script.src = "https://seedbible.org/widget.js";
  for (const [key, value] of Object.entries(data)) {
    script.dataset[key] = value;
  }
  document.body.append(script);
  return script;
}

const COMMENTARY = {
  set: SET_URL,
  id: "example-commentary",
  state: '{"passage":"ROM.8"}',
};

const config = (overrides: Partial<WidgetConfig> = {}): WidgetConfig => ({
  extension: COMMENTARY,
  link: null,
  passage: null,
  heading: null,
  message: null,
  branding: null,
  name: "Seed Bible",
  logo: null,
  image: null,
  colors: null,
  layout: "widget",
  theme: null,
  lang: null,
  animated: false,
  appUrl: "https://seedbible.org/",
  ...overrides,
});

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("lang");
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("readWidgetConfig", () => {
  it("reads the script tag's attributes, resolving the set against the page", () => {
    const script = makeScript({
      extensionSet: "/seed-bible/extensions.json",
      extensionId: "example-commentary",
      state: '{"passage":"ROM.8"}',
      layout: "inline",
      theme: "dark",
    });

    expect(readWidgetConfig(script, PAGE)).toEqual(
      config({ layout: "inline", theme: "dark" })
    );
  });

  it("opens the Seed Bible that served the script", () => {
    const script = makeScript({
      extensionSet: SET_URL,
      extensionId: "example-commentary",
    });
    script.src = "https://alpha.seedbible.org/widget.js";

    expect(readWidgetConfig(script, PAGE)?.appUrl).toBe(
      "https://alpha.seedbible.org/"
    );
  });

  it("opens the branch preview that served the script", () => {
    const script = makeScript({
      extensionSet: SET_URL,
      extensionId: "example-commentary",
    });
    script.src = "https://alpha.seedbible.org/b/my-branch/abc123/widget.js";

    expect(readWidgetConfig(script, PAGE)?.appUrl).toBe(
      "https://alpha.seedbible.org/b/my-branch/abc123/"
    );
  });

  it.each([
    [{ extensionId: "x" }, "data-extension-set is missing"],
    [{ extensionSet: SET_URL }, "data-extension-id is missing"],
    [
      { extensionSet: "http://example.org/set.json", extensionId: "x" },
      "must be an https: URL",
    ],
  ])("warns and gives up when the attributes can't work: %o", (data, why) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(readWidgetConfig(makeScript(data), PAGE)).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(why));
  });

  it("needs no extension, and warns that state would go nowhere", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(readWidgetConfig(makeScript({}), PAGE)?.extension).toBeNull();
    expect(warn).not.toHaveBeenCalled();

    readWidgetConfig(makeScript({ state: "ROM.8" }), PAGE);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("data-state is for an extension")
    );
  });

  it.each([
    ["ROM.8", { book: "ROM", chapter: "8", verses: null }],
    [" 1co.13.4-7,13 ", { book: "1CO", chapter: "13", verses: "4-7,13" }],
  ])("reads the passage %o", (passage, expected) => {
    expect(readWidgetConfig(makeScript({ passage }), PAGE)?.passage).toEqual(
      expected
    );
  });

  it.each(["Romans 8", "ROM", "ROM.0", "1CORI.2", "ROM.8.a"])(
    "leaves out %o, which isn't a passage, with a warning",
    (passage) => {
      const warn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);

      const read = readWidgetConfig(makeScript({ passage }), PAGE);

      expect(read).not.toBeNull();
      expect(read!.passage).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("isn't a passage")
      );
    }
  );

  it("leaves out state over the limit, with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const script = makeScript({
      extensionSet: SET_URL,
      extensionId: "x",
      state: "a".repeat(2001),
    });

    expect(readWidgetConfig(script, PAGE)?.extension?.state).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("over the limit")
    );
  });

  it("reads the site's own words, tidying their spacing", () => {
    const script = makeScript({
      extensionSet: SET_URL,
      extensionId: "x",
      heading: "  Reading\n    Romans 8? ",
      message: "Open it with our notes.",
    });

    expect(readWidgetConfig(script, PAGE)).toMatchObject({
      heading: "Reading Romans 8?",
      message: "Open it with our notes.",
    });
  });

  it("treats blank words as not given", () => {
    const script = makeScript({
      extensionSet: SET_URL,
      extensionId: "x",
      heading: "",
      message: "   ",
    });

    expect(readWidgetConfig(script, PAGE)).toMatchObject({
      heading: null,
      message: null,
    });
  });

  it("warns that the inline badge has no room for the site's own words", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    readWidgetConfig(
      makeScript({
        extensionSet: SET_URL,
        extensionId: "x",
        layout: "inline",
        heading: "Reading Romans 8?",
      }),
      PAGE
    );

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('only show with data-layout="widget"')
    );
  });

  it("shows the card, with a warning, for a layout it doesn't know", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const script = makeScript({
      extensionSet: SET_URL,
      extensionId: "x",
      layout: "sidebar",
    });

    expect(readWidgetConfig(script, PAGE)?.layout).toBe("widget");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("data-layout 'sidebar' isn't one of")
    );
  });

  it("shortens at a whole word", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const script = makeScript({
      extensionSet: SET_URL,
      extensionId: "x",
      heading:
        "Studying the letter to the Romans with a small group this fall?",
    });

    expect(readWidgetConfig(script, PAGE)?.heading).toBe(
      "Studying the letter to the Romans with a small group this…"
    );
  });

  it.each([
    ["heading", 60],
    ["message", 140],
  ] as const)(
    "shortens a data-%s over %i characters, with a warning",
    (name, limit) => {
      const warn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      const read = (text: string) =>
        readWidgetConfig(
          makeScript({ extensionSet: SET_URL, extensionId: "x", [name]: text }),
          PAGE
        )?.[name];

      expect(read("🌱".repeat(limit))).toBe("🌱".repeat(limit));
      expect(warn).not.toHaveBeenCalled();
      expect(read("🌱".repeat(limit + 1))).toBe(`${"🌱".repeat(limit - 1)}…`);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`data-${name}`)
      );
    }
  );
});

describe("buildWidgetLink", () => {
  it("names the set, the extension to install, and its state, which the app reads back unchanged", () => {
    const link = new URL(buildWidgetLink(config()));

    expect(link.origin).toBe("https://seedbible.org");
    expect(link.searchParams.get("extensionSet")).toBe(SET_URL);
    expect(link.searchParams.get("autoinstall-example-commentary")).toBe(
      "true"
    );
    expect(link.searchParams.get("via")).toBe("widget");
    expect(readLaunchStates(link).get("example-commentary")).toBe(
      '{"passage":"ROM.8"}'
    );
  });

  it("carries no launch parameter without state", () => {
    const link = new URL(
      buildWidgetLink(config({ extension: { ...COMMENTARY, state: null } }))
    );

    expect(readLaunchStates(link).size).toBe(0);
  });
});

describe("a link of the site's own", () => {
  const PLAYLIST =
    "https://seedbible.org/en/playlist/user-1.playlist-1/the-romans-road";

  it("is opened as it is, whatever the widget's own language", () => {
    const read = readWidgetConfig(
      makeScript({ link: PLAYLIST, lang: "es" }),
      PAGE
    )!;

    expect(buildWidgetLink(read)).toBe(`${PLAYLIST}?via=widget`);
  });

  it("can offer an extension too", () => {
    const link = new URL(buildWidgetLink(config({ link: PLAYLIST })));

    expect(link.pathname).toBe(new URL(PLAYLIST).pathname);
    expect(link.searchParams.get("extensionSet")).toBe(SET_URL);
  });

  it("is used over data-passage, with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const read = readWidgetConfig(
      makeScript({ link: PLAYLIST, passage: "ROM.8" }),
      PAGE
    )!;

    expect(read.passage).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("data-passage is left out")
    );
  });

  it("names the passage in it", () => {
    const link =
      "https://seedbible.org/?book=1KI&chapter=10&verse=1-4&translation=BSB";
    const read = readWidgetConfig(makeScript({ link }), PAGE)!;

    expect(read.passage).toEqual({
      book: "1KI",
      chapter: "10",
      verses: "1-4",
    });
    expect(buildWidgetLink(read)).toBe(
      "https://seedbible.org/?book=1KI&chapter=10&verse=1-4&translation=BSB&via=widget"
    );
  });

  it.each(["javascript:alert(1)", "http://seedbible.org/", "/playlist"])(
    "is left out, with a warning, when it's %s",
    (link) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const read = readWidgetConfig(makeScript({ link }), PAGE)!;

      expect(buildWidgetLink(read)).toBe("https://seedbible.org/?via=widget");
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("isn't a link starting with https://")
      );
    }
  );
});

describe("buildWidgetLink without an extension", () => {
  it("only opens Seed Bible, at the passage if there is one", () => {
    expect(buildWidgetLink(config({ extension: null }))).toBe(
      "https://seedbible.org/?via=widget"
    );
    expect(
      buildWidgetLink(
        config({
          extension: null,
          passage: { book: "ROM", chapter: "8", verses: "1-4" },
        })
      )
    ).toBe("https://seedbible.org/?book=ROM&chapter=8&verse=1-4&via=widget");
  });
});

describe("findWidgetExtension", () => {
  const infoOf = (lookup: ReturnType<typeof findWidgetExtension>) =>
    lookup.kind === "found" ? lookup.info : null;

  it("shows the extension in the visitor's language, with its icon resolved against the set", () => {
    expect(
      findWidgetExtension(SET, SET_URL, "example-commentary", ["es-MX", "en"])
    ).toEqual({
      kind: "found",
      info: {
        title: "Comentario de ejemplo",
        description: "Notas en cada capítulo.",
        icon: "https://example.org/seed-bible/icon.png",
      },
    });
  });

  it("falls back to English", () => {
    expect(
      infoOf(findWidgetExtension(SET, SET_URL, "example-commentary", ["fr"]))
        ?.title
    ).toBe("Example Commentary");
  });

  it("reads a set published to Seed Bible's records", () => {
    expect(
      infoOf(
        findWidgetExtension(
          { success: true, data: SET },
          SET_URL,
          "example-commentary",
          ["en"]
        )
      )?.title
    ).toBe("Example Commentary");
  });

  it("leaves out an icon that isn't https", () => {
    const set = structuredClone(SET);
    set.extensions[0]!.meta.icon = "http://tracker.example/i.png";

    expect(
      infoOf(findWidgetExtension(set, SET_URL, "example-commentary", ["en"]))
        ?.icon
    ).toBeNull();
  });

  it("finds nothing for an extension the set doesn't have, or JSON that isn't a set", () => {
    expect(findWidgetExtension(SET, SET_URL, "other", ["en"])).toEqual({
      kind: "missing",
    });
    expect(
      findWidgetExtension({ nope: true }, SET_URL, "other", ["en"])
    ).toEqual({ kind: "missing" });
  });

  it("tells apart an extension with no title and description to show", () => {
    const set = structuredClone(SET) as {
      extensions: { meta: { translations: Record<string, unknown> } }[];
    };
    set.extensions[0]!.meta.translations = { en: { title: "Only a title" } };

    expect(
      findWidgetExtension(set, SET_URL, "example-commentary", ["en"])
    ).toEqual({ kind: "untitled" });
  });
});

describe("startWidget", () => {
  const serveSet = (body: unknown = SET, ok = true) =>
    vi.fn(async () => ({
      ok,
      status: ok ? 200 : 404,
      statusText: ok ? "OK" : "Not Found",
      json: async () => body,
    })) as unknown as typeof fetch;

  const start = (
    script: HTMLScriptElement,
    fetchSet: typeof fetch = serveSet()
  ) =>
    startWidget(script, {
      doc: document,
      pageUrl: PAGE,
      languages: ["en"],
      words: WORDS,
      storage: localStorage,
      fetch: fetchSet,
    });

  const commentaryScript = (extra: Record<string, string> = {}) =>
    makeScript({
      extensionSet: SET_URL,
      extensionId: "example-commentary",
      state: "ROM.8",
      ...extra,
    });

  describe("naming the passage on the card", () => {
    const titleOf = (host: HTMLElement | null) =>
      host!.shadowRoot!.querySelector(".title")?.textContent;
    const serveBooks = (body: unknown) =>
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("bible.helloao.org") && body === null) {
          throw new TypeError("Failed to fetch");
        }
        return { ok: true, json: async () => body };
      }) as unknown as typeof fetch;
    const SPANISH_BOOKS = {
      books: [{ id: "1KI", name: "1 REYES", commonName: "1 Reyes" }],
    };

    it.each([
      ["1KI.10", "Read 1 Kings 10"],
      ["ROM.8.1-4", "Read Romans 8:1-4"],
      ["PSA.23", "Read Psalm 23"],
      // Not one of the 66 books it has names for.
      ["TOB.4", "Read this passage"],
    ])("titles %s '%s'", async (passage, title) => {
      expect(titleOf(await start(makeScript({ passage })))).toBe(title);
    });

    it("uses the name in the page's language", async () => {
      const fetchBooks = serveBooks(SPANISH_BOOKS);
      const script = makeScript({ passage: "1KI.10", lang: "es" });

      expect(titleOf(await start(script, fetchBooks))).toBe(
        "es read 1 Reyes 10"
      );
      expect(vi.mocked(fetchBooks).mock.calls[0]![0]).toBe(
        "https://bible.helloao.org/api/spa_onbv/books.json"
      );
    });

    it.each([
      ["the names can't be loaded", null],
      ["the answer isn't a list of books", { error: "nope" }],
      ["that Bible doesn't have the book", { books: [] }],
    ])("still shows the card when %s", async (_, body) => {
      const script = makeScript({ passage: "1KI.10", lang: "es" });

      expect(titleOf(await start(script, serveBooks(body)))).toBe(
        "es read passage"
      );
    });

    it("keeps the site's own heading, without looking up a name", async () => {
      const fetchBooks = serveBooks(SPANISH_BOOKS);
      const script = makeScript({
        passage: "1KI.10",
        lang: "es",
        heading: "Hola",
      });

      expect(titleOf(await start(script, fetchBooks))).toBe("Hola");
      expect(
        vi
          .mocked(fetchBooks)
          .mock.calls.some(([url]) => String(url).includes("bible.helloao.org"))
      ).toBe(false);
    });
  });

  describe("in other languages", () => {
    const text = (host: HTMLElement | null, selector: string) =>
      host!.shadowRoot!.querySelector(selector)?.textContent;

    it("speaks the page's language, whatever the visitor's is", async () => {
      document.documentElement.lang = "es-MX";
      const host = await start(makeScript({ passage: "ROM.8" }));

      expect(text(host, ".title")).toBe("es read passage");
      expect(text(host, ".description")).toBe("es description");
      expect(text(host, "a.add .long")).toBe("Abrir en Seed Bible");
      const link = host!.shadowRoot!.querySelector<HTMLAnchorElement>("a.add")!;
      expect(link.getAttribute("aria-label")).toBe(
        "Abrir en Seed Bible (es new tab)"
      );
      expect(
        host!.shadowRoot!.querySelector("button")?.getAttribute("aria-label")
      ).toBe("es dismiss");
      // Only the site's own choice changes what language Seed Bible opens in.
      expect(new URL(link.href).searchParams.has("lang")).toBe(false);
    });

    it("prefers the language the site chose, and opens Seed Bible in it", async () => {
      document.documentElement.lang = "ja";
      const host = await start(commentaryScript({ lang: "es" }));

      // The extension set has Spanish too, though the visitor reads English.
      expect(text(host, ".title")).toBe("Comentario de ejemplo");
      expect(host!.shadowRoot!.querySelector("a.add")).toHaveProperty(
        "href",
        expect.stringContaining("lang=es")
      );
      expect(host!.lang).toBe("es");
    });

    it("puts the words after the name when the language does", async () => {
      document.documentElement.lang = "ja";
      const host = await start(makeScript({ layout: "inline" }));

      const lines = host!.shadowRoot!.querySelectorAll(".long span");
      expect([...lines].map((line) => line.textContent)).toEqual([
        "Seed Bible",
        "アプリで開く",
      ]);
    });

    it("runs right to left, also for a language's older code", async () => {
      document.documentElement.lang = "iw";
      const host = await start(makeScript({}));

      expect(host!.dir).toBe("rtl");
      expect(text(host, "a.add .long")).toBe("פתיחה ב- Seed Bible");
    });

    it.each(["", "xx", "not a language!"])(
      "falls back to English for a page in '%s'",
      async (language) => {
        document.documentElement.lang = language;
        const host = await start(makeScript({}));

        expect(text(host, "a.add .long")).toBe("Open in Seed Bible");
        expect(host!.dir).toBe("ltr");
      }
    );
  });

  it("shows the extension with a labelled link that opens Seed Bible in a new tab", async () => {
    const host = await start(commentaryScript());

    const root = host!.shadowRoot!;
    expect(root.querySelector("aside")?.getAttribute("aria-label")).toBe(
      "Add to Seed Bible: Example Commentary"
    );
    expect(root.querySelector(".title")?.textContent).toBe(
      "Example Commentary"
    );
    expect(root.querySelector(".description")?.textContent).toBe(
      "Notes on every chapter."
    );
    const add = root.querySelector<HTMLAnchorElement>("a.add")!;
    expect(add.querySelector(".long")?.textContent).toBe("Add to Seed Bible");
    expect(add.target).toBe("_blank");
    expect(add.rel).toBe("noopener noreferrer");
    expect(readLaunchStates(new URL(add.href)).get("example-commentary")).toBe(
      "ROM.8"
    );
    // It doesn't take focus from the page.
    expect(document.activeElement).toBe(document.body);
  });

  it("links to Seed Bible without an extension, fetching nothing about one", async () => {
    const fetched: string[] = [];
    const host = await start(
      makeScript({ passage: "ROM.8" }),
      vi.fn(async (input: RequestInfo | URL) => {
        fetched.push(new URL(String(input)).host);
        return new Response();
      }) as unknown as typeof fetch
    );

    const root = host!.shadowRoot!;
    expect(root.querySelector("a.add .long")?.textContent).toBe(
      "Open in Seed Bible"
    );
    expect(root.querySelector(".short")?.textContent).toBe("Open");
    expect(root.querySelector("a")?.getAttribute("aria-label")).toBe(
      "Open in Seed Bible (opens in a new tab)"
    );
    expect(root.querySelector("a")?.href).toBe(
      "https://seedbible.org/?book=ROM&chapter=8&via=widget"
    );
    // Only the anonymous count that it was shown.
    expect(fetched).toEqual(["i.seedbible.org"]);
  });

  it.each([
    ["inline", "Open in Seed Bible"],
    ["icon-inline", ""],
    ["icon-widget", ""],
  ])("links to Seed Bible in the %s layout too", async (layout, words) => {
    const host = await start(makeScript({ layout }));

    const link = host!.shadowRoot!.querySelector("a")!;
    expect(link.textContent).toBe(words);
    expect(link.href).toBe("https://seedbible.org/?via=widget");
  });

  it("isn't counted in the widget builder's preview", async () => {
    const fetchAny = vi.fn();

    const host = await startWidget(makeScript({}), {
      doc: document,
      pageUrl: "about:srcdoc",
      languages: ["en"],
      words: WORDS,
      storage: null,
      fetch: fetchAny,
    });

    expect(host).not.toBeNull();
    expect(fetchAny).not.toHaveBeenCalled();
  });

  it("goes by a Custom Branding's name in place of Seed Bible's", async () => {
    const name = "Grace $& Truth Bible";
    const card = (await start(makeScript({ name })))!.shadowRoot!;

    expect(card.querySelector(".add .long")!.textContent).toBe(
      `Open in ${name}`
    );
    expect(card.querySelector(".add")!.getAttribute("aria-label")).toContain(
      `Open in ${name}`
    );
    expect(card.textContent).not.toContain("Seed Bible");

    const badge = (await start(makeScript({ name, layout: "inline" })))!;
    expect(badge.shadowRoot!.querySelector(".long")!.textContent).toBe(
      `Open in ${name}`
    );
  });

  describe("a Custom Branding's logo", () => {
    const LOGO = {
      logo: "https://example.org/logo.png",
      darkLogo: "https://example.org/white.png",
    };

    it.each(["widget", "inline", "icon-widget", "icon-inline"])(
      "takes the place of every Seed Bible icon on %s",
      async (layout) => {
        const root = (await start(makeScript({ ...LOGO, layout })))!
          .shadowRoot!;

        expect(root.querySelector(".mark")).toBeNull();
        const link = root.querySelector<HTMLElement>("a.with-logo")!;
        expect(link.querySelector("img")!.src).toBe(LOGO.logo);
        expect(link.querySelector("source")!.srcset).toBe(LOGO.darkLogo);
      }
    );

    it("is the card's picture too, unless it has its own", async () => {
      const pictureOf = async (dataset: Record<string, string>) =>
        (await start(
          makeScript(dataset)
        ))!.shadowRoot!.querySelector<HTMLImageElement>("img.icon")!.src;

      expect(await pictureOf(LOGO)).toBe(LOGO.logo);
      const image = "https://example.org/cover.jpg";
      expect(await pictureOf({ ...LOGO, image })).toBe(image);
    });

    it("gives way to Seed Bible's when it can't be loaded", async () => {
      const root = (await start(
        makeScript({ ...LOGO, layout: "icon-inline" })
      ))!.shadowRoot!;

      root.querySelector("img")!.dispatchEvent(new Event("error"));

      expect(root.querySelector(".mark")).not.toBeNull();
      expect(root.querySelector(".with-logo")).toBeNull();
    });
  });

  describe("a Custom Branding looked up each time", () => {
    const branding = "studio.name.customization_1";
    const inCode = {
      name: "Old Bible",
      logo: "https://example.org/old.png",
      colors: "#ffffff #111111 #123456 #ffffff",
    };
    const RECORD = {
      name: "Grace Church",
      logoUrl: "https://example.org/new.png",
      defaultVariantId: "l",
      variants: [
        { id: "l", themes: { primaryColor: "#1f5c46" } },
        {
          id: "d",
          baseTheme: "dark",
          themes: {},
          logoUrl: "https://example.org/white.png",
        },
      ],
    };
    const brandedScript = (id = branding) => {
      const script = makeScript(inCode);
      script.src = `https://seedbible.org/widget.js?customization=${id}`;
      return script;
    };
    const serve = (records: Record<string, unknown>) =>
      vi.fn(async (input: RequestInfo | URL) => {
        const { host, pathname, searchParams } = new URL(String(input));
        if (host !== "auth.seedbible.org") {
          return { ok: true, status: 200, json: async () => ({}) };
        }
        expect(pathname).toBe("/api/v2/records/data");
        const data =
          records[
            `${searchParams.get("recordName")}.${searchParams.get("address")}`
          ];
        return {
          ok: data !== undefined,
          status: data === undefined ? 404 : 200,
          json: async () =>
            data === undefined
              ? { success: false, errorCode: "data_not_found" }
              : { success: true, data },
        };
      }) as unknown as typeof fetch;
    const lookOf = (host: HTMLElement | null) => {
      const root = host!.shadowRoot!;
      return {
        name: root.querySelector(".add .name")!.textContent,
        logo: root.querySelector<HTMLImageElement>(".logo-mark img")?.src,
        darkLogo:
          root.querySelector<HTMLSourceElement>(".logo-mark source")?.srcset,
        button: /--badge-bg: (#1f5c46|#123456)/.exec(
          root.querySelector("style")!.textContent!
        )?.[1],
      };
    };
    const NEW_LOOK = {
      name: "Grace Church Bible",
      logo: "https://example.org/new.png",
      darkLogo: "https://example.org/white.png",
      button: "#1f5c46",
    };

    it("shows its current name, logo and colors, not those in the code", async () => {
      const host = await start(brandedScript(), serve({ [branding]: RECORD }));

      expect(lookOf(host)).toEqual(NEW_LOOK);
    });

    it("doesn't look it up when it came with the script", async () => {
      const fetchRecord = serve({ [branding]: RECORD });
      const host = await startWidget(brandedScript(), {
        doc: document,
        pageUrl: PAGE,
        languages: ["en"],
        words: WORDS,
        branding: readWebsiteBranding(RECORD, branding),
        storage: localStorage,
        fetch: fetchRecord,
      });

      expect(lookOf(host)).toEqual(NEW_LOOK);
      expect(
        vi
          .mocked(fetchRecord)
          .mock.calls.some(([url]) => String(url).includes("auth."))
      ).toBe(false);
    });

    it("follows one that was moved", async () => {
      const host = await start(
        brandedScript(),
        serve({
          [branding]: { movedTo: { recordName: "church", id: "c_2" } },
          "church.c_2": RECORD,
        })
      );

      expect(lookOf(host)).toEqual(NEW_LOOK);
    });

    it("drops a logo and colors it no longer has", async () => {
      const host = await start(
        brandedScript(),
        serve({
          [branding]: {
            name: "Grace Church",
            defaultVariantId: "l",
            variants: [{ id: "l", themes: {} }],
          },
        })
      );

      expect(lookOf(host)).toMatchObject({
        name: "Grace Church Bible",
        logo: undefined,
        button: undefined,
      });
    });

    it.each([
      ["was deleted", serve({})],
      ["isn't a branding", serve({ [branding]: { title: "A playlist" } })],
      [
        "can't be reached",
        vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        }) as unknown as typeof fetch,
      ],
    ])("keeps the look in the code when it %s", async (_, fetchRecord) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const host = await start(brandedScript(), fetchRecord);

      expect(lookOf(host)).toMatchObject({
        name: "Old Bible",
        logo: "https://example.org/old.png",
        button: "#123456",
      });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("couldn't load the Custom Branding"),
        expect.anything()
      );
    });

    it("looks nothing up without one, or with one that isn't an ID", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const fetchRecord = serve({});
      await start(makeScript({ name: "Old Bible" }), fetchRecord);
      await start(brandedScript("grace"), fetchRecord);

      expect(
        vi
          .mocked(fetchRecord)
          .mock.calls.some(([url]) => String(url).includes("auth."))
      ).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("isn't a Custom Branding's ID")
      );
    });
  });

  describe("a site's own picture and colors", () => {
    const LOGO = "https://example.org/logo.png";
    const WHITE_LOGO = "https://example.org/logo-white.png";
    const COLORS = "#f7f7f6 #363c38 #ba0c2f #ffffff";
    const css = (host: HTMLElement | null) =>
      host!.shadowRoot!.querySelector("style")!.textContent!;

    it("shows the picture in place of the Seed Bible icon", async () => {
      const host = await start(
        makeScript({ image: LOGO, darkImage: WHITE_LOGO, imageStyle: "round" })
      );
      const picture = host!.shadowRoot!.querySelector("picture")!;

      expect(picture.querySelector("img")!.src).toBe(LOGO);
      expect(picture.querySelector("img")!.classList).toContain("round");
      expect(picture.querySelector("source")!.srcset).toBe(WHITE_LOGO);
      expect(host!.shadowRoot!.querySelector(".app-icon")).toBeNull();
    });

    it("goes by the chosen theme over the visitor's", async () => {
      const host = await start(
        makeScript({ image: LOGO, darkImage: WHITE_LOGO, theme: "dark" })
      );
      const picture = host!.shadowRoot!.querySelector("picture")!;

      expect(picture.querySelector("img")!.src).toBe(WHITE_LOGO);
      expect(picture.querySelector("source")).toBeNull();
    });

    it("goes back to the Seed Bible icon when the picture can't be loaded", async () => {
      const host = await start(makeScript({ image: LOGO }));
      const root = host!.shadowRoot!;
      root.querySelector("img")!.dispatchEvent(new Event("error"));

      expect(root.querySelector("img")).toBeNull();
      expect(root.querySelector(".app-icon.icon")).not.toBeNull();
    });

    it("uses the colors on every layout, also for dark visitors without their own", async () => {
      for (const layout of ["widget", "inline", "icon-inline"]) {
        const host = await start(makeScript({ colors: COLORS, layout }));

        expect(css(host).match(/--badge-bg: #ba0c2f/g)).toHaveLength(3);
      }
    });

    it("leaves out colors that aren't four plain ones, with a warning", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const host = await start(
        makeScript({ colors: "#fff #000 red url(https://evil.example)" })
      );

      expect(css(host)).not.toContain("evil");
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("isn't four colors")
      );
    });
  });

  it("shows the site's own words on a card that only links", async () => {
    const host = await start(
      makeScript({ heading: "Reading Romans 8?", message: "Read along." })
    );

    const root = host!.shadowRoot!;
    expect(root.querySelector(".title")?.textContent).toBe("Reading Romans 8?");
    expect(root.querySelector(".description")?.textContent).toBe("Read along.");
    expect(root.querySelector(".source")).toBeNull();
  });

  it("remembers a dismissed link apart from a dismissed extension", async () => {
    const host = await start(makeScript({}));
    host!.shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click();

    expect(await start(makeScript({ passage: "JHN.3" }))).toBeNull();
    expect(await start(commentaryScript())).not.toBeNull();
  });

  it("shows the site's own words, still naming the extension they'd add", async () => {
    const host = await start(
      commentaryScript({
        heading: "Reading Romans 8?",
        message: "Open it with <b>our notes</b>.",
      })
    );

    const root = host!.shadowRoot!;
    expect(root.querySelector(".title")?.textContent).toBe("Reading Romans 8?");
    // Shown as written, never as HTML.
    expect(root.querySelector(".description")?.textContent).toBe(
      "Open it with <b>our notes</b>."
    );
    expect(root.querySelector(".source")?.textContent).toBe(
      "Example Commentary"
    );
    expect(root.querySelector("a.add .long")?.textContent).toBe(
      "Add to Seed Bible"
    );
    expect(root.querySelector("aside")?.getAttribute("aria-label")).toBe(
      "Add to Seed Bible: Example Commentary"
    );
  });

  it("keeps the extension's own words for whichever the site leaves out", async () => {
    const onlyHeading = (await start(
      commentaryScript({ heading: "Reading Romans 8?" })
    ))!.shadowRoot!;
    expect(onlyHeading.querySelector(".description")?.textContent).toBe(
      "Notes on every chapter."
    );

    const onlyMessage = (await start(
      commentaryScript({ message: "Open it with our notes." })
    ))!.shadowRoot!;
    expect(onlyMessage.querySelector(".title")?.textContent).toBe(
      "Example Commentary"
    );
    // The title already names the extension.
    expect(onlyMessage.querySelector(".source")).toBeNull();
  });

  it("stays closed on a page with other words once dismissed", async () => {
    const host = await start(
      commentaryScript({ heading: "Reading Romans 8?" })
    );
    host!.shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click();

    expect(
      await start(commentaryScript({ heading: "Reading Psalm 23?" }))
    ).toBeNull();
  });

  it("waits for the page's body when its script runs from <head>", async () => {
    const doc = document.implementation.createHTMLDocument("Article");
    doc.body.remove();
    const script = doc.createElement("script");
    script.src = "https://seedbible.org/widget.js";
    script.dataset.extensionSet = SET_URL;
    script.dataset.extensionId = "example-commentary";
    doc.head.append(script);
    let shown = false;
    const started = startWidget(script, {
      doc,
      pageUrl: PAGE,
      languages: ["en"],
      words: WORDS,
      storage: localStorage,
      fetch: serveSet(),
    }).then((host) => {
      shown = true;
      return host;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shown).toBe(false);

    doc.documentElement.append(doc.createElement("body"));
    doc.dispatchEvent(new Event("DOMContentLoaded"));

    const host = await started;
    expect(host?.isConnected).toBe(true);
    expect(doc.body.contains(host!)).toBe(true);
  });

  it("fetches the set without cookies", async () => {
    const fetchSet = serveSet();
    await start(commentaryScript(), fetchSet);

    expect(fetchSet).toHaveBeenCalledWith(SET_URL, { credentials: "omit" });
  });

  it("counts the impression on seedbible.org without anything about the visitor", async () => {
    const fetchSet = serveSet();
    await start(commentaryScript(), fetchSet);

    const calls = vi.mocked(fetchSet).mock.calls as unknown as [
      string,
      RequestInit,
    ][];
    const [url, init] = calls.find(([u]) => u !== SET_URL)!;
    expect(url).toBe("https://i.seedbible.org/i/v0/e/");
    expect(init.credentials).toBe("omit");
    const body = JSON.parse(String(init.body));
    expect(body.event).toBe("extension_widget_impression");
    expect(body.properties).toEqual({
      extension_id: "example-commentary",
      extension_set_host: "example.org",
      $process_person_profile: false,
      $geoip_disable: true,
    });
  });

  it("doesn't count impressions from another Seed Bible, like a local one", async () => {
    const fetchSet = serveSet();
    const script = commentaryScript();
    script.src = "http://localhost:3000/widget.js";
    await start(script, fetchSet);

    expect(fetchSet).toHaveBeenCalledTimes(1);
  });

  it("shows the card in a corner by default", async () => {
    const host = await start(commentaryScript());

    expect(host!.parentElement!.localName).toBe("seed-bible-widget-stack");
    expect(host!.parentElement!.style.getPropertyValue("position")).toBe(
      "fixed"
    );
  });

  it("shows just the badge, where the script tag is, when inline", async () => {
    const script = commentaryScript({ layout: "inline" });
    const wrapper = document.createElement("section");
    wrapper.append(script);
    document.body.append(wrapper);

    const host = await start(script);

    expect(host!.nextSibling).toBe(script);
    const root = host!.shadowRoot!;
    const badge = root.querySelector<HTMLAnchorElement>("a.badge")!;
    expect(badge.textContent).toBe("Add to Seed Bible");
    expect(badge.getAttribute("aria-label")).toBe(
      "Add to Seed Bible: Example Commentary (opens in a new tab)"
    );
    expect(
      readLaunchStates(new URL(badge.href)).get("example-commentary")
    ).toBe("ROM.8");
    expect(root.querySelector("aside, .title, .close")).toBeNull();
  });

  it("stacks several corner prompts instead of piling them on one spot", async () => {
    const first = await start(commentaryScript());
    const otherSet = structuredClone(SET);
    otherSet.extensions[0]!.meta.id = "other";
    const second = await start(
      makeScript({ extensionSet: SET_URL, extensionId: "other" }),
      serveSet(otherSet)
    );

    const stacks = document.querySelectorAll("seed-bible-widget-stack");
    expect(stacks).toHaveLength(1);
    expect([...stacks[0]!.children]).toEqual([first, second]);
  });

  it("removes the corner stack once its last prompt is dismissed", async () => {
    const host = await start(commentaryScript());
    host!.shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click();

    expect(document.querySelector("seed-bible-widget-stack")).toBeNull();
  });

  it("isn't moved by the page's rules for ordinary elements", async () => {
    const style = document.createElement("style");
    style.textContent =
      "div, body > * { position: relative !important; margin: 40px !important; display: inline !important; }";
    document.head.append(style);

    const host = await start(commentaryScript());

    // Custom element names, so rules for `div` never match.
    expect(host!.localName).toBe("seed-bible-widget");
    // `body > *` does match the stack, but its own inline `!important`
    // declarations win over any stylesheet rule.
    const stack = host!.parentElement!;
    expect(getComputedStyle(stack).position).toBe("fixed");
    expect(getComputedStyle(stack).margin).toBe("0px");
    expect(getComputedStyle(host!).display).toBe("block");
    style.remove();
  });

  it("uses a fixed theme when the site asks for one", async () => {
    const host = await start(commentaryScript({ theme: "dark" }));

    expect(host!.dataset.theme).toBe("dark");
  });

  it("stays closed on this site once the visitor dismisses it", async () => {
    const host = await start(commentaryScript());
    host!.shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click();

    expect(host!.isConnected).toBe(false);
    expect(await start(commentaryScript())).toBeNull();
    // On another page, with other state, too.
    expect(await start(commentaryScript({ state: "JHN.3" }))).toBeNull();
    // Another extension's prompt on the same site still shows.
    const otherSet = structuredClone(SET);
    otherSet.extensions[0]!.meta.id = "other";
    expect(
      await start(
        makeScript({ extensionSet: SET_URL, extensionId: "other" }),
        serveSet(otherSet)
      )
    ).not.toBeNull();
  });

  it("shows only the icon, still labelled, where the script tag is", async () => {
    const script = commentaryScript({ layout: "icon-inline" });

    const host = await start(script);

    expect(host!.nextSibling).toBe(script);
    const root = host!.shadowRoot!;
    const icon = root.querySelector("a")!;
    expect(icon.textContent).toBe("");
    expect(icon.querySelector("svg")).not.toBeNull();
    expect(icon.getAttribute("aria-label")).toBe(
      "Add to Seed Bible: Example Commentary (opens in a new tab)"
    );
    expect(icon.title).toBe("Add to Seed Bible: Example Commentary");
    expect(readLaunchStates(new URL(icon.href)).get("example-commentary")).toBe(
      "ROM.8"
    );
    expect(root.querySelector(".close")).toBeNull();
  });

  it("shows only the icon in a corner, with no way to close it", async () => {
    const host = await start(commentaryScript({ layout: "icon-widget" }));

    expect(host!.parentElement!.localName).toBe("seed-bible-widget-stack");
    const root = host!.shadowRoot!;
    expect(root.querySelector("a")?.textContent).toBe("");
    expect(root.querySelector("aside, button")).toBeNull();
  });

  it.each(["inline", "icon-widget", "icon-inline"])(
    "keeps the '%s' layout when the visitor dismisses the card",
    async (layout) => {
      const other = await start(commentaryScript({ layout }));
      const card = await start(commentaryScript());

      card!.shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click();

      expect(other!.isConnected).toBe(true);
      // And after a reload.
      document.body.innerHTML = "";
      expect(await start(commentaryScript({ layout }))).not.toBeNull();
      expect(await start(commentaryScript())).toBeNull();
    }
  );

  it("plays its animation once it's in view, only when asked to", async () => {
    let onSeen: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof onSeen) {
          onSeen = callback;
        }
        observe() {}
        disconnect() {}
      }
    );
    try {
      const plain = await start(commentaryScript({ layout: "inline" }));
      expect(plain!.dataset.animate).toBeUndefined();
      const off = await start(commentaryScript({ animate: "false" }));
      expect(off!.dataset.animate).toBeUndefined();

      const host = await start(
        commentaryScript({ layout: "inline", animate: "" })
      );
      onSeen([{ isIntersecting: false }]);
      expect(host!.dataset.animate).toBe("waiting");
      onSeen([{ isIntersecting: true }]);
      expect(host!.dataset.animate).toBe("playing");
      expect(
        host!.shadowRoot!.querySelector(".mark")!.getAttribute("fill")
      ).toBe("currentColor");
      // The finished badge says the same as one that isn't animated.
      expect(host!.shadowRoot!.querySelector("a")!.textContent).toBe(
        plain!.shadowRoot!.querySelector("a")!.textContent
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("labels the dismiss button", async () => {
    const host = await start(commentaryScript());

    expect(
      host!.shadowRoot!.querySelector(".close")?.getAttribute("aria-label")
    ).toBe("Dismiss");
  });

  it("shows nothing, with a warning, when the set can't be loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(await start(commentaryScript(), serveSet(SET, false))).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("couldn't load the extension set"),
      expect.anything()
    );
    expect(document.querySelector("[data-seed-bible-widget]")).toBeNull();
  });

  it("says so when the extension has no title and description to show", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const set = structuredClone(SET) as {
      extensions: { meta: { translations: Record<string, unknown> } }[];
    };
    set.extensions[0]!.meta.translations = { en: { title: "Only a title" } };

    expect(await start(commentaryScript(), serveSet(set))).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("has no title and description to show")
    );
  });

  it("shows nothing, with a warning, when the set doesn't have the extension", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(
      await start(makeScript({ extensionSet: SET_URL, extensionId: "nope" }))
    ).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("has no extension 'nope'")
    );
  });

  it("still shows when the visitor's storage is blocked", async () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;

    const host = await startWidget(commentaryScript(), {
      doc: document,
      pageUrl: PAGE,
      languages: ["en"],
      words: WORDS,
      storage: blocked,
      fetch: serveSet(),
    });

    expect(host).not.toBeNull();
    host!.shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click();
    expect(host!.isConnected).toBe(false);
  });
});
