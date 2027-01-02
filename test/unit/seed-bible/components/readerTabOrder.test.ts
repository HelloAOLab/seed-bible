// @vitest-environment jsdom
import {
  handleReaderTabOrder,
  handleTabBackIntoReader,
} from "@packages/seed-bible/seed-bible/components/BibleReader/readerTabOrder";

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
    // Another pane, after the reader in the page.
    after = document.createElement("button");
    after.id = "pane";
    document.body.appendChild(after);
    document.addEventListener("keydown", onDocumentKeyDown);
  });
  afterEach(() => {
    document.removeEventListener("keydown", onDocumentKeyDown);
    scope.remove();
    after.remove();
  });
  let after: HTMLElement;
  const onDocumentKeyDown = (e: KeyboardEvent) =>
    handleTabBackIntoReader(e, scope);

  /** What the browser does with a Tab nobody cancelled: the next stop in the page. */
  const browserTab = (shift: boolean) => {
    const stops = Array.from(
      document.querySelectorAll<HTMLElement>("button, [tabindex]")
    ).filter((node) => node.tabIndex >= 0);
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[at + (shift ? -1 : 1)]?.focus();
  };
  const press = (shift: boolean) => {
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: shift,
      bubbles: true,
      cancelable: true,
    });
    (document.activeElement as HTMLElement).dispatchEvent(event);
    if (!event.defaultPrevented) browserTab(shift);
  };
  const walk = (shift: boolean, steps: number) => {
    const seen: string[] = [document.activeElement!.id];
    for (let i = 0; i < steps; i++) {
      press(shift);
      seen.push(document.activeElement!.id);
    }
    return seen;
  };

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

  it("Tab goes once round and on to the next pane, never back to the top of Discover", () => {
    el("verse").focus();
    expect(walk(false, 5)).toEqual(["verse", "p1", "p2", "d1", "d2", "pane"]);
  });

  it("Shift+Tab from the next pane goes back through Discover, the buttons and the scripture", () => {
    after.focus();
    expect(walk(true, 5)).toEqual(["pane", "d2", "d1", "p2", "p1", "verse"]);
  });

  it("skips a button in a hidden copy of the Discover column", () => {
    const hidden = document.createElement("div");
    hidden.style.display = "none";
    hidden.innerHTML = '<button id="ghost">hidden</button>';
    scope.querySelector(".sb-bible-reader-side-column")!.prepend(hidden);
    expect(tab("p2").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el("d1"));
  });

  it("leaves Shift+Tab from outside alone when the previous stop isn't the buttons", () => {
    const other = document.createElement("button");
    other.id = "other";
    document.body.prepend(other);
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    other.focus();
    other.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    other.remove();
  });
});
