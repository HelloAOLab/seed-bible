import { render } from "preact";
import { act } from "preact/test-utils";
import {
  createVerseImageDesign,
  openVerseImageEditor,
  VerseImageEditor,
} from "@packages/seed-bible/seed-bible/components/VerseImageEditor/VerseImageEditor";
import type { VerseImagePassage } from "@packages/seed-bible/seed-bible/components/VerseImageEditor/verseImageLayout";
import { signal } from "@preact/signals";
import {
  MAX_RECENT_GALLERY_PHOTOS,
  type GalleryPhoto,
  type PhotoLibrary,
} from "@packages/seed-bible/seed-bible/managers/UserGalleryManager";
import { nativeFiles } from "@packages/seed-bible/seed-bible/app/nativeFiles";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../../testUtils/createTestSeedBibleState";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import { TestHost } from "../TestHost";

const passage: VerseImagePassage = {
  text: "The LORD is my shepherd; I shall not want.",
  reference: "Psalms 23:1 BSB",
  textDirection: "ltr",
  credit: null,
  fileName: "PSA-23-1",
};

/**
 * jsdom has no canvas and doesn't load images, so these stand in for the
 * browser: a canvas that remembers the words drawn on it, and images that load
 * or fail by their address.
 */
let drawn: { text: string; direction: string; color: string; y: number }[];
/** The color of every full-size fill, which the dimming layer is one of. */
let fills: string[];
/** How bright (0 to 255) the picture is at a height on the full-size image. */
let brightnessAt: (y: number) => number;
let brokenImages: (url: string) => boolean;
let heldImages: Map<string, () => void> | null;

function createFakeContext(canvas: HTMLCanvasElement) {
  return {
    canvas,
    font: "",
    direction: "ltr",
    fillStyle: "",
    measureText(text: string) {
      const size = Number(/(\d+)px/.exec(this.font)?.[1] ?? 10);
      return { width: text.length * size * 0.5 };
    },
    fillText(text: string, _x: number, y: number) {
      drawn.push({ text, direction: this.direction, color: this.fillStyle, y });
    },
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    fillRect() {
      fills.push(this.fillStyle);
    },
    drawImage: () => undefined,
    getImageData(_x: number, _y: number, width: number, height: number) {
      // Read from a copy shrunk to a tenth.
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        data.fill(brightnessAt(y * 10), y * width * 4, (y + 1) * width * 4);
      }
      return { data };
    },
  };
}

async function waitForCondition(condition: () => boolean, timeout = 3000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error("Timed out waiting.");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

describe("VerseImageEditor", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let downloads: string[];
  let toBlob: ReturnType<typeof vi.fn>;
  /** The text color on the image that was last exported. */
  let exportedColor: () => string | undefined;

  beforeEach(async () => {
    drawn = [];
    fills = [];
    brightnessAt = () => 0;
    downloads = [];
    brokenImages = () => false;
    heldImages = null;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      function (this: HTMLCanvasElement) {
        return createFakeContext(this) as never;
      }
    );
    // A file is only as good as what was drawn when it was made, so each one's
    // size says which drawing that was.
    const colorsMade: (string | undefined)[] = [];
    const exported: Blob[] = [];
    exportedColor = () => colorsMade[exported.at(-1)!.size - 1];
    toBlob = vi.fn((callback: BlobCallback, type?: string) => {
      colorsMade.push(drawn.at(-1)?.color);
      callback(new Blob(["x".repeat(colorsMade.length)], { type }));
    });
    HTMLCanvasElement.prototype.toBlob = toBlob as never;
    vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(
      function (this: HTMLImageElement, url: string) {
        const settle = () =>
          this.dispatchEvent(new Event(brokenImages(url) ? "error" : "load"));
        if (heldImages) heldImages.set(url, settle);
        else setTimeout(settle, 0);
      }
    );
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(
      1080
    );
    vi.spyOn(
      HTMLImageElement.prototype,
      "naturalHeight",
      "get"
    ).mockReturnValue(1920);
    URL.createObjectURL = vi.fn((file: Blob) => {
      exported.push(file);
      return `blob:${(file as File).name}`;
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloads.push(this.download);
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState();
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    nativeFiles.value = null;
    for (const key of ["share", "canShare", "clipboard"]) {
      Reflect.deleteProperty(window.navigator, key);
    }
    Reflect.deleteProperty(window, "ClipboardItem");
    vi.restoreAllMocks();
  });

  function setNavigator(values: Record<string, unknown>) {
    for (const [key, value] of Object.entries(values)) {
      Object.defineProperty(window.navigator, key, {
        configurable: true,
        value,
      });
    }
  }

  async function open(
    overrides: Partial<VerseImagePassage> = {},
    library?: PhotoLibrary,
    onDeletePhoto?: (photo: GalleryPhoto) => void
  ) {
    const design = createVerseImageDesign();
    await act(async () => {
      render(
        <TestHost state={state}>
          <VerseImageEditor
            passage={{ ...passage, ...overrides }}
            design={design}
            app={state.app}
            library={library}
            onDeletePhoto={onDeletePhoto}
          />
        </TestHost>,
        container
      );
    });
  }

  async function openReady(
    overrides?: Partial<VerseImagePassage>,
    library?: PhotoLibrary,
    onDeletePhoto?: (photo: GalleryPhoto) => void
  ) {
    await open(overrides, library, onDeletePhoto);
    await waitForCondition(() => picked() === "Rocky shore");
    await waitForCondition(() => !button("Download")!.disabled);
  }

  function button(label: string): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll("button")).find(
      (candidate) =>
        candidate.getAttribute("aria-label") === label ||
        candidate.querySelector(".sb-button-label")?.textContent === label ||
        (candidate.getAttribute("role") === "tab" &&
          candidate.textContent === label)
    );
  }

  async function press(label: string) {
    const target = button(label);
    expect(target).toBeDefined();
    await act(async () => target!.click());
  }

  const picked = () =>
    container
      .querySelector('button[aria-pressed="true"]')
      ?.getAttribute("aria-label");
  const toast = () => state.app.currentToast.value?.message;
  const canvas = () => container.querySelector("canvas")!;

  async function upload(file: File) {
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [file],
    });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("puts the verse, its reference and the site name on the image", async () => {
    await openReady();

    const words = drawn.map((line) => line.text).join(" ");
    expect(words).toContain("The LORD is my shepherd;");
    expect(words).toContain("Psalms 23:1 BSB");
    expect(words).toContain(window.location.host);
  });

  it("keeps the design when the window is narrowed to phone width", async () => {
    const isMobile = signal(false);
    await act(async () => {
      render(
        <TestHost state={state}>
          <ModalHost manager={state.modals} isMobile={isMobile} />
        </TestHost>,
        container
      );
    });
    await act(async () =>
      openVerseImageEditor({ modals: state.modals, app: state.app, passage })
    );
    const inWindow = (label: string) =>
      [...document.body.querySelectorAll("button")].find(
        (item) =>
          item.getAttribute("aria-label") === label ||
          (item.getAttribute("role") === "tab" && item.textContent === label)
      )!;
    const isPicked = (label: string) =>
      inWindow(label).getAttribute("aria-pressed") === "true";
    await waitForCondition(() => isPicked("Rocky shore"));
    await act(async () => inWindow("Story").click());
    await act(async () => inWindow("White").click());
    // Still loading when the window changes.
    heldImages = new Map();
    await act(async () => inWindow("Starry sky").click());

    await act(async () => {
      isMobile.value = true;
    });

    expect(document.body.querySelector(".sb-bottom-sheet")).not.toBeNull();
    const preview = () => document.body.querySelector("canvas")!;
    expect(preview().height).toBe(1920);
    const [[, finishLoading]] = [...heldImages].filter(
      ([url]) => !url.startsWith("blob:") && /starry/.test(url)
    ) as [[string, () => void]];
    await act(async () => finishLoading());
    await waitForCondition(
      () => !document.body.querySelector(".sb-verse-image-spinner")
    );
    expect(isPicked("Starry sky")).toBe(true);
    expect(isPicked("Rocky shore")).toBe(false);
  });

  it("credits the translation when it has to be", async () => {
    await openReady({ credit: "Bible Society in Lebanon" });

    expect(drawn.map((line) => line.text)).toContain(
      "Bible Society in Lebanon"
    );
  });

  it("draws a right-to-left translation right to left", async () => {
    await openReady({ text: "الرب راعي", textDirection: "rtl" });

    expect(drawn.find((line) => line.text === "الرب راعي")?.direction).toBe(
      "rtl"
    );
  });

  it.each([
    ["Square", 1080],
    ["Portrait", 1350],
    ["Story", 1920],
  ])(
    "makes the %s shape 1080 pixels wide and %i tall",
    async (name, height) => {
      await openReady();
      await press(name);

      expect(canvas().width).toBe(1080);
      expect(canvas().height).toBe(height);
    }
  );

  it("switches to dark text on a light color", async () => {
    await openReady();
    drawn = [];
    await press("White");

    expect(picked()).toBe("White");
    expect(drawn.length).toBeGreaterThan(0);
    expect(new Set(drawn.map((line) => line.color))).toEqual(
      new Set(["#1c1c1c"])
    );
  });

  it("keeps a text color picked while a photo was still loading", async () => {
    heldImages = new Map();
    await open();
    await press("Dark");
    expect(button("Download")!.disabled).toBe(true);
    drawn = [];
    await act(async () => {
      // The gallery's thumbnails are held as well.
      for (const settle of heldImages!.values()) settle();
    });
    await waitForCondition(() => !button("Download")!.disabled);

    expect(picked()).toBe("Rocky shore");
    expect(button("Dark")!.getAttribute("aria-selected")).toBe("true");
    expect(new Set(drawn.map((line) => line.color))).toEqual(
      new Set(["#1c1c1c"])
    );
  });

  it("goes back to light text on a photo after a light color", async () => {
    await openReady();
    await press("White");
    await press("Open Bible");
    await waitForCondition(() => !button("Download")!.disabled);

    expect(picked()).toBe("Open Bible");
    expect(button("Light")!.getAttribute("aria-selected")).toBe("true");
  });

  it("dims a dark photo that is bright behind just one line", async () => {
    await openReady();
    const dimming = () =>
      Number(/^rgba\(0, 0, 0, ([\d.]+)\)$/.exec(fills.at(-1)!)![1]);
    expect(dimming()).toBe(0.2);

    // A band as tall as one line: under a tenth of the whole picture.
    const { y } = drawn.find((line) => line.text.startsWith("The LORD"))!;
    brightnessAt = (at) => (at > y - 70 && at < y + 25 ? 255 : 0);
    await upload(new File(["x"], "window.jpg", { type: "image/jpeg" }));
    await waitForCondition(() => !button("Download")!.disabled);

    // White needs to be about half covered before white text shows on it.
    expect(dimming()).toBeGreaterThan(0.5);
  });

  it("leaves the site name off once it's switched off", async () => {
    await openReady();
    drawn = [];
    await act(async () => {
      container.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });

    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.map((line) => line.text)).not.toContain(window.location.host);
  });

  it("uses a photo the person uploads", async () => {
    await openReady();
    await upload(new File(["x"], "beach.jpg", { type: "image/jpeg" }));

    await waitForCondition(() => !button("Download")!.disabled);
    expect(picked()).toBe("Use your own photo");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:beach.jpg");
  });

  it("says so when an upload isn't a picture, and keeps the background", async () => {
    await openReady();
    brokenImages = (url) => url.startsWith("blob:");
    await upload(new File(["hello"], "notes.txt", { type: "text/plain" }));

    await waitForCondition(() =>
      container.textContent!.includes("Couldn't open that file as a picture")
    );
    expect(picked()).toBe("Rocky shore");
    expect(button("Download")!.disabled).toBe(false);
  });

  it("still makes an image when no photo will load", async () => {
    brokenImages = () => true;
    await open();

    await waitForCondition(() =>
      container.textContent!.includes("Couldn't load that photo")
    );
    expect(picked()).toBe("Dusk");
    await press("Download");
    await waitForCondition(() => downloads.length === 1);
  });

  it("keeps the last photo picked when an earlier one loads after it", async () => {
    await openReady();
    heldImages = new Map();
    await press("Sheep in a field");
    await press("Open Bible");
    const held = [...heldImages.entries()];
    const settle = (name: string) =>
      act(async () => held.find(([url]) => url.includes(name))![1]());

    await settle("open-bible");
    await settle("sheep");
    // Let the late photo do what it would before looking.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(picked()).toBe("Open Bible");
    expect(button("Download")!.disabled).toBe(false);
  });

  it("won't export a passage that is too long, and says why", async () => {
    await openReady();
    await open({ text: "blessed ".repeat(170) });

    expect(container.textContent).toContain("too long for this shape");
    expect(button("Download")!.disabled).toBe(true);

    await press("Story");

    expect(container.textContent).not.toContain("too long");
    expect(button("Download")!.disabled).toBe(false);
  });

  it("downloads a PNG named after the passage", async () => {
    await openReady();
    await press("Download");

    await waitForCondition(() => downloads.length === 1);
    expect(downloads).toEqual(["PSA-23-1.png"]);
    expect(toBlob.mock.lastCall?.[1]).toBe("image/png");
    expect(toast()).toBe("Image downloaded");
  });

  it("downloads the design on screen, not one finished before a change", async () => {
    await openReady();
    await waitForCondition(() => toBlob.mock.calls.length > 0);
    await press("White");
    await press("Download");

    await waitForCondition(() => downloads.length === 1);
    expect(exportedColor()).toBe("#1c1c1c");
  });

  it("draws the text again, and makes a new file, when its font arrives very late", async () => {
    let fontArrives = () => {};
    const font = new Promise<void>((resolve) => (fontArrives = resolve));
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: () => font },
    });
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout"],
      shouldAdvanceTime: true,
    });
    try {
      await openReady();
      // Long enough for the editor to give up on the font and make the file.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      const madeWithout = toBlob.mock.calls.length;
      expect(madeWithout).toBeGreaterThan(0);

      drawn = [];
      await act(async () => {
        fontArrives();
        await font;
      });
      await waitForCondition(() => drawn.length > 0);
      await press("Download");
      await waitForCondition(() => downloads.length === 1);
      expect(toBlob.mock.calls.length).toBeGreaterThan(madeWithout);
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(document, "fonts");
    }
  });

  it("says so when the image can't be made, and works when tried again", async () => {
    await openReady();
    toBlob.mockImplementation((callback: BlobCallback) => callback(null));
    await press("White");
    await press("Download");
    await waitForCondition(() => toast() === "Couldn't save the image.");
    expect(downloads).toEqual([]);

    toBlob.mockImplementation((callback: BlobCallback) =>
      callback(new Blob(["image"]))
    );
    await press("Download");
    await waitForCondition(() => downloads.length === 1);
  });

  it("offers only Download where the browser can't share or copy images", async () => {
    // Shares links, but not files.
    setNavigator({ share: vi.fn(), canShare: () => false });
    await openReady();

    expect(button("Share")).toBeUndefined();
    expect(button("Copy image")).toBeUndefined();
    expect(button("Download")).toBeDefined();
  });

  it("shares the image as a file", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: () => true });
    await openReady();
    await press("Share");

    await waitForCondition(() => share.mock.calls.length === 1);
    const [file] = share.mock.calls[0]![0].files;
    expect(file.name).toBe("PSA-23-1.png");
    expect(file.type).toBe("image/png");
    expect(downloads).toEqual([]);
  });

  it("does nothing more when the share sheet is closed", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("closed", "AbortError"));
    setNavigator({ share, canShare: () => true });
    await openReady();
    await press("Share");

    await waitForCondition(() => share.mock.calls.length === 1);
    await waitForCondition(() => !button("Share")!.disabled);
    expect(downloads).toEqual([]);
    expect(toast()).toBeUndefined();
  });

  it("downloads the image instead when sharing fails", async () => {
    setNavigator({
      share: vi
        .fn()
        .mockRejectedValue(new DOMException("no", "NotAllowedError")),
      canShare: () => true,
    });
    await openReady();
    await press("Share");

    await waitForCondition(() => downloads.length === 1);
    await waitForCondition(() => !!toast()?.includes("downloaded instead"));
  });

  describe("the person's own images", () => {
    const saved: GalleryPhoto = {
      id: "photo_saved",
      url: "https://files.test/saved.jpg",
      createdAtMs: Date.UTC(2026, 10, 2, 12),
      visibility: "private",
      thumbnail: "data:image/jpeg;base64,AAAA",
    };
    const beach = () => new File(["x"], "beach.jpg", { type: "image/jpeg" });

    beforeEach(() => {
      vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
        "data:image/jpeg;base64,BBBB"
      );
    });

    function createLibrary(existing: GalleryPhoto[] = []) {
      const privatePhotos = signal(existing);
      const savePrivatePhoto = vi.fn(async (_: File, thumbnail?: string) => {
        const photo = {
          ...saved,
          id: "photo_new",
          createdAtMs: 9e12,
          thumbnail,
        };
        privatePhotos.value = [photo, ...privatePhotos.value];
        return photo;
      });
      const readPhoto = vi.fn(async (_: GalleryPhoto) => beach() as Blob);
      const userId = signal<string | null>("user-1");
      const privatePhotosStatus = signal<"ready" | "failed">("ready");
      const markPhotoUsed = vi.fn(async (_: GalleryPhoto) => {});
      const library = {
        userId,
        privatePhotosStatus,
        markPhotoUsed,
        photos: signal<GalleryPhoto[]>([]),
        savePhoto: vi.fn(),
        rememberPhoto: vi.fn(),
        privatePhotos,
        syncPrivatePhotos: vi.fn(async () => {}),
        savePrivatePhoto,
        readPhoto,
      } satisfies PhotoLibrary;
      return { library, userId, savePrivatePhoto, readPhoto };
    }

    const ownPhotos = () =>
      [...container.querySelectorAll("button")].filter((candidate) =>
        candidate.getAttribute("aria-label")?.startsWith("Your image from")
      );

    it("doesn't offer to save, or save anything, while signed out", async () => {
      const { library, userId } = createLibrary([saved]);
      userId.value = null;
      await openReady({}, library);
      await upload(beach());
      await waitForCondition(() => picked() === "Use your own photo");

      expect(button("Save to your images")).toBeUndefined();
      expect(ownPhotos()).toEqual([]);
    });

    it("asks for the saved images when it opens", async () => {
      const { library } = createLibrary();
      await openReady({}, library);

      expect(library.syncPrivatePhotos).toHaveBeenCalledTimes(1);
    });

    it("offers another try when the saved images can't be listed", async () => {
      const { library } = createLibrary();
      library.privatePhotosStatus.value = "failed";
      await openReady({}, library);
      expect(container.textContent).toContain("Couldn't load your private");
      await press("Try again");

      expect(library.syncPrivatePhotos).toHaveBeenCalledTimes(2);
    });

    it("shows the most recently used ones only", async () => {
      const many = Array.from({ length: 30 }, (_, i) => ({
        ...saved,
        id: `photo_${i}`,
        url: `https://files.test/${i}.jpg`,
      }));
      await openReady({}, createLibrary(many).library);

      expect(ownPhotos()).toHaveLength(MAX_RECENT_GALLERY_PHOTOS);
    });

    it("has a bin on each image, which doesn't pick it", async () => {
      const onDeletePhoto = vi.fn();
      const { library } = createLibrary([saved]);
      await openReady({}, library, onDeletePhoto);
      const bin = container.querySelector<HTMLButtonElement>(
        '[aria-label^="Delete image"]'
      )!;
      await act(async () => bin.click());

      expect(onDeletePhoto).toHaveBeenCalledWith(saved);
      expect(picked()).toBe("Rocky shore");
    });

    it("takes a saved image out of the picture when the person signs out", async () => {
      const { library, userId } = createLibrary([saved]);
      await openReady({}, library);
      await act(async () => ownPhotos()[0]!.click());
      await waitForCondition(() => !!picked()?.startsWith("Your image from"));

      await act(async () => {
        userId.value = null;
      });

      expect(ownPhotos()).toEqual([]);
      expect(picked()).toBe("Dusk");
    });

    it("keeps the background when signing out if it isn't a saved image", async () => {
      const { library, userId } = createLibrary([saved]);
      await openReady({}, library);
      await act(async () => {
        userId.value = null;
      });

      expect(picked()).toBe("Rocky shore");
    });

    it("keeps a background picked while a photo was being saved", async () => {
      const { library, savePrivatePhoto } = createLibrary();
      let finish = () => {};
      const save = savePrivatePhoto.getMockImplementation()!;
      savePrivatePhoto.mockImplementationOnce(async (...args) => {
        await new Promise<void>((resolve) => (finish = resolve));
        return save(...args);
      });
      await openReady({}, library);
      await upload(beach());
      await waitForCondition(() => !!button("Save to your images"));
      await press("Save to your images");
      await waitForCondition(() => savePrivatePhoto.mock.calls.length === 1);
      await press("Cross at sunset");
      await waitForCondition(() => !button("Download")!.disabled);
      finish();
      await waitForCondition(() => toast() === "Saved to your images");

      expect(picked()).toBe("Cross at sunset");
    });

    it("moves keyboard focus to the saved image when the button goes", async () => {
      const { library } = createLibrary();
      await openReady({}, library);
      await upload(beach());
      await waitForCondition(() => !!button("Save to your images"));
      button("Save to your images")!.focus();
      await press("Save to your images");

      await waitForCondition(
        () => !!ownPhotos()[0] && document.activeElement === ownPhotos()[0]
      );
    });

    it("counts a picked image as used once the editor closes", async () => {
      const { library } = createLibrary([saved]);
      await openReady({}, library);
      await act(async () => ownPhotos()[0]!.click());
      await waitForCondition(() => !button("Download")!.disabled);
      expect(library.markPhotoUsed).not.toHaveBeenCalled();
      act(() => render(null, container));

      expect(library.markPhotoUsed.mock.calls).toEqual([[saved]]);
    });

    it("keeps the picture out of session recordings", async () => {
      await openReady();

      expect(container.querySelector("canvas")!.classList).toContain(
        "ph-no-capture"
      );
    });

    it("saves an upload only when asked, then shows it with the others", async () => {
      const { library, savePrivatePhoto } = createLibrary();
      await openReady({}, library);
      expect(button("Save to your images")).toBeUndefined();
      await upload(beach());
      await waitForCondition(() => !!button("Save to your images"));
      expect(container.textContent).toContain("Only you can see it");
      expect(savePrivatePhoto).not.toHaveBeenCalled();

      await press("Save to your images");
      await waitForCondition(() => toast() === "Saved to your images");

      const [file, thumbnail] = savePrivatePhoto.mock.calls[0]!;
      expect(file.type).toBe("image/jpeg");
      expect(thumbnail).toBe("data:image/jpeg;base64,BBBB");
      expect(ownPhotos()).toHaveLength(1);
      expect(picked()).toMatch(/^Your image from/);
      expect(button("Save to your images")).toBeUndefined();
    });

    it("never saves the finished verse image", async () => {
      const { library, savePrivatePhoto } = createLibrary();
      await openReady({}, library);
      await upload(beach());
      await waitForCondition(() => !button("Download")!.disabled);
      await press("Download");
      await waitForCondition(() => downloads.length === 1);

      expect(savePrivatePhoto).not.toHaveBeenCalled();
      expect(library.savePhoto).not.toHaveBeenCalled();
    });

    it("says so when saving fails, and lets the person try again", async () => {
      const { library, savePrivatePhoto } = createLibrary();
      savePrivatePhoto.mockRejectedValueOnce(new Error("offline"));
      await openReady({}, library);
      await upload(beach());
      await waitForCondition(() => !!button("Save to your images"));

      await press("Save to your images");
      await waitForCondition(() => toast() === "Couldn't save your photo.");
      await press("Save to your images");
      await waitForCondition(() => toast() === "Saved to your images");
    });

    it("puts a saved image behind the verse", async () => {
      const { library, readPhoto } = createLibrary([saved]);
      await openReady({}, library);
      await act(async () => ownPhotos()[0]!.click());
      await waitForCondition(() => !button("Download")!.disabled);

      expect(readPhoto).toHaveBeenCalledWith(saved);
      expect(picked()).toMatch(/^Your image from/);
    });

    it("keeps the background when a saved image can't be opened", async () => {
      const { library, readPhoto } = createLibrary([saved]);
      readPhoto.mockRejectedValue(new Error("offline"));
      await openReady({}, library);

      await act(async () => ownPhotos()[0]!.click());
      await waitForCondition(() =>
        container.textContent!.includes("Couldn't load that photo")
      );

      expect(picked()).toBe("Rocky shore");
    });
  });

  describe("copying", () => {
    class FakeClipboardItem {
      constructor(readonly items: Record<string, Promise<Blob>>) {}
    }

    beforeEach(() => {
      Object.defineProperty(window, "ClipboardItem", {
        configurable: true,
        value: FakeClipboardItem,
      });
    });

    it("copies the image as a PNG", async () => {
      const copied: Blob[] = [];
      setNavigator({
        clipboard: {
          write: async ([item]: FakeClipboardItem[]) => {
            copied.push(await item!.items["image/png"]!);
          },
        },
      });
      await openReady();
      await press("Copy image");

      await waitForCondition(() => toast() === "Image copied");
      expect(copied[0]?.type).toBe("image/png");
    });

    it("says so when the browser refuses", async () => {
      setNavigator({
        clipboard: { write: vi.fn().mockRejectedValue(new Error("denied")) },
      });
      await openReady();
      await press("Copy image");

      await waitForCondition(() => !!toast()?.includes("Couldn't copy"));
    });
  });

  describe("in the iOS and Android apps", () => {
    it("shares through the phone's share sheet", async () => {
      const share = vi.fn().mockResolvedValue("shared");
      nativeFiles.value = { share, save: vi.fn() };
      await openReady();
      await press("Share");

      await waitForCondition(() => share.mock.calls.length === 1);
      expect(share.mock.calls[0]![0].name).toBe("PSA-23-1.png");
    });

    it("says where a saved image went", async () => {
      nativeFiles.value = {
        share: vi.fn(),
        save: vi.fn().mockResolvedValue("saved"),
      };
      await openReady();
      await press("Download");

      await waitForCondition(
        () => toast() === "Saved to your Documents folder"
      );
      expect(downloads).toEqual([]);
    });

    it("says so when the phone can't share it", async () => {
      nativeFiles.value = {
        share: vi.fn().mockRejectedValue(new Error("disk full")),
        save: vi.fn(),
      };
      await openReady();
      await press("Share");

      await waitForCondition(() => toast() === "Couldn't share the image.");
    });
  });
});
