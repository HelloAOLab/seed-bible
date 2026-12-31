// @vitest-environment jsdom
import { handleReaderTabOrder } from "@packages/seed-bible/seed-bible/components/BibleReader/readerTabOrder";

describe("handleReaderTabOrder", () => {
  let scope: HTMLElement;
  const el = (id: string) => scope.querySelector<HTMLElement>(`#${id}`)!;

  const tab = (from: string, shiftKey = false) => {
    el(from).focus();
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    el(from).dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    scope = document.createElement("div");
    scope.innerHTML = `
      <div class="sb-bible-reader-content">
        <div class="sb-bible-reader-main-content">
          <span id="verse" tabindex="0">verse</span>
          <button id="note" tabindex="-1">note</button>
        </div>
        <div class="sb-bible-reader-side-column">
          <button id="d1">Search</button>
          <button id="d2">Close</button>
        </div>
      </div>
      <div class="sb-below-reader-toolbar">
        <button id="p1">Scripture</button>
        <button id="p2">Layout</button>
      </div>`;
    scope.addEventListener("keydown", (e) => handleReaderTabOrder(e, scope));
    document.body.appendChild(scope);
  });
  afterEach(() => scope.remove());

  it("Tab from the end of the scripture goes to the buttons under it, before Discover", () => {
    expect(tab("verse").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el("p1"));
  });

  it("Tab from the last button goes on to Discover", () => {
    expect(tab("p2").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el("d1"));
  });

  it("Tab between the buttons is left to the browser", () => {
    expect(tab("p1").defaultPrevented).toBe(false);
    expect(tab("d1").defaultPrevented).toBe(false);
  });

  it("Shift+Tab walks back the same way", () => {
    expect(tab("d1", true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el("p2"));
    expect(tab("p1", true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el("verse"));
  });

  it("leaves Tab alone when the buttons aren't there", () => {
    el("p1").remove();
    el("p2").remove();
    expect(tab("verse").defaultPrevented).toBe(false);
  });

  it("leaves Tab alone when there is no Discover column", () => {
    scope.querySelector(".sb-bible-reader-side-column")!.remove();
    expect(tab("verse").defaultPrevented).toBe(false);
    expect(tab("p2").defaultPrevented).toBe(false);
  });

  it("ignores a key another handler took, and browser shortcuts", () => {
    el("verse").focus();
    const first = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    el("verse").addEventListener("keydown", (e) => e.preventDefault(), {
      once: true,
    });
    el("verse").dispatchEvent(first);
    expect(document.activeElement).toBe(el("verse"));
    const meta = new KeyboardEvent("keydown", {
      key: "Tab",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    el("verse").dispatchEvent(meta);
    expect(meta.defaultPrevented).toBe(false);
  });
});
