import { nativeFiles } from "../../app/nativeFiles";
import { download } from "../../app/utils";
import type { VerseImageBackground } from "./drawVerseImage";
import { VERSE_IMAGE_SIZES } from "./verseImageLayout";

const IMAGE_TYPE = "image/png";
const PHOTO_TYPE = "image/jpeg";
const PHOTO_QUALITY = 0.9;
/** The longest side of the small copy kept with a saved photo. */
const THUMBNAIL_SIDE = 360;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // The photos come from the asset host, another origin. Without this the
    // browser refuses to export a canvas they were drawn on.
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load image: ${url}`));
    image.src = url;
  });
}

interface PhotoSize {
  width: number;
  height: number;
}

/** Loads a gallery photo to draw behind the text. */
export async function loadPhoto(url: string): Promise<VerseImageBackground> {
  const image = await loadImage(url);
  return {
    kind: "photo",
    image,
    width: image.naturalWidth,
    height: image.naturalHeight,
  };
}

/**
 * Reads a picture the person picked, or one they saved before. Rejects when it
 * isn't one this browser can open. Reading it doesn't send it anywhere.
 */
export async function loadUploadedPhoto(
  file: Blob
): Promise<{ kind: "photo"; image: HTMLCanvasElement } & PhotoSize> {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const { naturalWidth, naturalHeight } = image;
    if (!naturalWidth || !naturalHeight) {
      throw new Error("The picture has no size.");
    }
    // A phone photo is many times bigger than the largest shape. Shrinking it
    // once keeps each redraw of the preview quick.
    const { width, height } = VERSE_IMAGE_SIZES.tall;
    const scale = Math.min(
      1,
      Math.max(width / naturalWidth, height / naturalHeight)
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(naturalWidth * scale);
    canvas.height = Math.round(naturalHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser can't draw images.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
      kind: "photo",
      image: canvas,
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("Could not encode the image.")),
      type,
      quality
    );
  });
}

export async function canvasToFile(
  canvas: HTMLCanvasElement,
  name: string
): Promise<File> {
  const blob = await encodeCanvas(canvas, IMAGE_TYPE);
  return new File([blob], `${name}.png`, { type: IMAGE_TYPE });
}

/** The photo at `scale`, on white, since a JPEG can't be see-through. */
function copyPhoto(photo: HTMLCanvasElement, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(photo.width * scale));
  canvas.height = Math.max(1, Math.round(photo.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw images.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * An uploaded photo as it's saved to the person's account. It's made from the
 * picture on screen rather than their file, which leaves out what the camera
 * noted in it, such as where it was taken.
 */
export async function photoToSave(
  photo: HTMLCanvasElement
): Promise<{ file: File; thumbnail: string }> {
  const blob = await encodeCanvas(
    copyPhoto(photo, 1),
    PHOTO_TYPE,
    PHOTO_QUALITY
  );
  const scale = Math.min(
    1,
    THUMBNAIL_SIDE / Math.max(photo.width, photo.height)
  );
  return {
    file: new File([blob], "photo.jpg", { type: PHOTO_TYPE }),
    thumbnail: copyPhoto(photo, scale).toDataURL(PHOTO_TYPE, 0.7),
  };
}

/** Whether Share can send an image, rather than only text and links. */
export function canShareImages(): boolean {
  if (nativeFiles.value) return true;
  try {
    return (
      typeof navigator.share === "function" &&
      navigator.canShare?.({
        files: [new File([""], "verse.png", { type: IMAGE_TYPE })],
      }) === true
    );
  } catch {
    return false;
  }
}

export function canCopyImages(): boolean {
  return (
    typeof ClipboardItem !== "undefined" &&
    typeof navigator.clipboard?.write === "function"
  );
}

/**
 * Opens the share sheet with the image. When the browser refuses, the image
 * is downloaded instead, so the person still ends up with it.
 */
export async function shareImage(
  file: File
): Promise<"shared" | "cancelled" | "downloaded"> {
  if (nativeFiles.value) return nativeFiles.value.share(file);
  try {
    await navigator.share({ files: [file] });
    return "shared";
  } catch (error) {
    if ((error as Error | null)?.name === "AbortError") return "cancelled";
    console.error("Failed to share the verse image.", error);
    download(file, file.name);
    return "downloaded";
  }
}

/** Saves the image to the device; see `NativeFiles.save` for the apps. */
export async function saveImage(
  file: File
): Promise<"saved" | "shared" | "cancelled" | "downloaded"> {
  if (nativeFiles.value) return nativeFiles.value.save(file);
  download(file, file.name);
  return "downloaded";
}

/**
 * Copies the image. Takes a promise because Safari only allows copying during
 * the tap itself, so the clipboard has to be asked before the image is ready.
 */
export async function copyImage(file: Promise<File>): Promise<void> {
  await navigator.clipboard.write([new ClipboardItem({ [IMAGE_TYPE]: file })]);
}
