import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import { WelcomeKitDialog } from "@packages/seed-bible/seed-bible/components/GettingStarted/WelcomeKitDialog";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import {
  ACCOUNT_MCP_URL,
  createGettingStartedManager,
} from "@packages/seed-bible/seed-bible/managers/GettingStartedManager";
import type { StudioMember } from "@packages/seed-bible/seed-bible/managers/OsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createCustomizationEditorState } from "../testUtils/customizationEditorState";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const STUDIO = "studio-grace";

function branding(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "branding-grace",
    name: "Grace Fellowship",
    variants: [
      {
        id: "light",
        name: "Daylight",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "light",
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    ...overrides,
  };
}

const member = (userId: string, name: string): StudioMember => ({
  userId,
  role: "admin",
  name,
  email: null,
});

/**
 * The import worker: the sample's showcase names `contact`, and the
 * studio's importer account is `importerId` (none when null).
 */
function importWorker(
  options: {
    contact?: { name: string; email: string | null } | null;
    importerId?: string | null;
  } = {}
) {
  const answered: string[] = [];
  const client = createContentImportClient(
    "https://import.test",
    async (input) => {
      const path = new URL(String(input)).pathname;
      answered.push(path);
      if (path.endsWith("/importer")) {
        return Response.json(
          options.importerId
            ? { status: "active", userId: options.importerId }
            : { status: "none", userId: null }
        );
      }
      return Response.json({
        token: "t",
        studioId: STUDIO,
        brandingId: "branding-grace",
        preparedFor: "Grace Fellowship",
        note: null,
        contact: options.contact ? { ...options.contact, userId: null } : null,
        passage: null,
        playlist: null,
        readingPlan: null,
        claimed: true,
        createdAt: 1,
        updatedAt: 1,
      });
    }
  );
  return Object.assign(client, { answered });
}

/** What a sample's contact gives. */
function showcaseService(contact: { name: string; email: string | null }) {
  return importWorker({ contact });
}

describe("Getting started", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.restoreAllMocks();
  });

  function show(ui: preact.JSX.Element) {
    act(() => render(ui, container));
  }

  async function waitFor(condition: () => boolean) {
    const deadline = Date.now() + 5000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error("Timed out waiting");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  function click(element: Element | null | undefined) {
    if (!element) throw new Error("Nothing to click");
    act(() => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  // Ends with, since a button's icon name is part of its text.
  const button = (text: string) =>
    [...document.querySelectorAll("button, a")].find((b) =>
      b.textContent?.trim().endsWith(text)
    );
  const fieldShowing = (value: string) =>
    [...document.querySelectorAll("input")].find(
      (input) => input.value === value
    );
  const stepToggles = () => [
    ...container.querySelectorAll<HTMLButtonElement>("[aria-expanded]"),
  ];
  const openStep = () =>
    stepToggles()
      .find((toggle) => toggle.getAttribute("aria-expanded") === "true")
      ?.textContent?.trim();
  const sectionNames = () =>
    [
      ...container.querySelectorAll(
        'nav[aria-label="Custom Branding sections"] button'
      ),
    ].map((b) => b.textContent?.trim() ?? "");

  function editor(
    record: SeedBibleCustomization,
    options: Parameters<typeof createCustomizationEditorState>[1] = {}
  ): SeedBibleState {
    const state = createCustomizationEditorState(record, {
      section: "start",
      ...options,
    });
    show(<CustomizationEditPane state={state} />);
    return state;
  }

  it("opens the first step left to do, and moves on when it's marked done", async () => {
    editor(branding());
    await waitFor(() => !!openStep());

    expect(container.textContent).toContain("0 of 2 done");
    expect(openStep()).toContain("To do:");
    expect(openStep()).toContain("Let an AI assistant handle the setup");
    expect(fieldShowing(ACCOUNT_MCP_URL)).toBeDefined();

    click(button("Mark as done"));

    expect(container.textContent).toContain("1 of 2 done");
    expect(openStep()).toContain("Bring in your team");
    expect(container.textContent).toContain("Done:");
  });

  it("keeps the assistant step done after the editor opens again", async () => {
    const gettingStarted = createGettingStartedManager(null, signal(null));
    gettingStarted.setAssistantConnected("branding-grace", true);
    editor(branding(), { gettingStarted });
    await waitFor(() => !!openStep());

    expect(container.textContent).toContain("1 of 2 done");
    expect(openStep()).toContain("Bring in your team");
  });

  it("counts the team step done once someone else is on the team", async () => {
    editor(branding({ studioId: STUDIO }), {
      studioMembers: [member("user-1", "Ann"), member("user-2", "Ben")],
    });

    await waitFor(() =>
      container.textContent!.includes("2 people on your team")
    );
    expect(container.textContent).toContain("1 of 2 done");
  });

  it("offers the domain step only where a domain can be set up", async () => {
    editor(branding());
    await waitFor(() => !!openStep());
    expect(container.textContent).not.toContain("Use your own web address");

    act(() => render(null, container));
    editor(branding({ customDomain: "bible.grace.test" }), {
      customDomainTarget: "domains.seedbible.test",
    });
    await waitFor(() => !!openStep());
    expect(container.textContent).toContain("Use your own web address");
    expect(container.textContent).toContain("bible.grace.test is live");
    expect(container.textContent).toContain("1 of 3 done");
  });

  it("shows the share link once every step is done", async () => {
    const gettingStarted = createGettingStartedManager(null, signal(null));
    gettingStarted.setAssistantConnected("branding-grace", true);
    editor(branding({ studioId: STUDIO, customDomain: "bible.grace.test" }), {
      gettingStarted,
      studioMembers: [member("user-1", "Ann"), member("user-2", "Ben")],
    });

    await waitFor(() =>
      container.textContent!.includes("Your Bible is ready to share")
    );
    expect(fieldShowing("https://bible.grace.test/")).toBeDefined();
  });

  it("names who prepared the Bible, with a way to email them", async () => {
    editor(branding({ studioId: STUDIO }), {
      gettingStarted: createGettingStartedManager(
        showcaseService({ name: "Sam Rivera", email: "sam@aolab.test" }),
        signal("session")
      ),
    });

    await waitFor(() =>
      container.textContent!.includes("Questions? Talk to Sam Rivera")
    );
    expect(container.textContent).toContain(
      "Sam Rivera at AO Lab put together this initial setup for Grace Fellowship."
    );
    expect(button("Email Sam Rivera")?.getAttribute("href")).toBe(
      "mailto:sam@aolab.test"
    );
  });

  it("spells out the contact's email address, ready to copy", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copied.push(text);
        },
      },
    });
    const state = editor(branding({ studioId: STUDIO }), {
      gettingStarted: createGettingStartedManager(
        showcaseService({ name: "Sam Rivera", email: "sam@aolab.test" }),
        signal("session")
      ),
    });
    await waitFor(() =>
      container.textContent!.includes("Questions? Talk to Sam Rivera")
    );

    const details = container.querySelector(".sb-gs-contact dl");
    expect(details?.querySelector("dt")?.textContent).toBe("Email");
    expect(details?.querySelector("a")?.textContent).toBe("sam@aolab.test");
    expect(details?.querySelector("a")?.getAttribute("href")).toBe(
      "mailto:sam@aolab.test"
    );

    const copy = container.querySelector(
      'button[aria-label="Copy Sam Rivera\'s email address"]'
    );
    click(copy);
    await waitFor(() => copied.length > 0);
    expect(copied).toEqual(["sam@aolab.test"]);
    expect(state.app.toast).toHaveBeenCalledWith("Copied");
  });

  it("leaves out the email details when the contact gave none", async () => {
    editor(branding({ studioId: STUDIO }), {
      gettingStarted: createGettingStartedManager(
        showcaseService({ name: "Sam Rivera", email: null }),
        signal("session")
      ),
    });
    await waitFor(() =>
      container.textContent!.includes("Questions? Talk to Sam Rivera")
    );
    expect(container.querySelector(".sb-gs-contact dl")).toBeNull();
    expect(button("Email Sam Rivera")).toBeUndefined();
  });

  it("has no contact card when no one is named", async () => {
    editor(branding({ studioId: STUDIO }));
    await waitFor(() => !!openStep());
    expect(container.textContent).not.toContain("Questions? Talk to");
  });

  it("leaves the editor's sections once hidden, and stays hidden", async () => {
    const state = editor(branding());
    await waitFor(() => !!openStep());
    expect(sectionNames()[0]).toContain("Getting started");

    click(button("Hide Getting started"));

    expect(state.customizationEditorSection.value).toBeNull();
    expect(
      sectionNames().some((name) => name.includes("Getting started"))
    ).toBe(false);
    expect(
      createGettingStartedManager(null, signal(null)).isHidden("branding-grace")
    ).toBe(true);
  });

  it("closes the step that opened by itself when its header is clicked", async () => {
    editor(branding());
    await waitFor(() => !!openStep());
    const assistant = stepToggles()[0]!;
    expect(assistant.getAttribute("aria-expanded")).toBe("true");

    click(assistant);

    expect(assistant.getAttribute("aria-expanded")).toBe("false");
    expect(openStep()).toBeUndefined();
    click(assistant);
    expect(assistant.getAttribute("aria-expanded")).toBe("true");
  });

  it("doesn't count the importer account as someone on the team", async () => {
    const worker = importWorker({ importerId: "service-1" });
    editor(branding({ studioId: STUDIO }), {
      studioMembers: [
        member("user-1", "Ann"),
        member("service-1", "Seed Bible importer"),
      ],
      gettingStarted: createGettingStartedManager(worker, signal("session")),
    });
    // Until the team is read it shows as not done either way.
    await waitFor(() =>
      worker.answered.some((path) => path.endsWith("/importer"))
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    click(button("Mark as done"));

    expect(container.textContent).toContain("1 of 2 done");
    expect(openStep()).toContain("To do:");
    expect(container.textContent).not.toContain("people on your team");
  });

  it("leaves the team step out when the team can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    editor(branding({ studioId: STUDIO }), { studioMembers: "fail" });

    await waitFor(() => container.textContent!.includes("0 of 1 done"));
    expect(container.textContent).not.toContain("Bring in your team");
  });

  it("shows the contact once sign-in finishes", async () => {
    const sessionKey = signal<string | null>(null);
    editor(branding({ studioId: STUDIO }), {
      gettingStarted: createGettingStartedManager(
        showcaseService({ name: "Sam Rivera", email: null }),
        sessionKey
      ),
    });
    await waitFor(() => !!openStep());
    expect(container.textContent).not.toContain("Questions? Talk to");

    act(() => {
      sessionKey.value = "session";
    });

    await waitFor(() =>
      container.textContent!.includes("Questions? Talk to Sam Rivera")
    );
  });

  it("puts only the address in an email link", async () => {
    editor(branding({ studioId: STUDIO }), {
      gettingStarted: createGettingStartedManager(
        showcaseService({
          name: "Sam Rivera",
          email: "sam@x.test?cc=a@b.test",
        }),
        signal("session")
      ),
    });
    await waitFor(() =>
      container.textContent!.includes("Questions? Talk to Sam Rivera")
    );
    const href = "mailto:sam@x.test%3Fcc%3Da@b.test";
    expect(button("Email Sam Rivera")?.getAttribute("href")).toBe(href);
    expect(
      container.querySelector(".sb-gs-contact dl a")?.getAttribute("href")
    ).toBe(href);
  });

  it("reopens the welcome kit from Getting started", async () => {
    const state = editor(branding());
    await waitFor(() => !!openStep());

    click(button("Open the welcome kit"));

    expect(state.gettingStarted.welcomeKitFor.value).toBe("branding-grace");
    expect(document.querySelector(".sb-welcome-kit")?.textContent).toContain(
      "The Grace Fellowship Bible is yours."
    );
  });

  it("won't open a hidden Getting started from a link, and General brings it back", async () => {
    const gettingStarted = createGettingStartedManager(null, signal(null));
    gettingStarted.setHidden("branding-grace", true);
    const state = editor(branding(), { gettingStarted });

    expect(container.textContent).not.toContain("0 of 2 done");
    expect(container.querySelector(".sb-cz-editor-heading")?.textContent).toBe(
      "General"
    );

    click(
      [...container.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Show Getting started")
      )
    );

    expect(state.customizationEditorSection.value).toBe("start");
    expect(gettingStarted.isHidden("branding-grace")).toBe(false);
    expect(sectionNames()[0]).toContain("Getting started");
    await waitFor(() => container.textContent!.includes("0 of 2 done"));
  });

  describe("welcome kit", () => {
    function kit(
      record: SeedBibleCustomization,
      gettingStarted = createGettingStartedManager(null, signal(null))
    ) {
      const state = createCustomizationEditorState(record, { gettingStarted });
      gettingStarted.openWelcomeKit(record.id);
      const onGoToBible = vi.fn();
      show(
        <WelcomeKitDialog
          state={state}
          record={record}
          onGoToBible={onGoToBible}
        />
      );
      return { state, onGoToBible };
    }

    const kitText = () =>
      document.querySelector(".sb-welcome-kit")?.textContent ?? "";

    it("welcomes the ministry by its Bible's name", () => {
      kit(branding());
      expect(kitText()).toContain("The Grace Fellowship Bible is yours.");

      act(() => render(null, container));
      kit(branding({ name: "Grace Study Bible" }));
      expect(kitText()).toContain("The Grace Study Bible is yours.");
      expect(kitText()).not.toContain("Bible Bible");
    });

    it("takes them to the step-by-step guide or the team", () => {
      const { state } = kit(branding());
      click(button("Step-by-step: connect your AI assistant"));
      expect(state.customizationEditorSection.value).toBe("start");
      expect(state.gettingStarted.welcomeKitFor.value).toBeNull();

      act(() => render(null, container));
      const second = kit(branding());
      click(button("Invite your team"));
      expect(second.state.customizationEditorSection.value).toBe("people");
      expect(second.state.gettingStarted.welcomeKitFor.value).toBeNull();
    });

    it("closes and goes to the Bible", () => {
      const { state, onGoToBible } = kit(branding());
      click(button("Go to your Bible"));
      expect(onGoToBible).toHaveBeenCalled();
      expect(state.gettingStarted.welcomeKitFor.value).toBeNull();
    });

    it("gives the contact again when the sample named one", async () => {
      kit(
        branding({ studioId: STUDIO }),
        createGettingStartedManager(
          showcaseService({ name: "Sam Rivera", email: "sam@aolab.test" }),
          signal("session")
        )
      );
      await waitFor(() => kitText().includes("Questions? Talk to Sam Rivera"));
      const link = document.querySelector(
        '.sb-welcome-kit dl a[href="mailto:sam@aolab.test"]'
      );
      expect(link?.textContent).toBe("sam@aolab.test");
      expect(
        document.querySelector(
          '.sb-welcome-kit button[aria-label="Copy Sam Rivera\'s email address"]'
        )
      ).not.toBeNull();
    });
  });

  it("opens over the editor when the claim asks for it", async () => {
    const gettingStarted = createGettingStartedManager(null, signal(null));
    gettingStarted.openWelcomeKit("branding-grace");
    editor(branding(), { gettingStarted });
    await waitFor(() => !!document.querySelector(".sb-welcome-kit"));
    expect(document.querySelector(".sb-welcome-kit")?.textContent).toContain(
      "The Grace Fellowship Bible is yours."
    );
  });
});
