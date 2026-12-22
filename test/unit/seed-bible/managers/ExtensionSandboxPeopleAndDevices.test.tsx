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
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { I18nProvider } from "@packages/seed-bible/seed-bible/i18n";
import type { I18nManager } from "@packages/seed-bible/seed-bible/i18n/I18nManager";
import type { ExtensionManager } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import type { ExtensionMeta } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import {
  defineExtension,
  type SandboxContext,
  type SandboxError,
} from "@packages/seed-bible/seed-bible/extensions";
import type { SandboxPermission } from "@packages/seed-bible/seed-bible/extensions/protocol";
import {
  createRawFrame,
  createSharedSession,
  sourced,
  useSandboxHarness,
} from "./sandboxHarness";

/*
 * The features behind the permissions that involve other people (friends,
 * shared sessions) or the device (speech, the clipboard, CasualOS portals,
 * the microphone and camera). Whether each is gated by its permission is
 * covered in `ExtensionPermissionGates.test.tsx`; this is what each does
 * once granted.
 */
describe("sandboxed extensions: people and devices", () => {
  const h = useSandboxHarness();
  let manager: ExtensionManager;

  beforeEach(() => {
    manager = h.createManager();
    h.host.userId.value = "user-1";
    h.host.profile.value = { name: "Ruth", pictureUrl: null };
  });

  /**
   * Installs an extension with `permissions` granted: required when the
   * policy allows it, otherwise allowed in Settings.
   */
  async function install(
    id: string,
    permissions: SandboxPermission[],
    meta: Partial<ExtensionMeta> = {}
  ): Promise<SandboxContext> {
    const runs: SandboxContext[] = [];
    const { SANDBOX_PERMISSION_INFO } =
      await import("@packages/seed-bible/seed-bible/extensions/protocol");
    const required = permissions.filter(
      (p) => SANDBOX_PERMISSION_INFO[p].requirable
    );
    const optional = permissions.filter(
      (p) => !SANDBOX_PERMISSION_INFO[p].requirable
    );
    expect(
      await manager.loadExtension(
        await h.publish(defineExtension({ main: (sb) => void runs.push(sb) }), {
          id,
          permissions: required,
          optionalPermissions: optional,
          ...meta,
        })
      )
    ).toBe(true);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    for (const permission of optional) {
      const before = runs.length;
      expect(
        await manager.setOptionalPermission(sourced(id), permission, true)
      ).toBe(true);
      await vi.waitFor(() => expect(runs).toHaveLength(before + 1));
    }
    return runs.at(-1)!;
  }

  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => "ok",
      (err: SandboxError) => err.code
    );

  /** The user is clicking inside the extension's (only) frame. */
  function userIsInExtension(id: string) {
    h.setUserActivation(true);
    h.focusedFrame = h.frames.find(
      (frame) => frame.extensionId === sourced(id)
    )!;
  }

  /** Waits until every message the host has already sent this frame is in. */
  const flush = (sb: SandboxContext) => sb.storage.keys();

  describe("friends", () => {
    it("lists friends by name, with ids that match their own identity in the extension", async () => {
      h.host.friends.value = [
        { userId: "user-2", name: "Naomi", pictureUrl: "https://p/n.png" },
      ];
      const sb = await install("ext.friends", ["friends:read"]);
      const friends = await sb.friends.list();
      const ruth = sb.identity.value;

      // What the same extension sees as Naomi's own identity on her device.
      h.host.userId.value = "user-2";
      await vi.waitFor(() => expect(sb.identity.value).not.toBe(ruth));
      expect(friends).toEqual([
        { id: sb.identity.value, name: "Naomi", pictureUrl: "https://p/n.png" },
      ]);
      expect(JSON.stringify(friends)).not.toContain("user-2");
    });

    it("gives each extension different ids for the same friend", async () => {
      h.host.friends.value = [
        { userId: "user-2", name: "Naomi", pictureUrl: null },
      ];
      const a = await install("ext.friends-a", ["friends:read"]);
      const b = await install("ext.friends-b", ["friends:read"]);

      const [[fromA], [fromB]] = [
        await a.friends.list(),
        await b.friends.list(),
      ];

      expect(fromA!.id).not.toBe(fromB!.id);
    });

    it("lists no one when signed out", async () => {
      h.host.friends.value = [
        { userId: "user-2", name: "Naomi", pictureUrl: null },
      ];
      const sb = await install("ext.friends-out", ["friends:read"]);
      h.host.userId.value = null;

      expect(await sb.friends.list()).toEqual([]);
    });
  });

  describe("shared sessions", () => {
    const joinSession = () => {
      h.host.reading.value = {
        ...h.host.reading.value,
        tab: {
          ...h.host.reading.value.tab,
          sharedSession: createSharedSession([
            {
              userId: "user-1",
              connectionId: "c1",
              name: "Ruth",
              isSelf: true,
            },
            {
              userId: "user-2",
              connectionId: "c2",
              name: "Naomi",
              isHost: true,
            },
            { userId: null, connectionId: "c3", isActive: false },
          ]),
        },
      };
    };

    it("shows who's in the current tab's session, without their real ids", async () => {
      const sb = await install("ext.session", ["session:read"]);
      expect(sb.session.current.value).toBeNull();

      joinSession();
      await flush(sb);

      const participants = sb.session.current.value!.participants;
      expect(participants).toEqual([
        {
          id: sb.identity.value,
          name: "Ruth",
          isHost: false,
          isActive: true,
          isYou: true,
        },
        {
          id: expect.stringMatching(/^[0-9a-f]{32}$/),
          name: "Naomi",
          isHost: true,
          isActive: true,
          isYou: false,
        },
        {
          id: expect.stringMatching(/^[0-9a-f]{32}$/),
          name: null,
          isHost: false,
          isActive: false,
          isYou: false,
        },
      ]);
      expect(JSON.stringify(participants)).not.toMatch(/user-2|c3/);
    });

    it("goes back to null when the user leaves the session", async () => {
      const sb = await install("ext.session-leave", ["session:read"]);
      joinSession();
      await flush(sb);
      expect(sb.session.current.value).not.toBeNull();

      h.host.reading.value = {
        ...h.host.reading.value,
        tab: { ...h.host.reading.value.tab, sharedSession: null },
      };
      await flush(sb);

      expect(sb.session.current.value).toBeNull();
    });

    it("doesn't tell a frame without the permission that there's a session", async () => {
      const raw = createRawFrame();
      await manager.loadExtension(
        await h.publish(raw, { id: "ext.session-raw" })
      );
      await raw.call("storage.keys", {});

      joinSession();
      await raw.call("storage.keys", {});

      expect(
        raw.messages.some((m) => m.type === "state" && m.state.session !== null)
      ).toBe(false);
    });
  });

  describe("the app's audio player", () => {
    const JOHN_1 = { translationId: "BSB", bookId: "JHN", chapter: 1 };
    /** The reader's playback controls for the tab in view. */
    const player = () =>
      h.host.audioPlayback.controllerFor(
        h.host.reading.value.tab.readingState as never
      );

    /** Something else the app is playing, in another tab. */
    function otherPlayback() {
      const readingState = {} as never;
      h.host.tabs.value = [...h.host.tabs.value, { readingState }];
      const isPlaying = signal(true);
      const controller = {
        unit: "seconds" as const,
        isPlaying,
        currentTime: signal(0),
        duration: signal(10),
        play: () => {},
        pause: () => {
          isPlaying.value = false;
        },
        seek: () => {},
        stop: () => {},
      };
      h.host.audioPlayback.show(readingState, controller);
      return controller;
    }

    describe("reading aloud", () => {
      it("reads the chosen verses in the translation's language, only when the user asked", async () => {
        const sb = await install("ext.reader", ["audio:playback"]);
        const ref = { ...JOHN_1, fromVerse: 2 };

        expect(await codeOf(sb.audio.readAloud(ref))).toBe("invalid_request");
        expect(h.host.speech.runs).toEqual([]);

        userIsInExtension("ext.reader");
        const done = sb.audio.readAloud(ref);
        await vi.waitFor(() => expect(sb.audio.playback.value).not.toBeNull());

        expect(h.host.speech.runs).toEqual([
          { verses: [{ number: 2, text: "was the Word." }], lang: "en" },
        ]);
        expect(sb.audio.playback.value).toEqual({
          kind: "speech",
          unit: "verses",
          isPlaying: true,
          position: 0,
          duration: 1,
        });
        expect(player()?.unit).toBe("verses");

        h.host.speech.finish();
        expect(await done).toEqual({ finished: true });
        expect(player()).toBeNull();
        await flush(sb);
        expect(sb.audio.playback.value).toBeNull();
      });

      it("can be paused, scrubbed and resumed from the reader's controls", async () => {
        const sb = await install("ext.paused", ["audio:playback"]);
        userIsInExtension("ext.paused");
        void sb.audio.readAloud(JOHN_1);
        await vi.waitFor(() => expect(player()).not.toBeNull());

        player()!.pause();
        expect(h.host.speech.isSpeaking.value).toBe(false);
        player()!.seek(1);
        await flush(sb);
        expect(sb.audio.playback.value).toMatchObject({
          isPlaying: false,
          position: 1,
        });

        player()!.play();
        expect(h.host.speech.runs.at(-1)!.verses).toEqual([
          { number: 2, text: "was the Word." },
        ]);
        expect(player()!.isPlaying.value).toBe(true);
      });

      it("reports it stopped when something else starts speaking", async () => {
        const sb = await install("ext.interrupted", ["audio:playback"]);
        userIsInExtension("ext.interrupted");
        const done = sb.audio.readAloud(JOHN_1);
        await vi.waitFor(() =>
          expect(h.host.speech.isSpeaking.value).toBe(true)
        );

        h.host.speech.textToSpeech.speak([{ number: 1, text: "Psalm" }], {
          lang: "en",
        });

        expect(await done).toEqual({ finished: false });
        expect(player()).toBeNull();
      });

      it("can't stop speech it didn't start", async () => {
        const sb = await install("ext.meddler", ["audio:playback"]);
        h.host.speech.textToSpeech.speak([{ number: 1, text: "Psalm" }], {
          lang: "en",
        });

        await sb.audio.stop();
        await sb.audio.pause();

        expect(h.host.speech.isSpeaking.value).toBe(true);
      });
    });

    describe("audio files", () => {
      const URL_OK = "https://media.example.com/hymn.mp3";

      it("plays only from the manifest's network hosts, only when the user asked", async () => {
        const sb = await install("ext.hymns", ["audio:playback"], {
          network: ["media.example.com"],
        });

        expect(await codeOf(sb.audio.play(URL_OK))).toBe("invalid_request");
        userIsInExtension("ext.hymns");
        expect(
          await codeOf(sb.audio.play("https://elsewhere.example/a.mp3"))
        ).toBe("invalid_request");
        expect(
          await codeOf(sb.audio.play("http://media.example.com/a.mp3"))
        ).toBe("invalid_request");
        expect(h.host.media.played).toEqual([]);

        const done = sb.audio.play(URL_OK);
        await vi.waitFor(() => expect(h.host.media.played).toEqual([URL_OK]));
        h.host.media.advance(30, 120);
        await flush(sb);

        expect(sb.audio.playback.value).toEqual({
          kind: "file",
          unit: "seconds",
          isPlaying: true,
          position: 30,
          duration: 120,
        });
        expect(player()).toMatchObject({ unit: "seconds" });
        expect(player()!.currentTime.value).toBe(30);

        h.host.media.end();
        expect(await done).toEqual({ finished: true });
        expect(player()).toBeNull();
      });

      it("is controlled by the extension, which needs the user to resume it", async () => {
        const sb = await install("ext.controls", ["audio:playback"], {
          network: ["media.example.com"],
        });
        userIsInExtension("ext.controls");
        const done = sb.audio.play(URL_OK);
        await vi.waitFor(() => expect(h.host.media.isPlaying).toBe(true));
        h.host.media.advance(5);
        h.setUserActivation(false);

        await sb.audio.pause();
        await sb.audio.seek(60);
        expect(h.host.media.isPlaying).toBe(false);
        expect(player()!.currentTime.value).toBe(60);
        expect(await codeOf(sb.audio.resume())).toBe("invalid_request");

        userIsInExtension("ext.controls");
        await sb.audio.resume();
        expect(h.host.media.isPlaying).toBe(true);

        await sb.audio.stop();
        expect(await done).toEqual({ finished: false });
        expect(h.host.media.isPlaying).toBe(false);
        expect(player()).toBeNull();
      });

      it("pauses whatever else the app was playing", async () => {
        const other = otherPlayback();
        const sb = await install("ext.loud", ["audio:playback"], {
          network: ["media.example.com"],
        });
        userIsInExtension("ext.loud");

        void sb.audio.play(URL_OK);
        await vi.waitFor(() => expect(h.host.media.isPlaying).toBe(true));

        expect(other.isPlaying.value).toBe(false);
      });

      it("ends when something else takes over its tab's player, or the tab closes", async () => {
        const sb = await install("ext.replaced", ["audio:playback"], {
          network: ["media.example.com"],
        });
        userIsInExtension("ext.replaced");
        const first = sb.audio.play(URL_OK);
        await vi.waitFor(() => expect(h.host.media.isPlaying).toBe(true));

        // The user presses the app's own Listen button.
        h.host.audioPlayback.show(
          h.host.reading.value.tab.readingState as never,
          { ...player()!, play: () => {} }
        );
        expect(await first).toEqual({ finished: false });
        expect(h.host.media.isPlaying).toBe(false);

        userIsInExtension("ext.replaced");
        const second = sb.audio.play(URL_OK);
        await vi.waitFor(() => expect(h.host.media.isPlaying).toBe(true));
        h.host.tabs.value = [];
        expect(await second).toEqual({ finished: false });
        expect(h.host.media.isPlaying).toBe(false);
      });

      it("stops when the extension is uninstalled", async () => {
        const sb = await install("ext.gone-quiet", ["audio:playback"], {
          network: ["media.example.com"],
        });
        userIsInExtension("ext.gone-quiet");
        void sb.audio.play(URL_OK);
        await vi.waitFor(() => expect(h.host.media.isPlaying).toBe(true));

        manager.unloadExtension(sourced("ext.gone-quiet"));

        expect(h.host.media.isPlaying).toBe(false);
        expect(player()).toBeNull();
      });
    });

    describe("recorded narration", () => {
      it("lists who narrated a chapter, and plays their recording with verse marks", async () => {
        const sb = await install("ext.narrated", ["audio:playback"]);

        expect(await sb.audio.narrators(JOHN_1)).toEqual(["gilbert"]);
        userIsInExtension("ext.narrated");
        void sb.audio.playNarration({ ...JOHN_1, reader: "gilbert" });

        await vi.waitFor(() =>
          expect(h.host.media.played).toEqual([
            "https://audio.example/gilbert/JHN-1.mp3",
          ])
        );
        await vi.waitFor(() =>
          expect(player()!.verseMarks!()).toEqual([
            { position: 0, startsSection: false },
            { position: 30, startsSection: false },
          ])
        );
        expect(player()!.verseAt!(45)).toEqual({ number: 2, heading: null });
        await flush(sb);
        expect(sb.audio.playback.value?.kind).toBe("narration");
      });

      it("says when there's no such narration", async () => {
        const sb = await install("ext.unnarrated", ["audio:playback"]);
        userIsInExtension("ext.unnarrated");

        expect(
          await codeOf(sb.audio.playNarration({ ...JOHN_1, reader: "hays" }))
        ).toBe("not_found");
        for (const reader of Object.keys(h.host.narration)) {
          delete h.host.narration[reader];
        }
        expect(await sb.audio.narrators(JOHN_1)).toEqual([]);
        expect(await codeOf(sb.audio.playNarration(JOHN_1))).toBe("not_found");
        expect(h.host.media.played).toEqual([]);
      });
    });
  });

  describe("the clipboard", () => {
    it("copies text only right after the user interacts with the extension", async () => {
      const sb = await install("ext.copier", ["clipboard:write"]);

      expect(await codeOf(sb.clipboard.writeText("unprompted"))).toBe(
        "invalid_request"
      );
      userIsInExtension("ext.copier");
      await sb.clipboard.writeText("John 3:16");

      expect(h.host.clipboard).toEqual(["John 3:16"]);
    });

    it("says so when the browser won't copy", async () => {
      const sb = await install("ext.copy-blocked", ["clipboard:write"]);
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async () => {
            throw new DOMException("Denied", "NotAllowedError");
          },
        },
        configurable: true,
      });
      userIsInExtension("ext.copy-blocked");

      expect(await codeOf(sb.clipboard.writeText("x"))).toBe("unavailable");
    });
  });

  describe("external websites", () => {
    const origin = "https://maps.example.org:8443";
    const meta = { embedOrigins: [origin], network: ["tiles.example.org"] };

    const i18n = {
      i18n: { t: (key: string) => key },
      language: signal("en"),
    } as unknown as I18nManager;
    async function loadsOnOpen(
      sb: SandboxContext,
      beforeMount?: () => Promise<unknown>
    ) {
      const handle = await sb.embeds.open({
        url: origin + "/map",
        title: "Map",
      });
      await beforeMount?.();
      const pane = h.host.panes.panes.value.find(
        (p) => p.id === handle.paneId
      )!;
      const mount = () => {
        const root = document.createElement("div");
        act(() =>
          render(
            <I18nProvider i18n={i18n}>{pane.component()}</I18nProvider>,
            root
          )
        );
        const loaded = !!root.querySelector("iframe");
        render(null, root);
        return loaded;
      };
      const loaded = mount();
      if (loaded) expect(mount()).toBe(false);
      await handle.close();
      return loaded;
    }

    it("only lets the focused view use its own activation", async () => {
      let background!: SandboxContext;
      let view!: SandboxContext;
      const extension = defineExtension({
        main: (sb) => void (background = sb),
        views: {
          map: ({ sb }) => {
            view = sb;
            return <div />;
          },
        },
      });
      await manager.loadExtension(
        await h.publish(extension, {
          id: "ext.view",
          permissions: ["embed:external"],
          ...meta,
        })
      );
      await vi.waitFor(() => expect(background).toBeDefined());
      await manager.setEmbedAutoLoad(sourced("ext.view"), origin, true);
      const pane = await background.panes.open({
        view: "map",
        title: "Explore",
        placement: "side",
      });
      const root = document.createElement("div");
      render(h.host.panes.panes.value[0]!.component(), root);
      await vi.waitFor(() => expect(view).toBeDefined());
      h.setUserActivation(true);
      expect(await loadsOnOpen(view)).toBe(false);
      h.focusedFrame = h.frames[1]!;
      expect(await loadsOnOpen(background)).toBe(false);
      expect(await loadsOnOpen(view)).toBe(true);
      h.setUserActivation(false);
      expect(await loadsOnOpen(view)).toBe(false);
      render(null, root);
      await pane.close();
    });

    it("uses a saved choice once per reader selection and respects revocation without a restart", async () => {
      h.consent.mockImplementationOnce(async (request) => {
        request.onAutoLoadChange?.([origin]);
        return true;
      });
      const sb = await install("ext.maps", ["embed:external"], meta);
      await sb.tools.registerToolbarTool({
        id: "open",
        title: "Map",
        icon: { material: "map" },
        onSelect: () => {},
      });
      const select = () =>
        h.host.surfaces.toolbar.get(`sandbox:${sourced("ext.maps")}:open`)!
          .onSelect!();
      h.setUserActivation(true);
      expect(await loadsOnOpen(sb)).toBe(false);
      select();
      expect(await loadsOnOpen(sb)).toBe(true);
      expect(await loadsOnOpen(sb)).toBe(false);
      select();
      h.setUserActivation(false);
      expect(await loadsOnOpen(sb)).toBe(false);
      h.setUserActivation(true);
      select();
      const clock = vi.spyOn(Date, "now");
      const later = Date.now() + 6000;
      try {
        expect(
          await loadsOnOpen(sb, async () => {
            clock.mockReturnValue(later);
          })
        ).toBe(false);
      } finally {
        clock.mockRestore();
      }
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden");
      try {
        select();
        expect(await loadsOnOpen(sb)).toBe(false);
      } finally {
        visibility.mockRestore();
      }
      select();
      expect(
        await loadsOnOpen(sb, () =>
          manager.setEmbedAutoLoad(sourced("ext.maps"), origin, false)
        )
      ).toBe(false);
      select();
      expect(await loadsOnOpen(sb)).toBe(false);
    });

    it("requires reader activation and confines the website to an isolated pane", async () => {
      const sb = await install("ext.maps", ["embed:external"], meta);
      const url = origin + "/map?chapter=1&v=2#place";
      const pane = await sb.embeds.open({
        title: 'Map"></iframe><script>unexpected()</script>',
        url,
        size: { width: 640, height: 480 },
      });
      const hostPane = h.host.panes.panes.value[0]!;
      expect(hostPane).toMatchObject({
        id: pane.paneId,
        placement: "floating",
        width: 640,
        height: 480,
      });
      const container = document.createElement("div");
      act(() =>
        render(
          <I18nProvider i18n={i18n}>{hostPane.component()}</I18nProvider>,
          container
        )
      );
      expect(container.textContent).toContain(origin);
      expect(container.querySelector("iframe")).toBeNull();
      const site = container.querySelector("bdi")!;
      expect(
        container.querySelector("button")!.getAttribute("aria-describedby")
      ).toBe(site.id);
      act(() => container.querySelector("button")!.click());
      expect(container.textContent).toContain(origin);
      const wrapper = container.querySelector("iframe")!;
      expect(wrapper.getAttribute("sandbox")).toBe("allow-scripts");
      expect(wrapper.getAttribute("referrerpolicy")).toBe("no-referrer");
      expect(wrapper.getAttribute("allow")).toContain("camera 'none'");
      const doc = new DOMParser().parseFromString(wrapper.srcdoc, "text/html");
      expect(doc.querySelector("meta")!.content).toContain(
        `frame-src ${origin};`
      );
      expect(doc.querySelector("script")).toBeNull();
      const frame = doc.querySelector("iframe")!;
      expect(frame.src).toBe(url);
      expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
      expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
      expect(frame.hasAttribute("credentialless")).toBe(true);
      // Only the original extension has a channel to the broker.
      expect(h.frames).toHaveLength(1);
      render(null, container);
      await pane.close();
      expect(h.host.panes.panes.value).toEqual([]);
    });

    it("rejects malformed URLs, undeclared origins and invalid sizes at the broker", async () => {
      const raw = createRawFrame();
      await manager.loadExtension(
        await h.publish(raw, {
          id: "ext.raw-map",
          permissions: ["embed:external"],
          ...meta,
        })
      );
      for (const url of [
        "http://maps.example.org:8443",
        "//maps.example.org:8443",
        "https://user:pw@maps.example.org:8443",
        "javascript:void(0)",
        "data:text/plain,test",
        origin + "/" + "a".repeat(4096),
      ]) {
        expect(
          await raw.call("embeds.open", { url, title: "Map" })
        ).toMatchObject({ ok: false, error: { code: "invalid_request" } });
      }
      for (const url of [
        "https://maps.example.org",
        "https://maps.example.org.evil.com:8443",
        "https://tiles.example.org",
        "https://sub.maps.example.org:8443",
      ]) {
        expect(
          await raw.call("embeds.open", { url, title: "Map" })
        ).toMatchObject({ ok: false, error: { code: "permission_denied" } });
      }
      expect(
        await raw.call("embeds.open", {
          url: origin,
          title: "Map",
          size: { width: 1, height: 1 },
        })
      ).toMatchObject({ ok: false, error: { code: "invalid_request" } });
      expect(h.host.panes.panes.value).toHaveLength(0);
    });

    it("allows only the owner to close an embed with a long sourced ID", async () => {
      let owner!: SandboxContext;
      await manager.loadExtension(
        await h.publish(
          defineExtension({
            main: (sb) => {
              owner = sb;
            },
          }),
          { id: "ext.long", permissions: ["embed:external"], ...meta },
          `https://files.example.com/${"directory/".repeat(20)}bundle.js`
        )
      );
      const other = createRawFrame();
      await manager.loadExtension(await h.publish(other, { id: "ext.other" }));
      const pane = await owner.embeds.open({ url: origin, title: "Map" });
      expect(pane.paneId.length).toBeGreaterThan(200);
      expect(
        await other.call("panes.close", { paneId: pane.paneId })
      ).toMatchObject({ ok: false, error: { code: "not_found" } });
      expect(h.host.panes.panes.value).toHaveLength(1);
      await pane.close();
      expect(h.host.panes.panes.value).toHaveLength(0);
    });

    it("shares pane limits with ordinary views and closes on unload", async () => {
      const sb = await install("ext.maps", ["embed:external"], meta);
      await sb.panes.open({
        view: "test",
        placement: "floating",
        title: "Test",
      });
      const open = () => sb.embeds.open({ url: origin, title: "Map" });
      for (let n = 0; n < 4; n++) await open();
      expect(await codeOf(open())).toBe("limit_exceeded");
      manager.unloadExtension(sourced("ext.maps"));
      expect(h.host.panes.panes.value).toHaveLength(0);
    });
  });

  describe("CasualOS portals", () => {
    /** Renders the pane the host opened, and returns its iframe. */
    function showPane(paneId: string) {
      const container = document.createElement("div");
      document.body.appendChild(container);
      // `act` runs the portal's effects, which listen for its messages.
      act(() => {
        render(
          <>
            {
              h.host.panes.panes.value
                .find((pane) => pane.id === paneId)!
                .component() as ComponentChildren
            }
          </>,
          container
        );
      });
      return {
        iframe: container.querySelector("iframe")!,
        remove: () => {
          render(null, container);
          container.remove();
        },
      };
    }

    it("shows a pattern in a pane the host draws and labels, outside the sandbox", async () => {
      const sb = await install("ext.portal", ["embed:casualos"]);

      const portal = await sb.portals.open({
        pattern: { name: "verse-map" },
        portalType: "map",
        query: { mapData: "jhn" },
        placement: "floating",
        title: "Map",
      });
      const shown = showPane(portal.paneId);
      const src = new URL(shown.iframe.src);

      expect(
        portal.paneId.startsWith(`sandbox:${sourced("ext.portal")}:`)
      ).toBe(true);
      expect(src.origin).toBe("https://ao.bot");
      expect(src.searchParams.get("pattern")).toBe("verse-map");
      expect(src.searchParams.get("mapPortal")).toBe("home");
      expect(src.searchParams.get("mapData")).toBe("jhn");
      expect(src.searchParams.get("inst")).toMatch(/^sb-ext\.portal-/);
      // It's the app's own portal iframe, not one of the extension's frames.
      expect(shown.iframe.getAttribute("sandbox")).toBeNull();
      expect(h.frames).toHaveLength(1);
      shown.remove();
    });

    it("doesn't let the query change which instance or pattern loads", async () => {
      const raw = createRawFrame();
      await manager.loadExtension(
        await h.publish(raw, {
          id: "ext.portal-query",
          permissions: ["embed:casualos"],
        })
      );

      for (const key of ["inst", "pattern", "patternAux", "gridPortal"]) {
        const response = await raw.call("portals.open", {
          pattern: { name: "p" },
          portalType: "grid",
          placement: "side",
          title: "P",
          query: { [key]: "elsewhere" },
        });
        expect(response).toMatchObject({
          ok: false,
          error: { code: "invalid_request" },
        });
      }
      const insecure = await raw.call("portals.open", {
        pattern: { aux: "http://example.com/p.aux" },
        portalType: "grid",
        placement: "side",
        title: "P",
      });
      expect(insecure).toMatchObject({ ok: false });
      expect(h.host.panes.panes.value).toEqual([]);
    });

    it("passes messages between the extension and its portal", async () => {
      const sb = await install("ext.portal-talk", ["embed:casualos"]);
      const portal = await sb.portals.open({
        pattern: { name: "p" },
        portalType: "grid",
        placement: "side",
        title: "P",
      });
      const received: unknown[] = [];
      portal.onMessage((message) => received.push(message));
      const shown = showPane(portal.paneId);
      const sent = vi.spyOn(shown.iframe.contentWindow!, "postMessage");

      await portal.send({ type: "hello" });
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { id: "reply" },
          origin: "https://ao.bot",
          source: shown.iframe.contentWindow,
        })
      );
      // Not from its portal: ignored.
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { id: "forged" },
          origin: "https://evil.example",
          source: shown.iframe.contentWindow,
        })
      );

      expect(sent).toHaveBeenCalledWith({ type: "hello" }, "https://ao.bot");
      await vi.waitFor(() => expect(received).toEqual([{ id: "reply" }]));
      shown.remove();
    });

    it("can only message its own portals", async () => {
      const owner = await install("ext.portal-owner", ["embed:casualos"]);
      const portal = await owner.portals.open({
        pattern: { name: "p" },
        portalType: "grid",
        placement: "side",
        title: "P",
      });
      const raw = createRawFrame();
      await manager.loadExtension(
        await h.publish(raw, {
          id: "ext.portal-raw",
          permissions: ["embed:casualos"],
        })
      );

      const another = await raw.call("portals.send", {
        paneId: portal.paneId,
        message: "hijack",
      });
      const ownPane = await raw.call("panes.open", {
        view: "v",
        placement: "side",
        title: "V",
      });
      const notAPortal = await raw.call("portals.send", {
        paneId: (ownPane as { value: { paneId: string } }).value.paneId,
        message: "x",
      });

      expect(another).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
      expect(notAPortal).toMatchObject({
        ok: false,
        error: { code: "unavailable" },
      });
    });
  });

  describe("the microphone and camera", () => {
    /** Renders the host's capture dialog. */
    async function showDialog() {
      await vi.waitFor(() =>
        expect(h.host.modals.modals.value).toHaveLength(1)
      );
      const modal = h.host.modals.modals.value[0]!;
      const container = document.createElement("div");
      document.body.appendChild(container);
      // Translations show as their keys.
      const i18n = {
        i18n: { t: (key: string) => key },
        language: signal("en"),
      } as unknown as I18nManager;
      render(
        <I18nProvider i18n={i18n}>
          {modal.content({ t: (k: string) => k })}
        </I18nProvider>,
        container
      );
      const button = (label: string) =>
        [...container.querySelectorAll("button")].find(
          (b) => b.textContent === label
        );
      return {
        modal,
        container,
        button,
        press: async (label: string) => {
          await vi.waitFor(() => expect(button(label)).toBeTruthy());
          button(label)!.click();
        },
        remove: () => {
          render(null, container);
          container.remove();
        },
      };
    }

    const text = async (blob: Blob | null) =>
      blob ? new TextDecoder().decode(await blob.arrayBuffer()) : null;

    it("records only after the user presses Record, and hands over just the recording", async () => {
      const sb = await install("ext.recorder", ["device:microphone"]);
      userIsInExtension("ext.recorder");

      const recording = sb.devices.recordAudio();
      const dialog = await showDialog();
      expect(dialog.modal.title).toBe("Title of ext.recorder");
      expect(dialog.container.textContent).toContain(
        "extension-capture-audio-intro"
      );
      await vi.waitFor(() => expect(h.host.capture.state.on).toBe(1));
      expect(h.host.capture.state.recording).toBe(false);

      await dialog.press("extension-capture-record");
      await vi.waitFor(() => expect(h.host.capture.state.recording).toBe(true));
      await dialog.press("extension-capture-stop");

      const blob = await recording;
      expect(blob?.type).toBe("audio/webm");
      expect(await text(blob)).toBe("audio-bytes");
      expect(h.host.capture.state.on).toBe(0);
      expect(h.host.modals.modals.value).toEqual([]);
      dialog.remove();
    });

    it("takes one photo when the user presses the button", async () => {
      const sb = await install("ext.camera", ["device:camera"]);
      userIsInExtension("ext.camera");

      const photo = sb.devices.takePhoto();
      const dialog = await showDialog();
      await dialog.press("extension-capture-take");

      const blob = await photo;
      expect(blob?.type).toBe("image/jpeg");
      expect(await text(blob)).toBe("photo-bytes");
      expect(h.host.capture.opened).toEqual(["photo"]);
      expect(h.host.capture.state.on).toBe(0);
      dialog.remove();
    });

    it("gives the extension nothing, and turns the device off, when the user cancels", async () => {
      const sb = await install("ext.cancelled", ["device:microphone"]);
      userIsInExtension("ext.cancelled");

      const recording = sb.devices.recordAudio();
      const dialog = await showDialog();
      await dialog.press("extension-capture-record");
      await dialog.press("extension-capture-cancel");

      expect(await recording).toBeNull();
      dialog.remove();
      expect(h.host.capture.state.on).toBe(0);
    });

    it("only opens right after the user interacts with the extension, one at a time", async () => {
      const sb = await install("ext.eager", ["device:microphone"]);

      expect(await codeOf(sb.devices.recordAudio())).toBe("invalid_request");
      expect(h.host.modals.modals.value).toEqual([]);

      userIsInExtension("ext.eager");
      const first = sb.devices.recordAudio();
      const dialog = await showDialog();
      expect(await codeOf(sb.devices.recordAudio())).toBe("limit_exceeded");

      dialog.modal.onDismiss!();
      expect(await first).toBeNull();
      dialog.remove();
    });

    it("rejects when the browser won't open the device", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      h.host.capture.state.fail = "NotAllowedError";
      const sb = await install("ext.blocked", ["device:camera"]);
      userIsInExtension("ext.blocked");

      const photo = sb.devices.takePhoto();
      const dialog = await showDialog();

      expect(await codeOf(photo)).toBe("unavailable");
      expect(h.host.modals.modals.value).toEqual([]);
      dialog.remove();
    });

    it("closes the dialog and turns the device off when the extension is uninstalled", async () => {
      const sb = await install("ext.removed", ["device:microphone"]);
      userIsInExtension("ext.removed");

      void sb.devices.recordAudio().catch(() => {});
      const dialog = await showDialog();
      await vi.waitFor(() => expect(h.host.capture.state.on).toBe(1));

      manager.unloadExtension(sourced("ext.removed"));
      expect(h.host.modals.modals.value).toEqual([]);
      // The app stops rendering a closed modal, which unmounts the dialog.
      dialog.remove();

      expect(h.host.capture.state.on).toBe(0);
    });
  });
});
