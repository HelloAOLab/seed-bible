import {
  createDatabaseConnection,
  requestToPromise,
  transactionToPromise,
} from "./indexedDbUtils";
import type { GalleryPhoto } from "./userGallerySchema";

/**
 * Copies of the signed-in user's photos on this device, so they don't have to
 * be downloaded each time they're shown.
 *
 * Some of these photos are private, so nothing here may outlive the session:
 * `keepOnlyUser` runs whenever the signed-in user changes, sign-out included.
 *
 * It has a database of its own because raising the version of a shared one
 * locks out tabs that still have the old version open.
 */
export interface UserPhotoCache {
  /** The user's private photos as last listed, or null if they never were. */
  readList(userId: string): Promise<GalleryPhoto[] | null>;
  writeList(userId: string, photos: readonly GalleryPhoto[]): Promise<void>;
  readFile(userId: string, photo: GalleryPhoto): Promise<Blob | null>;
  writeFile(userId: string, photo: GalleryPhoto, file: Blob): Promise<void>;
  /**
   * Drops the files of the user's private (or public) photos that aren't in
   * `photos`: they were deleted, maybe on another device.
   */
  keepOnlyPhotos(
    userId: string,
    kind: PhotoKind,
    photos: readonly GalleryPhoto[]
  ): Promise<void>;
  /** Drops everything that isn't `userId`'s; null drops it all. */
  keepOnlyUser(userId: string | null): Promise<void>;
}

export type PhotoKind = "private" | "public";

/** Past this, the files saved longest ago make room for new ones. */
export const MAX_CACHED_PHOTO_BYTES = 100 * 1024 * 1024;

const DB_NAME = "seed-bible-user-photos";
const DB_VERSION = 1;
const LISTS = "lists";
const FILES = "files";
/** Ends with the size, so space can be added up without reading any file. */
const AGE_INDEX = "age";
const KIND_INDEX = "kind";

interface StoredFile {
  key: string;
  userId: string;
  kind: PhotoKind;
  savedAtMs: number;
  size: number;
  type: string;
  /** Not a Blob: Safari has lost stored ones. */
  bytes: ArrayBuffer;
}

const kindOf = (photo: GalleryPhoto): PhotoKind => photo.visibility ?? "public";
const keyOf = (userId: string, photo: GalleryPhoto) => `${userId}/${photo.id}`;

/** Null where there's no IndexedDB, such as on the server. */
export function createUserPhotoCache(
  maxBytes = MAX_CACHED_PHOTO_BYTES
): UserPhotoCache | null {
  if (typeof indexedDB === "undefined") return null;

  const connection = createDatabaseConnection(
    DB_NAME,
    DB_VERSION,
    (database) => {
      database.createObjectStore(LISTS);
      const files = database.createObjectStore(FILES, { keyPath: "key" });
      files.createIndex(AGE_INDEX, ["userId", "savedAtMs", "size"]);
      files.createIndex(KIND_INDEX, ["userId", "kind"]);
    }
  );

  const makeRoom = async (files: IDBObjectStore, userId: string) => {
    let total = 0;
    const request = files
      .index(AGE_INDEX)
      // Newest first. An array sorts after any number, so this is all times.
      .openKeyCursor(IDBKeyRange.bound([userId], [userId, []]), "prev");
    let cursor = await requestToPromise(request);
    while (cursor) {
      total += (cursor.key as [string, number, number])[2];
      if (total > maxBytes) files.delete(cursor.primaryKey);
      cursor.continue();
      cursor = await requestToPromise(request);
    }
  };

  return {
    async readList(userId) {
      const transaction = await connection.transaction(LISTS, "readonly");
      const list: GalleryPhoto[] | undefined = await requestToPromise(
        transaction.objectStore(LISTS).get(userId)
      );
      return list ?? null;
    },

    async writeList(userId, photos) {
      const transaction = await connection.transaction(LISTS, "readwrite");
      transaction.objectStore(LISTS).put([...photos], userId);
      await transactionToPromise(transaction);
    },

    async readFile(userId, photo) {
      const transaction = await connection.transaction(FILES, "readonly");
      const stored: StoredFile | undefined = await requestToPromise(
        transaction.objectStore(FILES).get(keyOf(userId, photo))
      );
      return stored ? new Blob([stored.bytes], { type: stored.type }) : null;
    },

    async writeFile(userId, photo, file) {
      if (file.size > maxBytes) return;
      const stored: StoredFile = {
        key: keyOf(userId, photo),
        userId,
        kind: kindOf(photo),
        savedAtMs: Date.now(),
        size: file.size,
        type: file.type,
        bytes: await file.arrayBuffer(),
      };
      const transaction = await connection.transaction(FILES, "readwrite");
      const files = transaction.objectStore(FILES);
      files.put(stored);
      await makeRoom(files, userId);
      await transactionToPromise(transaction);
    },

    async keepOnlyPhotos(userId, kind, photos) {
      const kept = new Set<IDBValidKey>(photos.map((p) => keyOf(userId, p)));
      const transaction = await connection.transaction(FILES, "readwrite");
      const files = transaction.objectStore(FILES);
      const keys = await requestToPromise(
        files.index(KIND_INDEX).getAllKeys([userId, kind])
      );
      for (const key of keys) {
        if (!kept.has(key)) files.delete(key);
      }
      await transactionToPromise(transaction);
    },

    async keepOnlyUser(userId) {
      const transaction = await connection.transaction(
        [LISTS, FILES],
        "readwrite"
      );
      const lists = transaction.objectStore(LISTS);
      const files = transaction.objectStore(FILES);
      if (userId === null) {
        lists.clear();
        files.clear();
      } else {
        for (const key of await requestToPromise(lists.getAllKeys())) {
          if (key !== userId) lists.delete(key);
        }
        for (const key of await requestToPromise(files.getAllKeys())) {
          if (!String(key).startsWith(`${userId}/`)) files.delete(key);
        }
      }
      await transactionToPromise(transaction);
    },
  };
}

/** Keeps photos only until the page closes. For tests, which have no IndexedDB. */
export function createInMemoryUserPhotoCache(): UserPhotoCache {
  const lists = new Map<string, GalleryPhoto[]>();
  const files = new Map<string, { file: Blob; kind: PhotoKind }>();
  return {
    readList: async (userId) => lists.get(userId) ?? null,
    writeList: async (userId, photos) => {
      lists.set(userId, [...photos]);
    },
    readFile: async (userId, photo) =>
      files.get(keyOf(userId, photo))?.file ?? null,
    writeFile: async (userId, photo, file) => {
      files.set(keyOf(userId, photo), { file, kind: kindOf(photo) });
    },
    keepOnlyPhotos: async (userId, kind, photos) => {
      const kept = new Set(photos.map((p) => keyOf(userId, p)));
      for (const [key, stored] of [...files]) {
        if (
          key.startsWith(`${userId}/`) &&
          stored.kind === kind &&
          !kept.has(key)
        ) {
          files.delete(key);
        }
      }
    },
    keepOnlyUser: async (userId) => {
      for (const key of [...lists.keys()]) {
        if (key !== userId) lists.delete(key);
      }
      for (const key of [...files.keys()]) {
        if (!key.startsWith(`${userId}/`)) files.delete(key);
      }
    },
  };
}
