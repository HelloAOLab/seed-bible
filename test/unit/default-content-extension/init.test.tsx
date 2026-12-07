import { render } from "preact";
import { act } from "preact/test-utils";
import type { Mock } from "vitest";
import {
  createDiscoverManager,
  type DiscoverResult,
} from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  setupExtensionContext,
  unregisterExtension,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../seed-bible/testUtils/mockI18n");
  return mockI18nManager();
});

vi.mock(
  "@packages/default-content-extension/ext_DefaultContent/discoveredContent",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    findDiscoveredContentForChapter: vi.fn(() => [
      {
        item: {
          id: "curated-1",
          title: "Curated Title",
          author: "Curated Author",
          description: "Curated description",
          url: "https://youtu.be/abc123",
          imageUrl: "https://example.com/curated-thumb.jpg",
          references: [{ book: "GEN", chapter: 28 }],
        },
        reference: { book: "GEN", chapter: 28 },
      },
    ]),
    findBibleProjectContentForChapter: vi.fn(() => [
      {
        bookId: "GEN",
        chapter: 28,
        chapter_end: 28,
        section_title: "Bible Project Section",
        video: {
          id: 42,
          description: "Bible Project description",
          share_url: "https://bibleproject.com/share/42",
          images: { medium: "https://example.com/bp-thumb.jpg" },
          paths: { mp4: "https://example.com/bp-video.mp4" },
        },
      },
    ]),
  })
);

const { default: initDefaultContentExtension } =
  await import("@packages/default-content-extension/ext_DefaultContent/init");
const { findDiscoveredContentForChapter } =
  await import("@packages/default-content-extension/ext_DefaultContent/discoveredContent");

function createFakeContext(): SeedBibleState {
  const modals = createModalManager();
  return {
    discover: createDiscoverManager({ modals }),
    modals,
  } as unknown as SeedBibleState;
}

/** A curated item for `findDiscoveredContentForChapter` to return once. */
function curatedItemOnce(item: { url: string; playInline?: boolean }) {
  (findDiscoveredContentForChapter as Mock).mockReturnValueOnce([
    {
      item: {
        id: "curated-1",
        title: "Curated Title",
        author: "Curated Author",
        description: "Curated description",
        references: [{ book: "GEN", chapter: 28 }],
        ...item,
      },
      reference: { book: "GEN", chapter: 28 },
    },
  ]);
}

/**
 * Initializes the extension and clicks the first card `providerId` returns,
 * as Discover hands it to the panel.
 */
async function clickFirstCard(context: SeedBibleState, providerId: string) {
  setupExtensionContext(context);
  initDefaultContentExtension();
  let results: DiscoverResult[] = [];
  for await (const answer of context.discover.discover({
    book: "GEN",
    chapter: 28,
    translationId: "t1",
    language: "en",
  })) {
    if (answer.providerId === providerId) results = answer.results;
  }
  expect(results).toHaveLength(1);
  act(() => (results[0] as { onClick: () => void }).onClick());
}

describe("initDefaultContentExtension", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let container: HTMLDivElement;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    unregisterExtension("default-content-extension");
    errorSpy.mockRestore();
  });

  it("plays a curated video in the reader by default", async () => {
    curatedItemOnce({ url: "https://youtu.be/abc123" });
    const context = createFakeContext();

    await clickFirstCard(context, "default-content-extension");

    expect(context.discover.inlineVideo.value).toEqual({
      id: "discover-media:https://youtu.be/abc123",
      title: "Curated Title",
      author: "Curated Author",
      url: "https://youtu.be/abc123",
    });
    expect(context.modals.modals.value).toEqual([]);
  });

  it("opens a curated video in a pop-up when it's set not to play inline", async () => {
    curatedItemOnce({ url: "https://youtu.be/abc123", playInline: false });
    const context = createFakeContext();

    await clickFirstCard(context, "default-content-extension");

    expect(context.discover.inlineVideo.value).toBeNull();
    expect(context.modals.modals.value).toHaveLength(1);
    const modal = context.modals.modals.value[0]!;

    expect(modal.title).toBe("Curated Title");
    act(() => {
      render(<>{modal.content({ t: (key) => key })}</>, container);
    });
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe(
      "https://www.youtube.com/embed/abc123"
    );
  });

  it("opens a curated link that isn't a video in a pop-up, even when it's marked to play inline", async () => {
    curatedItemOnce({ url: "https://example.com/article", playInline: true });
    const context = createFakeContext();

    await clickFirstCard(context, "default-content-extension");

    expect(context.discover.inlineVideo.value).toBeNull();
    expect(context.modals.modals.value).toHaveLength(1);
  });

  it("plays a Bible Project video's mp4 in the reader", async () => {
    const context = createFakeContext();

    await clickFirstCard(context, "bible-project-discover-provider");

    expect(context.discover.inlineVideo.value).toEqual({
      id: "discover-media:https://example.com/bp-video.mp4",
      title: "Bible Project Section",
      author: "Bible Project",
      url: "https://example.com/bp-video.mp4",
    });
    expect(context.modals.modals.value).toEqual([]);
  });
});
