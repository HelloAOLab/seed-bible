import { render } from "preact";
import { act } from "preact/test-utils";
import { BrandAboutCard } from "@packages/seed-bible/seed-bible/components/BrandAbout/BrandAboutCard";
import { BrandLogo } from "@packages/seed-bible/seed-bible/components/BrandAbout/BrandLogo";
import type { BrandLiveNow } from "@packages/seed-bible/seed-bible/components/BrandAbout/BrandAboutCard";
import type { LiveNowSession } from "@packages/seed-bible/seed-bible/managers/BrandingLiveSessionsManager";
import { brandLinkIcon } from "@packages/seed-bible/seed-bible/components/BrandAbout/brandLinkIcon";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    useI18n: () => ({
      t: (
        key: string,
        options?: { defaultValue?: string } & Record<string, unknown>
      ) =>
        (options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
          String(options?.[name] ?? "")
        ),
      language: "en",
    }),
  };
});

const LOGO = "https://example.com/logo.png";

function brand(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "branding-1",
    name: "Riverside Church",
    variants: [
      {
        id: "light",
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "light",
    logoUrl: LOGO,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    ...overrides,
  };
}

describe("brandLinkIcon", () => {
  const logoOf = (url: string) => {
    const icon = brandLinkIcon(url);
    return icon.kind === "logo" ? icon.logo.slug : null;
  };
  const symbolOf = (url: string) => {
    const icon = brandLinkIcon(url);
    return icon.kind === "symbol" ? icon.name : null;
  };

  it.each([
    ["https://m.facebook.com/riverside", "facebook"],
    ["https://www.instagram.com/riverside", "instagram"],
    ["https://x.com/riverside", "x"],
    // Twitter's old address gets its new logo.
    ["https://twitter.com/riverside", "x"],
    ["https://www.youtube.com/@riverside", "youtube"],
    ["https://youtu.be/abc", "youtube"],
    ["https://podcasts.apple.com/us/podcast/x/id1", "applepodcasts"],
    ["https://open.spotify.com/show/abc", "spotify"],
  ])("gives %s the %s logo", (url, slug) => {
    expect(logoOf(url)).toBe(slug);
  });

  it.each([
    ["https://www.buzzsprout.com/123", "podcasts"],
    // A giving site gets the giving icon, not its company's logo.
    ["https://tithe.ly/give?c=1", "volunteer_activism"],
    ["https://www.paypal.com/donate/?id=1", "volunteer_activism"],
    ["https://www.eventbrite.com/e/123", "event"],
    ["https://maps.apple.com/?q=church", "location_on"],
    ["https://www.linkedin.com/company/riverside", "groups"],
    ["https://riverside.example.org/give", "volunteer_activism"],
    ["https://riverside.example.org/events/easter", "event"],
    ["https://riverside.example.org/about", "link"],
    ["not a web address", "link"],
  ])("gives %s the %s icon", (url, icon) => {
    expect(symbolOf(url)).toBe(icon);
  });

  it("doesn't match a site whose name only ends like a known one", () => {
    expect(symbolOf("https://notyoutube.com/watch")).toBe("link");
  });
});

describe("BrandAboutCard", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function renderCard(customization: SeedBibleCustomization) {
    act(() => {
      render(
        <BrandAboutCard
          customization={customization}
          logoUrl={customization.logoUrl ?? null}
        />,
        container
      );
    });
  }

  it("shows every part the brand filled in", () => {
    renderCard(
      brand({
        websiteUrl: "https://riverside.example.org/",
        about: {
          description: "A church on the river.",
          links: [
            { label: "Sunday livestream", url: "https://youtube.com/@r" },
            { label: "", url: "https://www.instagram.com/riverside" },
          ],
          email: "hello@riverside.example.org",
          phone: "(555) 014-2290",
          address: "412 River Road\nSpringfield",
        },
      })
    );

    expect(container.textContent).toContain("Riverside Church");
    expect(container.textContent).toContain("A church on the river.");
    expect(
      container.querySelector(".sb-brand-about-website")?.getAttribute("href")
    ).toBe("https://riverside.example.org/");
    const links = Array.from(
      container.querySelectorAll<HTMLAnchorElement>(".sb-brand-about-link")
    ).map((link) => [
      link
        .querySelector(".sb-brand-about-link-logo")
        ?.getAttribute("data-logo"),
      link.textContent,
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["youtube", "Sunday livestreamopen_in_new", "https://youtube.com/@r"],
      // No label: named after its site.
      [
        "instagram",
        "instagram.comopen_in_new",
        "https://www.instagram.com/riverside",
      ],
    ]);
    const contact = container.querySelector(".sb-brand-about-contact")!;
    expect(
      contact.querySelector('a[href^="mailto:"]')?.getAttribute("href")
    ).toBe("mailto:hello@riverside.example.org");
    expect(contact.querySelector('a[href^="tel:"]')?.getAttribute("href")).toBe(
      "tel:5550142290"
    );
    expect(
      contact.querySelector(".sb-brand-about-address")?.getAttribute("href")
    ).toBe(
      "https://www.google.com/maps/search/?api=1&query=412%20River%20Road%20Springfield"
    );
  });

  it("leaves out the parts the brand left empty", () => {
    renderCard(brand({ about: { description: "Only words." } }));

    expect(container.textContent).toContain("Only words.");
    expect(container.querySelector(".sb-brand-about-website")).toBeNull();
    expect(container.querySelector(".sb-brand-about-links")).toBeNull();
    expect(container.querySelector(".sb-brand-about-contact")).toBeNull();
  });

  it("shows a generic icon for a link to a site with no logo", () => {
    renderCard(
      brand({
        about: {
          links: [{ label: "Give", url: "https://riverside.example.org/give" }],
        },
      })
    );

    const link = container.querySelector(".sb-brand-about-link")!;
    expect(link.querySelector(".sb-brand-about-link-logo")).toBeNull();
    expect(link.textContent).toBe("volunteer_activismGiveopen_in_new");
  });

  it("shows service times, then office hours, under Hours", () => {
    renderCard(
      brand({
        about: {
          officeHours: "Mon–Thu, 9 AM–4 PM",
          services: [
            { name: "Sunday worship", time: "Sundays, 10:30 AM" },
            // No name: called a service.
            { name: "", time: "Wednesdays, 7 PM" },
          ],
        },
      })
    );

    const hours = container.querySelector(".sb-brand-about-hours")!;
    expect(hours.getAttribute("aria-label")).toBe("Hours");
    expect(
      Array.from(hours.querySelectorAll(".sb-brand-about-hours-entry")).map(
        (entry) => [
          entry.querySelector(".sb-brand-about-hours-name")?.textContent,
          entry.querySelector(".sb-brand-about-hours-time")?.textContent,
        ]
      )
    ).toEqual([
      ["Sunday worship", "Sundays, 10:30 AM"],
      ["Service", "Wednesdays, 7 PM"],
      ["Office hours", "Mon–Thu, 9 AM–4 PM"],
    ]);
  });

  it("leaves out Hours when the brand gave none", () => {
    renderCard(
      brand({
        about: { officeHours: "  ", services: [{ name: " ", time: "" }] },
      })
    );

    expect(container.querySelector(".sb-brand-about-hours")).toBeNull();
  });

  it("shows a phone number too short to dial as plain text", () => {
    renderCard(brand({ about: { phone: "ask us" } }));

    expect(container.textContent).toContain("ask us");
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
  });
});

describe("BrandLogo", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function renderLogo(
    customization: SeedBibleCustomization,
    isMobile = false,
    live?: BrandLiveNow
  ) {
    act(() => {
      render(
        <BrandLogo
          customization={customization}
          logoUrl={LOGO}
          isMobile={isMobile}
          live={live}
          className="sb-sidebar-logo"
        />,
        container
      );
    });
  }

  const card = () => document.body.querySelector(".sb-brand-about");
  const press = (element: Element | null) =>
    act(() => {
      (element as HTMLElement).click();
    });

  it("opens the About card beside the logo, and closes it on a second press", () => {
    renderLogo(
      brand({
        websiteUrl: "https://riverside.example.org/",
        about: { description: "A church on the river." },
      })
    );
    const logo = container.querySelector("button.sb-sidebar-logo")!;
    expect(logo.getAttribute("aria-label")).toBe("About Riverside Church");
    expect(card()).toBeNull();

    press(logo);

    expect(logo.getAttribute("aria-expanded")).toBe("true");
    const dialog = document.body.querySelector(
      '.sb-brand-about-popover[role="dialog"]'
    );
    expect(dialog?.textContent).toContain("A church on the river.");
    expect(dialog?.textContent).toContain("Visit website");

    press(logo);

    expect(card()).toBeNull();
  });

  it("opens the About card as a sheet from the bottom on a phone", () => {
    renderLogo(
      brand({ about: { email: "hello@riverside.example.org" } }),
      true
    );

    press(container.querySelector("button.sb-sidebar-logo"));

    expect(document.body.querySelector(".sb-brand-about-popover")).toBeNull();
    expect(
      document.body.querySelector(".sb-brand-about-sheet")?.textContent
    ).toContain("hello@riverside.example.org");
  });

  it("closes the card on a press elsewhere on the page", () => {
    renderLogo(brand({ about: { description: "A church on the river." } }));
    const logo = container.querySelector("button.sb-sidebar-logo")!;

    // A real press: pointerdown on the logo first, which mustn't count as
    // pressing outside, then the click.
    act(() => {
      logo.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    press(logo);
    expect(card()).not.toBeNull();

    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });

    expect(card()).toBeNull();
    expect(logo.getAttribute("aria-expanded")).toBe("false");
  });

  const SUNDAY: LiveNowSession = {
    id: "live-sunday",
    sessionId: "session-sunday",
    customizationId: "branding-1",
    title: "Sunday service",
    description: "Reading through John together",
    streamUrl: "https://youtube.com/live/abc",
    thumbnailUrl: null,
    startedAt: 1,
  };

  it("marks the logo live while the brand has a session running, and leads its card with how to join", () => {
    const onJoin = vi.fn();
    renderLogo(
      brand({ about: { description: "A church on the river." } }),
      false,
      { sessions: [SUNDAY], onJoin }
    );
    const logo = container.querySelector("button.sb-sidebar-logo")!;
    expect(logo.classList.contains("sb-brand-logo-live")).toBe(true);
    expect(logo.querySelector(".sb-brand-logo-live-badge")?.textContent).toBe(
      "Live"
    );
    expect(logo.getAttribute("aria-label")).toBe(
      "Riverside Church is live. Show how to join"
    );

    press(logo);

    const live = card()!.querySelector(".sb-brand-about-live")!;
    expect(live.textContent).toContain("Sunday service");
    expect(live.textContent).toContain("Reading through John together");
    // Ahead of the rest of the card.
    expect(
      live.compareDocumentPosition(
        card()!.querySelector(".sb-brand-about-description")!
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    press(
      Array.from(live.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Join")
      )!
    );

    expect(onJoin).toHaveBeenCalledWith("session-sunday");
    expect(card()).toBeNull();
  });

  it("plays the stream in the reader's video player from the card, closing it", () => {
    const onWatch = vi.fn();
    renderLogo(brand(), false, {
      sessions: [SUNDAY],
      onJoin: vi.fn(),
      onWatch,
    });

    press(container.querySelector("button.sb-sidebar-logo"));
    const live = card()!.querySelector(".sb-brand-about-live")!;
    expect(
      Array.from(live.querySelectorAll("a")).some((link) =>
        link.textContent?.includes("Watch the stream")
      )
    ).toBe(false);
    press(
      Array.from(live.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Watch the stream")
      )!
    );

    expect(onWatch).toHaveBeenCalledWith({
      title: "Sunday service",
      streamUrl: "https://youtube.com/live/abc",
      sessionId: "session-sunday",
    });
    expect(card()).toBeNull();
  });

  it("opens a stream the reader's player can't show in a new tab", () => {
    const onWatch = vi.fn();
    renderLogo(brand(), false, {
      sessions: [
        { ...SUNDAY, streamUrl: "https://facebook.com/riverside/live" },
      ],
      onJoin: vi.fn(),
      onWatch,
    });

    press(container.querySelector("button.sb-sidebar-logo"));
    const stream = Array.from(
      card()!.querySelectorAll(".sb-brand-about-live a")
    ).find((link) => link.textContent?.includes("Watch the stream"));
    expect(stream?.getAttribute("href")).toBe(
      "https://facebook.com/riverside/live"
    );
    expect(stream?.getAttribute("target")).toBe("_blank");
    expect(onWatch).not.toHaveBeenCalled();
  });

  it("leaves out the stream button for a session without a stream link", () => {
    renderLogo(brand(), true, {
      sessions: [{ ...SUNDAY, streamUrl: null }],
      onJoin: vi.fn(),
    });

    press(container.querySelector("button.sb-sidebar-logo"));

    const live = document.body.querySelector(
      ".sb-brand-about-sheet .sb-brand-about-live"
    )!;
    expect(live.textContent).toContain("Join");
    expect(live.textContent).not.toContain("Watch the stream");
  });

  it("opens a card to join from even when the brand has nothing else to show", () => {
    renderLogo(brand({ websiteUrl: "https://riverside.example.org/" }), false, {
      sessions: [SUNDAY],
      onJoin: vi.fn(),
    });

    press(container.querySelector("button.sb-sidebar-logo"));

    expect(card()?.textContent).toContain("Sunday service");
    expect(card()?.textContent).toContain("Visit website");
  });

  it("looks as usual once nothing is live", () => {
    renderLogo(
      brand({ about: { description: "A church on the river." } }),
      false,
      {
        sessions: [],
        onJoin: vi.fn(),
      }
    );
    const logo = container.querySelector("button.sb-sidebar-logo")!;

    expect(logo.classList.contains("sb-brand-logo-live")).toBe(false);
    expect(logo.querySelector(".sb-brand-logo-live-badge")).toBeNull();
    expect(logo.getAttribute("aria-label")).toBe("About Riverside Church");
    press(logo);
    expect(card()!.querySelector(".sb-brand-about-live")).toBeNull();
  });

  it("goes straight to the website when there's nothing else to show", () => {
    renderLogo(brand({ websiteUrl: "https://riverside.example.org/" }));

    expect(container.querySelector("button")).toBeNull();
    expect(
      container.querySelector("a.sb-sidebar-logo")?.getAttribute("href")
    ).toBe("https://riverside.example.org/");
  });
});
