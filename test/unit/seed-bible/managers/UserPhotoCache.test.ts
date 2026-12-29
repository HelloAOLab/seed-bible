import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { createUserPhotoCache } from "@packages/seed-bible/seed-bible/managers/UserPhotoCache";
import type { GalleryPhoto } from "@packages/seed-bible/seed-bible/managers/userGallerySchema";

const photo = (id: string, isPrivate = true): GalleryPhoto => ({
  id: `photo_${id}`,
  url: `https://files.test/${id}.jpg`,
  createdAtMs: 1,
  ...(isPrivate ? { visibility: "private" as const } : {}),
});
const beach = photo("beach");
const family = photo("family");
const cover = photo("cover", false);
const file = (text: string) => new Blob([text], { type: "image/jpeg" });

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What's on the device, as the app finds it when it's opened again. */
async function kept(userId: string, photos: GalleryPhoto[]) {
  const cache = createUserPhotoCache()!;
  const files = await Promise.all(
    photos.map(async (item) => (await cache.readFile(userId, item))?.text())
  );
  return { list: await cache.readList(userId), files };
}

describe("photos kept on the device", () => {
  it("are there when the app is opened again", async () => {
    const cache = createUserPhotoCache()!;
    await cache.writeList("me", [beach]);
    await cache.writeFile("me", beach, file("sand"));

    expect(await kept("me", [beach])).toEqual({
      list: [beach],
      files: ["sand"],
    });
    const stored = await createUserPhotoCache()!.readFile("me", beach);
    expect(stored?.type).toBe("image/jpeg");
  });

  it("are all erased when the person signs out", async () => {
    const cache = createUserPhotoCache()!;
    await cache.writeList("me", [beach]);
    await cache.writeFile("me", beach, file("sand"));
    await cache.writeFile("me", cover, file("cover"));

    await cache.keepOnlyUser(null);

    expect(await kept("me", [beach, cover])).toEqual({
      list: null,
      files: [undefined, undefined],
    });
  });

  it("are erased when someone else signs in, whose own stay", async () => {
    const cache = createUserPhotoCache()!;
    for (const userId of ["me", "me-too"]) {
      await cache.writeList(userId, [beach]);
      await cache.writeFile(userId, beach, file(userId));
    }

    await cache.keepOnlyUser("me");

    expect(await kept("me", [beach])).toEqual({ list: [beach], files: ["me"] });
    expect(await kept("me-too", [beach])).toEqual({
      list: null,
      files: [undefined],
    });
  });

  it("are erased once deleted, without touching the other kind", async () => {
    const cache = createUserPhotoCache()!;
    for (const item of [beach, family, cover]) {
      await cache.writeFile("me", item, file(item.id));
    }

    await cache.keepOnlyPhotos("me", "private", [family]);

    expect((await kept("me", [beach, family, cover])).files).toEqual([
      undefined,
      "photo_family",
      "photo_cover",
    ]);
  });

  it("make room for new ones, oldest first", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1000 });
    const cache = createUserPhotoCache(10)!;
    await cache.writeFile("me", beach, file("12345"));
    vi.setSystemTime(2000);
    await cache.writeFile("me", family, file("12345"));
    vi.setSystemTime(3000);
    await cache.writeFile("me", cover, file("1234"));
    // Larger than all the room there is.
    await cache.writeFile("me", photo("huge"), file("12345678901"));

    expect(
      (await kept("me", [beach, family, cover, photo("huge")])).files
    ).toEqual([undefined, "12345", "1234", undefined]);
  });
});

it("isn't used where there's no storage, such as on the server", () => {
  vi.stubGlobal("indexedDB", undefined);

  expect(createUserPhotoCache()).toBeNull();
});
