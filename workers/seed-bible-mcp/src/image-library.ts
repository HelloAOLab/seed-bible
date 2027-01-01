// The images saved in the user's account, which the app lists under "Your
// content" and offers in its cover picker and verse image editor. Public ones
// are covers anyone can open. Private ones only open for the signed-in user.
import {
  GalleryPhotoSchema,
  PRIVATE_FILE_MARKER,
  PRIVATE_GALLERY_MARKER,
  PRIVATE_PHOTO_TRAILER_LENGTH,
  privatePhotoTrailer,
  USER_GALLERY_MARKER,
  withoutPrivatePhotoTrailer,
  type GalleryPhoto,
} from "../../../packages/seed-bible/seed-bible/managers/userGallerySchema";
import { BrandingEditError } from "./branding";
import { fail, unwrap, type BrandingService } from "./branding-service";
import { fetchImageBytes, sniffImageType, type LoadedImage } from "./images";
import { withoutPhotoMetadata } from "./photo-metadata";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const PHOTO_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

/** A public cover, and what `discardCover` needs to take it back. */
export interface UploadedCover {
  url: string;
  /** Set on a file this upload made, not one that was there before. */
  added?: { photoId: string };
}

/** An image's id, as the app and `ImageLibrary.add` make them. */
export const IMAGE_ID_PATTERN = /^photo_[\w-]+$/;

export class ImageLibrary {
  constructor(
    private readonly account: BrandingService,
    private readonly fetchImpl?: typeof fetch
  ) {}

  private async listMarked(marker: string): Promise<GalleryPhoto[]> {
    const result = await this.account.client.listAllDataByMarker(
      this.account.userId,
      marker
    );
    // Someone who has never saved anything has no record yet.
    if (!result.success && result.errorCode === "record_not_found") {
      return [];
    }
    return unwrap(result, "list your images")
      .items.map((item) => GalleryPhotoSchema.safeParse(item.data))
      .filter((parsed) => parsed.success)
      .map((parsed) => parsed.data);
  }

  /** Every image the user has, newest first. */
  async list(): Promise<GalleryPhoto[]> {
    const lists = await Promise.all(
      [PRIVATE_GALLERY_MARKER, USER_GALLERY_MARKER].map((marker) =>
        this.listMarked(marker)
      )
    );
    return lists.flat().sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  async get(id: string): Promise<GalleryPhoto> {
    const result = await this.account.client.getData(this.account.userId, id);
    const missing = new BrandingEditError(
      `There’s no image "${id}". It may have been deleted; listMyImages shows the ones there are.`
    );
    if (!result.success) {
      if (
        result.errorCode === "data_not_found" ||
        result.errorCode === "record_not_found"
      ) {
        throw missing;
      }
      fail(result, "read your image");
    }
    const parsed = GalleryPhotoSchema.safeParse(result.data);
    if (!parsed.success) throw missing;
    return parsed.data;
  }

  /** The image's own file. */
  async read(photo: GalleryPhoto): Promise<LoadedImage> {
    const bytes =
      photo.visibility === "private"
        ? withoutPrivatePhotoTrailer(
            unwrap(
              await this.account.client.readFile(
                photo.url,
                MAX_IMAGE_BYTES + PRIVATE_PHOTO_TRAILER_LENGTH
              ),
              "read your image"
            ).bytes
          )
        : await fetchImageBytes(photo.url, MAX_IMAGE_BYTES, this.fetchImpl);
    const mimeType = sniffImageType(bytes);
    if (!mimeType) {
      throw new BrandingEditError("That image’s file couldn’t be read.");
    }
    return { bytes, mimeType };
  }

  async has(id: string): Promise<boolean> {
    const result = await this.account.client.getData(this.account.userId, id);
    if (result.success) return true;
    if (
      result.errorCode === "data_not_found" ||
      result.errorCode === "record_not_found"
    ) {
      return false;
    }
    return fail(result, "read your images");
  }

  /** Saves an image only the user will be able to open. */
  async add(
    image: LoadedImage,
    options: { uuid?: string; thumbnail?: string } = {}
  ): Promise<GalleryPhoto> {
    const { client, userId } = this.account;
    const { uuid = this.account.uuid(), thumbnail } = options;
    const trailer = privatePhotoTrailer(uuid);
    const bytes = new Uint8Array(image.bytes.length + trailer.length);
    bytes.set(image.bytes);
    bytes.set(trailer, image.bytes.length);
    const { url } = unwrap(
      await client.uploadFile(userId, bytes, image.mimeType, [
        PRIVATE_FILE_MARKER,
      ]),
      "upload the image"
    );
    const now = this.account.timestamp();
    const photo: GalleryPhoto = {
      id: `photo_${uuid}`,
      url,
      createdAtMs: now,
      lastUsedAtMs: now,
      visibility: "private",
      ...(thumbnail ? { thumbnail } : {}),
    };
    const recorded = await client.recordData(userId, photo.id, photo, [
      PRIVATE_GALLERY_MARKER,
    ]);
    if (!recorded.success) {
      await this.undoSave(photo);
      fail(recorded, "save the image");
    }
    return photo;
  }

  /** A public copy of a private image, without its hidden camera details. */
  async publicCopy(photo: GalleryPhoto): Promise<UploadedCover> {
    return this.addCover(withoutPhotoMetadata(await this.read(photo)));
  }

  /**
   * Uploads a cover anyone can open, and lists it with the user's images as
   * the app does, so they can find it and delete it.
   */
  async addCover(image: LoadedImage): Promise<UploadedCover> {
    const { client, userId } = this.account;
    const { url, alreadyStored } = unwrap(
      await client.uploadFile(userId, image.bytes, image.mimeType, [
        "publicRead",
      ]),
      "upload the cover image"
    );
    if (alreadyStored) {
      const covers = await this.listMarked(USER_GALLERY_MARKER);
      if (covers.some((cover) => cover.url === url)) return { url };
    }
    const now = this.account.timestamp();
    const photo: GalleryPhoto = {
      id: `photo_${this.account.uuid()}`,
      url,
      createdAtMs: now,
      lastUsedAtMs: now,
    };
    const recorded = await client.recordData(userId, photo.id, photo, [
      USER_GALLERY_MARKER,
    ]);
    if (!recorded.success) {
      if (!alreadyStored) await this.undoSave(photo);
      fail(recorded, "save the cover image");
    }
    return alreadyStored ? { url } : { url, added: { photoId: photo.id } };
  }

  /** Takes back a cover that ended up on nothing. */
  async discardCover(cover: UploadedCover): Promise<void> {
    if (!cover.added) return;
    // While the file is there, so is its entry, so the user can delete both.
    if (!(await this.eraseFile(cover.url))) return;
    const { client, userId } = this.account;
    const erased = await client.eraseData(userId, cover.added.photoId);
    if (!erased.success) {
      console.error("Couldn't erase an unused cover's entry:", erased);
    }
  }

  /**
   * Takes back an image whose entry couldn't be saved. The save may have gone
   * through although its answer was lost, so the file is only erased once the
   * entry is known to be gone: a listed image must never be missing its file.
   */
  private async undoSave(photo: GalleryPhoto): Promise<void> {
    const { client, userId } = this.account;
    const entry = await client.eraseData(userId, photo.id);
    if (
      !entry.success &&
      entry.errorCode !== "data_not_found" &&
      entry.errorCode !== "record_not_found"
    ) {
      console.error("Couldn't take back an unsaved image:", entry);
      return;
    }
    await this.eraseFile(photo.url);
  }

  /** Erases a file no one needs. A failure is only logged. */
  private async eraseFile(url: string): Promise<boolean> {
    const erased = await this.account.client.eraseFile(
      this.account.userId,
      url
    );
    if (!erased.success) console.error("Couldn't erase a file:", erased);
    return erased.success;
  }
}
