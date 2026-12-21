import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { VerifiedExtensionsSection } from "@packages/seed-bible/seed-bible/components/AdminPage/VerifiedExtensionsSection";
import { registryReleaseId } from "@packages/seed-bible/seed-bible/managers/extensionRegistrySchema";
import {
  createExtensionReviewsManager,
  extensionReviewAddress,
} from "@packages/seed-bible/seed-bible/managers/ExtensionReviewsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const RECORD = "seed-bible-reviews";
const VERSE_ART = "https://ext.example.com/verse-art/#ext.verse-art";
const MAPS = "ext.maps";

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** The reviews record in memory, keyed by address. */
function fakeRecord(options: { admin?: boolean; listFails?: boolean } = {}) {
  const entries = new Map<string, unknown>([
    [
      VERSE_ART,
      {
        verified: true,
        verifiedAtMs: Date.UTC(2026, 2, 4, 12),
        publicNotes: "Published by the Verse Art team.",
      },
    ],
    [MAPS, { verified: true }],
    ["ext.dropped", { verified: false }],
  ]);
  const os = {
    getData: vi.fn(async (_record: string, address: string) =>
      entries.has(address)
        ? { success: true, data: entries.get(address) }
        : { success: false, errorCode: "data_not_found" }
    ),
    recordData: vi.fn(
      async (_record: string, address: string, data: unknown) => {
        entries.set(address, data);
        return { success: true };
      }
    ),
    eraseData: vi.fn(async () => ({ success: true })),
    isRecordAdmin: vi.fn(async () => options.admin ?? true),
    listAllDataByMarker: vi.fn(async () => {
      if (options.listFails) {
        throw new Error("Error listing data: server_error");
      }
      return {
        success: true,
        items: [...entries]
          .filter(([address]) => !address.startsWith("internal/"))
          .map(([address, data]) => ({ address, data })),
      };
    }),
  };
  return { os, entries };
}

describe("VerifiedExtensionsSection", () => {
  let container: HTMLDivElement;
  let openModal: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.unstubAllGlobals();
  });

  async function renderSection(
    options: Parameters<typeof fakeRecord>[0] & {
      recordName?: string | null;
      addresses?: string[];
      registry?: { listings: unknown[]; getData: ReturnType<typeof vi.fn> };
    } = {}
  ) {
    const { os, entries } = fakeRecord(options);
    for (const address of options.addresses ?? [])
      entries.set(address, { verified: true });
    const reviews = createExtensionReviewsManager(
      os as unknown as Parameters<typeof createExtensionReviewsManager>[0],
      { userId: signal<string | null>("ann") },
      options.recordName === undefined ? RECORD : options.recordName
    );
    openModal = vi.fn();
    if (options.registry) vi.stubGlobal("fetch", options.registry.getData);
    const state = {
      extensionReviews: reviews,
      extensions: {
        registry: options.registry && {
          baseUrl: "https://assets.example.org/",
          listings: signal(options.registry.listings),
        },
      },

      modals: { openModal, closeModal: vi.fn() },
    } as unknown as SeedBibleState;
    act(() => {
      render(<VerifiedExtensionsSection state={state} />, container);
    });
    await settle();
    return { os, entries };
  }

  const items = () =>
    Array.from(container.querySelectorAll(".sb-admin-verified-item"));
  const item = (id: string) =>
    items().find((row) => row.textContent?.includes(id))!;
  const buttonIn = (row: Element, label: string) =>
    Array.from(row.querySelectorAll("button")).find((button) =>
      button.textContent?.trim().endsWith(label)
    )!;

  it("lists only the extensions marked verified, with their details", async () => {
    await renderSection();

    expect(items()).toHaveLength(2);
    expect(container.textContent).not.toContain("ext.dropped");
    expect(item(VERSE_ART).textContent).toContain("Verified on");
    expect(item(VERSE_ART).textContent).toContain(
      "Published by the Verse Art team."
    );
    expect(item(MAPS).textContent).toContain("Verified, no date given");
  });

  it("labels cached releases by title and digest but keeps the original review address for actions", async () => {
    const digest = "a".repeat(64);
    const key = extensionReviewAddress(VERSE_ART, digest);
    const listing = {
      id: VERSE_ART,
      kind: "hosted",
      releaseId: digest,
      version: "2.0",
      translations: { en: { title: "Verse Art" } },
    };
    const getData = vi.fn();
    const { entries } = await renderSection({
      addresses: [key],
      registry: { listings: [listing], getData },
    });
    const row = item(digest.slice(0, 12));
    expect(row.querySelector(".sb-admin-verified-name")?.textContent).toBe(
      "Verse Art"
    );
    expect(row.textContent).toContain("2.0");
    expect(row.textContent).not.toContain(key);
    expect(getData).not.toHaveBeenCalled();
    act(() => buttonIn(row, "Remove verification").click());
    await settle();
    expect(entries.get(key)).toMatchObject({ verified: false });
    expect(entries.get(VERSE_ART)).toMatchObject({ verified: true });
  });

  it("loads an unlisted snapshot once to resolve a digest-only review", async () => {
    const source = "https://example.org/" + "a".repeat(450) + "/";
    const id = source + "#verse-art";
    const snapshot = {
      schemaVersion: 1,
      id,
      publisherId: "publisher",
      extension: {
        url: source + "index.js",
        meta: {
          id,
          version: "1",
          integrity: "sha384-" + "A".repeat(64),
          translations: {
            en: { title: "Archived Verse Art", description: "Art" },
          },
        },
      },
    } as const;
    const releaseId = registryReleaseId(snapshot);
    const key = extensionReviewAddress(id, releaseId);
    expect(key).toBe("registry/" + releaseId);
    const getData = vi
      .fn()
      .mockResolvedValue(Response.json({ ...snapshot, releaseId }));
    const { entries } = await renderSection({
      addresses: [key],
      registry: { listings: [], getData },
    });
    const row = item(releaseId.slice(0, 12));
    expect(row.querySelector(".sb-admin-verified-name")?.textContent).toBe(
      "Archived Verse Art"
    );
    expect(row.textContent).not.toContain(key);
    act(() => buttonIn(row, "Remove verification").click());
    await settle();
    expect(entries.get(key)).toMatchObject({ verified: false });
    expect(getData).toHaveBeenCalledExactlyOnceWith(
      "https://assets.example.org/releases/" + releaseId + ".json",
      expect.objectContaining({ redirect: "error" })
    );
  });

  it("shows a declared ID and short digest when the snapshot is unavailable", async () => {
    const digest = "b".repeat(64);
    const key = extensionReviewAddress(VERSE_ART, digest);
    await renderSection({
      addresses: [key],
      registry: {
        listings: [],
        getData: vi.fn().mockRejectedValue(new Error("offline")),
      },
    });
    const row = item(digest.slice(0, 12));
    expect(row.querySelector(".sb-admin-verified-name")?.textContent).toBe(
      "ext.verse-art"
    );
    expect(row.textContent).not.toContain(key);
  });

  it("takes the mark away and offers to put it back", async () => {
    const { entries } = await renderSection();

    act(() => buttonIn(item(MAPS), "Remove verification").click());
    await settle();

    expect(entries.get(MAPS)).toMatchObject({ verified: false });
    expect(item(MAPS).textContent).toContain("Verification removed");
    expect(buttonIn(item(MAPS), "Mark as verified")).toBeDefined();
  });

  it("saves edited details and shows them in the list", async () => {
    const { entries } = await renderSection();

    act(() => buttonIn(item(VERSE_ART), "Edit").click());
    const { content } = openModal.mock.calls[0]![0] as {
      content: () => preact.JSX.Element;
    };
    const modal = document.createElement("div");
    act(() => render(content(), modal));
    await settle();
    const notes = modal.querySelector<HTMLTextAreaElement>(
      'textarea[name="publicNotes"]'
    )!;
    expect(notes.value).toBe("Published by the Verse Art team.");
    act(() => {
      notes.value = "Reviewed again after the 2.0 update.";
      notes.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      modal
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
    });
    await settle();

    expect(entries.get(VERSE_ART)).toMatchObject({
      verified: true,
      publicNotes: "Reviewed again after the 2.0 update.",
    });
    expect(item(VERSE_ART).textContent).toContain(
      "Reviewed again after the 2.0 update."
    );
  });

  it("shows the list without edit controls to someone who can't change it", async () => {
    await renderSection({ admin: false });

    expect(items()).toHaveLength(2);
    expect(
      container.querySelectorAll(".sb-admin-verified-item button")
    ).toHaveLength(0);
    expect(container.textContent).toContain(
      "Only admins of the extension reviews record can change these."
    );
  });

  it("offers to try again when the record can't be listed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { os } = await renderSection({ listFails: true });

    expect(container.textContent).toContain(
      "Couldn't load the verified extensions."
    );
    os.listAllDataByMarker.mockResolvedValue({ success: true, items: [] });
    const retry = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Try again"
    )!;
    act(() => retry.click());
    await settle();

    expect(container.textContent).toContain(
      "No extensions are marked verified yet."
    );
  });

  it("explains when the build has no reviews record", async () => {
    await renderSection({ recordName: null });

    expect(container.textContent).toContain(
      "This build has no extension reviews record"
    );
  });
});
