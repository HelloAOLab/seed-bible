import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { UserImagesGrid } from "@packages/seed-bible/seed-bible/components/YourContentPane/UserImages";
import {
  createModalManager,
  type ModalManager,
} from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { GalleryPhoto } from "@packages/seed-bible/seed-bible/managers/UserGalleryManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function photo(id: string, createdAtMs = 1_762_041_600_000): GalleryPhoto {
  return { id, url: `https://example.com/${id}.jpg`, createdAtMs };
}

interface CoverUser {
  title: string | null;
  heroImageUrl: string | null;
}

interface StateOptions {
  photos?: GalleryPhoto[];
  playlists?: CoverUser[];
  readingPlans?: CoverUser[];
  /** Makes the gallery delete fail, so the dialog has to report it. */
  deleteError?: Error;
  /** Makes clearing playlist covers fail, which must stop the delete. */
  clearPlaylistsError?: Error;
  /** Reads a photo's file. */
  readPhoto?: (photo: GalleryPhoto) => Promise<Blob>;
}

function createState(options: StateOptions = {}) {
  const photos = signal<GalleryPhoto[]>(options.photos ?? []);
  const deletePhoto = vi.fn(async (target: GalleryPhoto) => {
    if (options.deleteError) {
      throw options.deleteError;
    }
    photos.value = photos.value.filter((p) => p.id !== target.id);
  });
  const clearPlaylistCovers = vi.fn(async (_url: string) => {
    if (options.clearPlaylistsError) {
      throw options.clearPlaylistsError;
    }
    return [];
  });
  const clearPlanCovers = vi.fn(async (_url: string) => {});
  const toast = vi.fn((_message: string) => {});
  const modals = createModalManager();
  const userId = signal<string | null>("user-1");

  const state = {
    gallery: {
      userId,
      photos,
      deletePhoto,
      readPhoto: options.readPhoto ?? vi.fn(),
    },
    playlists: {
      userPlaylists: signal(options.playlists ?? []),
      clearHeroImage: clearPlaylistCovers,
    },
    readingPlans: {
      userReadingPlans: signal(options.readingPlans ?? []),
      clearHeroImage: clearPlanCovers,
    },
    modals,
    app: { toast },
  } as unknown as SeedBibleState;

  return {
    state,
    photos,
    deletePhoto,
    clearPlaylistCovers,
    clearPlanCovers,
    toast,
    modals,
    userId,
  };
}

/** Stand-in for the modal host's `t`: the English default, like the mock i18n. */
const t = (key: string, options?: Record<string, unknown>) =>
  (options?.defaultValue as string | undefined) ?? key;

/** Lets the confirm handler's chain of awaits run to the end. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

/** Reads the gallery the way "Your content" does, so a delete re-renders. */
function Grid(props: { state: SeedBibleState }) {
  return (
    <UserImagesGrid
      state={props.state}
      photos={props.state.gallery.photos.value}
    />
  );
}

describe("UserImagesGrid", () => {
  let container: HTMLDivElement;
  let modalContainer: HTMLDivElement;
  /** The state `renderPane` last rendered, whose modals a click opens. */
  let renderedState: SeedBibleState | null;

  beforeEach(() => {
    container = document.createElement("div");
    modalContainer = document.createElement("div");
    document.body.append(container, modalContainer);
  });

  afterEach(() => {
    render(null, container);
    render(null, modalContainer);
    container.remove();
    modalContainer.remove();
  });

  function renderPane(state: SeedBibleState) {
    renderedState = state;
    act(() => {
      render(<Grid state={state} />, container);
    });
  }

  /** Renders the topmost open modal's body and footer as the modal host would. */
  function renderTopModal(modals: ModalManager) {
    const modal = modals.modals.value.at(-1);
    expect(modal).toBeDefined();
    act(() => {
      render(
        <>
          {modal!.content({ t })}
          {modal!.footer?.({ t })}
        </>,
        modalContainer
      );
    });
  }

  /** Opens a tile's preview and presses its Delete, the way to delete one. */
  function clickDelete(index = 0) {
    const tiles =
      container.querySelectorAll<HTMLButtonElement>(".sb-images-tile");
    act(() => {
      tiles[index]!.click();
    });
    renderTopModal(renderedState!.modals);
    act(() => {
      modalContainer
        .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
        .click();
    });
  }

  /** Presses the bin in the corner of a tile. */
  function pressBin(index = 0) {
    act(() => {
      const bins = container.querySelectorAll<HTMLButtonElement>(
        '[aria-label^="Delete image"]'
      );
      bins[index]!.click();
    });
  }

  async function confirmDelete() {
    await act(async () => {
      modalContainer
        .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
        .click();
      await settle();
    });
  }

  it("shows one tile per uploaded image, in gallery order", () => {
    const { state } = createState({ photos: [photo("a"), photo("b")] });
    renderPane(state);

    const images = Array.from(
      container.querySelectorAll<HTMLImageElement>(".sb-images-tile img")
    );
    expect(images.map((img) => img.src)).toEqual([
      "https://example.com/a.jpg",
      "https://example.com/b.jpg",
    ]);
  });

  describe("a private image", () => {
    const secret: GalleryPhoto = {
      ...photo("secret"),
      visibility: "private",
      thumbnail: "data:image/jpeg;base64,AAAA",
    };

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => "blob:secret");
      URL.revokeObjectURL = vi.fn();
    });

    it("is marked as private, and its link is never put on the page", async () => {
      const readPhoto = vi.fn(async () => new Blob(["family"]));
      const { state, modals } = createState({
        photos: [secret, photo("cover")],
        readPhoto,
      });
      renderPane(state);

      const tiles = [...container.querySelectorAll(".sb-images-item")];
      expect(tiles[0]!.textContent).toContain("Private");
      expect(tiles[0]!.querySelector("img")!.src).toBe(secret.thumbnail);
      expect(tiles[1]!.textContent).toContain("Public");

      act(() => tiles[0]!.querySelector("button")!.click());
      renderTopModal(modals);
      await act(settle);

      expect(modalContainer.querySelector("img")!.src).toBe("blob:secret");
      expect(modalContainer.textContent).toContain("Only you");
      expect(document.body.innerHTML).not.toContain(secret.url);

      act(() => render(null, modalContainer));
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:secret");
    });

    it("says so when it can't be loaded", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { state, modals } = createState({
        photos: [secret],
        readPhoto: () => Promise.reject(new Error("offline")),
      });
      renderPane(state);
      act(() => container.querySelector("button")!.click());
      renderTopModal(modals);
      await act(settle);

      expect(modalContainer.textContent).toContain("Couldn't load this image");
      vi.restoreAllMocks();
    });

    it("is taken off the screen when the person signs out", async () => {
      const { state, modals, userId } = createState({
        photos: [secret],
        readPhoto: async () => new Blob(["family"]),
      });
      renderPane(state);
      act(() => container.querySelector("button")!.click());
      renderTopModal(modals);
      await act(settle);
      act(() => {
        userId.value = null;
      });
      expect(modals.modals.value).toEqual([]);

      userId.value = "user-1";
      act(() => render(null, modalContainer));
      pressBin();
      renderTopModal(modals);
      act(() => {
        userId.value = "user-2";
      });
      expect(modals.modals.value).toEqual([]);
    });

    it("is kept out of session recordings", async () => {
      const { state, modals } = createState({
        photos: [secret],
        readPhoto: async () => new Blob(["family"]),
      });
      renderPane(state);
      act(() => container.querySelector("button")!.click());
      renderTopModal(modals);
      await act(settle);

      const images = [...document.querySelectorAll("img")];
      expect(images).toHaveLength(2);
      for (const image of images) {
        expect(image.classList).toContain("ph-no-capture");
      }
    });

    it("lets go of a file that arrives after the preview was closed", async () => {
      let answer = (_: Blob) => {};
      const { state, modals } = createState({
        photos: [secret],
        readPhoto: () => new Promise((resolve) => (answer = resolve)),
      });
      renderPane(state);
      act(() => container.querySelector("button")!.click());
      renderTopModal(modals);
      act(() => render(null, modalContainer));
      answer(new Blob(["family"]));
      await act(settle);

      expect(URL.createObjectURL).not.toHaveBeenCalled();
    });

    it("never opens its link in a tab when it can't be downloaded", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const openTab = vi.spyOn(window, "open").mockImplementation(() => null);
      const { state, modals, toast } = createState({
        photos: [secret],
        readPhoto: () => Promise.reject(new Error("offline")),
      });
      renderPane(state);
      act(() => container.querySelector("button")!.click());
      renderTopModal(modals);
      await act(async () => {
        modalContainer
          .querySelector<HTMLButtonElement>(".sb-images-preview-download")!
          .click();
        await settle();
      });

      expect(openTab).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith("Couldn't download the image.");
      vi.restoreAllMocks();
    });

    describe("without a small copy", () => {
      const bare = (count: number) =>
        Array.from({ length: count }, (_, i) => ({
          ...photo(`bare-${i}`),
          visibility: "private" as const,
        }));

      it("is read a few at a time", async () => {
        const answers: ((file: Blob) => void)[] = [];
        const readPhoto = vi.fn(
          () => new Promise<Blob>((resolve) => answers.push(resolve))
        );
        renderPane(createState({ photos: bare(10), readPhoto }).state);
        await act(settle);
        expect(readPhoto).toHaveBeenCalledTimes(3);

        answers[0]!(new Blob(["x"]));
        await act(settle);
        expect(readPhoto).toHaveBeenCalledTimes(4);

        // So the ones still waiting don't hold up the next test.
        act(() => render(null, container));
        answers.forEach((answer) => answer(new Blob(["x"])));
        await act(settle);
        expect(readPhoto).toHaveBeenCalledTimes(4);
      });

      it("isn't read until its tile is near the screen", async () => {
        const seen: (() => void)[] = [];
        vi.stubGlobal(
          "IntersectionObserver",
          class {
            constructor(notify: (entries: unknown[]) => void) {
              seen.push(() => notify([{ isIntersecting: true }]));
            }
            observe() {}
            disconnect() {}
          }
        );
        const readPhoto = vi.fn(async () => new Blob(["x"]));
        renderPane(createState({ photos: bare(2), readPhoto }).state);
        await act(settle);
        expect(readPhoto).not.toHaveBeenCalled();

        seen[1]!();
        await act(settle);
        expect(readPhoto.mock.calls).toEqual([
          [expect.objectContaining({ id: "bare-1" })],
        ]);
        vi.unstubAllGlobals();
      });
    });

    it("is deleted without touching covers, which are copies", async () => {
      const { state, modals, deletePhoto, clearPlaylistCovers } = createState({
        photos: [secret],
        readPhoto: async () => new Blob(["family"]),
      });
      renderPane(state);
      clickDelete();
      renderTopModal(modals);
      expect(modalContainer.textContent).toContain("they'll stay");

      await confirmDelete();

      expect(deletePhoto).toHaveBeenCalledWith(secret);
      expect(clearPlaylistCovers).not.toHaveBeenCalled();
    });
  });

  it("has a bin on each tile, which asks before deleting that image", async () => {
    const { state, modals, deletePhoto } = createState({
      photos: [photo("a"), photo("b")],
    });
    renderPane(state);
    pressBin(1);
    expect(modals.modals.value.map((modal) => modal.id)).toEqual([
      "delete-image-confirm-b",
    ]);
    expect(deletePhoto).not.toHaveBeenCalled();
    renderTopModal(modals);

    await confirmDelete();

    expect(deletePhoto).toHaveBeenCalledWith(photo("b"));
    expect(container.querySelectorAll(".sb-images-tile")).toHaveLength(1);
  });

  it("asks for confirmation first and names the covers that use the image", () => {
    const a = photo("a");
    const { state, deletePhoto, modals } = createState({
      photos: [a],
      playlists: [
        { title: "Morning", heroImageUrl: a.url },
        { title: "Other", heroImageUrl: "https://example.com/other.jpg" },
      ],
      readingPlans: [{ title: null, heroImageUrl: a.url }],
    });
    renderPane(state);

    clickDelete();

    expect(deletePhoto).not.toHaveBeenCalled();
    expect(modals.modals.value).toHaveLength(1);
    expect(modals.modals.value[0]!.mobileSheet).toBe(true);
    renderTopModal(modals);
    const text = modalContainer.textContent ?? "";
    expect(text).toContain("it will be removed from there too");
    expect(text).toContain("Morning");
    expect(text).toContain("Untitled plan");
    expect(text).not.toContain("Other");
  });

  it("clears the covers before deleting the image once confirmed", async () => {
    const a = photo("a");
    const { state, deletePhoto, clearPlaylistCovers, clearPlanCovers, toast } =
      createState({ photos: [a] });
    const { modals } = state;
    renderPane(state);
    clickDelete();
    renderTopModal(modals);

    await confirmDelete();

    expect(clearPlaylistCovers).toHaveBeenCalledWith(a.url);
    expect(clearPlanCovers).toHaveBeenCalledWith(a.url);
    expect(deletePhoto).toHaveBeenCalledWith(a);
    expect(clearPlaylistCovers.mock.invocationCallOrder[0]).toBeLessThan(
      deletePhoto.mock.invocationCallOrder[0]!
    );
    expect(modals.modals.value).toEqual([]);
    expect(toast).not.toHaveBeenCalled();
    expect(container.querySelectorAll(".sb-images-tile")).toHaveLength(0);
  });

  it("keeps the image and reports it when the delete fails", async () => {
    const a = photo("a");
    const { state, toast, modals } = createState({
      photos: [a],
      deleteError: new Error("offline"),
    });
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    renderPane(state);
    clickDelete();
    renderTopModal(modals);

    await confirmDelete();

    expect(toast).toHaveBeenCalledWith("Couldn't delete the image.");
    expect(modals.modals.value).toHaveLength(1);
    expect(container.querySelectorAll(".sb-images-tile")).toHaveLength(1);
    errorSpy.mockRestore();
  });

  it("does not delete the image when one of its covers cannot be cleared", async () => {
    const a = photo("a");
    const { state, deletePhoto, toast, modals } = createState({
      photos: [a],
      clearPlaylistsError: new Error("offline"),
    });
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    renderPane(state);
    clickDelete();
    renderTopModal(modals);

    await confirmDelete();

    expect(deletePhoto).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Couldn't delete the image.");
    expect(container.querySelectorAll(".sb-images-tile")).toHaveLength(1);
    errorSpy.mockRestore();
  });

  it("cancelling closes the confirmation without deleting", () => {
    const a = photo("a");
    const { state, deletePhoto, modals } = createState({ photos: [a] });
    renderPane(state);
    clickDelete();
    renderTopModal(modals);

    act(() => {
      modalContainer
        .querySelector<HTMLButtonElement>(".sb-session-settings-cancel")!
        .click();
    });

    expect(modals.modals.value).toEqual([]);
    expect(deletePhoto).not.toHaveBeenCalled();
  });

  it("opens a full-size preview from a tile, with a way in to delete", () => {
    const a = photo("a");
    const { state, modals } = createState({ photos: [a] });
    renderPane(state);

    act(() => {
      container.querySelector<HTMLButtonElement>(".sb-images-tile")!.click();
    });

    expect(modals.modals.value).toHaveLength(1);
    expect(modals.modals.value[0]!.mobileSheet).toBe(true);
    renderTopModal(modals);
    expect(
      modalContainer.querySelector<HTMLImageElement>(".sb-images-preview-img")
        ?.src
    ).toBe(a.url);

    act(() => {
      modalContainer
        .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
        .click();
    });

    // The preview gives way to the confirmation rather than stacking on it.
    expect(modals.modals.value.map((modal) => modal.id)).toEqual([
      `delete-image-confirm-${a.id}`,
    ]);
  });

  describe("the preview's details", () => {
    /** Opens a photo's preview and returns its details as label → value. */
    function openDetails(options: StateOptions) {
      const { state, modals } = createState(options);
      renderPane(state);
      act(() => {
        container.querySelector<HTMLButtonElement>(".sb-images-tile")!.click();
      });
      renderTopModal(modals);
      return () =>
        Object.fromEntries(
          Array.from(
            modalContainer.querySelectorAll(".sb-images-preview-details > div")
          ).map((row) => [
            row.querySelector("dt")!.textContent,
            row.querySelector("dd")!.textContent,
          ])
        );
    }

    it("shows when it was uploaded in full, its type, and the covers using it", () => {
      const a = photo("a");
      const details = openDetails({
        photos: [a],
        playlists: [
          { title: "Morning", heroImageUrl: a.url },
          { title: null, heroImageUrl: a.url },
        ],
        readingPlans: [{ title: "Psalms", heroImageUrl: a.url }],
      });

      expect(details()).toEqual({
        Uploaded: new Date(a.createdAtMs).toLocaleString("en", {
          dateStyle: "full",
          timeStyle: "short",
        }),
        Type: "JPEG",
        "Who can see it": "Anyone with the link",
        "Cover of": "Morning, Untitled playlist, Psalms",
      });
    });

    it("says so when no cover uses it", () => {
      const details = openDetails({ photos: [photo("a")] });

      expect(details()["Cover of"]).toBe("Not used as a cover");
    });

    it("adds its dimensions once the image has loaded", () => {
      const details = openDetails({ photos: [photo("a")] });
      expect(details().Dimensions).toBeUndefined();

      const img = modalContainer.querySelector<HTMLImageElement>(
        ".sb-images-preview-img"
      )!;
      Object.defineProperties(img, {
        naturalWidth: { value: 1024 },
        naturalHeight: { value: 768 },
      });
      act(() => {
        img.dispatchEvent(new Event("load"));
      });

      expect(details().Dimensions).toBe("1024 × 768 px");
    });
  });

  describe("downloading from the preview", () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;

    beforeEach(() => {
      // jsdom has no object URLs; `download` only needs one to hand the link.
      URL.createObjectURL = vi.fn(() => "blob:test");
      URL.revokeObjectURL = vi.fn();
    });

    afterEach(() => {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      vi.restoreAllMocks();
    });

    async function openPreviewAndDownload(
      a: GalleryPhoto,
      options: Pick<StateOptions, "readPhoto"> = {}
    ) {
      const created = createState({ photos: [a], ...options });
      const { state, modals } = created;
      renderPane(state);
      act(() => {
        container.querySelector<HTMLButtonElement>(".sb-images-tile")!.click();
      });
      renderTopModal(modals);
      await act(async () => {
        modalContainer
          .querySelector<HTMLButtonElement>(".sb-images-preview-download")!
          .click();
        await settle();
      });
      return created;
    }

    const failToRead = () => Promise.reject(new TypeError("Failed to fetch"));

    /** Records the file name each download link is clicked with. */
    function captureSaves(): string[] {
      const savedAs: string[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        function (this: HTMLAnchorElement) {
          savedAs.push(this.download);
        }
      );
      return savedAs;
    }

    it("saves the image", async () => {
      const a = photo("a");
      const savedAs = captureSaves();
      const openTab = vi.spyOn(window, "open").mockImplementation(() => null);

      await openPreviewAndDownload(a, {
        readPhoto: async () => new Blob(["image"], { type: "image/jpeg" }),
      });

      expect(savedAs).toEqual(["a.jpg"]);
      expect(openTab).not.toHaveBeenCalled();
    });

    it("keeps a GIF or WebP's own file name", async () => {
      const savedAs = captureSaves();
      vi.spyOn(window, "open").mockImplementation(() => null);

      for (const [id, type] of [
        ["anim.gif", "image/gif"],
        ["still.webp", "image/webp"],
      ] as const) {
        await openPreviewAndDownload(
          { ...photo(id), url: `https://example.com/${id}` },
          { readPhoto: async () => new Blob(["image"], { type }) }
        );
      }

      expect(savedAs).toEqual(["anim.gif", "still.webp"]);
    });

    it("names a file without one after its image type", async () => {
      const savedAs = captureSaves();
      vi.spyOn(window, "open").mockImplementation(() => null);

      for (const type of ["image/gif", "image/webp", "image/svg+xml"]) {
        await openPreviewAndDownload(
          { ...photo("a"), url: "https://example.com/files/a" },
          { readPhoto: async () => new Blob(["image"], { type }) }
        );
      }

      expect(savedAs).toEqual([
        "seed-bible-image.gif",
        "seed-bible-image.webp",
        "seed-bible-image.svg",
      ]);
    });

    it("opens the image in a new tab when it can't be fetched", async () => {
      const a = photo("a");
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const tab = { opener: window as Window | null };
      const openTab = vi
        .spyOn(window, "open")
        .mockImplementation(() => tab as unknown as Window);

      const { toast } = await openPreviewAndDownload(a, {
        readPhoto: failToRead,
      });

      expect(openTab).toHaveBeenCalledWith(a.url, "_blank");
      expect(tab.opener).toBeNull();
      expect(toast).not.toHaveBeenCalled();
    });

    it("says so when the image can't be fetched and its tab is blocked", async () => {
      const a = photo("a");
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(window, "open").mockImplementation(() => null);

      const { toast } = await openPreviewAndDownload(a, {
        readPhoto: failToRead,
      });

      expect(toast).toHaveBeenCalledWith("Couldn't download the image.");
    });
  });
});
