import { nativeFiles } from "../../app/nativeFiles";
import { download } from "../../app/utils";
import type { VerseImageBackground } from "./drawVerseImage";
import { VERSE_IMAGE_SIZES } from "./verseImageLayout";

const IMAGE_TYPE = "image/png";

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
 * Reads a picture the person picked. Rejects when it isn't one this browser
 * can open. It stays on the device.
 */
export async function loadUploadedPhoto(
  file: File
): Promise<VerseImageBackground> {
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

export function canvasToFile(
  canvas: HTMLCanvasElement,
  name: string
): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Could not encode the image."));
        return;
      }
      resolve(new File([blob], `${name}.png`, { type: IMAGE_TYPE }));
    }, IMAGE_TYPE);
  });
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
