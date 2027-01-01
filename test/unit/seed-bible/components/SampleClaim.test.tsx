import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { SampleClaim } from "@packages/seed-bible/seed-bible/components/SampleClaim/SampleClaim";
import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import { createGettingStartedManager } from "@packages/seed-bible/seed-bible/managers/GettingStartedManager";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/customizationModel";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const STUDIO = "studio-grace";
const BRANDING = "customization_grace";

function sampleBranding(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: BRANDING,
    name: "Grace Fellowship",
    studioId: STUDIO,
    variants: [],
    defaultVariantId: "v",
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    sample: {
      preparedFor: "Grace Fellowship",
      domain: "gracefellowship.org",
      createdBy: "craig",
      createdAt: 1,
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

/** The import worker's claim endpoints, answering as the real one does. */
function fakeWorker() {
  const requests: { path: string; body: any }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = JSON.parse(String(init?.body));
    requests.push({ path, body });
    if (path === "/samples/claims") {
      return Response.json(
        { claimId: "claim-1", email: body.email, expiresAt: 2 },
        { status: 201 }
      );
    }
    if (path === "/samples/claims/claim-1/complete") {
      if (body.code !== "123456") {
        return Response.json(
          { error: "invalid_code", message: "That code isn't right." },
          { status: 400 }
        );
      }
      return Response.json({
        userId: "pastor",
        sessionKey: "session-of-pastor",
        connectionKey: "connection",
        expireTimeMs: null,
        studioId: STUDIO,
        brandingId: BRANDING,
      });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  return { requests, fetchImpl };
}

function createState(
  options: {
    claimLink?: boolean;
    userId?: string;
    /** The branding the link opened; the active one unless given. */
    linked?: SeedBibleCustomization | null;
  } = {}
) {
  const worker = fakeWorker();
  const active = signal<SeedBibleCustomization | null>(sampleBranding());
  const calls = {
    adoptSession: vi.fn(async () => ({ id: "pastor", email: "p" })),
    openCustomizationEditor: vi.fn(),
    loadByLocator: vi.fn(async (_locator: string) => {
      // What reading it again finds: no longer a sample.
      active.value = sampleBranding({ sample: undefined });
    }),
  };
  const url = new URL("https://seedbible.org/");
  url.searchParams.set("customization", `${STUDIO}.${BRANDING}`);
  if (options.claimLink) {
    url.searchParams.set("claim", "1");
  }
  const section = signal<string | null>(null);
  const currentUrl = signal(url);
  const state = {
    customizations: {
      activeCustomization: active,
      linkedCustomization:
        options.linked === undefined ? active : signal(options.linked),
      loadByLocator: calls.loadByLocator,
      load: vi.fn(async () => undefined),
    },
    contentImportService: createContentImportClient(
      "https://import.test",
      worker.fetchImpl
    ),
    navigation: {
      initialUrl: url,
      currentUrl,
      linkToQuery: () => "?terms=open",
    },
    login: {
      userInfo: signal(null),
      userId: signal(options.userId ?? null),
      adoptSession: calls.adoptSession,
    },
    openCustomizationEditor: calls.openCustomizationEditor,
    customizationEditorSection: section,
    showCustomizationEditorSection: (next: string | null) => {
      section.value = next;
    },
    gettingStarted: createGettingStartedManager(null, signal(null)),
    sampleClaimOpen: signal(false),
  } as unknown as SeedBibleState;
  return { state, active, worker, calls, section, currentUrl };
}

describe("SampleClaim", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  function show(state: SeedBibleState) {
    act(() => render(<SampleClaim state={state} />, container));
  }

  const dialog = () => document.querySelector(".sb-sample-claim");
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === text
    )!;
  const field = (selector: string) =>
    document.querySelector<HTMLInputElement>(selector)!;

  async function type(input: HTMLInputElement, value: string) {
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function submit() {
    await act(async () => {
      document
        .querySelector<HTMLFormElement>("#sb-sample-claim-form")!
        .requestSubmit();
    });
    // The worker answers asynchronously.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function agreeToTerms() {
    await act(async () => {
      document
        .querySelector<HTMLInputElement>(
          ".sb-sample-claim input[type=checkbox]"
        )!
        .click();
    });
  }

  it("shows no banner of its own, and opens when Today's card asks it to", () => {
    const { state } = createState();
    show(state);

    expect(container.textContent).toBe("");
    expect(dialog()).toBeNull();

    act(() => {
      state.sampleClaimOpen.value = true;
    });

    expect(dialog()?.textContent).toContain(
      "Make the Grace Fellowship Bible yours"
    );
  });

  it("can be opened again after closing", async () => {
    const { state } = createState({ claimLink: true });
    show(state);
    await act(async () => button("Cancel").click());
    expect(dialog()).toBeNull();
    expect(state.sampleClaimOpen.value).toBe(false);

    act(() => {
      state.sampleClaimOpen.value = true;
    });

    expect(dialog()).not.toBeNull();
  });

  it("opens the claim straight away from a claim link", () => {
    const { state } = createState({ claimLink: true });
    show(state);

    expect(dialog()).not.toBeNull();
  });

  it("opens the claim when a claim link is followed inside the app", () => {
    const { state, currentUrl } = createState();
    show(state);
    expect(dialog()).toBeNull();

    const claimLink = new URL(currentUrl.value);
    claimLink.searchParams.set("claim", "1");
    act(() => {
      currentUrl.value = claimLink;
    });

    expect(dialog()).not.toBeNull();
  });

  it("stays closed once closed, while the address still has the claim link", async () => {
    const { state, currentUrl } = createState({ claimLink: true });
    show(state);
    await act(async () => button("Cancel").click());
    expect(dialog()).toBeNull();

    const sameClaimLink = new URL(currentUrl.value);
    sameClaimLink.searchParams.set("verse", "3");
    act(() => {
      currentUrl.value = sameClaimLink;
    });

    expect(dialog()).toBeNull();
  });

  it("shows nothing for a branding that isn't a sample", () => {
    const { state, active } = createState({ claimLink: true });
    active.value = sampleBranding({ sample: undefined });
    show(state);

    expect(container.textContent).toBe("");
    expect(dialog()).toBeNull();
  });

  it("asks for an address at the sample's domain before sending anything", async () => {
    const { state, worker } = createState({ claimLink: true });
    show(state);

    await type(field("#sb-sample-claim-email"), "pastor@gmail.com");
    await agreeToTerms();
    await submit();

    expect(dialog()?.textContent).toContain(
      "Use an email address at gracefellowship.org to claim this Bible."
    );
    expect(worker.requests).toEqual([]);
  });

  it("claims the sample with the emailed code, signs in, and opens the editor", async () => {
    const { state, worker, calls, active, section } = createState({
      claimLink: true,
    });
    show(state);

    await type(field("#sb-sample-claim-email"), "pastor@gracefellowship.org");
    await agreeToTerms();
    await submit();
    expect(worker.requests[0]).toEqual({
      path: "/samples/claims",
      body: {
        studioId: STUDIO,
        brandingId: BRANDING,
        email: "pastor@gracefellowship.org",
      },
    });

    await type(field("#sb-sample-claim-code"), "000000");
    await submit();
    expect(dialog()?.textContent).toContain("That code isn't right.");
    expect(calls.adoptSession).not.toHaveBeenCalled();

    await type(field("#sb-sample-claim-code"), "123456");
    await submit();

    expect(calls.adoptSession).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionKey: "session-of-pastor",
        connectionKey: "connection",
      })
    );
    expect(calls.loadByLocator).toHaveBeenCalledWith(`${STUDIO}.${BRANDING}`);
    expect(calls.openCustomizationEditor).toHaveBeenCalledWith(BRANDING);
    expect(section.value).toBe("start");
    expect(state.gettingStarted.welcomeKitFor.value).toBe(BRANDING);
    expect(active.value?.sample).toBeUndefined();
    expect(dialog()).toBeNull();
  });

  describe("analytics", () => {
    const capture = vi.fn();
    const events = () => capture.mock.calls.map(([name]) => name);

    beforeEach(() => {
      capture.mockReset();
      (globalThis as any).posthog = { capture };
    });

    afterEach(() => {
      delete (globalThis as any).posthog;
    });

    it("records each step of a claim against the sample, the claim itself before signing in", async () => {
      const { state, calls } = createState();
      let eventsAtSignIn: string[] = [];
      calls.adoptSession.mockImplementation(async () => {
        eventsAtSignIn = events();
        return { id: "pastor", email: "p" };
      });
      show(state);
      expect(events()).toEqual(["sample_branding_viewed"]);

      act(() => {
        state.sampleClaimOpen.value = true;
      });
      await type(field("#sb-sample-claim-email"), "pastor@gracefellowship.org");
      await agreeToTerms();
      await submit();
      await type(field("#sb-sample-claim-code"), "000000");
      await submit();
      expect(events()).not.toContain("sample_branding_claimed");

      await type(field("#sb-sample-claim-code"), "123456");
      await submit();

      expect(events()).toEqual([
        "sample_branding_viewed",
        "sample_branding_claim_opened",
        "sample_branding_claim_code_sent",
        "sample_branding_claimed",
      ]);
      expect(eventsAtSignIn).toContain("sample_branding_claimed");
      // Only the branding: never the claimer's address.
      const sample = { customization_id: `${STUDIO}.${BRANDING}` };
      expect(capture.mock.calls.map(([, properties]) => properties)).toEqual([
        { ...sample, sample_page: "bible" },
        sample,
        sample,
        sample,
      ]);
    });

    it("records the visit before the claim form when a claim link's sample loads late", () => {
      const { state, active } = createState({ claimLink: true });
      const loaded = active.value;
      active.value = null;
      show(state);
      expect(capture).not.toHaveBeenCalled();

      act(() => {
        active.value = loaded;
      });

      expect(events()).toEqual([
        "sample_branding_viewed",
        "sample_branding_claim_opened",
      ]);
    });

    it("counts one visit when the same sample is read again", () => {
      const { state, active } = createState();
      show(state);
      act(() => {
        active.value = sampleBranding({ updatedAt: 2 });
      });

      expect(events()).toEqual(["sample_branding_viewed"]);
    });

    it("records no visit for a sample being edited rather than opened by its link", () => {
      const { state } = createState({ linked: null });
      show(state);

      expect(capture).not.toHaveBeenCalled();
    });

    it("records nothing for the sample's own maker checking its claim link", () => {
      const { state, active } = createState({
        claimLink: true,
        userId: sampleBranding().sample!.createdBy,
      });
      show(state);

      expect(active.value?.sample).toBeDefined();
      expect(field("#sb-sample-claim-email")).toBeTruthy();
      expect(capture).not.toHaveBeenCalled();
    });

    it("records nothing for a branding that isn't a sample", () => {
      const { state, active } = createState({ claimLink: true });
      active.value = sampleBranding({ sample: undefined });
      show(state);

      expect(capture).not.toHaveBeenCalled();
    });
  });
});
