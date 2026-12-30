// Reads and changes a Custom Branding's content library on Seed Bible's
// records server, the way the Seed Bible app does.
import type { LocatedCustomization } from "./branding";
import {
  SeedBibleError,
  fail,
  unwrap,
  type BrandingService,
} from "./branding-service";
import type {
  ImportItemInput,
  ImportProgress,
  PlaylistLookup,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import type { ContentImportService } from "../../../packages/seed-bible/seed-bible/managers/customContent/importClient";
import {
  CONTENT_ITEM_MARKER,
  CONTENT_LIBRARY_MARKER,
  CONTENT_MANIFEST_ADDRESS,
  CONTENT_RECORD_PREFIX,
  contentItemAddress,
  type ContentChapterIndex,
  type ContentItem,
  type ContentLibraryManifest,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  ContentLibraryError,
  publishChapters,
  readChapterIndex,
  type ContentRecordStore,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/publish";
import { affectedChapterKeys } from "../../../packages/seed-bible/seed-bible/managers/customContent/chapterIndex";
import {
  storedContentItemSchema,
  storedManifestSchema,
} from "./content-library";
import { DEAD_SESSION_ERROR_CODES } from "./seed-bible-records";

/** An open library: its branding, record and manifest. */
export interface OpenLibrary {
  located: LocatedCustomization;
  recordName: string;
  manifest: ContentLibraryManifest;
}

export interface LinkPreview {
  title?: string;
  description?: string;
  image?: string;
  author?: string;
}

export interface ContentServiceOptions {
  brandings: BrandingService;
  /**
   * Seed Bible's content import service, when this server has one, with the
   * signed-in user's session key that every call to it acts as.
   */
  importService?: { client: ContentImportService; sessionKey: string };
}

/** Items read or saved at once by a change to many of them. */
const PARALLEL_ITEM_REQUESTS = 6;

/**
 * Most items read one by one. The records server lists a library a short
 * page at a time, one page after another, so for a few items asking for
 * each (several at once) is much quicker; past this, listing wins.
 */
const MAX_ITEMS_READ_BY_ID = 50;

async function inParallel<T, R>(
  values: readonly T[],
  limit: number,
  run: (value: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(values.length);
  let next = 0;
  const lane = async () => {
    while (next < values.length) {
      const index = next++;
      results[index] = await run(values[index]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, lane)
  );
  return results;
}

/**
 * Runs `run` on every item, several at once. One that fails doesn't stop the
 * others (those already running would carry on regardless): it's returned
 * under `failed`, with why.
 */
async function eachItem(
  items: readonly ContentItem[],
  run: (item: ContentItem) => Promise<void>
): Promise<{
  done: ContentItem[];
  failed: { item: ContentItem; error: unknown }[];
}> {
  const results = await inParallel(
    items,
    PARALLEL_ITEM_REQUESTS,
    async (item) => {
      try {
        await run(item);
        return { item };
      } catch (error) {
        return { item, error: error ?? new Error("Something went wrong.") };
      }
    }
  );
  return {
    done: results.filter((r) => !("error" in r)).map((r) => r.item),
    failed: results.flatMap((r) =>
      "error" in r ? [{ item: r.item, error: r.error }] : []
    ),
  };
}

function cleanText(value: string | undefined, max: number): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

export class ContentService {
  readonly brandings: BrandingService;
  private readonly importService: ContentServiceOptions["importService"];

  constructor(options: ContentServiceOptions) {
    this.brandings = options.brandings;
    this.importService = options.importService;
  }

  get hasImportService(): boolean {
    return !!this.importService;
  }

  private get client() {
    return this.brandings.client;
  }

  now(): number {
    return this.brandings.timestamp();
  }

  newId(prefix: string): string {
    return this.brandings.generateId(prefix);
  }

  /** CasualOS errors become errors people can act on. */
  private failed(error: unknown, doing: string): never {
    if (error instanceof ContentLibraryError) {
      if (DEAD_SESSION_ERROR_CODES.has(error.code)) {
        fail({ errorCode: error.code, errorMessage: error.message }, doing);
      }
      throw new SeedBibleError(error.code, error.message);
    }
    throw error;
  }

  /** The data calls publishing makes, through this account's client. */
  get store(): ContentRecordStore {
    const client = this.client;
    return {
      getData: (record, address) => client.getData(record, address),
      recordData: (record, address, data, marker) =>
        client.recordData(record, address, data, [marker]),
      eraseData: (record, address) => client.eraseData(record, address),
      listByMarker: async (record, marker) => {
        const result = await client.listAllDataByMarker(record, marker);
        if (!result.success) {
          throw new ContentLibraryError(
            result.errorCode,
            `The content library couldn't be read: ${result.errorMessage}`
          );
        }
        return result.items;
      },
    };
  }

  /** The branding's library, or an error saying to create one. */
  async open(brandingRef: string): Promise<OpenLibrary> {
    const located = await this.brandings.get(brandingRef);
    const recordName = located.customization.contentRecordName;
    if (!recordName) {
      throw new SeedBibleError(
        "no_library",
        `"${located.customization.name}" has no content library yet. Create one with createContentLibrary().`
      );
    }
    const result = await this.client.getData(
      recordName,
      CONTENT_MANIFEST_ADDRESS
    );
    if (!result.success) {
      if (result.errorCode === "data_not_found") {
        throw new SeedBibleError(
          "library_not_found",
          `"${located.customization.name}"'s content library couldn't be found; it may have been deleted. Open the branding in Seed Bible to check it.`
        );
      }
      fail(result, "open the content library");
    }
    const parsed = storedManifestSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new SeedBibleError(
        "invalid_library",
        "This content library is saved in a form this server doesn’t understand. Open it in Seed Bible instead."
      );
    }
    return { located, recordName, manifest: parsed.data };
  }

  async create(
    brandingRef: string,
    options: {
      name?: string;
      defaultAuthor?: string;
      categories?: string[];
    }
  ): Promise<OpenLibrary> {
    const located = await this.brandings.get(brandingRef);
    const { customization } = located;
    if (customization.contentRecordName) {
      throw new SeedBibleError(
        "library_exists",
        `"${customization.name}" already has a content library.`
      );
    }
    if (located.role === "member") {
      throw new SeedBibleError(
        "not_authorized",
        `Only an admin of "${customization.name}"'s team can create its content library.`
      );
    }
    const recordName = `${CONTENT_RECORD_PREFIX}${this.brandings.uuid()}`;
    // A shared branding's library belongs to its studio too.
    unwrap(
      await this.client.createRecord(
        recordName,
        located.recordName === this.brandings.userId
          ? { ownerId: this.brandings.userId }
          : { studioId: located.recordName }
      ),
      "create the content library"
    );
    const now = this.now();
    const seen = new Set<string>();
    const manifest: ContentLibraryManifest = {
      schemaVersion: 1,
      name: (options.name?.trim() || customization.name).slice(0, 200),
      customizationLocator: `${located.recordName}.${customization.id}`,
      ...(options.defaultAuthor?.trim()
        ? { defaultAuthor: options.defaultAuthor.trim().slice(0, 200) }
        : {}),
      categories: (options.categories ?? [])
        .map((name) => name.trim().slice(0, 100))
        .filter((name) => {
          const key = name.toLowerCase();
          if (!name || seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((name) => ({ id: this.newId("cat"), name })),
      updatedAt: now,
    };
    await this.writeManifest(recordName, manifest);
    const updated = await this.brandings.update(
      customization.id,
      (current) => ({ ...current, contentRecordName: recordName })
    );
    return { located: updated, recordName, manifest };
  }

  async writeManifest(
    recordName: string,
    manifest: ContentLibraryManifest
  ): Promise<void> {
    unwrap(
      await this.client.recordData(
        recordName,
        CONTENT_MANIFEST_ADDRESS,
        manifest,
        [CONTENT_LIBRARY_MARKER]
      ),
      "save the content library"
    );
  }

  /** Every item in the library that parses. */
  async loadItems(recordName: string): Promise<ContentItem[]> {
    const result = await this.client.listAllDataByMarker(
      recordName,
      CONTENT_ITEM_MARKER
    );
    if (!result.success) fail(result, "read the content library");
    const items: ContentItem[] = [];
    for (const entry of result.items) {
      const parsed = storedContentItemSchema.safeParse(entry.data);
      if (parsed.success) items.push(parsed.data);
    }
    return items.sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * The items a change to `ids` needs. With the import service, publishing
   * reads the library itself, so only those items are read; without it,
   * publishing here needs every item, so the whole library is. Ids that
   * aren't in the library are left out.
   */
  async loadItemsFor(
    recordName: string,
    ids: readonly string[]
  ): Promise<ContentItem[]> {
    const unique = [...new Set(ids)];
    if (!this.importService || unique.length > MAX_ITEMS_READ_BY_ID) {
      return this.loadItems(recordName);
    }
    const read = await inParallel(unique, PARALLEL_ITEM_REQUESTS, (id) =>
      this.loadItem(recordName, id)
    );
    return read.filter((item): item is ContentItem => item !== null);
  }

  /** One item, or null when the library has none with this id. */
  async loadItem(recordName: string, id: string): Promise<ContentItem | null> {
    const result = await this.client.getData(
      recordName,
      contentItemAddress(id)
    );
    if (!result.success) {
      if (result.errorCode === "data_not_found") return null;
      fail(result, "read the content library");
    }
    const parsed = storedContentItemSchema.safeParse(result.data);
    return parsed.success ? parsed.data : null;
  }

  async chapterIndex(recordName: string): Promise<ContentChapterIndex> {
    try {
      return await readChapterIndex(this.store, recordName);
    } catch (error) {
      this.failed(error, "read the content library");
    }
  }

  /** Saves `items`; those that couldn't be saved are under `failed`. */
  async writeItems(
    recordName: string,
    items: readonly ContentItem[]
  ): Promise<{
    saved: ContentItem[];
    failed: { item: ContentItem; error: unknown }[];
  }> {
    const { done, failed } = await eachItem(items, async (item) => {
      const parsed = storedContentItemSchema.safeParse(item);
      if (!parsed.success) {
        throw new SeedBibleError(
          "invalid_item",
          `The item "${item.title || item.url}" isn't valid: ${parsed.error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; ")}`
        );
      }
      unwrap(
        await this.client.recordData(
          recordName,
          contentItemAddress(item.id),
          parsed.data,
          [CONTENT_ITEM_MARKER]
        ),
        `save "${item.title || item.url}"`
      );
    });
    return { saved: done, failed };
  }

  /** Deletes `items`; those that couldn't be deleted are under `failed`. */
  async eraseItems(
    recordName: string,
    items: readonly ContentItem[]
  ): Promise<{
    erased: ContentItem[];
    failed: { item: ContentItem; error: unknown }[];
  }> {
    const { done, failed } = await eachItem(items, async (item) => {
      const erased = await this.client.eraseData(
        recordName,
        contentItemAddress(item.id)
      );
      if (!erased.success && erased.errorCode !== "data_not_found") {
        fail(erased, `delete "${item.title || item.url}"`);
      }
    });
    return { erased: done, failed };
  }

  /**
   * Rebuilds the chapters readers see. `changes` are the items before and
   * after this edit. `items` is every item in the library as it is now; it's
   * only read when publishing here, without the import service, so with the
   * service it may hold just the changed ones (see {@link loadItemsFor}).
   */
  async publish(
    library: OpenLibrary,
    options: {
      items: readonly ContentItem[];
      changes?: readonly [ContentItem | undefined, ContentItem | undefined][];
      full?: boolean;
    }
  ): Promise<ContentChapterIndex | null> {
    const keys = new Set<string>();
    for (const [before, after] of options.changes ?? []) {
      for (const key of affectedChapterKeys(before, after)) keys.add(key);
    }
    if (!options.full && keys.size === 0) return null;
    try {
      if (this.importService) {
        // The service is the library's single writer when it's set up.
        const { client, sessionKey } = this.importService;
        return await client.publish(sessionKey, {
          contentRecordName: library.recordName,
          ...(options.full ? { full: true } : { keys: [...keys] }),
        });
      }
      return await publishChapters(this.store, library.recordName, {
        items: options.items,
        keys,
        full: options.full,
        defaultAuthor: library.manifest.defaultAuthor,
        now: this.now(),
      });
    } catch (error) {
      this.failed(error, "publish the content library");
    }
  }

  /** Fills in the library's default author on a published item without one. */
  withDefaultAuthor(library: OpenLibrary, item: ContentItem): ContentItem {
    const fallback = library.manifest.defaultAuthor?.trim();
    return item.status === "published" && !item.author?.trim() && fallback
      ? { ...item, author: fallback }
      : item;
  }

  /** The page's title, description, image and author, as Seed Bible previews links. */
  async linkPreview(url: string): Promise<LinkPreview | null> {
    const result = await this.client.getLinkPreview(url);
    if (!result.success) return null;
    const image = result.imageUrl?.trim();
    const preview: LinkPreview = {
      title: cleanText(result.title, 300),
      description: cleanText(result.description, 2000),
      image: image && /^https:\/\//i.test(image) ? image : undefined,
      author: cleanText(result.meta?.author_name ?? result.meta?.author, 200),
    };
    return Object.values(preview).some(Boolean) ? preview : null;
  }

  async getPlaylist(playlistId: string): Promise<PlaylistLookup> {
    if (!this.importService) {
      throw new SeedBibleError(
        "playlist_unavailable",
        "Importing YouTube playlists isn’t set up on this server (it needs CONTENT_IMPORT_URL). Add the videos with addContentFromLinks() instead."
      );
    }
    const { client, sessionKey } = this.importService;
    try {
      return await client.getPlaylist(sessionKey, playlistId);
    } catch (error) {
      this.failed(error, "read the playlist");
    }
  }

  async activeImport(recordName: string): Promise<ImportProgress | null> {
    if (!this.importService) return null;
    const { client, sessionKey } = this.importService;
    try {
      return await client.findActiveImport(sessionKey, recordName);
    } catch (error) {
      this.failed(error, "check the import");
    }
  }

  async startImport(
    library: OpenLibrary,
    items: ImportItemInput[]
  ): Promise<ImportProgress> {
    if (!this.importService) {
      throw new SeedBibleError(
        "import_unavailable",
        "Importing in the background isn’t set up on this server."
      );
    }
    const { client, sessionKey } = this.importService;
    try {
      return await client.startImport(sessionKey, {
        contentRecordName: library.recordName,
        // A shared branding's imports then run as its studio's own account,
        // so they don't stop when this sign-in ends.
        studioId: library.located.customization.studioId,
        items,
      });
    } catch (error) {
      if (
        error instanceof ContentLibraryError &&
        error.code === "import_running"
      ) {
        throw new SeedBibleError(
          error.code,
          "This library already has an import running. Check it with getContentImportStatus(), and wait for it to finish or cancel it."
        );
      }
      this.failed(error, "start the import");
    }
  }

  async cancelImport(id: string): Promise<ImportProgress> {
    try {
      const { client, sessionKey } = this.importService!;
      return await client.cancelImport(sessionKey, id);
    } catch (error) {
      this.failed(error, "cancel the import");
    }
  }
}
