import { batch, effect, signal } from "@preact/signals";
import { z } from "zod";
import { v4 as uuid } from "uuid";
import type { CasualOSManager } from "./OsManager";
import type { LoginManager } from "./LoginManager";
import { uploadPublicFile } from "./uploadPublicFile";
import { createUserPhotoCache, type UserPhotoCache } from "./UserPhotoCache";
import { safeLocalStorage } from "../app/localStorage";
import {
  GalleryPhotoSchema,
  PRIVATE_FILE_MARKER,
  PRIVATE_GALLERY_MARKER,
  privatePhotoTrailer,
  USER_GALLERY_MARKER,
  type GalleryPhoto,
} from "./userGallerySchema";

export {
  GalleryPhotoSchema,
  PRIVATE_GALLERY_MARKER,
  USER_GALLERY_MARKER,
  type GalleryPhoto,
};

export const USER_GALLERY_CACHE_PREFIX = "seed-bible:user-gallery:";

/**
 * How many recent photos the picker shows. The manager itself keeps every
 * photo the user has, so the "Your images" screen can list them all; only the
 * picker and the local cache are cut off here.
 */
export const MAX_RECENT_GALLERY_PHOTOS = 24;

/**
 * How long a locally known photo outlives a server list that lacks it. Long
 * enough to cover a listing that has not caught up with a fresh write, short
 * enough that a photo deleted on another device disappears here soon after.
 */
export const LIST_LAG_GRACE_MS = 5 * 60_000;

export type UserGalleryManager = ReturnType<typeof createUserGalleryManager>;

/** What a photo picker needs. Without the optional parts it's public only. */
export type PhotoLibrary = Pick<
  UserGalleryManager,
  "photos" | "savePhoto" | "rememberPhoto"
> &
  Partial<
    Pick<
      UserGalleryManager,
      | "userId"
      | "privatePhotos"
      | "privatePhotosStatus"
      | "syncPrivatePhotos"
      | "savePrivatePhoto"
      | "readPhoto"
      | "markPhotoUsed"
      | "deletePhoto"
    >
  >;

function photoLastUsedAtMs(photo: GalleryPhoto) {
  return photo.lastUsedAtMs ?? photo.createdAtMs;
}

function prependPhoto(
  list: readonly GalleryPhoto[],
  photo: GalleryPhoto
): GalleryPhoto[] {
  return [photo, ...list.filter((item) => item.id !== photo.id)];
}

/** Most recently used first, one row per URL. */
export function mergeGalleryPhotos(
  ...groups: readonly (readonly GalleryPhoto[])[]
): GalleryPhoto[] {
  const byUrl = new Map<string, GalleryPhoto>();
  for (const group of groups) {
    for (const photo of group) {
      const existing = byUrl.get(photo.url);
      if (
        !existing ||
        photoLastUsedAtMs(photo) >= photoLastUsedAtMs(existing)
      ) {
        byUrl.set(photo.url, photo);
      }
    }
  }
  return [...byUrl.values()].sort(
    (a, b) => photoLastUsedAtMs(b) - photoLastUsedAtMs(a)
  );
}

function readCachedGallery(userId: string): GalleryPhoto[] {
  try {
    const raw = safeLocalStorage.getItem(
      `${USER_GALLERY_CACHE_PREFIX}${userId}`
    );
    if (!raw) {
      return [];
    }
    const parsed = z.array(GalleryPhotoSchema).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeCachedGallery(userId: string, photos: readonly GalleryPhoto[]) {
  safeLocalStorage.setItem(
    `${USER_GALLERY_CACHE_PREFIX}${userId}`,
    JSON.stringify(photos.slice(0, MAX_RECENT_GALLERY_PHOTOS))
  );
}

function commitPhotos(userId: string, next: GalleryPhoto[]): GalleryPhoto[] {
  const photos = mergeGalleryPhotos(next);
  writeCachedGallery(userId, photos);
  return photos;
}

/**
 * Records a photo URL in the gallery, or, when it was already saved, marks it
 * as just used so it moves to the front of Recent uploads. Its upload date
 * (`createdAtMs`) never changes on reuse.
 */
export async function rememberPhotoInGallery(
  os: Pick<CasualOSManager, "recordData">,
  userId: string,
  url: string,
  existing: readonly GalleryPhoto[] = []
): Promise<GalleryPhoto> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error("Cannot save an empty photo URL to gallery");
  }
  const found = existing.find((photo) => photo.url === trimmed);
  const now = Date.now();
  const photo: GalleryPhoto = found
    ? { ...found, lastUsedAtMs: now }
    : {
        id: `photo_${uuid()}`,
        url: trimmed,
        createdAtMs: now,
        lastUsedAtMs: now,
      };
  const result = await os.recordData(userId, photo.id, photo, {
    marker: USER_GALLERY_MARKER,
  });
  if (
    result &&
    typeof result === "object" &&
    "success" in result &&
    result.success === false
  ) {
    throw new Error("Failed to save photo to gallery");
  }
  return photo;
}

/**
 * App-wide photo gallery helpers. Playlists use these today to save and reuse
 * covers; other features can call the same functions later.
 */
export async function savePhotoToGallery(
  os: Pick<CasualOSManager, "recordFile" | "recordData">,
  userId: string,
  file: File,
  existing: readonly GalleryPhoto[] = []
): Promise<GalleryPhoto> {
  const url = await uploadPublicFile(os, userId, file);
  return rememberPhotoInGallery(os, userId, url, existing);
}

/**
 * The single upload path for user photos: store the file and record its URL
 * in Recent uploads so any feature can reuse it. Prefers the gallery manager
 * (keeps the in-memory list in sync); otherwise uploads through CasualOS and
 * writes the gallery record itself.
 */
export async function uploadPhotoToGallery(
  file: File,
  options: {
    gallery?: Partial<
      Pick<UserGalleryManager, "savePhoto" | "rememberPhoto">
    > | null;
    os?: Pick<CasualOSManager, "recordFile" | "recordData">;
    userId?: string | null;
    fallbackUpload?: (file: File) => Promise<string>;
  }
): Promise<string> {
  if (typeof options.gallery?.savePhoto === "function") {
    return (await options.gallery.savePhoto(file)).url;
  }
  let url: string;
  if (options.os && options.userId) {
    url =
      typeof options.os.recordData === "function"
        ? (await savePhotoToGallery(options.os, options.userId, file)).url
        : await uploadPublicFile(options.os, options.userId, file);
  } else if (typeof options.fallbackUpload === "function") {
    url = await options.fallbackUpload(file);
  } else {
    throw new Error(
      options.userId
        ? "Failed to upload file"
        : "Cannot save a photo while signed out."
    );
  }
  // File-only fallbacks still have to land in Recent uploads so the shared
  // gallery can reuse the URL from playlists, plans, and later features.
  if (typeof options.gallery?.rememberPhoto === "function") {
    await options.gallery.rememberPhoto(url);
  }
  return url;
}

export function createUserGalleryManager(
  os: Pick<
    CasualOSManager,
    | "recordFile"
    | "recordData"
    | "getData"
    | "eraseData"
    | "eraseFile"
    | "listAllDataByMarker"
    | "readFile"
  >,
  login: Pick<LoginManager, "userId">,
  cache: UserPhotoCache | null = createUserPhotoCache()
) {
  const photos = signal<GalleryPhoto[]>([]);
  /**
   * Photos only this user can open, newest first. Apart from `photos` because
   * those can go straight in an `<img>` or on a playlist, and these can't.
   * Empty until `syncPrivatePhotos`.
   */
  const privatePhotos = signal<GalleryPhoto[]>([]);
  /** So a list that couldn't be loaded isn't taken for an empty one. */
  const privatePhotosStatus = signal<"idle" | "loading" | "ready" | "failed">(
    "idle"
  );
  /** True while the user's gallery records are being listed. */
  const isLoading = signal(false);
  /** A list requested before a photo was deleted can still have it. */
  const deletedIds = new Set<string>();
  /** Files being read, so showing a photo twice downloads it once. */
  const reads = new Map<string, Promise<Blob>>();

  const isSignedInAs = (userId: string | null) =>
    login.userId.peek() === userId;

  /** The cache only saves time, so a failure in it is never the user's. */
  const readCache = async <T>(
    read: (cache: UserPhotoCache) => Promise<T | null>
  ): Promise<T | null> => {
    if (!cache) return null;
    try {
      return await read(cache);
    } catch (error) {
      console.warn("Couldn't read the photo cache.", error);
      return null;
    }
  };

  const writeCache = async (
    userId: string,
    write: (cache: UserPhotoCache) => Promise<unknown>
  ): Promise<void> => {
    if (!cache || !isSignedInAs(userId)) return;
    try {
      await write(cache);
      // Signing out clears the cache, but this may have landed after that.
      if (!isSignedInAs(userId)) await cache.keepOnlyUser(login.userId.peek());
    } catch (error) {
      console.warn("Couldn't write to the photo cache.", error);
    }
  };

  const setPrivatePhotos = (userId: string, next: GalleryPhoto[]) => {
    privatePhotos.value = next;
    void writeCache(userId, (to) =>
      Promise.all([
        to.writeList(userId, next),
        to.keepOnlyPhotos(userId, "private", next),
      ])
    );
  };

  const listPhotos = async (
    recordName: string,
    marker: string
  ): Promise<GalleryPhoto[]> => {
    const records = await os.listAllDataByMarker(recordName, marker);
    if (records.success === false) {
      throw new Error("Failed to list gallery photos");
    }
    return records.items
      .map((record) => GalleryPhotoSchema.safeParse(record.data))
      .filter((parsed) => parsed.success)
      .map((parsed) => parsed.data)
      .filter(
        (photo) =>
          (photo.visibility === "private") ===
          (marker === PRIVATE_GALLERY_MARKER)
      );
  };

  const syncPhotos = async () => {
    const userId = login.userId.value;
    if (!userId) {
      photos.value = [];
      return;
    }
    const cached = readCachedGallery(userId);
    if (photos.peek().length === 0 && cached.length > 0) {
      photos.value = cached;
    }
    const startedAtMs = Date.now();
    isLoading.value = true;
    try {
      const listed = await listPhotos(userId, USER_GALLERY_MARKER);
      // The server list is the source of truth: a photo the cache remembers
      // but the list no longer has was deleted (maybe on another device) and
      // must not come back. The exception is anything saved or reused in the
      // last few minutes — the listing can lag a fresh write, and a photo
      // written while this list was in flight is newer than the request itself.
      const recentLocal = mergeGalleryPhotos(photos.peek(), cached).filter(
        (photo) => photoLastUsedAtMs(photo) >= startedAtMs - LIST_LAG_GRACE_MS
      );
      photos.value = commitPhotos(
        userId,
        mergeGalleryPhotos(listed, recentLocal).filter(
          (photo) => !deletedIds.has(photo.id)
        )
      );
      const current = photos.peek();
      void writeCache(userId, (to) =>
        to.keepOnlyPhotos(userId, "public", current)
      );
    } catch (error) {
      console.error("Failed to sync photo gallery:", error);
      if (photos.peek().length === 0 && cached.length > 0) {
        photos.value = cached;
      }
    } finally {
      isLoading.value = false;
    }
  };

  /**
   * Loads the user's private photos. Called by the screens that show them,
   * so that opening the app doesn't cost everyone another request.
   */
  const syncPrivatePhotos = async (): Promise<void> => {
    const userId = login.userId.peek();
    if (!userId) return;
    const startedAtMs = Date.now();
    let answered = false;
    privatePhotosStatus.value = "loading";
    const showCached = readCache((from) => from.readList(userId)).then(
      (cached) => {
        const isNews = !answered && privatePhotos.peek().length === 0;
        if (cached && isNews && isSignedInAs(userId)) {
          privatePhotos.value = cached.filter(({ id }) => !deletedIds.has(id));
        }
      }
    );
    try {
      const listed = await listPhotos(userId, PRIVATE_GALLERY_MARKER);
      answered = true;
      // Someone else may have signed in on this device meanwhile.
      if (!isSignedInAs(userId)) return;
      const justSaved = privatePhotos
        .peek()
        .filter(
          (photo) => photo.createdAtMs >= startedAtMs - LIST_LAG_GRACE_MS
        );
      setPrivatePhotos(
        userId,
        mergeGalleryPhotos(listed, justSaved).filter(
          (photo) => !deletedIds.has(photo.id)
        )
      );
      privatePhotosStatus.value = "ready";
    } catch (error) {
      console.error("Failed to sync private photos:", error);
      await showCached;
      if (isSignedInAs(userId)) privatePhotosStatus.value = "failed";
    }
  };

  /**
   * Takes back a photo whose entry couldn't be saved. The save may have gone
   * through although its answer was lost, so the file is only erased once the
   * entry is known to be gone: a listed photo must never be missing its file.
   */
  const undoSave = async (userId: string, photo: GalleryPhoto) => {
    const noAnswer = (reason: unknown) => ({
      success: false as const,
      errorCode: "no_answer" as const,
      reason,
    });
    const entry = await os.eraseData(userId, photo.id).catch(noAnswer);
    if (!entry.success && entry.errorCode !== "data_not_found") {
      console.error("Failed to take back an unsaved photo:", entry);
      return;
    }
    const erased = await os.eraseFile(userId, photo.url).catch(noAnswer);
    if (!erased.success) {
      console.error("Failed to erase an unsaved photo:", erased);
    }
  };

  /** Uploads a photo that only the signed-in user will be able to open. */
  const savePrivatePhoto = async (
    file: File,
    thumbnail?: string
  ): Promise<GalleryPhoto> => {
    const userId = login.userId.peek();
    if (!userId) {
      throw new Error("Cannot save a photo while signed out.");
    }
    const id = uuid();
    const unique = new File([file, privatePhotoTrailer(id)], file.name, {
      type: file.type,
    });
    const uploaded = await os.recordFile(userId, unique, {
      mimeType: file.type || "application/octet-stream",
      marker: PRIVATE_FILE_MARKER,
    });
    if (uploaded.success === false) {
      throw new Error("Failed to upload file");
    }
    const now = Date.now();
    const photo: GalleryPhoto = {
      id: `photo_${id}`,
      url: uploaded.url,
      createdAtMs: now,
      lastUsedAtMs: now,
      visibility: "private",
      ...(thumbnail ? { thumbnail } : {}),
    };
    try {
      const recorded = await os.recordData(userId, photo.id, photo, {
        marker: PRIVATE_GALLERY_MARKER,
      });
      if (recorded?.success === false) {
        throw new Error("Failed to save photo to gallery");
      }
    } catch (error) {
      await undoSave(userId, photo);
      throw error;
    }
    if (isSignedInAs(userId)) {
      setPrivatePhotos(userId, prependPhoto(privatePhotos.peek(), photo));
      void writeCache(userId, (to) => to.writeFile(userId, photo, file));
    }
    return photo;
  };

  const downloadPhoto = async (
    userId: string | null,
    photo: GalleryPhoto
  ): Promise<Blob> => {
    const stored = await os.readFile(photo.url);
    if (stored) {
      if (userId && !deletedIds.has(photo.id)) {
        void writeCache(userId, (to) => to.writeFile(userId, photo, stored));
      }
      return stored;
    }
    if (photo.visibility === "private") {
      throw new Error("Failed to read a private photo");
    }
    // A public photo can be a link to somewhere else. Skips the cache for the
    // same reason `CasualOSManager.readFile` does.
    const response = await fetch(photo.url, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Failed to read a photo: HTTP ${response.status}`);
    }
    return response.blob();
  };

  /**
   * A photo's file, from this device if it's been read here before. Works for
   * private photos, which an `<img>` can't load.
   */
  const readPhoto = async (photo: GalleryPhoto): Promise<Blob> => {
    const userId = login.userId.peek();
    const key = `${userId}/${photo.id}`;
    let read = reads.get(key);
    if (!read) {
      read = (async () =>
        (userId && (await readCache((from) => from.readFile(userId, photo)))) ||
        downloadPhoto(userId, photo))().finally(() => reads.delete(key));
      reads.set(key, read);
    }
    const file = await read;
    if (photo.visibility === "private" && !isSignedInAs(userId)) {
      throw new Error("The user signed out while a private photo was loading");
    }
    return file;
  };

  /** Takes a deleted photo out of the lists, and off this device. */
  const forgetPhoto = (userId: string, { id, visibility }: GalleryPhoto) => {
    deletedIds.add(id);
    if (!isSignedInAs(userId)) return;
    if (visibility === "private") {
      setPrivatePhotos(
        userId,
        privatePhotos.peek().filter((photo) => photo.id !== id)
      );
      return;
    }
    const remaining = commitPhotos(
      userId,
      photos.peek().filter((photo) => photo.id !== id)
    );
    photos.value = remaining;
    void writeCache(userId, (to) =>
      to.keepOnlyPhotos(userId, "public", remaining)
    );
  };

  /** Moves a photo to the front of the most recently used ones. */
  const markPhotoUsed = async (used: GalleryPhoto): Promise<void> => {
    const { id } = used;
    const userId = login.userId.peek();
    if (!userId) return;
    try {
      // This saves the whole entry again, which would bring back a photo that
      // was deleted on another device meanwhile, without its file.
      const saved = await os.getData(userId, id);
      if (!saved.success) {
        if (saved.errorCode !== "data_not_found") {
          throw new Error(saved.errorCode);
        }
        forgetPhoto(userId, used);
        return;
      }
      if (!isSignedInAs(userId)) return;
      const isPublic = photos.peek().find((photo) => photo.id === id);
      const isPrivate = privatePhotos.peek().find((photo) => photo.id === id);
      if (isPublic) {
        await rememberPhoto(isPublic.url);
      } else if (isPrivate) {
        const used = { ...isPrivate, lastUsedAtMs: Date.now() };
        setPrivatePhotos(userId, prependPhoto(privatePhotos.peek(), used));
        const recorded = await os.recordData(userId, id, used, {
          marker: PRIVATE_GALLERY_MARKER,
        });
        if (recorded?.success === false) throw new Error(recorded.errorCode);
      }
    } catch (error) {
      console.warn("Couldn't save when a photo was last used.", error);
    }
  };

  /**
   * Removes a photo from the gallery and deletes its file.
   *
   * The file goes first so a failure part-way is recoverable: a gallery entry
   * left pointing at a missing file can be deleted again, whereas a file left
   * behind after its entry is gone could never be reached. A server answer of
   * "not found" or "not yours" for the file is not an error here — a photo
   * remembered from a URL that was never uploaded to this account has no file
   * to remove — so only a request that never got an answer stops the delete.
   * A private photo always has a file here, so for one of those a refusal
   * stops it too.
   */
  const deletePhoto = async (photo: GalleryPhoto): Promise<void> => {
    const userId = login.userId.value;
    if (!userId) {
      throw new Error("Cannot delete a photo while signed out.");
    }
    const fileResult = await os.eraseFile(userId, photo.url);
    if (!fileResult.success) {
      console.error("Failed to erase gallery photo file:", fileResult);
      if (
        photo.visibility === "private" &&
        fileResult.errorCode !== "file_not_found"
      ) {
        throw new Error(`Failed to delete photo: ${fileResult.errorCode}`);
      }
    }
    const result = await os.eraseData(userId, photo.id);
    // An entry that is already gone (deleted elsewhere) counts as deleted.
    if (!result.success && result.errorCode !== "data_not_found") {
      throw new Error(`Failed to delete photo: ${result.errorCode}`);
    }
    forgetPhoto(userId, photo);
  };

  /**
   * Puts a photo URL in Recent uploads (or moves it to the front if it is
   * already there) so recently used photos stay easy to reuse.
   */
  const rememberPhoto = async (url: string): Promise<GalleryPhoto | null> => {
    const userId = login.userId.value;
    const trimmed = url.trim();
    if (!userId || !trimmed) {
      return null;
    }
    const photo = await rememberPhotoInGallery(
      os,
      userId,
      trimmed,
      photos.peek()
    );
    photos.value = commitPhotos(userId, prependPhoto(photos.peek(), photo));
    return photo;
  };

  /**
   * The common save path for user photos (covers, and later anything else).
   * Uploads the file, records it in the gallery, and returns the stored photo.
   */
  const savePhoto = async (file: File): Promise<GalleryPhoto> => {
    const userId = login.userId.value;
    if (!userId) {
      throw new Error("Cannot save a photo while signed out.");
    }
    const url = await uploadPublicFile(os, userId, file);
    const photo = await rememberPhoto(url);
    if (!photo) {
      throw new Error("Cannot save a photo while signed out.");
    }
    return photo;
  };

  effect(() => {
    void syncPhotos();
  });

  // One person's private photos must not be on screen, or left on the device,
  // for the next.
  effect(() => {
    const userId = login.userId.value;
    batch(() => {
      privatePhotos.value = [];
      privatePhotosStatus.value = "idle";
    });
    cache?.keepOnlyUser(userId).catch((error: unknown) => {
      console.error("Couldn't clear the photo cache.", error);
    });
  });

  return {
    userId: login.userId,
    photos,
    privatePhotos,
    privatePhotosStatus,
    isLoading,
    savePhoto,
    rememberPhoto,
    deletePhoto,
    syncPhotos,
    syncPrivatePhotos,
    savePrivatePhoto,
    readPhoto,
    markPhotoUsed,
  };
}
