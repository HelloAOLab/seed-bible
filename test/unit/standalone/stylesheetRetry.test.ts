// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { reloadFailedStylesheets } from "@packages/seed-bible/seed-bible/components/CreateAnnotationForm/retryChunkImport";
import { makeStylesheetsNonBlocking } from "../../../script/lib/inlineCriticalCss";

const indexHtml = readFileSync(
  resolve(__dirname, "../../../index.html"),
  "utf8"
);

/** The retry script from the real `index.html`, so this runs what ships. */
function readScript(marker: string): string {
  const script = Array.from(
    indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
    (match) => match[1]!
  ).find((body) => body.includes(marker));
  if (!script) throw new Error(`index.html has no script with ${marker}`);
  return script;
}

const APP_CSS = "https://assets.test/assets/index-abc.css";

function appLink(): HTMLLinkElement {
  return document.head.querySelector<HTMLLinkElement>(
    `:scope > link[href="${APP_CSS}"]`
  )!;
}

function fail(link: HTMLLinkElement): void {
  link.dispatchEvent(new Event("error"));
}

describe("retrying a stylesheet that failed to load", () => {
  // The script listens on the window for the life of the page, so it is
  // installed once, as it is in the app.
  beforeAll(() => {
    new Function(readScript("__sbStylesheetFailed ="))();
  });

  beforeEach(() => {
    vi.useFakeTimers();
    document.head.innerHTML = makeStylesheetsNonBlocking(
      [
        `<link rel="stylesheet" crossorigin href="https://assets.test/assets/first.css">`,
        `<link rel="stylesheet" crossorigin href="${APP_CSS}">`,
        `<link rel="stylesheet" href="https://assets.test/assets/last.css">`,
      ].join("")
    );
  });

  afterEach(() => {
    document.head.innerHTML = "";
    vi.useRealTimers();
  });

  it("asks again, in the same place among the stylesheets", () => {
    const failed = appLink();
    fail(failed);

    vi.advanceTimersByTime(0);

    const retried = appLink();
    expect(retried).not.toBe(failed);
    expect(retried.rel).toBe("stylesheet");
    expect(retried.crossOrigin).toBe("");
    const order = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(":scope > link"),
      (link) => link.href.split("/").pop()
    );
    expect(order).toEqual(["first.css", "index-abc.css", "last.css"]);
  });

  it("keeps trying while it fails, and stops once it loads", () => {
    fail(appLink());
    vi.advanceTimersByTime(0);
    const second = appLink();
    fail(second);
    vi.advanceTimersByTime(999);
    expect(appLink()).toBe(second);
    vi.advanceTimersByTime(1);
    const third = appLink();
    expect(third).not.toBe(second);

    third.dispatchEvent(new Event("load"));
    window.dispatchEvent(new Event("online"));
    vi.advanceTimersByTime(120_000);

    expect(appLink()).toBe(third);
  });

  it.each([
    [
      "the device is back online",
      () => window.dispatchEvent(new Event("online")),
    ],
    [
      "the app is back on screen",
      () => document.dispatchEvent(new Event("visibilitychange")),
    ],
  ])("asks again right away when %s", (_name, happen) => {
    fail(appLink());
    vi.advanceTimersByTime(0);
    const failed = appLink();
    fail(failed);

    happen();

    const retried = appLink();
    expect(retried).not.toBe(failed);
    // The delayed try it replaced must not fetch the file a second time.
    vi.advanceTimersByTime(120_000);
    expect(appLink()).toBe(retried);
  });

  it("stops asking on a timer for a file that never loads, until back online", () => {
    for (let i = 0; i < 7; i++) {
      fail(appLink());
      vi.advanceTimersByTime(30_000);
    }
    const last = appLink();
    fail(last);
    vi.advanceTimersByTime(600_000);
    expect(appLink()).toBe(last);

    window.dispatchEvent(new Event("online"));

    expect(appLink()).not.toBe(last);
  });

  it("starts the delays over when back online, in case that try fails too", () => {
    for (let i = 0; i < 7; i++) {
      fail(appLink());
      vi.advanceTimersByTime(30_000);
    }
    fail(appLink());
    window.dispatchEvent(new Event("online"));
    const triedOnline = appLink();
    fail(triedOnline);

    vi.advanceTimersByTime(1000);

    expect(appLink()).not.toBe(triedOnline);
  });

  it("keeps retrying after the note editor reloads failed stylesheets", () => {
    fail(appLink());
    vi.advanceTimersByTime(0);
    const failed = appLink();
    fail(failed);

    reloadFailedStylesheets();
    expect(appLink()).toBe(failed);
    vi.advanceTimersByTime(1000);

    expect(appLink()).not.toBe(failed);
  });

  describe("the icon font", () => {
    const iconLink = () => document.head.querySelector("link")!;
    const usesEarlyIcons = () =>
      document.documentElement.classList.contains("sb-icons-pending");

    function openPage(loadFont: () => Promise<unknown[]>): void {
      Object.defineProperty(document, "fonts", {
        value: { load: loadFont },
        configurable: true,
      });
      document.head.innerHTML = indexHtml.match(
        /<link\s+rel="preload"\s+as="style"[^>]*Material\+Symbols[^>]*>/
      )![0];
      new Function(readScript("__sbIconsStylesheetReady ="))();
    }

    afterEach(() => {
      delete (document as unknown as { fonts?: unknown }).fonts;
      document.documentElement.classList.remove("sb-icons-pending");
    });

    it("retries a stylesheet that failed, never spelling out icon names meanwhile", async () => {
      openPage(async () => [{}]);
      const failed = iconLink();
      fail(failed);
      expect(usesEarlyIcons()).toBe(true);

      await vi.advanceTimersByTimeAsync(0);

      const retried = iconLink();
      expect(retried).not.toBe(failed);
      expect(retried.rel).toBe("stylesheet");
      expect(retried.href).toBe(failed.href);
      expect(usesEarlyIcons()).toBe(true);

      retried.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(0);
      expect(usesEarlyIcons()).toBe(false);
    });

    it("retries when the stylesheet loads but the font file fails", async () => {
      let online = false;
      openPage(async () => {
        if (!online) throw new Error("offline");
        return [{}];
      });
      const first = iconLink();
      first.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(1000);
      expect(iconLink()).not.toBe(first);
      expect(usesEarlyIcons()).toBe(true);

      online = true;
      iconLink().dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(0);

      expect(usesEarlyIcons()).toBe(false);
    });

    it("stops asking on a timer for a font file that never loads", async () => {
      openPage(() => Promise.reject(new Error("offline")));
      for (let i = 0; i < 8; i++) {
        iconLink().dispatchEvent(new Event("load"));
        await vi.advanceTimersByTimeAsync(30_000);
      }
      const last = iconLink();
      last.dispatchEvent(new Event("load"));

      await vi.advanceTimersByTimeAsync(600_000);

      expect(iconLink()).toBe(last);
      expect(usesEarlyIcons()).toBe(true);
    });
  });
});
