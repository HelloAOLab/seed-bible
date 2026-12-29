// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWebKitTabNavigation } from "../../../../packages/seed-bible/seed-bible/app/webkitTabNavigation";

const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function pressTab(options: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
    ...options,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

describe("installWebKitTabNavigation", () => {
  let uninstall: () => void = () => {};

  beforeEach(() => {
    // jsdom has no layout, so every element would count as hidden.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);
    document.body.innerHTML = `
      <input id="search" />
      <button id="filters" aria-label="Filters"></button>
      <button id="gone" disabled></button>
      <button id="skipped" tabindex="-1"></button>
      <button id="close" aria-label="Close"></button>`;
  });

  afterEach(() => {
    uninstall();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("moves Tab from a field onto the next button in Safari", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SAFARI);
    uninstall = installWebKitTabNavigation();
    document.getElementById("search")!.focus();

    const event = pressTab();
    expect(document.activeElement?.id).toBe("filters");
    expect(event.defaultPrevented).toBe(true);

    pressTab();
    expect(document.activeElement?.id).toBe("close");
    pressTab({ shiftKey: true });
    expect(document.activeElement?.id).toBe("filters");
  });

  it("marks the page so the focus ring applies only in Safari", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SAFARI);
    uninstall = installWebKitTabNavigation();
    expect(document.documentElement.classList.contains("sb-webkit-tab")).toBe(
      true
    );
    uninstall();
    expect(document.documentElement.classList.contains("sb-webkit-tab")).toBe(
      false
    );
  });

  it("leaves Tab to the browser in Chrome", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(CHROME);
    uninstall = installWebKitTabNavigation();
    document.getElementById("search")!.focus();

    const event = pressTab();
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement?.id).toBe("search");
    expect(document.documentElement.classList.contains("sb-webkit-tab")).toBe(
      false
    );
  });

  it("leaves Tab alone when something already handled it, or with Option held", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SAFARI);
    uninstall = installWebKitTabNavigation();
    const search = document.getElementById("search")!;
    search.focus();
    search.addEventListener("keydown", (e) => e.preventDefault(), {
      once: true,
    });
    pressTab();
    expect(document.activeElement?.id).toBe("search");

    pressTab({ altKey: true });
    expect(document.activeElement?.id).toBe("search");
  });

  it("lets Tab leave the page after the last stop", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SAFARI);
    uninstall = installWebKitTabNavigation();
    document.getElementById("close")!.focus();
    expect(pressTab().defaultPrevented).toBe(false);
  });
});
