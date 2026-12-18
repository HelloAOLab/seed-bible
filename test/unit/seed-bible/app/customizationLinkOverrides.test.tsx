import { render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import {
  applyCustomizationLinkOverride,
  useCustomizationLinkOverrides,
  FAVICON_LINK_REL,
  APPLE_TOUCH_ICON_LINK_REL,
  DARK_SCHEME_MEDIA,
  LIGHT_SCHEME_MEDIA,
  type CustomizationFavicon,
} from "@packages/seed-bible/seed-bible/app/customizationLinkOverrides";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

const TEST_REL = "sb-test-icon";

function appendDefaultLink(rel: string, href: string): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = rel;
  link.href = href;
  document.head.appendChild(link);
  return link;
}

describe("applyCustomizationLinkOverride", () => {
  afterEach(() => {
    document
      .querySelectorAll(`link[rel="${TEST_REL}"]`)
      .forEach((el) => el.remove());
  });

  it("is a no-op when no link with that rel exists", () => {
    expect(() =>
      applyCustomizationLinkOverride(TEST_REL, "https://a.example/logo.png")
    ).not.toThrow();
    expect(document.querySelector(`link[rel="${TEST_REL}"]`)).toBeNull();
  });

  it("updates the existing link's href in place, never adding a second one of the same rel", () => {
    const original = appendDefaultLink(TEST_REL, "/default.ico");

    applyCustomizationLinkOverride(TEST_REL, "https://a.example/logo.png");

    const matches = document.querySelectorAll(`link[rel="${TEST_REL}"]`);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toBe(original);
    expect((matches[0] as HTMLLinkElement).href).toBe(
      "https://a.example/logo.png"
    );
  });

  it("restores the original default href when url is null", () => {
    appendDefaultLink(TEST_REL, "/default.ico");

    applyCustomizationLinkOverride(TEST_REL, "https://a.example/logo.png");
    applyCustomizationLinkOverride(TEST_REL, null);

    const link = document.querySelector(
      `link[rel="${TEST_REL}"]`
    ) as HTMLLinkElement;
    expect(link.href).toContain("/default.ico");
  });
});

describe("useCustomizationLinkOverrides", () => {
  let container: HTMLDivElement;
  let faviconLink: HTMLLinkElement;
  let touchIconLink: HTMLLinkElement;

  function TestHost({ state }: { state: SeedBibleState }) {
    useCustomizationLinkOverrides(state);
    return null;
  }

  /**
   * The home-screen icon is the light favicon, as for a branding without app
   * icons, unless `appleTouchIcon` gives another.
   */
  function mountWithFavicons(
    favicons: CustomizationFavicon[] | null,
    appleTouchIcon?: string,
    logos: {
      urls: { light: string | null; dark: string | null };
      backdrops: { light: string[]; dark: string[] };
    } | null = null
  ) {
    const customizationFavicons = signal(favicons);
    const customizationAppleTouchIcon = computed(
      () => appleTouchIcon ?? customizationFavicons.value?.[0]?.href ?? null
    );
    const state = {
      app: { customizationFavicons, customizationAppleTouchIcon },
      customizations: {
        activeSchemeLogoUrls: signal(logos?.urls ?? null),
        activeSchemeLogoBackdrops: signal(logos?.backdrops ?? null),
      },
    } as unknown as SeedBibleState;

    act(() => {
      render(<TestHost state={state} />, container);
    });

    // Returned separately from `state`, whose `customizationFavicons` is
    // typed as a `ReadonlySignal` — this is the same underlying signal, just
    // with its `.value` writable for the test to drive.
    return customizationFavicons;
  }

  /** A single logo for every device, as a customization with one logo gives. */
  function mountWithLogo(logoUrl: string | null) {
    const favicons = mountWithFavicons(logoUrl ? [{ href: logoUrl }] : null);
    return {
      set value(url: string | null) {
        favicons.value = url ? [{ href: url }] : null;
      },
    };
  }

  const faviconLinks = () =>
    Array.from(
      document.querySelectorAll<HTMLLinkElement>(
        `link[rel="${FAVICON_LINK_REL}"]`
      )
    );

  const SCHEME_FAVICONS: CustomizationFavicon[] = [
    { href: "https://example.com/light.png", media: LIGHT_SCHEME_MEDIA },
    { href: "https://example.com/dark.png", media: DARK_SCHEME_MEDIA },
  ];

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // Stands in for index.html's real default `<link>` elements — the
    // invariant `stripDefaultFaviconLinks`/this hook both rely on is that
    // exactly one of each already exists in the document.
    faviconLink = appendDefaultLink(
      FAVICON_LINK_REL,
      "/standalone/img/favicon.ico"
    );
    touchIconLink = appendDefaultLink(
      APPLE_TOUCH_ICON_LINK_REL,
      "/standalone/img/apple-touch-icon.png"
    );
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    faviconLinks().forEach((link) => link.remove());
    touchIconLink.remove();
  });

  it("leaves the default favicon/apple-touch-icon alone when no customization logo is active", () => {
    mountWithLogo(null);

    expect(faviconLink.href).toContain("/standalone/img/favicon.ico");
    expect(touchIconLink.href).toContain(
      "/standalone/img/apple-touch-icon.png"
    );
    expect(
      document.querySelectorAll(`link[rel="${FAVICON_LINK_REL}"]`)
    ).toHaveLength(1);
  });

  // Reproduces the editor-preview gap from the review: opening your own
  // customization with an uploaded logo updates `customizationLogoUrl`
  // reactively, but nothing used to apply that to the DOM on the client —
  // the tab icon stayed whatever the served HTML had. This proves the tab
  // icon now tracks it live, the same way `document.title` already does —
  // and that it's a true replacement (one element, href swapped), not a
  // second link added alongside the default.
  it("replaces the default favicon and apple-touch-icon once a customization logo becomes active", () => {
    const customizationLogoUrl = mountWithLogo(null);

    act(() => {
      customizationLogoUrl.value = "https://example.com/logo.png";
    });

    expect(
      document.querySelectorAll(`link[rel="${FAVICON_LINK_REL}"]`)
    ).toHaveLength(1);
    expect(faviconLink.href).toBe("https://example.com/logo.png");
    expect(
      document.querySelectorAll(`link[rel="${APPLE_TOUCH_ICON_LINK_REL}"]`)
    ).toHaveLength(1);
    expect(touchIconLink.href).toBe("https://example.com/logo.png");
  });

  it("updates in place when the active logo changes (e.g. editing a different customization)", () => {
    const customizationLogoUrl = mountWithLogo("https://example.com/first.png");

    act(() => {
      customizationLogoUrl.value = "https://example.com/second.png";
    });

    expect(
      document.querySelectorAll(`link[rel="${FAVICON_LINK_REL}"]`)
    ).toHaveLength(1);
    expect(faviconLink.href).toBe("https://example.com/second.png");
  });

  it("restores the site default when the customization becomes inactive again", () => {
    const customizationLogoUrl = mountWithLogo("https://example.com/logo.png");
    expect(faviconLink.href).toBe("https://example.com/logo.png");

    act(() => {
      customizationLogoUrl.value = null;
    });

    expect(faviconLink.href).toContain("/standalone/img/favicon.ico");
    expect(touchIconLink.href).toContain(
      "/standalone/img/apple-touch-icon.png"
    );
  });

  it("gives each device color scheme its own favicon, and the home-screen icon the light one", () => {
    mountWithFavicons(SCHEME_FAVICONS);

    expect(faviconLinks().map((link) => [link.href, link.media])).toEqual([
      ["https://example.com/light.png", LIGHT_SCHEME_MEDIA],
      ["https://example.com/dark.png", DARK_SCHEME_MEDIA],
    ]);
    expect(faviconLinks()[0]).toBe(faviconLink);
    expect(touchIconLink.href).toBe("https://example.com/light.png");
  });

  it("goes back to one favicon for every device when the logos become the same, or the customization goes away", () => {
    const favicons = mountWithFavicons(SCHEME_FAVICONS);

    act(() => {
      favicons.value = [{ href: "https://example.com/logo.png" }];
    });

    expect(faviconLinks().map((link) => [link.href, link.media])).toEqual([
      ["https://example.com/logo.png", ""],
    ]);
    expect(faviconLink.hasAttribute("media")).toBe(false);

    act(() => {
      favicons.value = SCHEME_FAVICONS;
    });
    act(() => {
      favicons.value = null;
    });

    expect(faviconLinks()).toHaveLength(1);
    expect(faviconLink.href).toContain("/standalone/img/favicon.ico");
    expect(faviconLink.hasAttribute("media")).toBe(false);
  });

  it("uses the home-screen icon it's given, which can differ from the favicon (a branding's square app icon)", () => {
    mountWithFavicons(
      [{ href: "https://example.com/icon-192.png" }],
      "https://example.com/apple-touch-icon.png"
    );

    expect(faviconLink.href).toBe("https://example.com/icon-192.png");
    expect(touchIconLink.href).toBe("https://example.com/apple-touch-icon.png");
  });

  describe("a round favicon", () => {
    /**
     * Stands in for the browser's canvas, which jsdom lacks: each drawing
     * comes back as a data URL listing what was drawn, so a test can see the
     * circle, the backdrop and the logo's placement.
     */
    function fakeCanvas() {
      const drawings: unknown[][] = [];
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
        function (this: HTMLCanvasElement) {
          const ops: unknown[] = [];
          drawings.push(ops);
          (this as unknown as { ops: unknown[] }).ops = ops;
          return {
            beginPath: () => {},
            arc: (...args: number[]) => ops.push(["arc", ...args]),
            clip: () => ops.push(["clip"]),
            set fillStyle(color: string) {
              ops.push(["fill", color]);
            },
            fillRect: () => {},
            drawImage: (_image: unknown, ...box: number[]) =>
              ops.push(["image", ...box]),
          } as unknown as RenderingContext;
        } as never
      );
      vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
        function (this: HTMLCanvasElement) {
          return `data:test,${JSON.stringify((this as unknown as { ops: unknown[] }).ops)}`;
        }
      );
      return drawings;
    }

    async function waitForFavicon(matches: (href: string) => boolean) {
      for (
        let i = 0;
        i < 50 && !faviconLinks().some((l) => matches(l.href));
        i++
      ) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
    }

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("draws the logo cropped into a circle on each scheme's sidebar backdrop", async () => {
      fakeCanvas();
      const fetched: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => {
        fetched.push(url);
        return new Response("logo");
      });
      // A logo twice as wide as it is tall.
      vi.stubGlobal("createImageBitmap", async () => ({
        width: 200,
        height: 100,
      }));

      mountWithFavicons(
        [{ href: "https://example.com/icon-192.png" }],
        undefined,
        {
          urls: {
            light: "https://example.com/logo.png",
            dark: "https://example.com/logo.png",
          },
          backdrops: {
            light: ["#faf8f3", "transparent"],
            dark: ["#1a1a1a", "#0f0f0f"],
          },
        }
      );
      // The square one shows until the round one is drawn.
      expect(faviconLink.href).toBe("https://example.com/icon-192.png");

      await waitForFavicon((href) => href.startsWith("data:test,"));

      // The logo itself, not the square icon made from it.
      expect(fetched).toEqual(["https://example.com/logo.png"]);
      const drawn = faviconLinks().map((link) => ({
        media: link.getAttribute("media"),
        ops: JSON.parse(
          decodeURIComponent(link.href.slice("data:test,".length))
        ),
      }));
      const circleThenLogo = (backdrop: string[]) => [
        ["arc", 32, 32, 32, 0, Math.PI * 2],
        ["clip"],
        ...backdrop.map((color) => ["fill", color]),
        // Fills the 64px circle's height, cropping the sides.
        ["image", -32, 0, 128, 64],
      ];
      expect(drawn).toEqual([
        {
          media: LIGHT_SCHEME_MEDIA,
          ops: circleThenLogo(["#faf8f3", "transparent"]),
        },
        {
          media: DARK_SCHEME_MEDIA,
          ops: circleThenLogo(["#1a1a1a", "#0f0f0f"]),
        },
      ]);
    });

    it("keeps the square favicon when the logo can't be read", async () => {
      fakeCanvas();
      let requests = 0;
      vi.stubGlobal("fetch", async () => {
        requests++;
        throw new TypeError("Failed to fetch");
      });

      mountWithFavicons(
        [{ href: "https://example.com/icon-192.png" }],
        undefined,
        {
          urls: { light: "https://example.com/other-logo.png", dark: null },
          backdrops: { light: ["#ffffff"], dark: ["#000000"] },
        }
      );
      for (let i = 0; i < 5; i++) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }

      expect(requests).toBeGreaterThan(0);
      expect(faviconLinks().map((link) => link.href)).toEqual([
        "https://example.com/icon-192.png",
      ]);
    });
  });
});
