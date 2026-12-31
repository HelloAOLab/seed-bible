import { JSDOM } from "jsdom";
import type { WebsiteBranding } from "../../../packages/seed-bible/seed-bible/managers/websiteBranding";
import { buildWidget } from "../../../script/lib/vite-plugin-widget";
import {
  embedWidgetBranding,
  requestedWidgetBranding,
  WidgetBrandings,
} from "../../../server/widgetBranding";

const LOCATOR = "studio.customization_1";
const RECORD = {
  name: "Grace Church",
  defaultVariantId: "l",
  variants: [{ id: "l", themes: { primaryColor: "#1f5c46" } }],
};
const GRACE: WebsiteBranding = {
  locator: LOCATOR,
  name: "Grace </script> Bible",
  logo: { url: "https://example.org/logo.png", darkUrl: null },
  colors: null,
};

/** Runs `code` as a page's widget, and lists what it asked other sites for. */
async function runOnPage(code: string) {
  const { window } = new JSDOM('<!doctype html><html lang="en"><body>', {
    url: "https://church.example/",
    runScripts: "outside-only",
  });
  const requests: string[] = [];
  Object.assign(window, {
    fetch: async (url: string) => {
      requests.push(String(url));
      throw new TypeError("Failed to fetch");
    },
    AbortSignal,
  });
  vi.spyOn(window.console, "warn").mockImplementation(() => {});
  const script = window.document.createElement("script");
  script.src = `https://seedbible.org/widget.js?customization=${LOCATOR}`;
  script.dataset.name = "Old Bible";
  script.dataset.layout = "inline";
  window.document.body.append(script);
  Object.defineProperty(window.document, "currentScript", { value: script });
  const globals = new Set(Object.getOwnPropertyNames(window));
  window.eval(code);
  const badge = await vi.waitFor(() => {
    const found = [...window.document.querySelectorAll("*")]
      .map((element) => element.shadowRoot?.querySelector(".badge"))
      .find(Boolean);
    expect(found).toBeTruthy();
    return found!;
  });
  return {
    text: badge.textContent,
    lookups: requests.filter((url) => url.includes("auth.seedbible.org")),
    newGlobals: Object.getOwnPropertyNames(window).filter(
      (name) => !globals.has(name) && name.includes("BRANDING")
    ),
  };
}

describe("the built widget", () => {
  let script: string;
  beforeAll(async () => {
    script = await buildWidget();
  }, 60_000);

  it("shows the branding put in it without looking it up", async () => {
    const page = await runOnPage(embedWidgetBranding(script, GRACE));

    expect(page.text).toContain("Grace </script> Bible");
    expect(page.lookups).toEqual([]);
    expect(page.newGlobals).toEqual([]);
  });

  it("looks it up when it comes without one", async () => {
    const page = await runOnPage(script);

    expect(page.text).toContain("Old Bible");
    expect(page.lookups).toHaveLength(1);
  });
});

describe("requestedWidgetBranding", () => {
  const requested = (path: string) =>
    requestedWidgetBranding(new URL(path, "https://seedbible.org"));

  it("is only for the widget, with an ID that can be one", () => {
    const query = `?customization=${LOCATOR}`;
    expect(requested(`/widget.js${query}`)).toBe(LOCATOR);
    expect(requested(`/b/main/abc/widget.js${query}`)).toBe(LOCATOR);
    expect(requested(`/sw.js${query}`)).toBeNull();
    expect(requested("/widget.js")).toBeNull();
    expect(requested("/widget.js?customization=nope")).toBeNull();
    expect(requested("/widget.js?customization=a/b.c")).toBeNull();
  });
});

describe("WidgetBrandings", () => {
  const answer = (name: string) =>
    Response.json({ success: true, data: { ...RECORD, name } });

  it("asks once a minute, and never gives an older look than that", async () => {
    let now = 0;
    let name = "Grace Church";
    const fetchRecord = vi.fn(async () => answer(name));
    const brandings = new WidgetBrandings(
      "https://records.test",
      fetchRecord as unknown as typeof fetch,
      () => now
    );
    const nameNow = async () => (await brandings.get(LOCATOR))?.name;

    expect(await Promise.all([nameNow(), nameNow()])).toEqual([
      "Grace Church Bible",
      "Grace Church Bible",
    ]);
    name = "Hope Church";
    now = 59_000;
    expect(await nameNow()).toBe("Grace Church Bible");
    expect(fetchRecord).toHaveBeenCalledTimes(1);

    now = 60_000;
    expect(await nameNow()).toBe("Hope Church Bible");
  });

  it("gives none while the records server can't be reached, then recovers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let now = 0;
    const fetchRecord = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementation(async () => answer("Grace Church"));
    const brandings = new WidgetBrandings(
      "https://records.test",
      fetchRecord as unknown as typeof fetch,
      () => now
    );

    expect(await brandings.get(LOCATOR)).toBeNull();
    now = 60_000;
    expect((await brandings.get(LOCATOR))?.name).toBe("Grace Church Bible");
  });
});
