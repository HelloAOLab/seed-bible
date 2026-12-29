// @vitest-environment jsdom
import { signal } from "@preact/signals";
import type { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  GalleryPhotoSchema,
  LIST_LAG_GRACE_MS,
  MAX_RECENT_GALLERY_PHOTOS,
  PRIVATE_GALLERY_MARKER,
  USER_GALLERY_CACHE_PREFIX,
  USER_GALLERY_MARKER,
  createUserGalleryManager,
  mergeGalleryPhotos,
  rememberPhotoInGallery,
  savePhotoToGallery,
  uploadPhotoToGallery,
} from "@packages/seed-bible/seed-bible/managers/UserGalleryManager";
import { createInMemoryUserPhotoCache } from "@packages/seed-bible/seed-bible/managers/UserPhotoCache";

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

type GalleryOs = Pick<
  CasualOSManager,
  | "recordFile"
  | "recordData"
  | "getData"
  | "eraseData"
  | "eraseFile"
  | "listAllDataByMarker"
  | "readFile"
>;

type GalleryOsMock = {
  recordFile: ReturnType<typeof vi.fn>;
  recordData: ReturnType<typeof vi.fn>;
  getData: ReturnType<typeof vi.fn>;
  eraseData: ReturnType<typeof vi.fn>;
  eraseFile: ReturnType<typeof vi.fn>;
  listAllDataByMarker: ReturnType<typeof vi.fn>;
  readFile: ReturnType<typeof vi.fn>;
};

function makeOs(
  overrides: Partial<GalleryOsMock> = {}
): GalleryOsMock & GalleryOs {
  return {
    recordFile:
      overrides.recordFile ??
      vi.fn().mockResolvedValue({
        success: true,
        url: "https://example.com/photo.jpg",
      }),
    recordData: overrides.recordData ?? vi.fn().mockResolvedValue(undefined),
    getData: overrides.getData ?? vi.fn().mockResolvedValue({ success: true }),
    eraseData:
      overrides.eraseData ?? vi.fn().mockResolvedValue({ success: true }),
    eraseFile:
      overrides.eraseFile ?? vi.fn().mockResolvedValue({ success: true }),
    listAllDataByMarker:
      overrides.listAllDataByMarker ??
      vi.fn().mockResolvedValue({ success: true, items: [] }),
    readFile: overrides.readFile ?? vi.fn().mockResolvedValue(null),
  } as GalleryOsMock & GalleryOs;
}

describe("savePhotoToGallery", () => {
  it("uploads the file and records it in the user's gallery", async () => {
    const os = makeOs();
    const file = new File([new Uint8Array([1])], "cover.jpg", {
      type: "image/jpeg",
    });

    const photo = await savePhotoToGallery(os, "user-1", file);

    expect(photo.url).toBe("https://example.com/photo.jpg");
    expect(photo.id).toMatch(/^photo_/);
    expect(os.recordFile).toHaveBeenCalledWith("user-1", file, {
      mimeType: "image/jpeg",
      marker: "publicRead",
    });
    expect(os.recordData).toHaveBeenCalledWith("user-1", photo.id, photo, {
      marker: USER_GALLERY_MARKER,
    });
  });

  it("returns the existing gallery item when the uploaded URL is already saved", async () => {
    const existing = GalleryPhotoSchema.parse({
      id: "photo_existing",
      url: "https://example.com/photo.jpg",
      createdAtMs: 1,
    });
    const os = makeOs();
    const file = new File([new Uint8Array([1])], "cover.jpg", {
      type: "image/jpeg",
    });

    await expect(
      savePhotoToGallery(os, "user-1", file, [existing])
    ).resolves.toMatchObject({
      id: "photo_existing",
      url: "https://example.com/photo.jpg",
    });
    expect(os.recordData).toHaveBeenCalledTimes(1);
    const saved = os.recordData.mock.calls[0]![2];
    expect(saved.createdAtMs).toBe(existing.createdAtMs);
    expect(saved.lastUsedAtMs).toBeGreaterThan(existing.createdAtMs);
  });
});

describe("uploadPhotoToGallery", () => {
  it("saves through the gallery manager when one is provided", async () => {
    const savePhoto = vi.fn().mockResolvedValue({
      id: "photo_1",
      url: "https://example.com/gallery.jpg",
      createdAtMs: 1,
    });
    const file = new File([new Uint8Array([1])], "cover.jpg", {
      type: "image/jpeg",
    });

    await expect(
      uploadPhotoToGallery(file, { gallery: { savePhoto } })
    ).resolves.toBe("https://example.com/gallery.jpg");
    expect(savePhoto).toHaveBeenCalledWith(file);
  });

  it("uploads and records the photo when only os is provided", async () => {
    const os = makeOs();
    const file = new File([new Uint8Array([1])], "cover.jpg", {
      type: "image/jpeg",
    });

    const url = await uploadPhotoToGallery(file, {
      os,
      userId: "user-1",
    });

    expect(url).toBe("https://example.com/photo.jpg");
    expect(os.recordFile).toHaveBeenCalled();
    expect(os.recordData).toHaveBeenCalled();
    expect(os.recordData.mock.calls[0]![3]).toEqual({
      marker: USER_GALLERY_MARKER,
    });
  });

  it("records the uploaded URL in Recent uploads when only a file upload is available", async () => {
    const rememberPhoto = vi.fn().mockResolvedValue({
      id: "photo_1",
      url: "https://example.com/fallback.jpg",
      createdAtMs: 1,
    });
    const fallbackUpload = vi
      .fn()
      .mockResolvedValue("https://example.com/fallback.jpg");
    const file = new File([new Uint8Array([1])], "cover.jpg", {
      type: "image/jpeg",
    });

    await expect(
      uploadPhotoToGallery(file, {
        gallery: { rememberPhoto },
        fallbackUpload,
      })
    ).resolves.toBe("https://example.com/fallback.jpg");
    expect(fallbackUpload).toHaveBeenCalledWith(file);
    expect(rememberPhoto).toHaveBeenCalledWith(
      "https://example.com/fallback.jpg"
    );
  });
});

describe("createUserGalleryManager", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("loads the user's photos on sign-in and clears them on sign-out", async () => {
    const stored = {
      id: "photo_1",
      url: "https://example.com/saved.jpg",
      createdAtMs: 50,
    };
    const listAllDataByMarker = vi.fn().mockResolvedValue({
      success: true,
      items: [{ data: stored }],
    });
    const userId = signal<string | null>("user-1");
    const gallery = createUserGalleryManager(makeOs({ listAllDataByMarker }), {
      userId,
    });
    await flush();

    expect(gallery.photos.value).toEqual([stored]);
    expect(listAllDataByMarker).toHaveBeenCalledWith(
      "user-1",
      USER_GALLERY_MARKER
    );

    userId.value = null;
    await flush();
    expect(gallery.photos.value).toEqual([]);
  });

  it("keeps a just-saved photo when a slow gallery list returns without it", async () => {
    let resolveList: (value: { success: true; items: [] }) => void;
    const listAllDataByMarker = vi.fn(
      () =>
        new Promise<{ success: true; items: [] }>((resolve) => {
          resolveList = resolve;
        })
    );
    const recordFile = vi.fn().mockResolvedValue({
      success: true,
      url: "https://example.com/new.jpg",
    });
    const gallery = createUserGalleryManager(
      makeOs({ recordFile, listAllDataByMarker }),
      { userId: signal("user-1") }
    );
    const photo = await gallery.savePhoto(
      new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
    );

    expect(gallery.photos.value[0]).toEqual(photo);

    resolveList!({ success: true, items: [] });
    await flush();

    expect(gallery.photos.value.map((item) => item.url)).toContain(
      "https://example.com/new.jpg"
    );
  });

  it("savePhoto stores the file in the gallery and prepends it locally", async () => {
    const recordFile = vi.fn().mockResolvedValue({
      success: true,
      url: "https://example.com/new.jpg",
    });
    const recordData = vi.fn().mockResolvedValue(undefined);
    const gallery = createUserGalleryManager(
      makeOs({ recordFile, recordData }),
      { userId: signal("user-1") }
    );
    await flush();
    const file = new File([new Uint8Array([1])], "cover.jpg", {
      type: "image/jpeg",
    });

    const photo = await gallery.savePhoto(file);

    expect(photo.url).toBe("https://example.com/new.jpg");
    expect(gallery.photos.value[0]).toEqual(photo);
    expect(recordData).toHaveBeenCalledWith("user-1", photo.id, photo, {
      marker: USER_GALLERY_MARKER,
    });
  });

  it("savePhoto throws when signed out", async () => {
    const gallery = createUserGalleryManager(makeOs(), {
      userId: signal(null),
    });
    await flush();

    await expect(
      gallery.savePhoto(
        new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
      )
    ).rejects.toThrow("Cannot save a photo while signed out.");
  });

  it("rememberPhoto adds a used cover URL and, on reuse, moves it to the front without changing its upload date", async () => {
    const recordData = vi.fn().mockResolvedValue(undefined);
    const gallery = createUserGalleryManager(makeOs({ recordData }), {
      userId: signal("user-1"),
    });
    await flush();

    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      const first = await gallery.rememberPhoto("https://example.com/used.jpg");
      expect(first?.url).toBe("https://example.com/used.jpg");
      expect(first?.createdAtMs).toBe(1_000);
      expect(first?.lastUsedAtMs).toBe(1_000);
      expect(gallery.photos.value[0]).toEqual(first);

      const older = {
        id: "photo_old",
        url: "https://example.com/older.jpg",
        createdAtMs: 1,
      };
      gallery.photos.value = [older, first!];

      vi.setSystemTime(2_000);
      const reused = await gallery.rememberPhoto(
        "https://example.com/used.jpg"
      );

      expect(reused?.id).toBe(first?.id);
      expect(gallery.photos.value[0]?.id).toBe(first?.id);
      expect(gallery.photos.value[0]?.createdAtMs).toBe(1_000);
      expect(gallery.photos.value[0]?.lastUsedAtMs).toBe(2_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rememberPhoto does nothing when signed out", async () => {
    const recordData = vi.fn();
    const gallery = createUserGalleryManager(makeOs({ recordData }), {
      userId: signal(null),
    });
    await flush();

    await expect(
      gallery.rememberPhoto("https://example.com/used.jpg")
    ).resolves.toBeNull();
    expect(recordData).not.toHaveBeenCalled();
  });

  it("rememberPhoto ignores a blank URL", async () => {
    const recordData = vi.fn();
    const gallery = createUserGalleryManager(makeOs({ recordData }), {
      userId: signal("user-1"),
    });
    await flush();

    await expect(gallery.rememberPhoto("   ")).resolves.toBeNull();
    expect(recordData).not.toHaveBeenCalled();
    expect(gallery.photos.value).toEqual([]);
  });

  it("does not keep a photo locally when recording it in the gallery fails", async () => {
    const recordData = vi.fn().mockResolvedValue({ success: false });
    const gallery = createUserGalleryManager(makeOs({ recordData }), {
      userId: signal("user-1"),
    });
    await flush();

    await expect(
      gallery.savePhoto(
        new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
      )
    ).rejects.toThrow("Failed to save photo to gallery");
    expect(gallery.photos.value).toEqual([]);
    expect(
      JSON.parse(
        localStorage.getItem(`${USER_GALLERY_CACHE_PREFIX}user-1`) ?? "[]"
      )
    ).toEqual([]);
  });

  it("keeps every upload, newest first, beyond the number the picker shows", async () => {
    let n = 0;
    const recordFile = vi.fn().mockImplementation(async () => {
      n += 1;
      return { success: true, url: `https://example.com/photo-${n}.jpg` };
    });
    const gallery = createUserGalleryManager(makeOs({ recordFile }), {
      userId: signal("user-1"),
    });
    await flush();
    const file = new File([new Uint8Array([1])], "cover.jpg", {
      type: "image/jpeg",
    });

    for (let i = 0; i < MAX_RECENT_GALLERY_PHOTOS + 2; i += 1) {
      await gallery.savePhoto(file);
    }

    expect(gallery.photos.value).toHaveLength(MAX_RECENT_GALLERY_PHOTOS + 2);
    expect(gallery.photos.value[0]?.url).toBe(
      `https://example.com/photo-${MAX_RECENT_GALLERY_PHOTOS + 2}.jpg`
    );
    expect(gallery.photos.value.at(-1)?.url).toBe(
      "https://example.com/photo-1.jpg"
    );
  });

  it("loads listed photos whose timestamps were stored as strings", async () => {
    const listAllDataByMarker = vi.fn().mockResolvedValue({
      success: true,
      items: [
        {
          data: {
            id: "photo_1",
            url: "https://example.com/saved.jpg",
            createdAtMs: "50",
          },
        },
      ],
    });
    const gallery = createUserGalleryManager(makeOs({ listAllDataByMarker }), {
      userId: signal("user-1"),
    });
    await flush();

    expect(gallery.photos.value).toEqual([
      {
        id: "photo_1",
        url: "https://example.com/saved.jpg",
        createdAtMs: 50,
      },
    ]);
  });

  it("shows a cached upload immediately when the network list is still empty", async () => {
    const listAllDataByMarker = vi.fn().mockResolvedValue({
      success: true,
      items: [],
    });
    const first = createUserGalleryManager(makeOs({ listAllDataByMarker }), {
      userId: signal("user-1"),
    });
    await flush();
    await first.savePhoto(
      new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
    );
    expect(first.photos.value[0]?.url).toBe("https://example.com/photo.jpg");

    const second = createUserGalleryManager(makeOs({ listAllDataByMarker }), {
      userId: signal("user-1"),
    });
    await flush();

    expect(second.photos.value.map((photo) => photo.url)).toContain(
      "https://example.com/photo.jpg"
    );
  });

  it("keeps local uploads when listing gallery records fails", async () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const listAllDataByMarker = vi
      .fn()
      .mockResolvedValue({ success: false, items: [] });
    const gallery = createUserGalleryManager(makeOs({ listAllDataByMarker }), {
      userId: signal("user-1"),
    });
    await flush();
    await gallery.savePhoto(
      new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
    );

    await gallery.syncPhotos();

    expect(gallery.photos.value[0]?.url).toBe("https://example.com/photo.jpg");
    errorSpy.mockRestore();
  });

  it("drops a cached photo the server no longer lists", async () => {
    // Old enough that the listing would have caught up with it long ago, so
    // its absence from the list means it was deleted, not that it is new.
    const stale = {
      id: "photo_stale",
      url: "https://example.com/stale.jpg",
      createdAtMs: Date.now() - LIST_LAG_GRACE_MS - 1,
    };
    localStorage.setItem(
      `${USER_GALLERY_CACHE_PREFIX}user-1`,
      JSON.stringify([stale])
    );
    const gallery = createUserGalleryManager(makeOs(), {
      userId: signal("user-1"),
    });
    await flush();

    expect(gallery.photos.value).toEqual([]);
    expect(
      JSON.parse(
        localStorage.getItem(`${USER_GALLERY_CACHE_PREFIX}user-1`) ?? "[]"
      )
    ).toEqual([]);
  });

  it("keeps a photo uploaded long ago but reused moments ago when the server list lags behind", async () => {
    const reused = {
      id: "photo_reused",
      url: "https://example.com/reused.jpg",
      createdAtMs: Date.now() - LIST_LAG_GRACE_MS - 1,
      lastUsedAtMs: Date.now(),
    };
    localStorage.setItem(
      `${USER_GALLERY_CACHE_PREFIX}user-1`,
      JSON.stringify([reused])
    );
    const gallery = createUserGalleryManager(makeOs(), {
      userId: signal("user-1"),
    });
    await flush();

    expect(gallery.photos.value).toEqual([reused]);
  });

  it("reports loading only while the gallery list is in flight", async () => {
    let resolveList: (value: { success: true; items: [] }) => void;
    const listAllDataByMarker = vi.fn(
      () =>
        new Promise<{ success: true; items: [] }>((resolve) => {
          resolveList = resolve;
        })
    );
    const gallery = createUserGalleryManager(makeOs({ listAllDataByMarker }), {
      userId: signal("user-1"),
    });

    expect(gallery.isLoading.value).toBe(true);

    resolveList!({ success: true, items: [] });
    await flush();

    expect(gallery.isLoading.value).toBe(false);
  });

  describe("deletePhoto", () => {
    const photo = {
      id: "photo_1",
      url: "https://example.com/saved.jpg",
      createdAtMs: 50,
    };
    const listing = () =>
      vi.fn().mockResolvedValue({ success: true, items: [{ data: photo }] });

    it("erases the file and the gallery record and drops the photo locally", async () => {
      const eraseData = vi.fn().mockResolvedValue({ success: true });
      const eraseFile = vi.fn().mockResolvedValue({ success: true });
      const gallery = createUserGalleryManager(
        makeOs({ listAllDataByMarker: listing(), eraseData, eraseFile }),
        { userId: signal("user-1") }
      );
      await flush();
      expect(gallery.photos.value).toEqual([photo]);

      await gallery.deletePhoto(photo);

      expect(eraseFile).toHaveBeenCalledWith("user-1", photo.url);
      expect(eraseData).toHaveBeenCalledWith("user-1", photo.id);
      expect(gallery.photos.value).toEqual([]);
      expect(
        JSON.parse(
          localStorage.getItem(`${USER_GALLERY_CACHE_PREFIX}user-1`) ?? "[]"
        )
      ).toEqual([]);
    });

    it("keeps the photo when its gallery record cannot be erased", async () => {
      const eraseData = vi
        .fn()
        .mockResolvedValue({ success: false, errorCode: "not_authorized" });
      const gallery = createUserGalleryManager(
        makeOs({ listAllDataByMarker: listing(), eraseData }),
        { userId: signal("user-1") }
      );
      await flush();

      await expect(gallery.deletePhoto(photo)).rejects.toThrow(
        "Failed to delete photo: not_authorized"
      );
      expect(gallery.photos.value).toEqual([photo]);
    });

    it("still removes the entry when the file is not one that can be erased", async () => {
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const eraseData = vi.fn().mockResolvedValue({ success: true });
      const eraseFile = vi
        .fn()
        .mockResolvedValue({ success: false, errorCode: "file_not_found" });
      const gallery = createUserGalleryManager(
        makeOs({ listAllDataByMarker: listing(), eraseData, eraseFile }),
        { userId: signal("user-1") }
      );
      await flush();

      await gallery.deletePhoto(photo);

      expect(eraseData).toHaveBeenCalledWith("user-1", photo.id);
      expect(gallery.photos.value).toEqual([]);
      errorSpy.mockRestore();
    });

    it("treats an entry that is already gone as deleted", async () => {
      const eraseData = vi
        .fn()
        .mockResolvedValue({ success: false, errorCode: "data_not_found" });
      const gallery = createUserGalleryManager(
        makeOs({ listAllDataByMarker: listing(), eraseData }),
        { userId: signal("user-1") }
      );
      await flush();

      await gallery.deletePhoto(photo);

      expect(gallery.photos.value).toEqual([]);
    });

    it("stops before touching the record when the file erase gets no answer", async () => {
      const eraseData = vi.fn().mockResolvedValue({ success: true });
      const eraseFile = vi.fn().mockRejectedValue(new Error("offline"));
      const gallery = createUserGalleryManager(
        makeOs({ listAllDataByMarker: listing(), eraseData, eraseFile }),
        { userId: signal("user-1") }
      );
      await flush();

      await expect(gallery.deletePhoto(photo)).rejects.toThrow("offline");
      expect(eraseData).not.toHaveBeenCalled();
      expect(gallery.photos.value).toEqual([photo]);
    });

    it("throws when signed out", async () => {
      const eraseData = vi.fn();
      const gallery = createUserGalleryManager(makeOs({ eraseData }), {
        userId: signal(null),
      });
      await flush();

      await expect(gallery.deletePhoto(photo)).rejects.toThrow(
        "Cannot delete a photo while signed out."
      );
      expect(eraseData).not.toHaveBeenCalled();
    });
  });
});

describe("private photos", () => {
  const file = () => new File(["family"], "photo.jpg", { type: "image/jpeg" });

  /** A records server that keeps what's recorded, by marker. */
  function makeStore(overrides: Partial<GalleryOsMock> = {}) {
    const records = new Map<string, { data: any; marker: string }>();
    let files = 0;
    const os = makeOs({
      recordFile: vi.fn(async () => ({
        success: true,
        url: `https://files.test/${++files}.jpg`,
      })),
      recordData: vi.fn(async (_record, address, data, { marker }) => {
        records.set(address, { data, marker });
        return { success: true };
      }),
      getData: vi.fn(async (_record, address) =>
        records.has(address)
          ? { success: true, data: records.get(address)!.data }
          : { success: false, errorCode: "data_not_found" }
      ),
      eraseData: vi.fn(async (_record, address) =>
        records.delete(address)
          ? { success: true }
          : { success: false, errorCode: "data_not_found" }
      ),
      listAllDataByMarker: vi.fn(async (_record, marker) => ({
        success: true,
        items: [...records]
          .filter(([, item]) => item.marker === marker)
          .map(([address, item]) => ({ address, data: item.data })),
      })),
      ...overrides,
    });
    return { os, records };
  }

  /** The next record is saved, but the app never hears that it was. */
  function loseNextSaveAnswer(os: GalleryOsMock) {
    const save = os.recordData.getMockImplementation() as (
      ...args: unknown[]
    ) => Promise<unknown>;
    os.recordData.mockImplementationOnce(async (...args: unknown[]) => {
      await save(...args);
      throw new Error("connection lost");
    });
  }

  it("stores both the file and its record so only the owner can open them", async () => {
    const { os, records } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });

    const photo = await gallery.savePrivatePhoto(
      file(),
      "data:image/jpeg;base64,AAAA"
    );

    const [recordName, , options] = os.recordFile.mock.calls[0]!;
    expect(recordName).toBe("user-1");
    expect(options).toEqual({ mimeType: "image/jpeg", marker: "private" });
    expect(records.get(photo.id)).toEqual({
      data: photo,
      marker: PRIVATE_GALLERY_MARKER,
    });
    expect(photo).toMatchObject({
      visibility: "private",
      thumbnail: "data:image/jpeg;base64,AAAA",
    });
  });

  it("never uploads the same bytes twice, since storage would share one file's privacy", async () => {
    const { os } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });

    await gallery.savePrivatePhoto(file());
    await gallery.savePrivatePhoto(file());

    const uploads = await Promise.all(
      os.recordFile.mock.calls.map(([, sent]) => readText(sent as File))
    );
    expect(uploads[0]!.startsWith("family")).toBe(true);
    expect(uploads[0]).not.toBe(uploads[1]);
  });

  it("keeps them out of the public list and local storage", async () => {
    localStorage.clear();
    const { os } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());
    await gallery.syncPhotos();
    await gallery.syncPrivatePhotos();

    expect(gallery.privatePhotos.value).toEqual([saved]);
    expect(gallery.photos.value).toEqual([]);
    expect(JSON.stringify({ ...localStorage })).not.toContain(saved.url);
  });

  it("lists them again on another device", async () => {
    const { os } = makeStore();
    const first = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await first.savePrivatePhoto(file());

    const second = createUserGalleryManager(os, { userId: signal("user-1") });
    expect(second.privatePhotos.value).toEqual([]);
    await second.syncPrivatePhotos();

    expect(second.privatePhotos.value).toEqual([saved]);
  });

  it("forgets them when someone else signs in", async () => {
    const { os } = makeStore();
    const userId = signal<string | null>("user-1");
    const gallery = createUserGalleryManager(os, { userId });
    await gallery.savePrivatePhoto(file());
    expect(gallery.privatePhotos.value).toHaveLength(1);

    userId.value = "user-2";

    expect(gallery.privatePhotos.value).toEqual([]);
  });

  it("drops a list that arrives after the person signed out", async () => {
    let answer = (_: unknown) => {};
    const { os } = makeStore({
      listAllDataByMarker: vi.fn((_record, marker) =>
        marker === PRIVATE_GALLERY_MARKER
          ? new Promise((resolve) => (answer = resolve))
          : Promise.resolve({ success: true, items: [] })
      ),
    });
    const userId = signal<string | null>("user-1");
    const gallery = createUserGalleryManager(os, { userId });
    const syncing = gallery.syncPrivatePhotos();
    userId.value = null;
    answer({
      success: true,
      items: [
        {
          address: "photo_1",
          data: {
            id: "photo_1",
            url: "https://files.test/1.jpg",
            createdAtMs: 1,
            visibility: "private",
          },
        },
      ],
    });
    await syncing;

    expect(gallery.privatePhotos.value).toEqual([]);
  });

  it("removes the file again when its record can't be saved", async () => {
    const { os } = makeStore({
      recordData: vi.fn().mockResolvedValue({ success: false }),
    });
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });

    await expect(gallery.savePrivatePhoto(file())).rejects.toThrow(
      "Failed to save photo"
    );

    expect(os.eraseFile).toHaveBeenCalledWith(
      "user-1",
      "https://files.test/1.jpg"
    );
    expect(gallery.privatePhotos.value).toEqual([]);
  });

  it("leaves nothing behind when a save goes through but its answer is lost", async () => {
    const { os, records } = makeStore();
    loseNextSaveAnswer(os);
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });

    await expect(gallery.savePrivatePhoto(file())).rejects.toThrow(
      "connection lost"
    );

    expect(records.size).toBe(0);
    expect(os.eraseFile).toHaveBeenCalledWith(
      "user-1",
      "https://files.test/1.jpg"
    );
  });

  it("keeps the file while its entry may still be listed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { os, records } = makeStore();
    loseNextSaveAnswer(os);
    os.eraseData.mockRejectedValueOnce(new Error("still offline"));
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });

    await expect(gallery.savePrivatePhoto(file())).rejects.toThrow(
      "connection lost"
    );

    expect(records.size).toBe(1);
    expect(os.eraseFile).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("won't save while signed out", async () => {
    const { os } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal(null) });

    await expect(gallery.savePrivatePhoto(file())).rejects.toThrow(
      "signed out"
    );
    expect(os.recordFile).not.toHaveBeenCalled();
  });

  it("keeps the photo when the server won't erase its file, so it can be tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { os, records } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());
    os.eraseFile.mockResolvedValueOnce({
      success: false,
      errorCode: "server_error",
    });

    await expect(gallery.deletePhoto(saved)).rejects.toThrow("server_error");
    expect(records.has(saved.id)).toBe(true);
    expect(gallery.privatePhotos.value).toEqual([saved]);

    os.eraseFile.mockResolvedValueOnce({
      success: false,
      errorCode: "file_not_found",
    });
    await gallery.deletePhoto(saved);
    expect(gallery.privatePhotos.value).toEqual([]);
    vi.restoreAllMocks();
  });

  it("doesn't bring a deleted photo back when an older list arrives", async () => {
    let answer = (_: unknown) => {};
    const { os, records } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());
    const items = [{ address: saved.id, data: records.get(saved.id)!.data }];
    os.listAllDataByMarker.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve))
    );
    const syncing = gallery.syncPrivatePhotos();
    await gallery.deletePhoto(saved);
    answer({ success: true, items });
    await syncing;

    expect(gallery.privatePhotos.value).toEqual([]);
  });

  it("keeps a photo saved moments ago when the server list lags behind", async () => {
    const { os } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());
    os.listAllDataByMarker.mockResolvedValueOnce({ success: true, items: [] });
    await gallery.syncPrivatePhotos();

    expect(gallery.privatePhotos.value).toEqual([saved]);
  });

  it("says when the list couldn't be loaded, and keeps what it had", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { os } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());
    os.listAllDataByMarker.mockRejectedValueOnce(new Error("offline"));
    const syncing = gallery.syncPrivatePhotos();
    expect(gallery.privatePhotosStatus.value).toBe("loading");
    await syncing;

    expect(gallery.privatePhotosStatus.value).toBe("failed");
    expect(gallery.privatePhotos.value).toEqual([saved]);

    await gallery.syncPrivatePhotos();
    expect(gallery.privatePhotosStatus.value).toBe("ready");
    vi.restoreAllMocks();
  });

  it("doesn't show the next person a photo that finished saving after a switch", async () => {
    let uploaded = (_: unknown) => {};
    const { os } = makeStore({
      recordFile: vi.fn(() => new Promise((resolve) => (uploaded = resolve))),
    });
    const userId = signal<string | null>("user-1");
    const gallery = createUserGalleryManager(os, { userId });
    const saving = gallery.savePrivatePhoto(file());
    userId.value = "user-2";
    uploaded({ success: true, url: "https://files.test/1.jpg" });
    const saved = await saving;

    expect(os.recordData.mock.calls[0]![0]).toBe("user-1");
    expect(saved.visibility).toBe("private");
    expect(gallery.privatePhotos.value).toEqual([]);
  });

  it("moves a reused photo to the front, on other devices too", async () => {
    const { os } = makeStore();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const older = await gallery.savePrivatePhoto(file());
    now.mockReturnValue(2_000);
    const newer = await gallery.savePrivatePhoto(file());
    now.mockReturnValue(3_000);
    await gallery.markPhotoUsed(older);
    now.mockRestore();

    const order = [older.id, newer.id];
    expect(gallery.privatePhotos.value.map(({ id }) => id)).toEqual(order);
    const other = createUserGalleryManager(os, { userId: signal("user-1") });
    await other.syncPrivatePhotos();
    expect(other.privatePhotos.value.map(({ id }) => id)).toEqual(order);
  });

  it("doesn't restore a deleted photo by marking it as used", async () => {
    const { os, records } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());
    await gallery.deletePhoto(saved);
    await gallery.markPhotoUsed(saved);

    expect(records.size).toBe(0);
  });

  it("doesn't restore a photo that was deleted on another device", async () => {
    const { os, records } = makeStore();
    const laptop = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await laptop.savePrivatePhoto(file());
    const phone = createUserGalleryManager(os, { userId: signal("user-1") });
    await phone.syncPrivatePhotos();
    await phone.deletePhoto(saved);

    await laptop.markPhotoUsed(saved);

    expect(records.size).toBe(0);
    expect(laptop.privatePhotos.value).toEqual([]);
  });

  it("changes nothing when it can't tell whether a used photo is still there", async () => {
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { os, records } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());
    os.getData.mockRejectedValueOnce(new Error("offline"));

    await gallery.markPhotoUsed(saved);

    expect(records.get(saved.id)!.data).toEqual(saved);
    expect(gallery.privatePhotos.value).toEqual([saved]);
    warnings.mockRestore();
  });

  it("reports a file it couldn't clean up", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { os } = makeStore({
      recordData: vi.fn().mockResolvedValue({ success: false }),
      eraseFile: vi
        .fn()
        .mockResolvedValue({ success: false, errorCode: "server_error" }),
    });
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    await expect(gallery.savePrivatePhoto(file())).rejects.toThrow();

    expect(errors).toHaveBeenCalledWith(
      "Failed to erase an unsaved photo:",
      expect.objectContaining({ errorCode: "server_error" })
    );
    errors.mockRestore();
  });

  describe("kept on the device", () => {
    const reopen = (
      os: ReturnType<typeof makeOs>,
      cache: ReturnType<typeof createInMemoryUserPhotoCache>,
      userId = signal<string | null>("user-1")
    ) => createUserGalleryManager(os, { userId }, cache);

    it("opens a photo again without downloading it", async () => {
      const cache = createInMemoryUserPhotoCache();
      const { os } = makeStore({ readFile: vi.fn(async () => file()) });
      const added = {
        id: "photo_added",
        url: "https://files.test/added.jpg",
        createdAtMs: 1,
        visibility: "private" as const,
      };
      await reopen(os, cache).readPhoto(added);
      await flush();
      expect(os.readFile).toHaveBeenCalledTimes(1);

      const later = await reopen(os, cache).readPhoto(added);

      expect(await readText(later)).toBe("family");
      expect(os.readFile).toHaveBeenCalledTimes(1);
    });

    it("never downloads a photo that was saved on this device", async () => {
      const cache = createInMemoryUserPhotoCache();
      const { os } = makeStore();
      const saved = await reopen(os, cache).savePrivatePhoto(file());
      await flush();

      expect(await readText(await reopen(os, cache).readPhoto(saved))).toBe(
        "family"
      );
      expect(os.readFile).not.toHaveBeenCalled();
    });

    it("downloads a photo shown in two places once", async () => {
      const { os } = makeStore({ readFile: vi.fn(async () => file()) });
      const gallery = reopen(os, createInMemoryUserPhotoCache());
      const saved = { id: "photo_a", url: "https://a.test", createdAtMs: 1 };
      await Promise.all([gallery.readPhoto(saved), gallery.readPhoto(saved)]);

      expect(os.readFile).toHaveBeenCalledTimes(1);
    });

    it("lists the photos straight away, before the server answers", async () => {
      const cache = createInMemoryUserPhotoCache();
      const { os } = makeStore();
      const saved = await reopen(os, cache).savePrivatePhoto(file());
      await flush();
      os.listAllDataByMarker.mockReturnValue(new Promise(() => {}));

      const gallery = reopen(os, cache);
      void gallery.syncPrivatePhotos();
      await flush();

      expect(gallery.privatePhotos.value).toEqual([saved]);
    });

    it.each([
      ["signs out", null],
      ["switches accounts", "user-2"],
    ])("is all erased when the person %s", async (_, next) => {
      const cache = createInMemoryUserPhotoCache();
      const { os } = makeStore();
      const userId = signal<string | null>("user-1");
      const saved = await reopen(os, cache, userId).savePrivatePhoto(file());
      await flush();
      expect(await cache.readFile("user-1", saved)).not.toBeNull();

      userId.value = next;
      await flush();

      expect(await cache.readFile("user-1", saved)).toBeNull();
      expect(await cache.readList("user-1")).toBeNull();
    });

    it("doesn't keep, or hand over, a photo that arrives after sign-out", async () => {
      let answer = (_: Blob) => {};
      const cache = createInMemoryUserPhotoCache();
      const { os } = makeStore({
        readFile: vi.fn(() => new Promise((resolve) => (answer = resolve))),
      });
      const userId = signal<string | null>("user-1");
      const gallery = reopen(os, cache, userId);
      const photo = {
        id: "photo_a",
        url: "https://files.test/a.jpg",
        createdAtMs: 1,
        visibility: "private" as const,
      };
      const reading = gallery.readPhoto(photo);
      await flush();
      userId.value = null;
      answer(file());

      await expect(reading).rejects.toThrow("signed out");
      await flush();
      expect(await cache.readFile("user-1", photo)).toBeNull();
    });

    it("doesn't keep a photo still being written when the person signs out", async () => {
      const cache = createInMemoryUserPhotoCache();
      const { os } = makeStore();
      const userId = signal<string | null>("user-1");
      let finishWriting = () => {};
      const written = vi.fn();
      const gallery = reopen(
        os,
        {
          ...cache,
          writeFile: async (...args) => {
            await new Promise<void>((resolve) => (finishWriting = resolve));
            await cache.writeFile(...args);
            written();
          },
        },
        userId
      );
      const saved = await gallery.savePrivatePhoto(file());

      userId.value = null;
      await flush();
      finishWriting();
      await vi.waitFor(() => expect(written).toHaveBeenCalled());
      await flush();

      expect(await cache.readFile("user-1", saved)).toBeNull();
    });

    it("is erased along with the photo, wherever that was deleted", async () => {
      const cache = createInMemoryUserPhotoCache();
      const { os, records } = makeStore();
      const gallery = reopen(os, cache);
      const here = await gallery.savePrivatePhoto(file());
      await gallery.deletePhoto(here);
      await flush();
      expect(await cache.readFile("user-1", here)).toBeNull();

      const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
      const elsewhere = await gallery.savePrivatePhoto(file());
      now.mockRestore();
      records.delete(elsewhere.id);
      await gallery.syncPrivatePhotos();
      await flush();
      expect(await cache.readFile("user-1", elsewhere)).toBeNull();
    });

    it("goes on working when the device's storage doesn't", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      const broken = new Proxy({} as never, {
        get: () => () => Promise.reject(new Error("blocked")),
      });
      const { os } = makeStore({ readFile: vi.fn(async () => file()) });
      const gallery = reopen(os, broken);
      const saved = await gallery.savePrivatePhoto(file());
      await gallery.syncPrivatePhotos();

      expect(gallery.privatePhotos.value).toEqual([saved]);
      expect(await readText(await gallery.readPhoto(saved))).toBe("family");
      vi.restoreAllMocks();
    });
  });

  it("fetches a public photo hosted elsewhere, skipping the browser's cache", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({ ok: true, blob: async () => file() } as never);
    const gallery = createUserGalleryManager(makeOs(), {
      userId: signal("user-1"),
    });
    const url = "https://elsewhere.test/a.jpg";
    await gallery.readPhoto({ id: "photo_a", url, createdAtMs: 1 });

    expect(fetchSpy).toHaveBeenCalledWith(url, { cache: "no-store" });
    fetchSpy.mockRestore();
  });

  it("deletes the file and its record", async () => {
    const { os, records } = makeStore();
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());

    await gallery.deletePhoto(saved);

    expect(os.eraseFile).toHaveBeenCalledWith("user-1", saved.url);
    expect(records.size).toBe(0);
    expect(gallery.privatePhotos.value).toEqual([]);
  });

  it("reads one as the signed-in user, and fails rather than trying its link", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const readFile = vi.fn().mockResolvedValueOnce(file());
    const { os } = makeStore({ readFile });
    const gallery = createUserGalleryManager(os, { userId: signal("user-1") });
    const saved = await gallery.savePrivatePhoto(file());

    expect(await readText(await gallery.readPhoto(saved))).toBe("family");
    readFile.mockResolvedValueOnce(null);
    await expect(gallery.readPhoto(saved)).rejects.toThrow("private photo");

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("mergeGalleryPhotos", () => {
  it("keeps one row per URL and prefers the newest", () => {
    expect(
      mergeGalleryPhotos(
        [
          {
            id: "old",
            url: "https://example.com/a.jpg",
            createdAtMs: 1,
          },
        ],
        [
          {
            id: "new",
            url: "https://example.com/a.jpg",
            createdAtMs: 2,
          },
          {
            id: "other",
            url: "https://example.com/b.jpg",
            createdAtMs: 3,
          },
        ]
      )
    ).toEqual([
      {
        id: "other",
        url: "https://example.com/b.jpg",
        createdAtMs: 3,
      },
      {
        id: "new",
        url: "https://example.com/a.jpg",
        createdAtMs: 2,
      },
    ]);
  });

  it("prefers the copy used most recently, not the one uploaded most recently", () => {
    const reused = {
      id: "reused",
      url: "https://example.com/a.jpg",
      createdAtMs: 1,
      lastUsedAtMs: 10,
    };
    const olderRecord = {
      id: "older-record",
      url: "https://example.com/a.jpg",
      createdAtMs: 5,
    };

    expect(mergeGalleryPhotos([reused], [olderRecord])).toEqual([reused]);
    expect(mergeGalleryPhotos([olderRecord], [reused])).toEqual([reused]);
  });

  it("sorts by last use, falling back to the upload date for older records", () => {
    const reusedLately = {
      id: "reused-lately",
      url: "https://example.com/a.jpg",
      createdAtMs: 1,
      lastUsedAtMs: 200,
    };
    const olderRecord = {
      id: "older-record",
      url: "https://example.com/b.jpg",
      createdAtMs: 100,
    };
    const usedEarlier = {
      id: "used-earlier",
      url: "https://example.com/c.jpg",
      createdAtMs: 50,
      lastUsedAtMs: 60,
    };

    expect(
      mergeGalleryPhotos([usedEarlier, olderRecord, reusedLately]).map(
        (photo) => photo.id
      )
    ).toEqual(["reused-lately", "older-record", "used-earlier"]);
  });
});

describe("rememberPhotoInGallery", () => {
  it("rejects an empty URL", async () => {
    const os = makeOs();
    await expect(rememberPhotoInGallery(os, "user-1", "  ")).rejects.toThrow(
      "Cannot save an empty photo URL to gallery"
    );
    expect(os.recordData).not.toHaveBeenCalled();
  });
});
