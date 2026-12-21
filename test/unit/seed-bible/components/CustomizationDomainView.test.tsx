import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { CustomizationDomainView } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationDomainView";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import {
  createCustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { createCustomDomainManager } from "@packages/seed-bible/seed-bible/managers/CustomDomainManager";
import { createCustomizationVariantSelectionsManager } from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import { createCustomizationExtensionPreferencesManager } from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import {
  CasualOSManager,
  type StudioRole,
} from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import { createGettingStartedManager } from "@packages/seed-bible/seed-bible/managers/GettingStartedManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import type { CustomizationEditorSection } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/customizationEditorSections";
import { fakeCustomDomains } from "../testUtils/fakeCustomDomains";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const STUDIO = "studio-1";
const TARGET = "domains.seedbible.test";

function makeCustomization(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "customization_1",
    name: "Grace Church",
    variants: [
      {
        id: "variant-1",
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "variant-1",
    logoUrl: null,
    icons: {},
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    ...overrides,
  };
}

/** Waits for pending promises (a lookup, a save) and the re-render after. */
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/**
 * The real customizations and domain managers, signed in as `user-1` with
 * `role` in the branding's studio, and CasualOS in memory.
 */
async function renderDomain(
  customization: SeedBibleCustomization,
  options: {
    role?: StudioRole | null;
    target?: string | null;
    view?: "domain" | "editor";
    /** Sets up CasualOS's side before the screen opens. */
    seed?: (fake: ReturnType<typeof fakeCustomDomains>) => void;
    /** More shared brandings the user manages, each in its own studio. */
    others?: SeedBibleCustomization[];
  } = {}
) {
  const os = CasualOSManager();
  const fake = fakeCustomDomains(os);
  const role = options.role === undefined ? "admin" : options.role;
  const recordName = customization.studioId ?? "user-1";
  if (customization.studioId && role === "admin") {
    fake.adminOf.add(customization.studioId);
    fake.withPlan.add(customization.studioId);
  }
  fake.data.set(`${recordName}/${customization.id}`, customization);
  const others = options.others ?? [];
  for (const other of others) {
    fake.adminOf.add(other.studioId!);
    fake.withPlan.add(other.studioId!);
    fake.data.set(`${other.studioId}/${other.id}`, other);
  }
  options.seed?.(fake);
  vi.spyOn(os, "listStudios").mockResolvedValue({
    success: true,
    studios: [
      ...(customization.studioId && role
        ? [{ studioId: customization.studioId, displayName: "", role }]
        : []),
      ...others.map((other) => ({
        studioId: other.studioId!,
        displayName: "",
        role: "admin" as const,
      })),
    ],
  });
  vi.spyOn(os, "listAllDataByMarker").mockImplementation(async (record) => ({
    success: true,
    items: [customization, ...others]
      .filter((c) => (c.studioId ?? "user-1") === record)
      .map((c) => ({ address: c.id, data: c })),
  }));

  const login = {
    userId: signal("user-1"),
    authBot: signal(null),
    profile: signal(null),
    cachedProfile: signal(null),
    localConfig: signal({}),
  } as unknown as LoginManager;
  const settings = {
    settings: signal({ themeId: "light" }),
  } as unknown as SettingsManager;
  const customizations = createCustomizationsManager(
    os,
    login,
    createTheme(settings),
    createNavigationManager({ initialHref: "https://seedbible.test/" }),
    createCustomizationVariantSelectionsManager(os, login),
    createCustomizationExtensionPreferencesManager(os, login)
  );
  await customizations.load();
  customizations.startEditing(customization.id);

  let modalContent: (() => ComponentChildren) | null = null;
  const section = signal<CustomizationEditorSection | null>(null);
  const state = {
    customizations,
    customDomains: createCustomDomainManager(
      os,
      customizations,
      options.target === undefined ? TARGET : options.target
    ),
    bibleData: { availableTranslations: signal([]) },
    extensions: { extensions: signal([]) },
    modals: {
      openModal: (modal: { content: () => ComponentChildren }) => {
        modalContent = modal.content;
      },
      closeModal: () => {
        modalContent = null;
      },
    },
    app: { toast: vi.fn(), isMobile: signal(false) },
    customizationEditorSection: section,
    customizationEditorBack: signal(null),
    showCustomizationEditorSection: (next: CustomizationEditorSection) => {
      section.value = next;
    },
    gettingStarted: createGettingStartedManager(null, signal(null)),
  } as unknown as SeedBibleState;

  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    render(
      options.view === "editor" ? (
        <CustomizationEditPane state={state} />
      ) : (
        <CustomizationDomainView state={state} />
      ),
      container
    );
  });
  await settle();

  const modal = document.createElement("div");
  document.body.appendChild(modal);
  const buttonNamed = (name: string, root: HTMLElement = container) =>
    Array.from(root.querySelectorAll("button")).find(
      (button) =>
        button.textContent?.trim() === name ||
        button.getAttribute("aria-label") === name
    );
  const click = async (button: HTMLElement | undefined) => {
    if (!button) throw new Error("No such button");
    await act(async () => {
      button.click();
    });
    await settle();
  };
  const typeDomain = async (value: string) => {
    const input = container.querySelector<HTMLInputElement>(
      "#sb-customization-domain-name"
    )!;
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true })
        );
    });
    await settle();
  };
  /** Shows the open confirmation modal and answers with its text. */
  const showModal = () => {
    if (!modalContent) throw new Error("No modal open");
    act(() => {
      render(<>{modalContent!()}</>, modal);
    });
    return modal.textContent ?? "";
  };
  /** Shows the open confirmation modal and presses its Delete button. */
  const confirm = async () => {
    showModal();
    await click(
      modal.querySelector<HTMLButtonElement>(".sb-delete-button") ?? undefined
    );
  };
  const saved = () =>
    fake.data.get(
      `${recordName}/${customization.id}`
    ) as SeedBibleCustomization;

  return {
    os,
    customizations,
    container,
    fake,
    toast: state.app.toast as ReturnType<typeof vi.fn>,
    section,
    buttonNamed,
    click,
    typeDomain,
    submit,
    confirm,
    showModal,
    saved,
    cleanup: () => {
      render(null, container);
      render(null, modal);
      container.remove();
      modal.remove();
    },
  };
}

describe("CustomizationDomainView", () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    vi.restoreAllMocks();
  });

  describe("in the editor's section list", () => {
    const sectionNames = (container: HTMLElement) =>
      Array.from(
        container.querySelectorAll(
          'nav[aria-label="Custom Branding sections"] button'
        )
      ).map((button) => button.textContent?.trim());

    it("is offered to a Manager when this site serves custom domains", async () => {
      const view = await renderDomain(makeCustomization({ studioId: STUDIO }), {
        view: "editor",
      });
      cleanup = view.cleanup;
      expect(sectionNames(view.container)).toContain("languageDomain");
    });

    it("isn't offered to an Editor, nor anywhere this site has no domain target", async () => {
      const editor = await renderDomain(
        makeCustomization({ studioId: STUDIO }),
        { view: "editor", role: "member" }
      );
      expect(sectionNames(editor.container).join()).not.toContain("Domain");
      editor.cleanup();

      const noTarget = await renderDomain(
        makeCustomization({ studioId: STUDIO }),
        { view: "editor", target: null }
      );
      cleanup = noTarget.cleanup;
      expect(sectionNames(noTarget.container).join()).not.toContain("Domain");
    });
  });

  it("asks for an unshared Custom Branding to be shared first", async () => {
    const view = await renderDomain(makeCustomization());
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain("share it first");
    await view.click(view.buttonNamed("groupGo to People"));
    expect(view.section.value).toBe("people");
  });

  it("only lets a Manager set up the domain", async () => {
    const view = await renderDomain(makeCustomization({ studioId: STUDIO }), {
      role: "member",
    });
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain(
      "Only a Manager can set up this Custom Branding's domain."
    );
    expect(view.container.querySelector("form")).toBeNull();
  });

  it("walks a domain from added, to waiting for DNS, to live, then removed", async () => {
    const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
    cleanup = view.cleanup;

    await view.typeDomain("https://Bible.Grace.test/");
    await view.submit();

    // The records to add, with the CNAME pointing at Seed Bible.
    expect(view.container.textContent).toContain("Waiting for DNS");
    expect(view.container.textContent).toContain(
      "_casualos-verification.bible.grace.test"
    );
    expect(view.container.textContent).toContain(TARGET);
    expect(view.container.textContent).not.toContain("auth.casualos.test");
    expect(view.buttonNamed("Copy TXT record Value")).toBeDefined();

    // Checked before the TXT record is in DNS.
    await view.click(view.buttonNamed("refreshCheck now"));
    expect(view.container.textContent).toContain(
      "We couldn't find the TXT record yet."
    );
    expect(view.saved().customDomain).toBeUndefined();

    view.fake.txtInPlace.add("bible.grace.test");
    await view.click(view.buttonNamed("refreshCheck now"));
    expect(view.container.textContent).toContain("Live");
    expect(
      view.container.querySelector<HTMLAnchorElement>(
        'a[href="https://bible.grace.test"]'
      )
    ).not.toBeNull();
    // Share links now use the domain.
    expect(view.saved().customDomain).toBe("bible.grace.test");

    await view.click(view.buttonNamed("link_offRemove domain"));
    await view.confirm();
    expect(view.fake.domains).toEqual([]);
    expect(view.container.querySelector("form")).not.toBeNull();
    expect(view.saved().customDomain).toBeUndefined();
  });

  it("shows each branding's own domain when switching while a lookup is still waiting", async () => {
    const other = makeCustomization({
      id: "customization_2",
      name: "Hope Church",
      studioId: "studio-2",
    });
    const view = await renderDomain(makeCustomization({ studioId: STUDIO }), {
      others: [other],
    });
    cleanup = view.cleanup;
    await view.typeDomain("bible.grace.test");
    await view.submit();
    expect(view.container.textContent).toContain("bible.grace.test");

    // The other branding's lookup answers only after Grace Church is back.
    const list = vi.mocked(view.os.listCustomDomains);
    const answer = list.getMockImplementation()!;
    let release: () => void = () => {};
    list.mockImplementationOnce(async (studioId) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return answer(studioId);
    });
    act(() => view.customizations.startEditing(other.id));
    await settle();
    act(() => view.customizations.startEditing("customization_1"));
    await settle();
    expect(view.container.textContent).toContain("bible.grace.test");

    release();
    await settle();

    // Hope Church has no domain, but that answer is for a screen now gone.
    expect(view.container.textContent).toContain("bible.grace.test");
    expect(view.container.querySelector("form")).toBeNull();
  });

  it("walks through the chosen DNS provider's steps while waiting, with the names to type", async () => {
    const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
    cleanup = view.cleanup;
    await view.typeDomain("bible.grace.test");
    await view.submit();
    const select = view.container.querySelector<HTMLSelectElement>(
      "#sb-customization-dns-provider"
    )!;
    const steps = () =>
      Array.from(
        view.container.querySelectorAll(".sb-cz-domain-guide-steps li")
      ).map((li) => li.textContent);

    expect(steps()).toEqual([]);

    await act(async () => {
      select.value = "cloudflare";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    // Names as Cloudflare wants them typed: without the domain on the end.
    expect(steps().join(" ")).toContain('"_casualos-verification.bible"');
    expect(steps().join(" ")).toContain(
      `"bible", and for Target enter "${TARGET}"`
    );
    expect(steps().join(" ")).toContain("DNS only");
    expect(
      view.container.querySelector<HTMLAnchorElement>(
        ".sb-cz-domain-guide-link"
      )?.href
    ).toBe("https://dash.cloudflare.com/");

    await act(async () => {
      select.value = "route53";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(steps().join(" ")).toContain("inside double quotes");

    // Once live, there's nothing left to add.
    view.fake.txtInPlace.add("bible.grace.test");
    await view.click(view.buttonNamed("refreshCheck now"));
    expect(view.container.querySelector(".sb-cz-domain-guide")).toBeNull();
  });

  it("says so when the plan doesn't include a domain", async () => {
    const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
    cleanup = view.cleanup;
    view.fake.withPlan.clear();

    await view.typeDomain("bible.grace.test");
    await view.submit();

    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
      "This Custom Branding's plan doesn't include its own domain yet. Contact us to add it."
    );
    expect(view.fake.domains).toEqual([]);
  });

  it("won't add something that isn't a domain, and warns about a whole domain", async () => {
    const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
    cleanup = view.cleanup;
    const addButton = () =>
      view.buttonNamed("add_linkAdd domain") as HTMLButtonElement;

    await view.typeDomain("grace");
    expect(addButton().disabled).toBe(true);
    expect(view.container.textContent).toContain(
      "That doesn't look like a domain."
    );

    await view.typeDomain("grace.test");
    expect(addButton().disabled).toBe(false);
    expect(view.container.textContent).toContain("like bible.grace.test");
  });

  it("warns when a live domain's daily checks start failing", async () => {
    const customization = makeCustomization({ studioId: STUDIO });
    const view = await renderDomain(customization, {
      seed: (fake) => {
        fake.domains.push({
          id: "domain-0001",
          studioId: STUDIO,
          domainName: "bible.grace.test",
          verified: true,
          lastCheckedAtMs: 1_700_000_000_000,
          consecutiveFailedChecks: 2,
          appConfig: { customization: `${STUDIO}.${customization.id}` },
        });
      },
    });
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain("Live");
    expect(view.container.textContent).toContain(
      "The last 2 daily checks couldn't find the TXT record."
    );
    // Opening the screen also puts the live domain on the branding.
    expect(view.saved().customDomain).toBe("bible.grace.test");
  });

  describe("when things go wrong", () => {
    const pendingDomain = (
      customization: SeedBibleCustomization,
      fake: ReturnType<typeof fakeCustomDomains>,
      overrides: { verified?: boolean; lastCheckedAtMs?: number | null } = {}
    ) => {
      fake.domains.push({
        id: "domain-0001",
        studioId: STUDIO,
        domainName: "bible.grace.test",
        verified: false,
        lastCheckedAtMs: null,
        consecutiveFailedChecks: 0,
        appConfig: { customization: `${STUDIO}.${customization.id}` },
        ...overrides,
      });
    };

    it.each([
      [
        "domain_already_verified",
        "That domain is already in use somewhere else.",
      ],
      [
        "subscription_limit_reached",
        "This Custom Branding's plan doesn't allow any more domains. Remove one you don't use, or contact us.",
      ],
      ["server_error", "Something went wrong. Please try again."],
    ])(
      "explains CasualOS refusing a domain with %s, and keeps what was typed",
      async (code, message) => {
        const view = await renderDomain(
          makeCustomization({ studioId: STUDIO })
        );
        cleanup = view.cleanup;
        view.fake.failAdd = code;

        await view.typeDomain("bible.grace.test");
        await view.submit();

        expect(
          view.container.querySelector('[role="alert"]')?.textContent
        ).toBe(message);
        expect(
          view.container.querySelector<HTMLInputElement>(
            "#sb-customization-domain-name"
          )?.value
        ).toBe("bible.grace.test");
      }
    );

    it("clears the error once the domain is edited, and adds it on a second try", async () => {
      const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
      cleanup = view.cleanup;
      view.fake.failAdd = "server_error";
      await view.typeDomain("bible.grace.test");
      await view.submit();
      expect(view.container.querySelector('[role="alert"]')).not.toBeNull();

      await view.typeDomain("read.grace.test");
      expect(view.container.querySelector('[role="alert"]')).toBeNull();

      view.fake.failAdd = null;
      await view.submit();
      expect(view.container.textContent).toContain("Waiting for DNS");
      expect(view.fake.domains.map((d) => d.domainName)).toEqual([
        "read.grace.test",
      ]);
    });

    it("explains a failed check that isn't about the records", async () => {
      const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
      cleanup = view.cleanup;
      await view.typeDomain("bible.grace.test");
      await view.submit();
      view.fake.failVerify = "server_error";

      await view.click(view.buttonNamed("refreshCheck now"));

      expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
        "Something went wrong. Please try again."
      );
      expect(view.container.textContent).toContain("Waiting for DNS");
    });

    it("can't check a domain whose TXT record was lost, and says to add it again", async () => {
      const customization = makeCustomization({ studioId: STUDIO });
      // Added before, but its saved records are gone.
      const view = await renderDomain(customization, {
        seed: (fake) => pendingDomain(customization, fake),
      });
      cleanup = view.cleanup;

      expect(view.container.textContent).toContain(
        "The TXT record for this domain wasn't saved."
      );
      expect(
        (view.buttonNamed("refreshCheck now") as HTMLButtonElement).disabled
      ).toBe(true);
      // Only the CNAME record is left to show.
      expect(view.container.textContent).toContain(TARGET);
      expect(view.container.textContent).not.toContain(
        "_casualos-verification"
      );

      await view.click(view.buttonNamed("link_offRemove domain"));
      await view.confirm();
      await view.typeDomain("bible.grace.test");
      await view.submit();
      expect(view.container.textContent).toContain(
        "_casualos-verification.bible.grace.test"
      );
    });

    it("offers to try again when the domain can't be loaded", async () => {
      const view = await renderDomain(makeCustomization({ studioId: STUDIO }), {
        seed: (fake) => {
          fake.failList = "server_error";
        },
      });
      cleanup = view.cleanup;

      expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn't load this Custom Branding's domain."
      );
      expect(view.container.querySelector("form")).toBeNull();

      view.fake.failList = null;
      await view.click(view.buttonNamed("refreshTry again"));
      expect(view.container.querySelector('[role="alert"]')).toBeNull();
      expect(view.container.querySelector("form")).not.toBeNull();
    });

    it("keeps the domain and says so when it can't be removed", async () => {
      const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
      cleanup = view.cleanup;
      await view.typeDomain("bible.grace.test");
      await view.submit();
      view.fake.failDelete = "server_error";

      await view.click(view.buttonNamed("link_offRemove domain"));
      await view.confirm();

      expect(view.toast).toHaveBeenCalledWith("Couldn't remove the domain.");
      expect(view.fake.domains).toHaveLength(1);
      expect(view.container.textContent).toContain("Waiting for DNS");
    });

    it("asks before removing a domain still being set up, and removes nothing until confirmed", async () => {
      const view = await renderDomain(makeCustomization({ studioId: STUDIO }));
      cleanup = view.cleanup;
      await view.typeDomain("bible.grace.test");
      await view.submit();

      await view.click(view.buttonNamed("link_offRemove domain"));

      expect(view.showModal()).toContain("Stop setting up bible.grace.test?");
      expect(view.fake.domains).toHaveLength(1);
      expect(view.container.textContent).toContain("Waiting for DNS");
    });

    it("warns that removing a live domain takes it down at once", async () => {
      const customization = makeCustomization({ studioId: STUDIO });
      const view = await renderDomain(customization, {
        seed: (fake) =>
          pendingDomain(customization, fake, {
            verified: true,
            lastCheckedAtMs: 1_700_000_000_000,
          }),
      });
      cleanup = view.cleanup;

      // Live: the records are tucked away, and there's nothing to check.
      expect(
        view.container.querySelector("details.sb-cz-domain-details")
      ).not.toBeNull();
      expect(view.buttonNamed("refreshCheck now")).toBeUndefined();
      expect(view.container.textContent).toContain("Last checked");

      await view.click(view.buttonNamed("link_offRemove domain"));
      expect(view.showModal()).toContain(
        "bible.grace.test will stop showing this Custom Branding right away."
      );
      await view.confirm();
      expect(view.fake.domains).toEqual([]);
      expect(view.saved().customDomain).toBeUndefined();
    });

    it("says custom domains aren't available where this site has no target", async () => {
      const view = await renderDomain(makeCustomization({ studioId: STUDIO }), {
        target: null,
      });
      cleanup = view.cleanup;

      expect(view.container.textContent).toContain(
        "Custom domains aren't available here."
      );
      expect(view.container.querySelector("form")).toBeNull();
    });
  });
});
