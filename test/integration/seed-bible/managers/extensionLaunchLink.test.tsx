// Real i18next isn't initialized in unit tests; the manager only needs to
// register translations and read the language.
vi.mock(
  "@packages/seed-bible/seed-bible/i18n/I18nManager",
  async (original) => ({
    ...(await original<object>()),
    addTranslations: vi.fn(),
    i18n: { language: "en", on: () => {} },
  })
);
import type {
  ExtensionManager,
  ExtensionManagerOptions,
  ImportExtension,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import {
  defineExtension,
  type SandboxContext,
} from "@packages/seed-bible/seed-bible/extensions";
import {
  buildWidgetLink,
  type WidgetConfig,
} from "@packages/seed-bible/seed-bible/widget/widgetCore";
import {
  sourced,
  useSandboxHarness,
} from "../../../unit/seed-bible/managers/sandboxHarness";

/*
 * A website's "Add to Seed Bible" link, end to end: the link names a hosted
 * extension set, the extension to install, and launch state for it. The
 * SDK, broker and extension manager are all real; only the iframe, the
 * network and the consent dialog's answer are stood in for (see
 * `sandboxHarness.tsx`).
 */
describe("opening an extension from a website's link", () => {
  const h = useSandboxHarness();
  const SET_URL = "https://example.org/seed-bible/extensions.json";
  const DECLARED_ID = "example-commentary";
  const COMMENTARY = sourced(DECLARED_ID, "https://example.org/seed-bible/");
  const APP_SET = { id: "seed-bible", extensions: [] };
  let starts: SandboxContext[];

  beforeEach(() => {
    starts = [];
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  /** A page load: a fresh manager, started the way the app starts it. */
  async function loadPage(
    options: ExtensionManagerOptions = {}
  ): Promise<ExtensionManager> {
    const manager = h.createManager({ defaultExtensions: APP_SET, ...options });
    await manager.loadDefaultExtensions();
    return manager;
  }

  async function hostCommentary() {
    const extension = await h.publish(
      defineExtension({ main: (sb) => void starts.push(sb) }),
      { id: DECLARED_ID },
      "https://example.org/seed-bible/bundle.js"
    );
    h.hostSet(SET_URL, [extension]);
    return extension;
  }

  /** Opens the page at the link the widget would make. */
  function openWidgetLink(state: string | null, id = DECLARED_ID) {
    const config: WidgetConfig = {
      extension: { set: SET_URL, id, state },
      link: null,
      passage: null,
      heading: null,
      message: null,
      branding: null,
      name: "Seed Bible",
      logo: null,
      image: null,
      colors: null,
      layout: "widget",
      theme: null,
      lang: null,
      animated: false,
      appUrl: `${window.location.origin}/`,
    };
    const link = new URL(buildWidgetLink(config));
    window.history.replaceState(null, "", `${link.pathname}${link.search}`);
  }

  const listed = (manager: ExtensionManager, id: string) =>
    manager.getExtensions().find((entry) => entry.id === id);

  async function installEarlier() {
    const manager = await loadPage();
    await manager.discoverExtensionSet(SET_URL);
    await manager.loadExtension(listed(manager, COMMENTARY)!.extension!);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    h.reload(COMMENTARY);
    starts = [];
    h.consent.mockClear();
  }

  it("asks to install a new extension, then starts it with the state", async () => {
    await hostCommentary();
    openWidgetLink('{"passage":"ROM.8"}');

    const manager = await loadPage();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(h.consent).toHaveBeenCalledTimes(1);
    expect(h.consent.mock.calls[0]![0]).toMatchObject({
      extensionId: COMMENTARY,
      reason: "install",
    });
    expect(starts[0]!.app.launchState).toBe('{"passage":"ROM.8"}');
    expect(listed(manager, COMMENTARY)?.installed).toBe(true);
  });

  it("starts an extension that's already installed with the state, without asking", async () => {
    await hostCommentary();
    await installEarlier();
    openWidgetLink("ROM.8");

    await loadPage();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]!.app.launchState).toBe("ROM.8");
    expect(h.consent).not.toHaveBeenCalled();
  });

  it("handles the link once: a reload doesn't repeat the state, ask again, or count again", async () => {
    await hostCommentary();
    openWidgetLink("ROM.8");
    const captureEvent = vi.fn();
    await loadPage({ captureEvent });
    await vi.waitFor(() => expect(window.location.search).toBe(""));
    expect(starts).toHaveLength(1);

    h.reload(COMMENTARY);
    await loadPage({ captureEvent });

    await vi.waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1]!.app.launchState).toBeNull();
    expect(h.consent).toHaveBeenCalledTimes(1);
    expect(
      captureEvent.mock.calls.filter(
        ([event]) => event === "extension_widget_link_opened"
      )
    ).toHaveLength(1);
  });

  it("clears the link from the address after a declined install too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await hostCommentary();
    h.consent.mockResolvedValue(false);
    window.history.replaceState(
      null,
      "",
      `/?book=JHN&extensionSet=${encodeURIComponent(SET_URL)}&autoinstall-${DECLARED_ID}=true&via=widget`
    );

    await loadPage();

    await vi.waitFor(() => expect(window.location.search).toBe("?book=JHN"));
  });

  // The copy of a set published to Seed Bible's records, where the website
  // links to its own copy. Same bundle, so the same extension.
  const RECORDS_COPY = "https://records.example/sets/example.json";

  it("starts an extension saved from another copy of the set with the state", async () => {
    const extension = await hostCommentary();
    h.hostSet(RECORDS_COPY, [extension]);
    const first = await loadPage();
    await first.discoverExtensionSet(RECORDS_COPY);
    await first.loadExtension(listed(first, COMMENTARY)!.extension!);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    h.reload(COMMENTARY);
    starts = [];
    // The website's copy answers after the saved one, as a slower server
    // would, so the saved copy would start the extension first.
    const serve = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (input === SET_URL) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return serve(input, init);
    });
    openWidgetLink("ROM.8");

    await loadPage();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]!.app.launchState).toBe("ROM.8");
  });

  it("still gives the state when another copy of the set loads while the user decides", async () => {
    const extension = await hostCommentary();
    h.hostSet(RECORDS_COPY, [extension]);
    openWidgetLink("ROM.8");
    const manager = h.createManager({ defaultExtensions: APP_SET });
    // As the Settings page's catalog, or a customization's linked sets, can.
    h.consent.mockImplementation(async () => {
      await manager.discoverExtensionSet(RECORDS_COPY);
      return true;
    });

    await manager.loadDefaultExtensions();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]!.app.launchState).toBe("ROM.8");
  });

  it("drops the state, with a warning, when the link's set can't be loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Nothing is hosted at SET_URL, so fetching it fails.
    openWidgetLink("ROM.8");

    await loadPage();

    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        `Dropped the launch state for extension '${DECLARED_ID}': the extension set the link names couldn't be loaded.`
      )
    );
    expect(window.location.search).toBe("");
  });

  it("doesn't let a link's set that never answers hold up the user's own extensions", async () => {
    // Saved from the records' copy, so it can start without the link's set.
    const extension = await hostCommentary();
    h.hostSet(RECORDS_COPY, [extension]);
    const first = await loadPage();
    await first.discoverExtensionSet(RECORDS_COPY);
    await first.loadExtension(listed(first, COMMENTARY)!.extension!);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    h.reload(COMMENTARY);
    starts = [];
    const serve = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) =>
      input === SET_URL ? new Promise(() => {}) : serve(input, init)
    );
    openWidgetLink("ROM.8");

    await loadPage({ linkedSetWaitMs: 20 });

    expect(starts).toHaveLength(1);
  });

  it("drops state no extension took, so a reload doesn't replay it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Named by its full id, without a set, but never installed.
    await hostCommentary();
    window.history.replaceState(
      null,
      "",
      `/?book=JHN&launch-${encodeURIComponent(COMMENTARY)}=ROM.8`
    );

    await loadPage();

    await vi.waitFor(() => expect(window.location.search).toBe("?book=JHN"));
    expect(warn).toHaveBeenCalledWith(
      `Dropped the launch state for extension '${COMMENTARY}': no extension that could receive it started.`
    );
  });

  it("drops the state of a saved extension that couldn't start this visit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await hostCommentary();
    await installEarlier();
    // Its set is down, so it isn't known this visit and doesn't start.
    const serve = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) =>
      input === SET_URL
        ? new Response(null, { status: 503 })
        : serve(input, init)
    );
    window.history.replaceState(
      null,
      "",
      `/?launch-${encodeURIComponent(COMMENTARY)}=ROM.8`
    );

    await loadPage();

    await vi.waitFor(() => expect(window.location.search).toBe(""));
    expect(starts).toEqual([]);
  });

  it("leaves an autoinstall-<id> naming a built-in extension for the app to read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await hostCommentary();
    // A built-in that happens to share the id the set's extension declares.
    const builtIn: ImportExtension = {
      import: () => Promise.reject(new Error("not needed here")),
      meta: {
        id: DECLARED_ID,
        translations: { en: { title: "Built in", description: "" } },
      },
    };
    openWidgetLink("ROM.8");

    await loadPage({
      defaultExtensions: { id: "seed-bible", extensions: [builtIn] },
    });

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await vi.waitFor(() =>
      expect(window.location.search).toBe(`?autoinstall-${DECLARED_ID}=true`)
    );
  });

  describe("with a customization active", () => {
    async function loadCustomizedPage(
      customization: { ids: string[]; sets: string[] },
      options: ExtensionManagerOptions = {}
    ) {
      const manager = h.createManager({
        defaultExtensions: APP_SET,
        ...options,
      });
      await manager.reconcileInstalledExtensions(customization.ids, {
        extensionSetUrls: customization.sets,
        scope: "customization-1",
      });
      await manager.loadDefaultExtensions();
      return manager;
    }

    it("gives an installed extension the state its declared id names", async () => {
      const extension = await hostCommentary();
      await installEarlier();
      h.hostSet(RECORDS_COPY, [extension]);
      // The customization's copy of the set answers before the link's.
      const serve = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (input === SET_URL) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return serve(input, init);
      });
      openWidgetLink("ROM.8");

      await loadCustomizedPage({ ids: [COMMENTARY], sets: [RECORDS_COPY] });

      await vi.waitFor(() => expect(starts).toHaveLength(1));
      expect(starts[0]!.app.launchState).toBe("ROM.8");
    });

    it("handles the link once, even when the customization is cleared", async () => {
      await hostCommentary();
      openWidgetLink("ROM.8");
      const requestSignIn = vi.fn(async () => null);
      const captureEvent = vi.fn();
      const manager = await loadCustomizedPage(
        { ids: [], sets: [] },
        { requestSignIn, captureEvent }
      );
      await vi.waitFor(() => expect(window.location.search).toBe(""));

      await manager.reconcileInstalledExtensions(null);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(requestSignIn).toHaveBeenCalledTimes(1);
      expect(
        captureEvent.mock.calls.filter(
          ([event]) => event === "extension_widget_link_opened"
        )
      ).toHaveLength(1);
    });
  });

  it("drops the state, with a warning, when the user declines the install", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await hostCommentary();
    h.consent.mockResolvedValue(false);
    openWidgetLink("ROM.8");

    await loadPage();

    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(
          `Dropped the launch state for extension '${COMMENTARY}'`
        )
      )
    );
    expect(starts).toEqual([]);
    expect(
      new URL(window.location.href).searchParams.has(`launch-${DECLARED_ID}`)
    ).toBe(false);
  });

  it("drops state over the size limit with a warning, and still installs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await hostCommentary();
    // Written by hand: the widget itself leaves over-size state out.
    window.history.replaceState(
      null,
      "",
      `/?extensionSet=${encodeURIComponent(SET_URL)}&autoinstall-${DECLARED_ID}=true&launch-${DECLARED_ID}=${"x".repeat(2001)}`
    );

    await loadPage();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]!.app.launchState).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("over the limit")
    );
    expect(
      new URL(window.location.href).searchParams.has(`launch-${DECLARED_ID}`)
    ).toBe(false);
  });

  it("doesn't hand state named by a declared id to an extension from another set", async () => {
    await hostCommentary();
    await installEarlier();
    // A link naming some other set: `example-commentary` there isn't this one.
    const OTHER_SET = "https://other.example/extensions.json";
    h.hostSet(OTHER_SET, []);
    window.history.replaceState(
      null,
      "",
      `/?extensionSet=${encodeURIComponent(OTHER_SET)}&launch-${DECLARED_ID}=ROM.8`
    );

    await loadPage();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]!.app.launchState).toBeNull();
  });

  it("hands state named by the full id to an installed extension, without a set in the link", async () => {
    await hostCommentary();
    await installEarlier();
    window.history.replaceState(
      null,
      "",
      `/?launch-${encodeURIComponent(COMMENTARY)}=ROM.8`
    );

    await loadPage();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]!.app.launchState).toBe("ROM.8");
  });

  it("asks a signed-out user to sign in first, then carries on to the install", async () => {
    await hostCommentary();
    openWidgetLink("ROM.8");
    const order: string[] = [];
    const requestSignIn = vi.fn(async () => {
      order.push("sign-in");
      // Signs in partway through, as the in-page sign-in screen does.
      h.host.userId.value = "user-1";
    });
    h.consent.mockImplementation(async () => {
      order.push("consent");
      return true;
    });

    await loadPage({ requestSignIn });

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(order).toEqual(["sign-in", "consent"]);
    expect(starts[0]!.app.launchState).toBe("ROM.8");
  });

  it("still installs when a signed-out user closes the sign-in screen", async () => {
    await hostCommentary();
    openWidgetLink("ROM.8");
    const requestSignIn = vi.fn(async () => null);

    await loadPage({ requestSignIn });

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(requestSignIn).toHaveBeenCalledTimes(1);
    expect(starts[0]!.app.launchState).toBe("ROM.8");
  });

  it("asks to sign in once per link, even when it installs several extensions", async () => {
    const commentary = await hostCommentary();
    const maps = await h.publish(
      defineExtension({ main: (sb) => void starts.push(sb) }),
      { id: "example-maps" },
      "https://example.org/seed-bible/maps.js"
    );
    h.hostSet(SET_URL, [commentary, maps]);
    window.history.replaceState(
      null,
      "",
      `/?extensionSet=${encodeURIComponent(SET_URL)}&autoinstall-${DECLARED_ID}=true&autoinstall-example-maps=true`
    );
    const requestSignIn = vi.fn(async () => null);

    await loadPage({ requestSignIn });

    await vi.waitFor(() => expect(starts).toHaveLength(2));
    expect(requestSignIn).toHaveBeenCalledTimes(1);
  });

  it("doesn't ask a signed-in user, or one who already has the extension, to sign in", async () => {
    await hostCommentary();
    const requestSignIn = vi.fn(async () => undefined);
    h.host.userId.value = "user-1";
    openWidgetLink("ROM.8");
    await loadPage({ requestSignIn });
    await vi.waitFor(() => expect(starts).toHaveLength(1));

    h.reload(COMMENTARY);
    h.host.userId.value = null;
    openWidgetLink("ROM.8");
    await loadPage({ requestSignIn });
    await vi.waitFor(() => expect(starts).toHaveLength(2));

    expect(requestSignIn).not.toHaveBeenCalled();
  });

  it("doesn't count an install for an extension saved to the account the user signs in to", async () => {
    await hostCommentary();
    openWidgetLink("ROM.8");
    const requestSignIn = vi.fn(async () => {
      h.host.userId.value = "user-1";
      // Signed in, with the profile still on its way.
      h.profilePromise = new Promise((resolve) =>
        setTimeout(() => {
          h.host.profile.value = {
            name: "",
            config: { installedExtensions: [COMMENTARY] },
          } as never;
          resolve(h.host.profile.value);
        }, 20)
      );
    });
    const captureEvent = vi.fn();

    await loadPage({ requestSignIn, captureEvent });

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await vi.waitFor(() => expect(window.location.search).toBe(""));
    expect(captureEvent).toHaveBeenCalledWith("extension_widget_link_opened", {
      extension_id: COMMENTARY,
      already_installed: true,
    });
    expect(captureEvent).not.toHaveBeenCalledWith(
      "extension_widget_install_completed",
      expect.anything()
    );
  });

  describe("opening the extension's page", () => {
    it("opens it after installing from a widget link with no state", async () => {
      await hostCommentary();
      openWidgetLink(null);
      const openExtensionPage = vi.fn();

      await loadPage({ openExtensionPage });

      await vi.waitFor(() =>
        expect(openExtensionPage).toHaveBeenCalledWith(COMMENTARY)
      );
      expect(h.consent).toHaveBeenCalledTimes(1);
    });

    it("opens it for an extension that's already installed", async () => {
      await hostCommentary();
      await installEarlier();
      openWidgetLink(null);
      const openExtensionPage = vi.fn();

      await loadPage({ openExtensionPage });

      await vi.waitFor(() =>
        expect(openExtensionPage).toHaveBeenCalledWith(COMMENTARY)
      );
    });

    it("leaves it to the extension when the link carries state", async () => {
      await hostCommentary();
      openWidgetLink("ROM.8");
      const openExtensionPage = vi.fn();

      await loadPage({ openExtensionPage });

      await vi.waitFor(() => expect(window.location.search).toBe(""));
      expect(openExtensionPage).not.toHaveBeenCalled();
    });

    it("doesn't open it when the user declines", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await hostCommentary();
      h.consent.mockResolvedValue(false);
      openWidgetLink(null);
      const openExtensionPage = vi.fn();

      await loadPage({ openExtensionPage });

      await vi.waitFor(() => expect(window.location.search).toBe(""));
      expect(openExtensionPage).not.toHaveBeenCalled();
    });

    it("doesn't open it for a link the widget didn't make", async () => {
      await hostCommentary();
      window.history.replaceState(
        null,
        "",
        `/?extensionSet=${encodeURIComponent(SET_URL)}&autoinstall-${DECLARED_ID}=true`
      );
      const openExtensionPage = vi.fn();

      await loadPage({ openExtensionPage });

      await vi.waitFor(() => expect(window.location.search).toBe(""));
      expect(starts).toHaveLength(1);
      expect(openExtensionPage).not.toHaveBeenCalled();
    });
  });

  it("counts the widget's clicks and the installs they lead to", async () => {
    await hostCommentary();
    openWidgetLink("ROM.8");
    const captureEvent = vi.fn();

    await loadPage({ captureEvent });

    await vi.waitFor(() =>
      expect(captureEvent).toHaveBeenCalledWith(
        "extension_widget_install_completed",
        {
          extension_id: COMMENTARY,
        }
      )
    );
    expect(captureEvent).toHaveBeenCalledWith("extension_widget_link_opened", {
      extension_id: COMMENTARY,
      already_installed: false,
    });
  });

  describe("in the iPhone and Android apps", () => {
    beforeEach(() => {
      vi.stubEnv("MODE", "native");
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("tells the user the app can't add it, instead of doing nothing", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await hostCommentary();
      openWidgetLink("ROM.8");
      const onLinkedExtensionsUnsupported = vi.fn();

      await loadPage({ onLinkedExtensionsUnsupported });

      expect(onLinkedExtensionsUnsupported).toHaveBeenCalledTimes(1);
      expect(h.consent).not.toHaveBeenCalled();
    });

    it("tells the user only once: a reload doesn't repeat it", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await hostCommentary();
      openWidgetLink("ROM.8");
      const onLinkedExtensionsUnsupported = vi.fn();
      await loadPage({ onLinkedExtensionsUnsupported });

      await loadPage({ onLinkedExtensionsUnsupported });

      expect(onLinkedExtensionsUnsupported).toHaveBeenCalledTimes(1);
      expect(
        new URL(window.location.href).searchParams.has("extensionSet")
      ).toBe(false);
    });
  });
});
