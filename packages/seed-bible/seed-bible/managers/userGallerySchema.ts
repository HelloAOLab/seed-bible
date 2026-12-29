// The stored form of a user's photos, on its own so code outside the app (the
// MCP server) can read and add them without loading the app.
import { z } from "zod";

/** On the records of photos anyone can open, such as covers. */
export const USER_GALLERY_MARKER = "publicRead:userGallery";
/** On the records of photos only their owner can open. */
export const PRIVATE_GALLERY_MARKER = "private:userGallery";
/** On a private photo's file, so storage refuses it to everyone else. */
export const PRIVATE_FILE_MARKER = "private";

export const GalleryPhotoSchema = z.object({
  id: z.string().min(1),
  // Listed records may not be a strict URL (CasualOS file URLs vary); empty
  // strings are the only thing we cannot show.
  url: z.string().min(1).max(2048),
  createdAtMs: z.coerce.number().positive(),
  lastUsedAtMs: z.coerce.number().positive().optional(),
  /**
   * Set on a photo only its owner can open. Its `url` doesn't work in an
   * `<img>`: the file has to be asked for as the signed-in user.
   */
  visibility: z.literal("private").optional(),
  /**
   * A small copy of a private photo, as a data URL, so a list of them doesn't
   * have to download every file. One added by an assistant can have none.
   */
  thumbnail: z
    .string()
    .max(100_000)
    .regex(/^data:image\/(jpeg|png|webp);base64,/)
    .optional()
    .catch(undefined),
});

export type GalleryPhoto = z.infer<typeof GalleryPhotoSchema>;

const TRAILER_LABEL = "\nseed-bible-private:";
/** How many bytes `privatePhotoTrailer` adds to a file. */
export const PRIVATE_PHOTO_TRAILER_LENGTH = TRAILER_LABEL.length + 36;

/**
 * Goes on the end of a private photo's file, where picture formats ignore it.
 *
 * Storage keeps one copy of files with the same contents, under whichever
 * privacy the first one had. Without this, a private photo that matches a
 * public one would be public, and the other way around a cover would be a
 * picture nobody else can open.
 */
export function privatePhotoTrailer(uuid: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(TRAILER_LABEL + uuid);
}

/** A private photo's file as it was before `privatePhotoTrailer` was added. */
export function withoutPrivatePhotoTrailer(
  bytes: Uint8Array<ArrayBuffer>
): Uint8Array<ArrayBuffer> {
  const end = bytes.length - PRIVATE_PHOTO_TRAILER_LENGTH;
  if (end < 0) return bytes;
  const label = new TextDecoder().decode(
    bytes.subarray(end, end + TRAILER_LABEL.length)
  );
  return label === TRAILER_LABEL ? bytes.slice(0, end) : bytes;
}
