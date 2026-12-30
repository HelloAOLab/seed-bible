import { render } from "preact";
import { renderToString } from "preact-render-to-string";
import { act } from "preact/test-utils";
import { ShowcaseDesktopPreview } from "@packages/seed-bible/seed-bible/components/ShowcasePage/ShowcaseDesktopPreview";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

/** A computer's screen as the page draws it, before any shrinking. */
const SCREEN = { width: 1026, height: 680 };
/** The phone the enlarged view fills. */
const PHONE = { width: 390, height: 844 };

describe("ShowcaseDesktopPreview", () => {
  let container: HTMLDivElement;
  let pageWidth: number;
  let resize: () => void;
  let originalResizeObserver: typeof ResizeObserver | undefined;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    pageWidth = 1100;
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    // jsdom does no layout: the page's column, the screen and the phone
    // get the sizes a browser would give them.
    const is = (el: HTMLElement, className: string) =>
      el.classList.contains(className);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        if (is(this, "sb-showcase-preview")) {
          return pageWidth;
        }
        if (is(this, "sb-showcase-preview-open")) return PHONE.width;
        return 0;
      }
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return is(this, "sb-showcase-preview-open") ? PHONE.height : 0;
      }
    );
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return is(this, "sb-showcase-preview-stage") ? SCREEN.width : 0;
      }
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return is(this, "sb-showcase-preview-stage") ? SCREEN.height : 0;
      }
    );
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.restoreAllMocks();
    if (originalResizeObserver) {
      globalThis.ResizeObserver = originalResizeObserver;
    } else {
      // @ts-expect-error -- restore absence; jsdom has no ResizeObserver
      delete globalThis.ResizeObserver;
    }
  });

  function renderPreview() {
    act(() => {
      render(
        <ShowcaseDesktopPreview label="Romans 8 in the Grace Bible">
          <iframe title="Romans 8 in the Grace Bible" src="about:blank" />
        </ShowcaseDesktopPreview>,
        container
      );
    });
  }

  const enlargeButton = () =>
    container.querySelector<HTMLButtonElement>(
      'button[aria-label="Enlarge: Romans 8 in the Grace Bible"]'
    );
  const enlargedView = () =>
    container.querySelector<HTMLElement>('[role="dialog"]');
  const stage = () =>
    container.querySelector<HTMLElement>(".sb-showcase-preview-stage")!;

  it("is just the screen, ready to use, where the page is as wide as it", () => {
    renderPreview();

    expect(enlargeButton()).toBeNull();
    expect(stage().hasAttribute("inert")).toBe(false);
    expect(stage().style.transform).toBe("");
  });

  // A computer's page is a little narrower than the screen it shows.
  it("is only a little smaller on a computer, and still ready to use", () => {
    pageWidth = 976;
    renderPreview();

    expect(stage().style.transform).toBe(`scale(${976 / SCREEN.width})`);
    expect(enlargeButton()).toBeNull();
    expect(stage().hasAttribute("inert")).toBe(false);
  });

  it("leaves its size to the stylesheet until it's measured", () => {
    const served = renderToString(
      <ShowcaseDesktopPreview label="Romans 8">
        <p>Romans 8</p>
      </ShowcaseDesktopPreview>
    );
    expect(served).toContain("sb-showcase-preview-unmeasured");

    renderPreview();
    expect(
      container.querySelector(".sb-showcase-preview-unmeasured")
    ).toBeNull();
  });

  it("shrinks the screen to fit a phone, like a picture of it", () => {
    pageWidth = 342;
    renderPreview();

    const scale = 342 / SCREEN.width;
    expect(stage().style.transform).toBe(`scale(${scale})`);
    // The page leaves room for the shrunken screen, not the full-sized one.
    expect(
      container.querySelector<HTMLElement>(".sb-showcase-preview")!.style.height
    ).toBe(`${SCREEN.height * scale}px`);
    expect(stage().hasAttribute("inert")).toBe(true);
    expect(enlargeButton()?.textContent).toContain("Tap to enlarge");
  });

  it("opens the same screen over the page when tapped, and puts it back when closed", () => {
    pageWidth = 342;
    renderPreview();
    const frame = container.querySelector("iframe");

    act(() => enlargeButton()!.click());

    const view = enlargedView();
    expect(view?.getAttribute("aria-label")).toBe(
      "Romans 8 in the Grace Bible"
    );
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Close the enlarged view"
    );
    // Not a second copy: the frame inside doesn't load again.
    expect(container.querySelector("iframe")).toBe(frame);
    // Fitted to the phone, centred top to bottom.
    const fit = PHONE.width / SCREEN.width;
    expect(stage().style.transform).toBe(
      `translate(0px, ${(PHONE.height - SCREEN.height * fit) / 2}px) scale(${fit})`
    );

    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(enlargedView()).toBeNull();
    expect(document.activeElement).toBe(enlargeButton());
    expect(stage().style.transform).toBe(`scale(${342 / SCREEN.width})`);
  });

  it("zooms in with the mouse wheel, but never out past the size that fits", () => {
    pageWidth = 342;
    renderPreview();
    act(() => enlargeButton()!.click());
    const fit = PHONE.width / SCREEN.width;
    const zoom = () =>
      Number(/scale\(([^)]+)\)/.exec(stage().style.transform)?.[1]);

    act(() => {
      enlargedView()!.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -200, bubbles: true })
      );
    });
    expect(zoom()).toBeGreaterThan(fit);

    act(() => {
      enlargedView()!.dispatchEvent(
        new WheelEvent("wheel", { deltaY: 5000, bubbles: true })
      );
    });
    expect(zoom()).toBe(fit);
  });

  it("goes back to being the screen itself when the page widens", () => {
    pageWidth = 342;
    renderPreview();
    act(() => enlargeButton()!.click());

    pageWidth = 1200;
    act(() => resize());

    expect(enlargedView()).toBeNull();
    expect(enlargeButton()).toBeNull();
    expect(stage().hasAttribute("inert")).toBe(false);
  });
});
