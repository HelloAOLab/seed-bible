import { render } from "preact";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { ContentTypeSection } from "@packages/seed-bible/seed-bible/components/Discover/DiscoveredResultsSections";
import type { ReaderTab } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import {
  toDiscoverResults,
  type TheographicBookChapter,
  type TheographicClient,
} from "@packages/theographic-extension/ext_theographic/provider";
import { waitFor } from "../seed-bible/testUtils/createTestSeedBibleState";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../seed-bible/testUtils/mockI18n");
  return mockI18nManager();
});

const person = (id: string, name: string, verses: number[]) => ({
  id,
  name,
  gender: "Male",
  apiLink: `/people/${id}.json`,
  verses,
});

const EXODUS_4 = {
  dataset: { id: "theographic", name: "Theographic", licenseUrl: "" },
  chapter: {
    number: 4,
    people: [person("aaron", "Aaron", [14]), person("moses", "Moses", [1])],
    places: [],
    events: [],
  },
} as unknown as TheographicBookChapter;

describe("Theographic cards listed in Discover", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("doesn't show an open card's details under the next person when a verse selection narrows the list", async () => {
    const client = {
      getEntity: () =>
        Promise.resolve({
          person: { id: "aaron", name: "Aaron", birthYear: -1396 },
        }),
    } as unknown as TheographicClient;
    const results = toDiscoverResults(
      EXODUS_4,
      { translationId: "BSB", book: "EXO", chapter: 4, language: "eng" },
      { client, onReferenceClick: () => undefined }
    );
    const selectedVerses = signal<{ verse: { number: number } }[]>([]);
    const tab = {
      readingState: {
        discoveredContent: signal([{ providerId: "theographic", results }]),
        selectedVerses,
      },
    } as unknown as ReaderTab;
    const cards = () =>
      Array.from(container.querySelectorAll(".sb-theographic-card"));

    act(() => {
      render(
        <ContentTypeSection
          tab={tab}
          definition={{ id: "person", title: "People" }}
        />,
        container
      );
    });
    act(() => {
      cards()[0]!.querySelector<HTMLButtonElement>("[aria-expanded]")!.click();
    });
    await waitFor(() => container.textContent!.includes("1396 BC"));

    act(() => {
      selectedVerses.value = [{ verse: { number: 1 } }];
    });

    expect(cards()).toHaveLength(1);
    expect(cards()[0]!.textContent).toContain("Moses");
    expect(cards()[0]!.textContent).not.toContain("1396 BC");
    expect(
      cards()[0]!
        .querySelector("[aria-expanded]")!
        .getAttribute("aria-expanded")
    ).toBe("false");
  });
});
