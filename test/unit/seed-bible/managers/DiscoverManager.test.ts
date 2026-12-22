import { effect } from "@preact/signals";
import {
  createDiscoverManager,
  type DiscoverContext,
  type DiscoverProvider,
  type DiscoverProviderResults,
  type DiscoverProviderSearchResults,
  type DiscoverResult,
  type DiscoverSearchContext,
  type DiscoverSearchResult,
} from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";

const context: DiscoverContext = {
  translationId: "AAB",
  book: "GEN",
  chapter: 1,
  language: "eng",
};

function makeProvider(
  id: string,
  results: DiscoverResult[],
  delay = 0
): DiscoverProvider {
  return {
    id,
    title: `Provider ${id}`,
    description: `Description for ${id}`,
    discover: () =>
      delay > 0
        ? new Promise((resolve) => setTimeout(() => resolve(results), delay))
        : results,
  };
}

async function collectAll(
  iterable: AsyncIterable<DiscoverProviderResults>
): Promise<DiscoverProviderResults[]> {
  const results: DiscoverProviderResults[] = [];
  for await (const item of iterable) {
    results.push(item);
  }
  return results;
}

describe("createDiscoverManager", () => {
  describe("registerDiscoverProvider", () => {
    it("returns no results when no providers are registered", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const results = await collectAll(manager.discover(context));
      expect(results).toEqual([]);
    });

    it("returns results from a single registered provider", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const result: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1, verse: 1 },
        content: null as any,
      };
      manager.registerDiscoverProvider(makeProvider("p1", [result]));

      const results = await collectAll(manager.discover(context));

      expect(results).toEqual([{ providerId: "p1", results: [result] }]);
    });

    it("returns results from multiple registered providers", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const r1: DiscoverResult = {
        type: "content",
        title: "T1",
        description: "D1",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      const r2: DiscoverResult = {
        type: "cross-reference",
        reference: { book: "GEN", chapter: 1, verse: 2 },
        crossReference: { book: "GEN", chapter: 3, verse: 4 },
      };
      manager.registerDiscoverProvider(makeProvider("p1", [r1]));
      manager.registerDiscoverProvider(makeProvider("p2", [r2]));

      const results = await collectAll(manager.discover(context));

      expect(results).toHaveLength(2);
      expect(results.find((r) => r.providerId === "p1")?.results).toEqual([r1]);
      expect(results.find((r) => r.providerId === "p2")?.results).toEqual([r2]);
    });

    it("publishes each registration on the providers signal, including a replacement", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      expect(manager.providers.value).toEqual([]);

      const first = makeProvider("p1", []);
      manager.registerDiscoverProvider(first);
      expect(manager.providers.value).toEqual([first]);

      const replacement = makeProvider("p1", []);
      manager.registerDiscoverProvider(replacement);
      expect(manager.providers.value).toEqual([replacement]);

      const second = makeProvider("p2", []);
      manager.registerDiscoverProvider(second);
      expect(manager.providers.value).toEqual([replacement, second]);
    });

    it("replaces an existing provider when re-registered with the same id", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const original: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      const replacement: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 2 },
        content: null as any,
      };

      manager.registerDiscoverProvider(makeProvider("p1", [original]));
      manager.registerDiscoverProvider(makeProvider("p1", [replacement]));

      const results = await collectAll(manager.discover(context));

      expect(results).toHaveLength(1);
      expect(results[0]!.results).toEqual([replacement]);
    });
  });

  describe("discover", () => {
    it("passes the context to each provider", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const receivedContexts: DiscoverContext[] = [];
      const provider: DiscoverProvider = {
        id: "p1",
        title: "P1",
        description: "D1",
        discover(ctx) {
          receivedContexts.push(ctx);
          return [];
        },
      };
      manager.registerDiscoverProvider(provider);

      await collectAll(manager.discover(context));

      expect(receivedContexts).toHaveLength(1);
      expect(receivedContexts[0]).toBe(context);
    });

    it("yields each provider's results as a separate item", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const r1: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      const r2: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 2 },
        content: null as any,
      };
      manager.registerDiscoverProvider(makeProvider("p1", [r1]));
      manager.registerDiscoverProvider(makeProvider("p2", [r2]));

      const yielded: DiscoverProviderResults[] = [];
      for await (const item of manager.discover(context)) {
        yielded.push(item);
      }

      expect(yielded).toHaveLength(2);
    });

    it("yields a provider with an empty results array when it returns nothing", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      manager.registerDiscoverProvider(makeProvider("p1", []));

      const results = await collectAll(manager.discover(context));

      expect(results).toEqual([{ providerId: "p1", results: [] }]);
    });

    it("supports providers that return a Promise", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const result: DiscoverResult = {
        type: "cross-reference",
        reference: { book: "GEN", chapter: 1, verse: 1 },
        crossReference: { book: "GEN", chapter: 2, verse: 3 },
      };
      const provider: DiscoverProvider = {
        id: "p1",
        title: "P1",
        description: "D1",
        discover: () => Promise.resolve([result]),
      };
      manager.registerDiscoverProvider(provider);

      const results = await collectAll(manager.discover(context));

      expect(results).toEqual([{ providerId: "p1", results: [result] }]);
    });

    it("yields faster providers before slower ones", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const fast: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      const slow: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 2 },
        content: null as any,
      };
      // Register slow first so insertion order would put it first without racing
      manager.registerDiscoverProvider(makeProvider("slow", [slow], 30));
      manager.registerDiscoverProvider(makeProvider("fast", [fast], 0));

      const order: string[] = [];
      for await (const item of manager.discover(context)) {
        order.push(item.providerId);
      }

      expect(order).toEqual(["fast", "slow"]);
    });

    it("can be called multiple times independently", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const result: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      manager.registerDiscoverProvider(makeProvider("p1", [result]));

      const first = await collectAll(manager.discover(context));
      const second = await collectAll(manager.discover(context));

      expect(first).toEqual(second);
    });

    it("calls each provider once per chapter, including after another provider registers and after returning to that chapter", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const calls: string[] = [];
      const provider = (id: string): DiscoverProvider => ({
        id,
        title: id,
        description: id,
        discover: (ctx) => {
          calls.push(`${id}:${ctx.chapter}`);
          return [];
        },
      });

      manager.registerDiscoverProvider(provider("p1"));
      await collectAll(manager.discover(context));

      manager.registerDiscoverProvider(provider("p2"));
      await collectAll(manager.discover(context));
      await collectAll(manager.discover(context));
      await collectAll(manager.discover({ ...context, chapter: 2 }));
      await collectAll(manager.discover(context));

      expect(calls).toEqual(["p1:1", "p2:1", "p1:2", "p2:2"]);
      expect(
        manager.cachedResults(context).map((result) => result.providerId)
      ).toEqual(["p1", "p2"]);
    });

    it("reuses an in-flight lookup instead of calling the provider twice", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const result: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      let calls = 0;
      let resolveLookup: ((results: DiscoverResult[]) => void) | undefined;
      manager.registerDiscoverProvider({
        id: "p1",
        title: "P1",
        description: "D1",
        discover: () => {
          calls += 1;
          return new Promise((resolve) => {
            resolveLookup = resolve;
          });
        },
      });

      const pending = Promise.all([
        collectAll(manager.discover(context)),
        collectAll(manager.discover(context)),
      ]);
      expect(calls).toBe(1);
      expect(manager.cachedResults(context)).toEqual([]);

      resolveLookup!([result]);
      const [first, second] = await pending;

      expect(first).toEqual([{ providerId: "p1", results: [result] }]);
      expect(second).toEqual(first);
      expect(calls).toBe(1);
      expect(manager.cachedResults(context)).toEqual([
        { providerId: "p1", results: [result] },
      ]);
    });

    it("calls a replaced provider again and forgets the previous answer", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const original: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      const replacement: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 2 },
        content: null as any,
      };
      let calls = 0;

      manager.registerDiscoverProvider({
        id: "p1",
        title: "P1",
        description: "D1",
        discover: () => {
          calls += 1;
          return [original];
        },
      });
      await collectAll(manager.discover(context));

      manager.registerDiscoverProvider({
        id: "p1",
        title: "P1",
        description: "D1",
        discover: () => {
          calls += 1;
          return [replacement];
        },
      });
      expect(manager.cachedResults(context)).toEqual([]);

      const results = await collectAll(manager.discover(context));

      expect(calls).toBe(2);
      expect(results).toEqual([{ providerId: "p1", results: [replacement] }]);
    });

    it("retries a failed provider and still returns the others", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const result: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      let calls = 0;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      manager.registerDiscoverProvider({
        id: "bad",
        title: "Bad",
        description: "Fails once",
        discover: () => {
          calls += 1;
          if (calls === 1) {
            return Promise.reject(new Error("fail"));
          }
          return [result];
        },
      });
      manager.registerDiscoverProvider(makeProvider("ok", [result]));

      const first = await collectAll(manager.discover(context));

      expect(first.find((item) => item.providerId === "bad")?.results).toEqual(
        []
      );
      expect(first.find((item) => item.providerId === "ok")?.results).toEqual([
        result,
      ]);
      expect(manager.cachedResults(context)).toEqual([
        { providerId: "ok", results: [result] },
      ]);

      const second = await collectAll(manager.discover(context));

      expect(calls).toBe(2);
      expect(second.find((item) => item.providerId === "bad")?.results).toEqual(
        [result]
      );
      expect(second.find((item) => item.providerId === "ok")?.results).toEqual([
        result,
      ]);
      errorSpy.mockRestore();
    });

    it("calls providers again after the UI language changes", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      let calls = 0;
      const result: DiscoverResult = {
        type: "study-note",
        reference: { book: "GEN", chapter: 1 },
        content: null as any,
      };
      manager.registerDiscoverProvider({
        id: "p1",
        title: "P1",
        description: "D1",
        discover: () => {
          calls += 1;
          return [result];
        },
      });
      manager.setUiLanguage("en");

      await collectAll(manager.discover(context));
      await collectAll(manager.discover(context));
      expect(calls).toBe(1);

      manager.setUiLanguage("es");
      expect(manager.cachedResults(context)).toEqual([]);

      await collectAll(manager.discover(context));
      expect(calls).toBe(2);

      await collectAll(manager.discover(context));
      expect(calls).toBe(2);
    });

    it("forgets the least recently visited chapters once 50 are cached", async () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      const calls: number[] = [];
      manager.registerDiscoverProvider({
        id: "p1",
        title: "P1",
        description: "D1",
        discover: (ctx) => {
          calls.push(ctx.chapter);
          return [];
        },
      });

      for (let chapter = 1; chapter <= 51; chapter++) {
        await collectAll(manager.discover({ ...context, chapter }));
      }
      expect(calls).toEqual(
        Array.from({ length: 51 }, (_, index) => index + 1)
      );

      await collectAll(manager.discover({ ...context, chapter: 1 }));
      await collectAll(manager.discover({ ...context, chapter: 51 }));

      expect(calls).toEqual([
        ...Array.from({ length: 51 }, (_, index) => index + 1),
        1,
      ]);
    });
  });

  describe("view", () => {
    it("defaults to null", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      expect(manager.view.value).toBeNull();
    });

    it("can be set to each sub-view", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      manager.view.value = "discover";
      expect(manager.view.value).toBe("discover");
      manager.view.value = "create_playlist";
      expect(manager.view.value).toBe("create_playlist");
      manager.view.value = "play_playlist";
      expect(manager.view.value).toBe("play_playlist");
      manager.view.value = "create_annotation";
      expect(manager.view.value).toBe("create_annotation");
      manager.view.value = null;
      expect(manager.view.value).toBeNull();
    });
  });

  describe("isDiscoverOpen", () => {
    it("is false when view is null", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      expect(manager.isDiscoverOpen.value).toBe(false);
    });

    it("is true whenever view is non-null", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      manager.view.value = "discover";
      expect(manager.isDiscoverOpen.value).toBe(true);
      manager.view.value = "create_playlist";
      expect(manager.isDiscoverOpen.value).toBe(true);
      manager.view.value = "play_playlist";
      expect(manager.isDiscoverOpen.value).toBe(true);
      manager.view.value = "create_annotation";
      expect(manager.isDiscoverOpen.value).toBe(true);
    });

    it("goes back to false once view is cleared", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      manager.view.value = "discover";
      manager.view.value = null;
      expect(manager.isDiscoverOpen.value).toBe(false);
    });
  });

  describe("resolveActualView", () => {
    it("collapses play_playlist to discover when nothing is playing", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      manager.view.value = "play_playlist";
      expect(manager.resolveActualView(false)).toBe("discover");
    });

    it("keeps play_playlist when something is playing", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      manager.view.value = "play_playlist";
      expect(manager.resolveActualView(true)).toBe("play_playlist");
    });

    it("returns view unchanged for every other value regardless of isPlaying", () => {
      const manager = createDiscoverManager({ modals: createModalManager() });
      for (const value of [
        null,
        "discover",
        "create_playlist",
        "create_annotation",
      ] as const) {
        manager.view.value = value;
        expect(manager.resolveActualView(false)).toBe(value);
        expect(manager.resolveActualView(true)).toBe(value);
      }
    });
  });
});

describe("unregistering providers", () => {
  it("returns a function that removes the provider again", async () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const unregister = manager.registerDiscoverProvider(makeProvider("p1", []));

    unregister();

    expect(manager.providers.value).toEqual([]);
    expect(await collectAll(manager.discover(context))).toEqual([]);
  });

  it("does not remove a newer provider that replaced it", () => {
    // A reinstalled extension replaces its provider; the old install's cleanup
    // running afterwards must not take the new one down with it.
    const manager = createDiscoverManager({ modals: createModalManager() });
    const unregisterOld = manager.registerDiscoverProvider(
      makeProvider("p1", [])
    );
    const replacement = makeProvider("p1", []);
    manager.registerDiscoverProvider(replacement);

    unregisterOld();

    expect(manager.providers.value).toEqual([replacement]);
  });

  it("asks a reinstalled provider again instead of replaying the old install's cards", async () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const oldCard: DiscoverResult = {
      type: "study-note",
      reference: { book: "GEN", chapter: 1 },
      content: null as any,
    };
    const newCard: DiscoverResult = {
      type: "study-note",
      reference: { book: "GEN", chapter: 2 },
      content: null as any,
    };
    let oldCalls = 0;
    const unregister = manager.registerDiscoverProvider({
      id: "p1",
      title: "P1",
      description: "Old install",
      discover: () => {
        oldCalls += 1;
        return [oldCard];
      },
    });
    await collectAll(manager.discover(context));

    unregister();

    let newCalls = 0;
    manager.registerDiscoverProvider({
      id: "p1",
      title: "P1",
      description: "New install",
      discover: () => {
        newCalls += 1;
        return [newCard];
      },
    });
    const results = await collectAll(manager.discover(context));

    expect(oldCalls).toBe(1);
    expect(newCalls).toBe(1);
    expect(results).toEqual([{ providerId: "p1", results: [newCard] }]);
  });

  it("keeps the replacement's cached answer when the old install unregisters late", async () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const card: DiscoverResult = {
      type: "study-note",
      reference: { book: "GEN", chapter: 1 },
      content: null as any,
    };
    const unregisterOld = manager.registerDiscoverProvider({
      id: "p1",
      title: "P1",
      description: "Old install",
      discover: () => [card],
    });
    await collectAll(manager.discover(context));

    let replacementCalls = 0;
    manager.registerDiscoverProvider({
      id: "p1",
      title: "P1",
      description: "New install",
      discover: () => {
        replacementCalls += 1;
        return [card];
      },
    });
    await collectAll(manager.discover(context));
    expect(replacementCalls).toBe(1);

    unregisterOld();
    await collectAll(manager.discover(context));

    expect(replacementCalls).toBe(1);
  });

  it("publishes the provider list as it changes", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const seen: number[] = [];
    const stop = effect(() => {
      seen.push(manager.providers.value.length);
    });

    const unregister = manager.registerDiscoverProvider(makeProvider("p1", []));
    unregister();
    stop();

    // Initial read, then one change each way — which is what lets the reader
    // rediscover the chapter when an extension is installed or removed.
    expect(seen).toEqual([0, 1, 0]);
  });
});

describe("registerContentType", () => {
  it("starts with no types", () => {
    expect(
      createDiscoverManager({ modals: createModalManager() }).contentTypes.value
    ).toEqual([]);
  });

  it("lists a registered type", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    manager.registerContentType({ id: "sermon", title: "Sermons" });

    expect(manager.contentTypes.value.map((type) => type.id)).toEqual([
      "sermon",
    ]);
  });

  it("sorts by priority, keeping registration order for ties", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    manager.registerContentType({ id: "late", title: "Late", priority: 900 });
    manager.registerContentType({ id: "tie-a", title: "Tie A" });
    manager.registerContentType({ id: "early", title: "Early", priority: 10 });
    manager.registerContentType({ id: "tie-b", title: "Tie B" });

    expect(manager.contentTypes.value.map((type) => type.id)).toEqual([
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });

  it("replaces an earlier definition with the same id", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    manager.registerContentType({ id: "sermon", title: "Sermons" });
    manager.registerContentType({
      id: "sermon",
      title: "Talks",
      hiddenByDefault: true,
    });

    expect(manager.contentTypes.value).toEqual([
      { id: "sermon", title: "Talks", hiddenByDefault: true },
    ]);
  });

  it("returns a function that removes the type again", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const unregister = manager.registerContentType({
      id: "sermon",
      title: "Sermons",
    });

    unregister();

    expect(manager.contentTypes.value).toEqual([]);
  });

  it("does not remove a newer definition that replaced it", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const unregisterOld = manager.registerContentType({
      id: "sermon",
      title: "Sermons",
    });
    const replacement = { id: "sermon", title: "Talks" };
    manager.registerContentType(replacement);

    unregisterOld();

    expect(manager.contentTypes.value).toEqual([replacement]);
  });
});

describe("inline video", () => {
  const video = {
    id: "video-1",
    title: "Genesis Overview",
    url: "https://youtu.be/abc123",
  };

  it("has no video playing until one is played", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });

    expect(manager.inlineVideo.value).toBeNull();
  });

  it("plays a video and closes it again", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });

    manager.playInline(video);
    expect(manager.inlineVideo.value).toEqual(video);

    manager.closeInlineVideo();
    expect(manager.inlineVideo.value).toBeNull();
  });

  it("replaces the playing video with a different one", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const other = { ...video, id: "video-2", title: "Exodus Overview" };

    manager.playInline(video);
    manager.playInline(other);

    expect(manager.inlineVideo.value).toEqual(other);
  });

  it("remembers which tab was selected when the video started", () => {
    let selectedTabId = "tab-1";
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => selectedTabId,
    });

    manager.playInline(video);
    selectedTabId = "tab-2";

    expect(manager.inlineVideoTabId.value).toBe("tab-1");

    manager.closeInlineVideo();
    expect(manager.inlineVideoTabId.value).toBeNull();
  });

  it("keeps the same video when it's played again, moving it to the tab it was played from", () => {
    let selectedTabId = "tab-1";
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => selectedTabId,
    });

    manager.playInline(video);
    const playing = manager.inlineVideo.value;
    manager.pauseInlineVideo();
    selectedTabId = "tab-2";
    manager.playInline({ ...video });

    expect(manager.inlineVideo.value).toBe(playing);
    expect(manager.inlineVideoTabId.value).toBe("tab-2");
    expect(manager.inlineVideoPaused.value).toBe(false);
  });

  it("plays a paused video again, as a fresh start, when it's played again from its own tab", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });

    manager.playInline(video);
    const starts = manager.inlineVideoStarts.value;
    manager.pauseInlineVideo();
    manager.playInline({ ...video });

    expect(manager.inlineVideoTabId.value).toBe("tab-1");
    expect(manager.inlineVideoPaused.value).toBe(false);
    expect(manager.inlineVideoStarts.value).toBe(starts + 1);
  });

  it("leaves a playing video be when it's played again from its own tab", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });

    manager.playInline(video);
    const starts = manager.inlineVideoStarts.value;
    manager.playInline({ ...video });

    expect(manager.inlineVideoStarts.value).toBe(starts);
  });

  it("records a pause the player made itself without asking it to pause again", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });
    manager.markInlineVideoPaused();
    expect(manager.inlineVideoPaused.value).toBe(false);

    manager.playInline(video);
    manager.markInlineVideoPaused();

    expect(manager.inlineVideoPaused.value).toBe(true);
    expect(manager.inlineVideoPauses.value).toBe(0);
  });

  it("counts every pause, even of a video that's already paused, and none without a video", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });
    manager.pauseInlineVideo();
    expect(manager.inlineVideoPauses.value).toBe(0);

    manager.playInline(video);
    manager.pauseInlineVideo();
    manager.pauseInlineVideo();

    expect(manager.inlineVideoPauses.value).toBe(2);
  });

  it("closes the Discover pane on a phone, where it would cover the player", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      isCompactReader: () => true,
    });
    manager.view.value = "discover";

    manager.playInline(video);

    expect(manager.view.value).toBeNull();
    expect(manager.inlineVideo.value).toEqual(video);
  });

  it("leaves the Discover pane open on a wide screen, where the player sits beside it", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      isCompactReader: () => false,
    });
    manager.view.value = "discover";

    manager.playInline(video);

    expect(manager.view.value).toBe("discover");
  });

  it("shows a video in the tab it's given rather than the selected one", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });

    manager.playInline(video, { tabId: "tab-2" });

    expect(manager.inlineVideoTabId.value).toBe("tab-2");
  });

  it("opens a video paused when asked, leaving the Discover pane on a phone", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      isCompactReader: () => true,
    });
    manager.view.value = "discover";

    manager.playInline(video, { paused: true });

    expect(manager.inlineVideo.value).toEqual(video);
    expect(manager.inlineVideoPaused.value).toBe(true);
    expect(manager.view.value).toBe("discover");
  });

  it("leaves an open video playing when it's shown again paused", () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });

    manager.playInline(video);
    const starts = manager.inlineVideoStarts.value;
    manager.playInline({ ...video }, { paused: true });

    expect(manager.inlineVideoPaused.value).toBe(false);
    expect(manager.inlineVideoStarts.value).toBe(starts);
  });
});

describe("discovered media", () => {
  async function clickOnlyResult(
    manager: ReturnType<typeof createDiscoverManager>,
    result: DiscoverResult
  ) {
    manager.registerDiscoverProvider(makeProvider("p", [result]));
    const [answer] = await collectAll(manager.discover(context));
    (answer!.results[0] as { onClick: () => void }).onClick();
  }

  function mediaResult(
    media: { url: string; playInline?: boolean },
    onClick?: () => void
  ): DiscoverResult {
    return {
      type: "content",
      title: "Genesis Overview",
      description: "",
      reference: { book: "GEN", chapter: 1 },
      author: "Bible Project",
      media,
      onClick,
    };
  }

  it.each([
    ["a YouTube link", "https://youtu.be/abc123"],
    ["a Vimeo link", "https://vimeo.com/123456"],
    ["a video file", "https://example.com/genesis.mp4"],
  ])("plays %s in the reader", async (_, url) => {
    const modals = createModalManager();
    const manager = createDiscoverManager({ modals });

    await clickOnlyResult(manager, mediaResult({ url }));

    expect(manager.inlineVideo.value).toEqual({
      id: `discover-media:${url}`,
      title: "Genesis Overview",
      author: "Bible Project",
      url,
    });
    expect(modals.modals.value).toEqual([]);
  });

  it("opens a video in a pop-up when it's set not to play inline", async () => {
    const modals = createModalManager();
    const manager = createDiscoverManager({ modals });

    await clickOnlyResult(
      manager,
      mediaResult({ url: "https://youtu.be/abc123", playInline: false })
    );

    expect(manager.inlineVideo.value).toBeNull();
    expect(modals.modals.value.map((modal) => modal.title)).toEqual([
      "Genesis Overview",
    ]);
  });

  it("opens a link that isn't a video in a pop-up, even when it's marked to play inline", async () => {
    const modals = createModalManager();
    const manager = createDiscoverManager({ modals });

    await clickOnlyResult(
      manager,
      mediaResult({ url: "https://example.com/article", playInline: true })
    );

    expect(manager.inlineVideo.value).toBeNull();
    expect(modals.modals.value).toHaveLength(1);
  });

  it("opens the media rather than calling the provider's own click handler", async () => {
    const onClick = vi.fn();
    const manager = createDiscoverManager({ modals: createModalManager() });

    await clickOnlyResult(
      manager,
      mediaResult({ url: "https://youtu.be/abc123" }, onClick)
    );

    expect(manager.inlineVideo.value?.url).toBe("https://youtu.be/abc123");
    expect(onClick).not.toHaveBeenCalled();
  });

  it("keeps the click of a result without media", async () => {
    const onClick = vi.fn();
    const manager = createDiscoverManager({ modals: createModalManager() });

    await clickOnlyResult(manager, {
      type: "content",
      title: "A note",
      description: "",
      reference: { book: "GEN", chapter: 1 },
      onClick,
    });

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(manager.inlineVideo.value).toBeNull();
  });

  it("plays a paused video again when its card is clicked again", async () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });
    manager.registerDiscoverProvider(
      makeProvider("p", [mediaResult({ url: "https://youtu.be/abc123" })])
    );
    const [answer] = await collectAll(manager.discover(context));
    const click = () =>
      (answer!.results[0] as { onClick: () => void }).onClick();

    click();
    manager.pauseInlineVideo();
    const starts = manager.inlineVideoStarts.value;
    click();

    expect(manager.inlineVideoPaused.value).toBe(false);
    expect(manager.inlineVideoStarts.value).toBe(starts + 1);
  });

  it("shows the clicked card's title when another source lists the same video", async () => {
    const manager = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
    });
    const url = "https://youtu.be/abc123";
    manager.registerDiscoverProvider(
      makeProvider("picks", [mediaResult({ url })])
    );
    manager.registerDiscoverProvider(
      makeProvider("library", [
        {
          type: "content",
          title: "Sunday sermon: John 3",
          description: "",
          reference: { book: "GEN", chapter: 1 },
          author: "Grace Church",
          media: { url },
        },
      ])
    );
    const answers = await collectAll(manager.discover(context));
    const click = (providerId: string) =>
      (
        answers.find((answer) => answer.providerId === providerId)!
          .results[0] as { onClick: () => void }
      ).onClick();

    click("picks");
    const starts = manager.inlineVideoStarts.value;
    click("library");

    expect(manager.inlineVideo.value).toMatchObject({
      title: "Sunday sermon: John 3",
      author: "Grace Church",
      url,
    });
    // Still the same playing video: the player isn't rebuilt.
    expect(manager.inlineVideoStarts.value).toBe(starts);
  });

  it("gives cached results the same click", async () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    manager.registerDiscoverProvider(
      makeProvider("p", [mediaResult({ url: "https://youtu.be/abc123" })])
    );
    await collectAll(manager.discover(context));

    const [cached] = manager.cachedResults(context);
    (cached!.results[0] as { onClick: () => void }).onClick();

    expect(manager.inlineVideo.value?.url).toBe("https://youtu.be/abc123");
  });
});

describe("retainSharedContentTypes", () => {
  const ids = (manager: ReturnType<typeof createDiscoverManager>) =>
    manager.contentTypes.value.map((type) => type.id);

  it("adds the shared sections, people and the like hidden by default", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });

    manager.retainSharedContentTypes();

    expect(manager.contentTypes.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "person", hiddenByDefault: true }),
        expect.objectContaining({ id: "place", hiddenByDefault: true }),
        expect.objectContaining({ id: "event", hiddenByDefault: true }),
        expect.objectContaining({ id: "video" }),
        expect.objectContaining({ id: "website" }),
      ])
    );
    expect(
      manager.contentTypes.value.find((type) => type.id === "video")
        ?.hiddenByDefault
    ).toBeFalsy();
  });

  it("keeps them until the last holder lets go", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const releaseFirst = manager.retainSharedContentTypes();
    const releaseSecond = manager.retainSharedContentTypes();

    releaseFirst();
    releaseFirst();
    expect(ids(manager)).toContain("person");

    releaseSecond();
    expect(ids(manager)).toEqual([]);
  });

  it("registers them again for a new holder after all were released", () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    manager.retainSharedContentTypes()();

    manager.retainSharedContentTypes();

    expect(ids(manager)).toContain("person");
  });
});

describe("search", () => {
  const searchContext = (
    query: string,
    signal = new AbortController().signal
  ): DiscoverSearchContext => ({
    query,
    translationId: "AAB",
    language: "eng",
    signal,
  });

  const verse: DiscoverSearchResult = {
    type: "verse",
    translationId: "AAB",
    reference: { book: "JHN", chapter: 3, verse: 16 },
    label: "John 3:16",
    text: "For God so loved the world",
  };

  async function collectSearch(
    iterable: AsyncIterable<DiscoverProviderSearchResults>
  ): Promise<DiscoverProviderSearchResults[]> {
    const answers: DiscoverProviderSearchResults[] = [];
    for await (const answer of iterable) {
      answers.push(answer);
    }
    return answers;
  }

  it("asks only the providers that can search, passing what was typed", async () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const search = vi.fn(() => [verse]);
    manager.registerDiscoverProvider({
      ...makeProvider("searcher", []),
      search,
    });
    manager.registerDiscoverProvider(makeProvider("chapter-only", []));

    const answers = await collectSearch(manager.search(searchContext("love")));

    expect(answers).toEqual([{ providerId: "searcher", results: [verse] }]);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ query: "love", translationId: "AAB" })
    );
  });

  it("yields the fastest provider's answer first", async () => {
    vi.useFakeTimers();
    try {
      const manager = createDiscoverManager({ modals: createModalManager() });
      manager.registerDiscoverProvider({
        ...makeProvider("slow", []),
        search: () =>
          new Promise((resolve) => setTimeout(() => resolve([]), 50)),
      });
      manager.registerDiscoverProvider({
        ...makeProvider("fast", []),
        search: () => [verse],
      });

      const collected = collectSearch(manager.search(searchContext("love")));
      await vi.advanceTimersByTimeAsync(50);

      expect((await collected).map((answer) => answer.providerId)).toEqual([
        "fast",
        "slow",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a failed provider without dropping the others", async () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    const failure = new Error("index offline");
    vi.spyOn(console, "error").mockImplementation(() => {});
    manager.registerDiscoverProvider({
      ...makeProvider("broken", []),
      search: () => Promise.reject(failure),
    });
    manager.registerDiscoverProvider({
      ...makeProvider("working", []),
      search: () => [verse],
    });

    const answers = await collectSearch(manager.search(searchContext("love")));

    expect(answers).toContainEqual({
      providerId: "broken",
      results: [],
      error: failure,
    });
    expect(answers).toContainEqual({ providerId: "working", results: [verse] });
  });

  it("ends once the search is cancelled, even if a provider never answers", async () => {
    const manager = createDiscoverManager({ modals: createModalManager() });
    manager.registerDiscoverProvider({
      ...makeProvider("silent", []),
      search: () => new Promise<DiscoverSearchResult[]>(() => {}),
    });
    const controller = new AbortController();

    const collected = collectSearch(
      manager.search(searchContext("love", controller.signal))
    );
    controller.abort();

    expect(await collected).toEqual([]);
  });

  it("gives a search result with media the click that opens it", async () => {
    const modals = createModalManager();
    const manager = createDiscoverManager({ modals });
    manager.registerDiscoverProvider({
      ...makeProvider("videos", []),
      search: () => [
        {
          type: "content",
          title: "Overview: John",
          description: "",
          reference: { book: "JHN", chapter: 1 },
          media: { url: "https://www.youtube.com/watch?v=abc123" },
        },
      ],
    });

    const [answer] = await collectSearch(manager.search(searchContext("john")));
    const result = answer!.results[0]!;
    if (result.type !== "content") throw new Error("expected content");
    result.onClick?.();

    expect(manager.inlineVideo.value?.url).toBe(
      "https://www.youtube.com/watch?v=abc123"
    );
  });
});
