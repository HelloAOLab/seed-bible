import { render } from "preact";
import { act } from "preact/test-utils";
import { computed } from "@preact/signals";
import { WebsiteEmbed } from "@packages/seed-bible/seed-bible/components/WebsiteEmbed/WebsiteEmbed";
import type { WebsiteBranding } from "@packages/seed-bible/seed-bible/managers/websiteBranding";
import type { WebsiteTarget } from "@packages/seed-bible/seed-bible/managers/websiteEmbedCode";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

const PASSAGE_URL = "https://seedbible.org/en/BSB/john/3?verse=16";
const PASSAGE: WebsiteTarget = {
  kind: "passage",
  bookId: "JHN",
  bookName: "John",
  chapter: 3,
  verses: "16",
  translationId: "BSB",
};
const PLAYLIST_URL =
  "https://seedbible.org/en/playlist/rec.playlist_1/hope?customization=grace.customization_1";
const PLAYLIST: WebsiteTarget = {
  kind: "playlist",
  name: "Hope in <hard> times",
  description: "Seven short readings.",
  imageUrl: "https://files.example/cover.png",
};
const GRACE: WebsiteBranding = {
  locator: "grace.customization_1",
  name: "Grace Church Bible",
  logo: { url: "https://files.example/logo.png", darkUrl: null },
  colors: {
    light: {
      background: "#f6f8f6",
      text: "#22302a",
      button: "#1f5c46",
      buttonText: "#ffffff",
    },
    dark: {
      background: "#16201b",
      text: "#e8efeb",
      button: "#8fd0b5",
      buttonText: "#111111",
    },
  },
};

describe("WebsiteEmbed", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  async function open(
    options: {
      url?: string;
      target?: WebsiteTarget;
      branding?: WebsiteBranding | null;
    } = {}
  ) {
    const { url = PASSAGE_URL, target = PASSAGE, branding = null } = options;
    await act(async () =>
      render(
        <TestHost state={state}>
          <WebsiteEmbed
            app={{ ...state.app, websiteBranding: computed(() => branding) }}
            url={url}
            target={target}
            themes={[
              { id: "light", name: "Light" },
              { id: "dark", name: "Dark" },
            ]}
          />
        </TestHost>,
        container
      )
    );
  }

  const code = () => container.querySelector("textarea")!.value;
  /** The pasted code as a browser reads it. */
  const page = () => new DOMParser().parseFromString(code(), "text/html");
  const links = () =>
    Array.from(page().querySelectorAll("a"), (a) => a.getAttribute("href"));
  const choices = () =>
    Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      ({ value }) => value
    );
  const pick = (value: string) =>
    act(async () =>
      container
        .querySelector<HTMLInputElement>(
          `input[type="radio"][value="${value}"]`
        )!
        .click()
    );
  const chosen = (value: string) =>
    container.querySelector<HTMLInputElement>(
      `input[type="radio"][value="${value}"]`
    )?.checked;

  it("starts with a card in the corner, in HTML without a script", async () => {
    await open();

    const card = page().querySelector("dialog")!;
    expect(card.textContent).toContain("Read John 3:16");
    expect(card.textContent).toContain("Seed Bible");
    expect(links()).toEqual([PASSAGE_URL, PASSAGE_URL]);
    expect(page().querySelector("script")).toBeNull();
  });

  it("starts with the script for a link that opens in a customization", async () => {
    await open({ branding: GRACE });
    expect(chosen("script")).toBe(true);
    expect(chosen("auto")).toBe(true);
    expect(page().querySelector("script")!.dataset.name).toBe(
      "Grace Church Bible"
    );

    // There's no script for a card in the page, so that one is still HTML.
    await pick("page");
    expect(page().querySelector("script")).toBeNull();
    await pick("corner");
    expect(chosen("script")).toBe(true);

    await pick("html");
    await pick("badge");
    expect(chosen("html")).toBe(true);
  });

  it("leaves the script's message to the widget when it would only name the customization", async () => {
    const messageOf = async (target: WebsiteTarget, url = PLAYLIST_URL) => {
      await open({ url, target, branding: GRACE });
      await pick("script");
      return page().querySelector("script")!.dataset.message;
    };

    expect(await messageOf(PLAYLIST)).toBe("Seven short readings.");
    expect(await messageOf({ ...PLAYLIST, description: " " })).toBeUndefined();
    expect(
      await messageOf(
        { kind: "profile", name: "Ada", description: null, imageUrl: null },
        "https://seedbible.org/?person=ada"
      )
    ).toBeUndefined();
  });

  it("lets a title and description set their own direction in the HTML card", async () => {
    const title = "رجاء في الشدة";
    const description = "سبع قراءات قصيرة.";
    await open({
      url: PLAYLIST_URL,
      target: { ...PLAYLIST, name: title, description },
    });
    await pick("html");

    const lines = Array.from(page().querySelectorAll('[dir="auto"]'));
    expect(lines.map((line) => line.textContent)).toEqual([title, description]);
  });

  it("sends the code from a phone", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: share,
    });
    const width = window.innerWidth;
    try {
      window.innerWidth = 390;
      await act(async () => {
        window.dispatchEvent(new Event("resize"));
      });
      await open();
      const send = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Send code")
      );
      await act(async () => send!.click());

      expect(share).toHaveBeenCalledWith({ text: code() });
    } finally {
      window.innerWidth = width;
      Reflect.deleteProperty(window.navigator, "share");
    }
  });

  it("starts with the script for a playlist from a customization that isn't on screen", async () => {
    await open({ url: PLAYLIST_URL, target: PLAYLIST });

    expect(chosen("script")).toBe(true);
    expect(page().querySelector("script")!.src).toContain(
      "/widget.js?customization=grace.customization_1"
    );
  });

  it("explains plain HTML and the script behind an info button", async () => {
    await open();
    const info = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Compare plain HTML and the script"]'
    )!;
    const panel = () => document.querySelector('[role="dialog"]');
    expect(panel()).toBeNull();

    await act(async () => info.click());
    expect(info.getAttribute("aria-expanded")).toBe("true");
    expect(panel()!.textContent).toContain("Loads faster.");
    expect(panel()!.textContent).toContain("Updates by itself");

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(info);
  });

  it("offers the script only where the widget has that layout", async () => {
    await open();
    expect(choices()).toContain("script");

    await pick("page");
    expect(choices()).not.toContain("script");
    expect(page().querySelector("dialog")).toBeNull();

    await pick("text");
    expect(choices()).not.toContain("script");
    await pick("badge");
    expect(choices()).toContain("script");
  });

  it("gives the script a link it can read the passage from", async () => {
    await open();
    await pick("script");

    const { dataset, src } = page().querySelector("script")!;
    expect(src).toBe("https://seedbible.org/widget.js");
    expect(dataset.link).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&verse=16&translation=BSB"
    );
    // The widget words a passage itself, in the page's language.
    expect(dataset.heading).toBeUndefined();
  });

  it("offers Automatic only where the code can follow the visitor's setting", async () => {
    await open();
    expect(choices()).not.toContain("auto");

    await pick("script");
    expect(chosen("auto")).toBe(true);
    await pick("html");
    expect(chosen("light")).toBe(true);

    await pick("badge");
    await pick("auto");
    expect(code()).toContain("(prefers-color-scheme: dark)");
    await pick("card");
    expect(chosen("light")).toBe(true);
  });

  it("leaves the animation out when it's turned off", async () => {
    await open();
    expect(code()).toContain("@keyframes");

    await act(async () =>
      container
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!
        .click()
    );
    expect(code()).not.toContain("@keyframes");
    expect(code()).not.toContain("-animated.svg");
  });

  it("makes a plain text link", async () => {
    await open();
    await pick("text");

    expect(code()).toBe(
      `<a href="${PASSAGE_URL}">Read John 3:16 in Seed Bible</a>`
    );
  });

  it("embeds the reader with the chosen theme", async () => {
    await open({ branding: GRACE });
    await pick("reader");
    const select = container.querySelector("select")!;
    await act(async () => {
      select.value = "dark";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const src = new URL(page().querySelector("iframe")!.src);
    expect(src.pathname).toBe("/en/BSB/john/3");
    expect(Object.fromEntries(src.searchParams)).toEqual({
      verse: "16",
      embed: "minimal",
      "app.themeId": "dark",
      customization: "grace.customization_1",
    });
  });

  it("uses the customization's name, logo and colors, and opens in it", async () => {
    await open({ branding: GRACE });
    await pick("html");

    expect(code()).toContain("Grace Church Bible");
    expect(code()).toContain("https://files.example/logo.png");
    expect(code()).toContain("#1f5c46");
    expect(code()).not.toContain("seed-bible-mark-");
    expect(page().body.textContent).not.toContain("Seed Bible");
    expect(links()[0]).toBe(
      `${PASSAGE_URL}&customization=grace.customization_1`
    );

    await pick("script");
    const { dataset, src } = page().querySelector("script")!;
    // Brings its current look, over the one in the code.
    expect(src).toContain("/widget.js?customization=grace.customization_1");
    expect(dataset).toMatchObject({
      name: "Grace Church Bible",
      logo: "https://files.example/logo.png",
      colors: "#f6f8f6 #22302a #1f5c46 #ffffff",
      darkColors: "#16201b #e8efeb #8fd0b5 #111111",
    });
    expect(dataset.link).toContain("customization=grace.customization_1");
  });

  it("shows a playlist's own title, description and cover, and no reader", async () => {
    await open({ url: PLAYLIST_URL, target: PLAYLIST, branding: GRACE });
    await pick("html");

    expect(choices()).not.toContain("reader");
    const card = page().querySelector("dialog")!;
    expect(card.textContent).toContain("Hope in <hard> times");
    expect(card.textContent).toContain("Seven short readings.");
    expect(card.querySelector("img")!.src).toBe(
      "https://files.example/cover.png"
    );
    expect(links()[0]).toBe(PLAYLIST_URL);

    await pick("script");
    const { dataset } = page().querySelector("script")!;
    expect(dataset.link).toBe(PLAYLIST_URL);
    expect(dataset.heading).toBe("Hope in <hard> times");
    expect(dataset.image).toBe("https://files.example/cover.png");
  });

  it("doesn't put one customization's look on a link to another's", async () => {
    await open({
      url: PLAYLIST_URL,
      target: PLAYLIST,
      branding: { ...GRACE, locator: "other.customization_2" },
    });
    await pick("html");

    expect(code()).not.toContain("Grace Church Bible");
    expect(links()[0]).toBe(PLAYLIST_URL);
  });

  it("leaves out a picture that other websites can't show", async () => {
    await open({
      url: PLAYLIST_URL,
      target: { ...PLAYLIST, imageUrl: "blob:https://seedbible.org/1" },
    });

    expect(code()).not.toContain("blob:");
  });

  it("keeps the website's words all in English until the language has them", async () => {
    await act(async () => {
      await state.i18n.changeLanguage("ar");
    });
    await open({ target: { ...PASSAGE, bookName: "يوحنا" } });

    const card = page().querySelector("dialog")!;
    expect(card.textContent).toContain("Read John 3:16");
    expect(card.getAttribute("dir")).toBeNull();
  });

  async function copyCode() {
    const copy = Array.from(container.querySelectorAll("button")).find(
      ({ textContent }) => textContent?.includes("Copy code")
    )!;
    await act(async () => copy.click());
    return state.app.currentToast.value?.message;
  }

  it("copies the code", async () => {
    await open();

    expect(await copyCode()).toBe("Copied");
    expect(writeText).toHaveBeenCalledWith(code());
  });

  it("says so when the code can't be copied", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open();

    expect(await copyCode()).toBe("Couldn't copy the embed code");
  });
});
