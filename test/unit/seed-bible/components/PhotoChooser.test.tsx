import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  PhotoChooserContent,
  openPhotoChooser,
} from "@packages/seed-bible/seed-bible/components/PhotoChooser/PhotoChooser";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { createUserGalleryManager } from "@packages/seed-bible/seed-bible/managers/UserGalleryManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function renderModalContent(
  modals: ReturnType<typeof createModalManager>
): HTMLDivElement {
  const modalContainer = document.createElement("div");
  document.body.appendChild(modalContainer);
  act(() => {
    render(
      modals.modals.value[0]!.content({
        t: (key, options) => (options?.defaultValue as string) ?? key,
      }),
      modalContainer
    );
  });
  return modalContainer;
}

describe("PhotoChooserContent", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  it("offers choose from gallery and upload a picture", () => {
    act(() => {
      render(
        <PhotoChooserContent
          photos={[]}
          onSelectPhoto={vi.fn()}
          onFileChosen={vi.fn()}
        />,
        container
      );
    });

    const labels = Array.from(container.querySelectorAll("button")).map(
      (button) => button.textContent ?? ""
    );
    expect(labels.some((label) => label.includes("Choose from gallery"))).toBe(
      true
    );
    expect(labels.some((label) => label.includes("Upload a picture"))).toBe(
      true
    );
  });

  it("lets the user reuse a saved photo from the gallery", () => {
    const onSelectPhoto = vi.fn();

    act(() => {
      render(
        <PhotoChooserContent
          photos={[
            { id: "photo_1", url: "https://example.com/saved.jpg" },
            { id: "photo_2", url: "https://example.com/other.jpg" },
          ]}
          onSelectPhoto={onSelectPhoto}
          onFileChosen={vi.fn()}
        />,
        container
      );
    });

    act(() => {
      (
        Array.from(container.querySelectorAll("button")).find((button) =>
          (button.textContent ?? "").includes("Choose from gallery")
        ) as HTMLButtonElement
      ).click();
    });

    expect(
      container.querySelector(".sb-photo-chooser-heading")?.textContent
    ).toBe("Recent uploads");
    const items = container.querySelectorAll(".sb-photo-gallery-item img");
    expect(items).toHaveLength(2);
    expect((items[0] as HTMLImageElement).src).toBe(
      "https://example.com/saved.jpg"
    );

    act(() => {
      (
        container.querySelector(".sb-photo-gallery-item") as HTMLButtonElement
      ).click();
    });
    expect(onSelectPhoto).toHaveBeenCalledWith("https://example.com/saved.jpg");
  });

  it("opens the file picker when uploading a picture", () => {
    const clickSpy = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => undefined);

    act(() => {
      render(<PhotoChooserContent onFileChosen={vi.fn()} />, container);
    });

    act(() => {
      (
        Array.from(container.querySelectorAll("button")).find((button) =>
          (button.textContent ?? "").includes("Upload a picture")
        ) as HTMLButtonElement
      ).click();
    });

    expect(clickSpy).toHaveBeenCalled();
  });

  it("shows No photos yet until an upload is saved into the gallery", () => {
    const photos = signal<{ id: string; url: string; createdAtMs: number }[]>(
      []
    );

    act(() => {
      render(
        <PhotoChooserContent
          gallery={{ photos }}
          onSelectPhoto={vi.fn()}
          onFileChosen={vi.fn()}
        />,
        container
      );
    });

    act(() => {
      (
        Array.from(container.querySelectorAll("button")).find((button) =>
          (button.textContent ?? "").includes("Choose from gallery")
        ) as HTMLButtonElement
      ).click();
    });

    expect(container.querySelector(".sb-empty-state")?.textContent).toContain(
      "No photos yet. Upload a picture to get started."
    );
    expect(container.querySelector(".sb-photo-gallery-item")).toBeNull();

    act(() => {
      photos.value = [
        {
          id: "photo_1",
          url: "https://example.com/new.jpg",
          createdAtMs: 1,
        },
      ];
    });

    const items = container.querySelectorAll(".sb-photo-gallery-item img");
    expect(items).toHaveLength(1);
    expect((items[0] as HTMLImageElement).src).toBe(
      "https://example.com/new.jpg"
    );
    expect(container.querySelector(".sb-empty-state")).toBeNull();
  });

  it("shows a photo in Recent uploads after the common save function runs", async () => {
    localStorage.clear();
    const gallery = createUserGalleryManager(
      {
        recordFile: vi.fn().mockResolvedValue({
          success: true,
          url: "https://example.com/uploaded.jpg",
        }),
        recordData: vi.fn().mockResolvedValue(undefined),
        getData: vi.fn().mockResolvedValue({ success: true }),
        eraseData: vi.fn().mockResolvedValue({ success: true }),
        eraseFile: vi.fn().mockResolvedValue({ success: true }),
        listAllDataByMarker: vi
          .fn()
          .mockResolvedValue({ success: true, items: [] }),
        readFile: vi.fn().mockResolvedValue(null),
      },
      { userId: signal("user-1") }
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      render(
        <PhotoChooserContent
          gallery={gallery}
          onSelectPhoto={vi.fn()}
          onFileChosen={vi.fn()}
        />,
        container
      );
    });

    act(() => {
      (
        Array.from(container.querySelectorAll("button")).find((button) =>
          (button.textContent ?? "").includes("Choose from gallery")
        ) as HTMLButtonElement
      ).click();
    });
    // Once the list of private photos has loaded, with none in it.
    await vi.waitFor(() =>
      expect(container.querySelector(".sb-empty-state")?.textContent).toContain(
        "No photos yet"
      )
    );

    await act(async () => {
      await gallery.savePhoto(
        new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
      );
    });

    expect(container.querySelector(".sb-empty-state")).toBeNull();
    expect(
      (
        container.querySelector(
          ".sb-photo-gallery-item img"
        ) as HTMLImageElement
      ).src
    ).toBe("https://example.com/uploaded.jpg");
    localStorage.clear();
  });
});

describe("private photos in the picker", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  const privatePhoto = {
    id: "photo_private",
    url: "https://files.test/private.jpg",
    createdAtMs: 2,
    visibility: "private" as const,
    thumbnail: "data:image/jpeg;base64,AAAA",
  };

  type Status = "idle" | "loading" | "ready" | "failed";

  function openGallery(
    readPhoto: (photo: { id: string }) => Promise<Blob>,
    options: { photos?: (typeof privatePhoto)[]; status?: Status } = {}
  ) {
    const onSelectPhoto = vi.fn();
    const onFileChosen = vi.fn();
    const onDeletePhoto = vi.fn();
    const markPhotoUsed = vi.fn(async () => {});
    const userId = signal<string | null>("user-1");
    const status = signal<Status>(options.status ?? "ready");
    const privatePhotos = signal(options.photos ?? [privatePhoto]);
    const syncPrivatePhotos = vi.fn(async () => {});
    act(() => {
      render(
        <PhotoChooserContent
          gallery={{
            userId,
            photos: signal([]),
            privatePhotos,
            privatePhotosStatus: status,
            syncPrivatePhotos,
            readPhoto,
            markPhotoUsed,
          }}
          onDeletePhoto={onDeletePhoto}
          onSelectPhoto={onSelectPhoto}
          onFileChosen={onFileChosen}
        />,
        container
      );
    });
    act(() => container.querySelector("button")!.click());
    return {
      onSelectPhoto,
      onFileChosen,
      onDeletePhoto,
      markPhotoUsed,
      userId,
      privatePhotos,
      status,
      syncPrivatePhotos,
    };
  }

  const choose = (index = 0) =>
    act(async () => {
      const choices = container.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Choose a private image"]'
      );
      choices[index]!.click();
    });

  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find((candidate) =>
      candidate.textContent?.includes(label)
    )!;

  it("asks for the private photos when it opens", () => {
    const { syncPrivatePhotos } = openGallery(async () => new Blob());

    expect(syncPrivatePhotos).toHaveBeenCalledTimes(1);
  });

  it("says the list couldn't be loaded, not that there are no photos", () => {
    const { status, syncPrivatePhotos } = openGallery(async () => new Blob(), {
      photos: [],
      status: "loading",
    });
    expect(container.textContent).not.toContain("No photos yet");

    act(() => {
      status.value = "failed";
    });
    expect(container.textContent).not.toContain("No photos yet");
    expect(container.textContent).toContain("Couldn't load your private");
    act(() => button("Try again").click());
    expect(syncPrivatePhotos).toHaveBeenCalledTimes(2);

    act(() => {
      status.value = "ready";
    });
    expect(container.textContent).toContain("No photos yet");
  });

  it("has a bin on each photo, which doesn't choose it", async () => {
    const { onDeletePhoto, onFileChosen } = openGallery(async () => new Blob());
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label^="Delete image"]')!
        .click();
    });

    expect(onDeletePhoto).toHaveBeenCalledWith(privatePhoto);
    expect(onFileChosen).not.toHaveBeenCalled();
  });

  describe("while a chosen photo is still loading", () => {
    const answers = new Map<string, (file: Blob) => void>();
    const slow = (photo: { id: string }) =>
      new Promise<Blob>((resolve) => answers.set(photo.id, resolve));
    const arrive = (id = privatePhoto.id, text = "family") =>
      act(async () => answers.get(id)!(new Blob([text])));

    beforeEach(() => answers.clear());

    it("forgets it when the picker is closed", async () => {
      const { onFileChosen } = openGallery(slow);
      await choose();
      act(() => render(null, container));
      await arrive();

      expect(onFileChosen).not.toHaveBeenCalled();
    });

    it("forgets it when the person goes back", async () => {
      const { onFileChosen } = openGallery(slow);
      await choose();
      act(() => button("Back").click());
      await arrive();

      expect(onFileChosen).not.toHaveBeenCalled();
    });

    it("forgets it when the person signs out", async () => {
      const { onFileChosen, userId } = openGallery(slow);
      await choose();
      act(() => {
        userId.value = null;
      });
      await arrive();

      expect(onFileChosen).not.toHaveBeenCalled();
    });

    it("opens only the last one chosen, and keeps focus on it", async () => {
      const second = { ...privatePhoto, id: "photo_2", url: "https://b.test" };
      const { onFileChosen, markPhotoUsed } = openGallery(slow, {
        photos: [{ ...privatePhoto, createdAtMs: 3 }, second],
      });
      await choose(0);
      const button = container.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Choose a private image"]'
      )[1]!;
      button.focus();
      await choose(1);
      expect(button.disabled).toBe(false);
      expect(document.activeElement).toBe(button);
      await arrive(privatePhoto.id, "first");
      await arrive("photo_2", "the second");

      expect(onFileChosen).toHaveBeenCalledTimes(1);
      expect(onFileChosen.mock.calls[0]![0].size).toBe("the second".length);
      expect(markPhotoUsed.mock.calls).toEqual([[second]]);
    });
  });

  it("hands over a copy of the file, never the private link", async () => {
    const { onSelectPhoto, onFileChosen } = openGallery(
      async () => new Blob(["family"], { type: "image/jpeg" })
    );
    expect(container.textContent).toContain("other people can see");
    expect(container.querySelector("img")!.src).toBe(privatePhoto.thumbnail);

    await choose();

    expect(onSelectPhoto).not.toHaveBeenCalled();
    const file = onFileChosen.mock.calls[0]![0] as File;
    expect(file.type).toBe("image/jpeg");
    expect(file.size).toBe("family".length);
  });

  it("says so when the photo can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { onFileChosen } = openGallery(() =>
      Promise.reject(new Error("offline"))
    );

    await choose();

    expect(onFileChosen).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain(
      "Couldn't load this image"
    );
  });
});

describe("openPhotoChooser", () => {
  it("opens a modal and reuses a gallery photo", () => {
    const modals = createModalManager();
    const onSelectPhoto = vi.fn();

    act(() => {
      openPhotoChooser(modals, {
        photos: [{ id: "photo_1", url: "https://example.com/saved.jpg" }],
        onSelectPhoto,
        onFileChosen: vi.fn(),
      });
    });

    expect(modals.modals.value).toHaveLength(1);
    expect(modals.modals.value[0]!.title).toEqual({
      key: "recent-uploads",
      defaultValue: "Recent uploads",
    });
    expect(modals.modals.value[0]!.mobileSheet).toBe(true);
    const modalContainer = renderModalContent(modals);

    act(() => {
      (
        Array.from(modalContainer.querySelectorAll("button")).find((button) =>
          (button.textContent ?? "").includes("Choose from gallery")
        ) as HTMLButtonElement
      ).click();
    });
    act(() => {
      (
        modalContainer.querySelector(
          ".sb-photo-gallery-item"
        ) as HTMLButtonElement
      ).click();
    });

    expect(onSelectPhoto).toHaveBeenCalledWith("https://example.com/saved.jpg");
    expect(modals.modals.value).toHaveLength(0);

    render(null, modalContainer);
    modalContainer.remove();
  });
});
