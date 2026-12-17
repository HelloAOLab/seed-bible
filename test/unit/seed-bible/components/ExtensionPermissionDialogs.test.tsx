import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  createModalManager,
  type ModalManager,
} from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { ExtensionPermissionsPanel } from "@packages/seed-bible/seed-bible/components/ExtensionConsentModal/ExtensionPermissionsPanel";
import {
  openExtensionConsentModal,
  type ConsentPeople,
} from "@packages/seed-bible/seed-bible/components/ExtensionConsentModal/ExtensionConsentModal";
import type { SandboxPermissionSummary } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import type { SandboxConsentRequest } from "@packages/seed-bible/seed-bible/managers/ExtensionPermissions";
import type { SandboxPermission } from "@packages/seed-bible/seed-bible/extensions/protocol";
import {
  I18nProvider,
  createI18nManager,
} from "@packages/seed-bible/seed-bible/i18n";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers";
import {
  createExtensionReviewsManager,
  type ExtensionReviewsManager,
} from "@packages/seed-bible/seed-bible/managers/ExtensionReviewsManager";

describe("extension permission dialogs", () => {
  let container: HTMLDivElement;
  let modals: ModalManager;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    modals = createModalManager();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  describe("an installed extension's permissions panel", () => {
    /**
     * Stands in for `ExtensionManager`'s permission API, applying a toggle the
     * way the real one does (restart aside).
     */
    function createExtensions(summary: SandboxPermissionSummary) {
      const sandboxPermissions = signal<
        Record<string, SandboxPermissionSummary>
      >({
        "ext.demo": summary,
      });
      const setOptionalPermission = vi.fn(
        async (id: string, permission: SandboxPermission, enabled: boolean) => {
          const current = sandboxPermissions.value[id]!;
          sandboxPermissions.value = {
            [id]: {
              ...current,
              granted: enabled
                ? [...current.granted, permission]
                : current.granted.filter((p) => p !== permission),
            },
          };
          return true;
        }
      );
      const setEmbedAutoLoad = vi.fn(
        async (id: string, origin: string, enabled: boolean) => {
          const current = sandboxPermissions.value[id]!;
          const sites = current.autoLoadOrigins ?? [];
          sandboxPermissions.value = {
            [id]: {
              ...current,
              autoLoadOrigins: enabled
                ? [...sites, origin]
                : sites.filter((site) => site !== origin),
            },
          };
          return true;
        }
      );
      return { sandboxPermissions, setOptionalPermission, setEmbedAutoLoad };
    }

    function open(summary: Partial<SandboxPermissionSummary>) {
      const extensions = createExtensions({
        required: ["reading:selection"],
        optional: ["notes:write", "reading:history"],
        granted: ["reading:selection", "notes:write"],
        network: ["api.example.com"],
        version: "1.2.0",
        sourceHost: "files.example.com",
        ...summary,
      });
      act(() => {
        render(
          <I18nProvider
            i18n={createI18nManager(createNavigationManager(), ["en"])}
          >
            <ExtensionPermissionsPanel
              extensions={extensions}
              extensionId="ext.demo"
              name="Demo"
            />
          </I18nProvider>,
          container
        );
      });
      return extensions;
    }

    const switches = () => [
      ...container.querySelectorAll<HTMLInputElement>('[role="switch"]'),
    ];
    const status = () =>
      container.querySelector('[role="status"]')!.textContent;

    it("keeps a failed website switch off and allows retry", async () => {
      const extensions = open({
        required: ["embed:external"],
        optional: [],
        network: [],
        embedOrigins: ["https://maps.example.org"],
      });
      expect(container.textContent).toContain(
        "To stop all website requests from Demo, uninstall it."
      );
      extensions.setEmbedAutoLoad.mockRejectedValueOnce(
        new Error("Storage unavailable")
      );
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await act(async () => {
          switches()[0]!.click();
        });
        expect(status()).toContain("That didn't save. Try again.");
        expect(switches()[0]!.checked).toBe(false);
        await act(async () => {
          switches()[0]!.click();
        });
        expect(switches()[0]!.checked).toBe(true);
        expect(status()).toContain("next time");
      } finally {
        error.mockRestore();
      }
    });

    it("explains both website prompts and optional permission restarts", () => {
      open({
        required: ["embed:external"],
        optional: ["reading:selection"],
        embedOrigins: ["https://maps.example.org"],
      });
      expect(status()).toContain("Background requests still ask first");
      expect(container.textContent).toContain(
        "Changing an optional permission restarts Demo"
      );
    });

    it("shows a required permission without a website switch when no origins are supplied", () => {
      open({ required: ["embed:external"], optional: [], network: [] });
      expect(switches()).toHaveLength(0);
      expect(container.textContent).toContain("Needed");
    });

    it("can undo automatic loading for one site without changing the required permission", async () => {
      const sites = ["https://maps.example.org", "https://tours.example.org"];
      const extensions = open({
        required: ["embed:external"],
        granted: ["embed:external"],
        optional: [],
        embedOrigins: sites,
        autoLoadOrigins: [sites[0]!],
      });
      expect(switches().map((input) => input.checked)).toEqual([true, false]);
      await act(async () => {
        switches()[0]!.click();
      });
      expect(extensions.setEmbedAutoLoad).toHaveBeenCalledWith(
        "ext.demo",
        sites[0],
        false
      );
      expect(switches().map((input) => input.checked)).toEqual([false, false]);
      expect(extensions.setOptionalPermission).not.toHaveBeenCalled();
      expect(status()).toContain("next time");
    });

    it("locks what it needs and offers a switch for each optional permission", () => {
      open({});

      // Per card: each line, and what ends it.
      expect(
        [...container.querySelectorAll(".sb-extension-consent-card")].map(
          (card) =>
            [...card.querySelectorAll(".sb-extension-consent-lines li")].map(
              (line) => line.textContent
            )
        )
      ).toEqual([
        ["See which verses you selectlockNeeded", "See your reading history"],
        ["Add notes, and change or delete the ones it addedSensitive"],
        ["Connect to api.example.comlockNeeded"],
      ]);
      expect(
        switches().map((s) => [s.getAttribute("aria-label"), s.checked])
      ).toEqual([
        ["See your reading history", false],
        ["Add notes, and change or delete the ones it added", true],
      ]);
      expect(container.textContent).toContain(
        "To take away something marked Needed, uninstall Demo."
      );
    });

    it("turns an optional permission on through the extension manager, and says it saved", async () => {
      const extensions = open({});
      expect(status()).toContain("Changes take effect straight away.");

      await act(async () => {
        switches()[0]!.click();
      });

      expect(extensions.setOptionalPermission).toHaveBeenCalledWith(
        "ext.demo",
        "reading:history",
        true
      );
      expect(switches()[0]!.checked).toBe(true);
      expect(status()).toContain(
        "Saved. Demo restarted with the new permissions."
      );
    });

    it("says so when a change doesn't save", async () => {
      const extensions = open({});
      extensions.setOptionalPermission.mockResolvedValueOnce(false);

      await act(async () => {
        switches()[1]!.click();
      });

      expect(status()).toContain("That didn't save. Try again.");
      expect(switches()[1]!.checked).toBe(true);
    });
  });

  describe("the consent dialog", () => {
    function renderConsent() {
      const modal = modals.modals.value.at(-1)!;
      act(() => {
        render(
          <I18nProvider
            i18n={createI18nManager(createNavigationManager(), ["en"])}
          >
            {modal.content({ t: (key) => key })}
            {modal.footer?.({ t: (key) => key })}
          </I18nProvider>,
          container
        );
      });
    }

    function ask(
      request: Partial<SandboxConsentRequest> = {},
      people?: ConsentPeople,
      reviews?: ExtensionReviewsManager
    ) {
      const answer = openExtensionConsentModal(
        modals,
        {
          extensionId: "ext.verse-art",
          title: "Verse Art",
          description: "Turns verses into art.",
          sourceHost: "ext.example.com",
          version: "1.2.0",
          reason: "install",
          permissions: ["reading:position"],
          network: ["api.verseart.app"],
          newPermissions: ["reading:position"],
          newNetwork: ["api.verseart.app"],
          optionalPermissions: ["highlights:write", "notes:read"],
          ...request,
        },
        people,
        reviews
      );
      renderConsent();
      return answer;
    }

    /** Each section's heading and its cards: each card's title and lines. */
    function sections() {
      return [
        ...container.querySelectorAll(".sb-extension-consent-section"),
      ].map((section) => ({
        title: section.querySelector("h4")!.textContent,
        cards: [...section.querySelectorAll(".sb-extension-consent-card")].map(
          (card) => ({
            title: card.querySelector(".sb-extension-consent-card-title")!
              .textContent,
            lines: [
              ...card.querySelectorAll(".sb-extension-consent-lines li"),
            ].map((line) => line.textContent),
          })
        ),
      }));
    }

    const button = (label: string) =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === label
      )!;

    it("groups what it gets now and what it may ask for later, by what each touches", () => {
      void ask();

      expect(sections()).toEqual([
        {
          title: "Right away",
          cards: [
            {
              title: "Your reading",
              lines: ["See which passage you're reading"],
            },
            {
              title: "The internet",
              lines: ["Connect to api.verseart.app"],
            },
          ],
        },
        {
          title: "Only if you agree later",
          cards: [
            {
              title: "Your highlights, notes and saves",
              lines: [
                "Add and remove your highlightsSensitive",
                "Read your notesSensitive",
              ],
            },
          ],
        },
      ]);
      expect(container.textContent).toContain(
        "Version 1.2.0 · from ext.example.com"
      );
      expect(container.textContent).toContain("Turns verses into art.");
      expect(container.textContent).toContain(
        "Seed Bible hasn't reviewed this extension."
      );
    });

    it("says an extension the reviews record marks verified has been verified", async () => {
      const reviews = createExtensionReviewsManager(
        {
          getData: vi.fn(async (_recordName: string, address: string) =>
            address === "ext.verse-art"
              ? { success: true, data: { verified: true, verifiedAtMs: 1 } }
              : { success: false, errorCode: "data_not_found" }
          ),
          recordData: vi.fn(),
          eraseData: vi.fn(),
          isRecordAdmin: vi.fn().mockResolvedValue(false),
        } as unknown as Parameters<typeof createExtensionReviewsManager>[0],
        { userId: signal<string | null>(null) },
        "seed-bible-reviews"
      );

      void ask({}, undefined, reviews);
      await act(async () => {});

      expect(container.textContent).toContain(
        "Seed Bible has verified this extension."
      );
      expect(container.textContent).not.toContain("hasn't reviewed");
    });

    it("does not use an ID-only verification for a registry consent prompt", async () => {
      const getData = vi.fn(async (_record: string, address: string) =>
        address === "ext.verse-art"
          ? { success: true, data: { verified: true } }
          : { success: false, errorCode: "data_not_found" }
      );
      const reviews = createExtensionReviewsManager(
        { getData } as unknown as Parameters<
          typeof createExtensionReviewsManager
        >[0],
        { userId: signal<string | null>(null) },
        "reviews"
      );
      const registryReleaseId = "a".repeat(64);
      void ask({ registryReleaseId }, undefined, reviews);
      await act(async () => {});
      expect(getData).toHaveBeenCalledWith(
        "reviews",
        "registry/" + registryReleaseId + "/ext.verse-art"
      );
      expect(container.textContent).toContain(
        "Seed Bible hasn't reviewed this extension."
      );
    });

    describe("who uploaded it to Seed Bible", () => {
      const KALLYN = {
        userId: "user-1",
        name: "Kallyn",
        pictureUrl: "https://files.example.com/user-1/kallyn.png",
      };

      function people(
        options: {
          me?: string | null;
          friends?: string[];
          loading?: boolean;
        } = {}
      ): ConsentPeople {
        return {
          userId: signal(options.me ?? "me"),
          friends: {
            friendIds: signal(options.friends ?? []),
            isLoading: signal(options.loading ?? false),
          },
        };
      }

      const source = () =>
        container.querySelector(".sb-extension-consent-source")!;
      const badge = () =>
        container.querySelector(".sb-extension-consent-relation")
          ?.textContent ?? null;

      it("shows their picture and name, and that they're a friend", () => {
        void ask({ uploader: KALLYN }, people({ friends: ["user-1"] }));

        expect(source().textContent).toBe("Version 1.2.0 · from KallynFriend");
        expect(source().querySelector("img")!.getAttribute("src")).toBe(
          KALLYN.pictureUrl
        );
      });

      it("says when they aren't a friend", () => {
        void ask({ uploader: KALLYN }, people({ friends: ["user-9"] }));

        expect(badge()).toBe("Not a friend");
      });

      it("says when it's the viewer's own", () => {
        void ask({ uploader: KALLYN }, people({ me: "user-1" }));

        expect(badge()).toBe("You");
      });

      it("doesn't call them a stranger before the friends list has loaded", () => {
        const friendIds = signal<string[]>([]);
        const isLoading = signal(true);
        void ask(
          { uploader: KALLYN },
          { userId: signal("me"), friends: { friendIds, isLoading } }
        );
        expect(badge()).toBeNull();

        act(() => {
          friendIds.value = ["user-1"];
          isLoading.value = false;
        });
        expect(badge()).toBe("Friend");
      });

      it("stands in for a missing name or picture", () => {
        void ask(
          { uploader: { userId: "user-2", name: null, pictureUrl: null } },
          people()
        );

        expect(source().textContent).toBe(
          "Version 1.2.0 · from a Seed Bible UserNot a friend"
        );
        expect(source().querySelector("img")).toBeNull();
      });

      it("drops a picture that fails to load", () => {
        void ask({ uploader: KALLYN }, people());

        act(() => {
          source().querySelector("img")!.dispatchEvent(new Event("error"));
        });

        expect(source().querySelector("img")).toBeNull();
        expect(source().textContent).toContain("Kallyn");
      });

      it("still names the domain of one hosted anywhere else", () => {
        void ask({}, people());

        expect(source().textContent).toBe(
          "Version 1.2.0 · from ext.example.com"
        );
        expect(badge()).toBeNull();
      });
    });

    describe("the extension's tile", () => {
      const tile = () =>
        container.querySelector<HTMLElement>(".sb-extension-consent-tile")!;

      it("shows the extension's own icon", () => {
        void ask({ icon: "https://ext.example.com/icon.svg" });

        expect(tile().querySelector("img")?.getAttribute("src")).toBe(
          "https://ext.example.com/icon.svg"
        );
        expect(tile().textContent).toBe("");
      });

      it("shows its initials when it has no icon, or the icon fails to load", () => {
        void ask({ icon: "https://ext.example.com/icon.svg" });

        act(() => {
          tile().querySelector("img")!.dispatchEvent(new Event("error"));
        });

        expect(tile().querySelector("img")).toBeNull();
        expect(tile().textContent).toBe("VA");
      });
    });

    it("installs only when Install is chosen", async () => {
      const answer = ask();

      act(() => button("Install").click());

      await expect(answer).resolves.toBe(true);
      expect(modals.modals.value).toEqual([]);
    });

    it("declines on Cancel, or when the dialog is closed", async () => {
      const cancelled = ask();
      act(() => button("Cancel").click());
      await expect(cancelled).resolves.toBe(false);

      const dismissed = ask({ extensionId: "ext.other" });
      act(() => modals.modals.value.at(-1)!.onDismiss!());
      await expect(dismissed).resolves.toBe(false);
    });

    it("defaults each site to ask and records only checked sites when Install is chosen", async () => {
      const onAutoLoadChange = vi.fn();
      const sites = ["https://maps.example.org", "https://tours.example.org"];
      const answer = ask({
        permissions: ["embed:external"],
        embedOrigins: sites,
        onAutoLoadChange,
      });
      const choices = [
        ...container.querySelectorAll<HTMLInputElement>(
          'input[type="checkbox"]'
        ),
      ];
      expect(choices.map((choice) => choice.checked)).toEqual([false, false]);
      act(() => choices[1]!.click());
      expect(onAutoLoadChange).not.toHaveBeenCalled();
      act(() => button("Install").click());
      await expect(answer).resolves.toBe(true);
      expect(onAutoLoadChange).toHaveBeenCalledWith([sites[1]]);
    });

    it("discards checked sites when an update is declined", async () => {
      const onAutoLoadChange = vi.fn();
      const answer = ask({
        reason: "update",
        permissions: ["embed:external"],
        embedOrigins: ["https://old.example.org", "https://new.example.org"],
        newEmbedOrigins: ["https://new.example.org"],
        newNetwork: [],
        newPermissions: [],
        onAutoLoadChange,
      });
      const choices = container.querySelectorAll<HTMLInputElement>(
        'input[type="checkbox"]'
      );
      expect(choices).toHaveLength(1);
      act(() => choices[0]!.click());
      act(() => modals.modals.value.at(-1)!.onDismiss!());
      await expect(answer).resolves.toBe(false);
      expect(onAutoLoadChange).not.toHaveBeenCalled();
    });

    it("shows the exact website separately from direct network access", () => {
      void ask({
        permissions: ["embed:external"],
        embedOrigins: ["https://maps.example.org:8443"],
      });
      expect(container.textContent).toContain(
        "Show pages from https://maps.example.org:8443 when you choose to load them"
      );
      expect(container.textContent).toContain("Connect to api.verseart.app");
    });

    it("shows only the added site when an update keeps the same permissions", () => {
      void ask({
        reason: "update",
        permissions: ["embed:external"],
        embedOrigins: ["https://old.example.org", "https://maps.example.org"],
        newEmbedOrigins: ["https://maps.example.org"],
        newPermissions: [],
        newNetwork: [],
        optionalPermissions: [],
      });
      expect(container.textContent).toContain("https://maps.example.org");
      expect(container.textContent).not.toContain("https://old.example.org");
      expect(button("Allow")).toBeDefined();
    });

    it("lists only what an update adds", () => {
      void ask({
        reason: "update",
        permissions: ["reading:position", "reading:history"],
        newPermissions: ["reading:history"],
        newNetwork: [],
        optionalPermissions: [],
      });

      expect(sections()).toEqual([
        {
          title: "New in this version",
          cards: [
            { title: "Your reading", lines: ["See your reading history"] },
          ],
        },
      ]);
      expect(button("Allow")).toBeDefined();
    });

    describe("when a running extension asks for more", () => {
      function askForMore(
        permissions: SandboxPermission[],
        alreadyAllowed = {
          permissions: ["reading:position"] as SandboxPermission[],
          network: ["api.verseart.app"],
        }
      ) {
        return ask({
          reason: "request",
          permissions,
          network: [],
          newPermissions: permissions,
          newNetwork: [],
          optionalPermissions: [],
          alreadyAllowed,
        });
      }

      const text = (selector: string) =>
        [...container.querySelectorAll(selector)].map(
          (element) => element.textContent
        );

      it("says what one permission would let it do, and what it still couldn't", () => {
        void askForMore(["highlights:write"]);

        expect(text(".sb-extension-request-title")).toEqual([
          "Verse Art wants access to your highlights",
        ]);
        expect(text(".sb-extension-request-badge")).toEqual(["Sensitive"]);
        expect(text(".sb-extension-request-will li")).toEqual([
          "checkAdd and remove your highlightsSensitive",
        ]);
        // Notes and saves first: they're beside highlights.
        expect(text(".sb-extension-request-wont li")).toEqual([
          "closeRead your notes",
          "closeAdd notes, and change or delete the ones it added",
          "closeAdd and remove your saves",
        ]);
        expect(text(".sb-extension-request-already li")).toEqual([
          "See which passage you're reading",
          "Connect to api.verseart.app",
        ]);
        expect(button("Allow")).toBeDefined();
        expect(button("Not now")).toBeDefined();
      });

      it("never says it lacks something it has, or that what it's asking for includes", () => {
        void askForMore(["notes:write"], {
          permissions: ["profile:read"],
          network: [],
        });

        const wont = text(".sb-extension-request-wont li");
        expect(wont).not.toContain("closeRead your notes");
        expect(wont).not.toContain("closeSee your name and profile picture");
      });

      it("sums up several at once", () => {
        void askForMore(["highlights:write", "notes:read", "device:camera"]);

        expect(text(".sb-extension-request-title")).toEqual([
          "Verse Art wants access to your highlights, your notes, and your camera",
        ]);
        expect(text(".sb-extension-request-count")).toEqual([
          "3 permissions, 3 of them sensitive",
        ]);
        expect(text(".sb-extension-request-will li")).toHaveLength(3);
        expect(
          container.querySelectorAll(".sb-extension-request-icon")
        ).toHaveLength(3);
        expect(
          container.querySelector(".sb-extension-request-already")
        ).toBeNull();
      });

      it("stacks a few icons and counts the rest", () => {
        void askForMore([
          "highlights:write",
          "notes:read",
          "device:camera",
          "device:microphone",
          "embed:casualos",
        ]);

        expect(text(".sb-extension-request-icon")).toEqual([
          "ink_highlighter",
          "sticky_note_2",
          "photo_camera",
          "+2",
        ]);
      });

      it("only mentions sensitivity when something is", () => {
        void askForMore(["audio:playback", "clipboard:write"]);

        expect(text(".sb-extension-request-count")).toEqual(["2 permissions"]);
      });

      it("calls a CasualOS view what the user sees, not CasualOS", () => {
        void askForMore(["embed:casualos"]);

        expect(text(".sb-extension-request-title")).toEqual([
          "Verse Art wants access to maps and 3D experiences",
        ]);
      });

      it("grants all of it on Allow, and none on Not now", async () => {
        const allowed = askForMore(["highlights:write", "notes:read"]);
        act(() => button("Allow").click());
        await expect(allowed).resolves.toBe(true);

        const declined = askForMore(["highlights:write", "notes:read"]);
        act(() => button("Not now").click());
        await expect(declined).resolves.toBe(false);
      });
    });

    it("says so when it gets nothing", () => {
      void ask({
        permissions: [],
        network: [],
        newPermissions: [],
        newNetwork: [],
        optionalPermissions: [],
        version: null,
      });

      expect(sections()).toEqual([]);
      expect(container.textContent).toContain(
        "It won't have access to any of your information."
      );
      expect(container.textContent).toContain("From ext.example.com");
    });
  });
});
