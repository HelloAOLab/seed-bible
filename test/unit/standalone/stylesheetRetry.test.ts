// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { makeStylesheetsNonBlocking } from "../../../script/lib/inlineCriticalCss";

/** The retry script from the real `index.html`, so this runs what ships. */
function readRetryScript(): string {
  const html = readFileSync(resolve(__dirname, "../../../index.html"), "utf8");
  const script = Array.from(
    html.matchAll(/<script>([\s\S]*?)<\/script>/g),
    (match) => match[1]!
  ).find((body) => body.includes("__sbStylesheetFailed ="));
  if (!script) throw new Error("index.html has no stylesheet retry script");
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
    new Function(readRetryScript())();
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
});
