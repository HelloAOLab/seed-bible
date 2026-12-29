// Takes out what a camera or an editor noted in a picture (where and when it
// was taken, on which device) without re-encoding it. Used before a private
// photo is copied to a public file.
import { ImageInputError, type LoadedImage } from "./images";

type Bytes = Uint8Array<ArrayBuffer>;

/** Whether `text` is at `offset`, compared as plain ASCII. */
function hasText(bytes: Bytes, offset: number, text: string): boolean {
  return [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
}

function concat(parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function unreadable(): never {
  throw new ImageInputError(
    "That image’s file is damaged, so its hidden camera details can’t be removed. It wasn’t made public."
  );
}

/** `length` bytes from `start`, refusing a file that ends before that. */
function take(bytes: Bytes, start: number, length: number): Bytes {
  if (length < 0 || start + length > bytes.length) unreadable();
  return bytes.subarray(start, start + length);
}

const ORIENTATION_TAG = 0x0112;

/** Which way up the picture goes (1 to 8), from its EXIF data. */
function readOrientation(tiff: Bytes): number {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  try {
    const little = view.getUint16(0) === 0x4949;
    const directory = view.getUint32(4, little);
    const count = view.getUint16(directory, little);
    for (let i = 0; i < count; i++) {
      const entry = directory + 2 + i * 12;
      if (view.getUint16(entry, little) === ORIENTATION_TAG) {
        const value = view.getUint16(entry + 8, little);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch {
    // Damaged EXIF data, which no reader could use either.
  }
  return 1;
}

/** EXIF data that says only which way up the picture goes. */
function orientationOnly(orientation: number): Bytes {
  const tiff = new Uint8Array(26);
  const view = new DataView(tiff.buffer);
  view.setUint32(0, 0x4d4d002a);
  view.setUint32(4, 8);
  view.setUint16(8, 1);
  view.setUint16(10, ORIENTATION_TAG);
  view.setUint16(12, 3);
  view.setUint32(14, 1);
  view.setUint16(18, orientation);
  return tiff;
}

const EXIF_LABEL = "Exif\0\0";

function cleanJpeg(bytes: Bytes): Bytes {
  const kept: Bytes[] = [take(bytes, 0, 2)];
  let offset = 2;
  let orientation = 1;
  for (;;) {
    if (bytes[offset] !== 0xff) unreadable();
    // Any number of 0xff may come before a marker.
    while (bytes[offset + 1] === 0xff) offset++;
    const marker = bytes[offset + 1];
    if (marker === undefined) unreadable();
    if (marker === 0xd9) {
      kept.push(take(bytes, offset, 2));
      break;
    }
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (length < 2) unreadable();
    const segment = take(bytes, offset, 2 + length);
    offset += segment.length;
    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (marker === 0xe1 && hasText(segment, 4, EXIF_LABEL)) {
      orientation = readOrientation(segment.subarray(10));
    }
    // Of the application data, only what changes how the picture looks: the
    // JFIF header, the color profile, and Adobe's color transform.
    const isNeeded =
      marker === 0xe0
        ? hasText(segment, 4, "JFIF\0")
        : marker === 0xe2
          ? hasText(segment, 4, "ICC_PROFILE\0")
          : marker === 0xee && hasText(segment, 4, "Adobe");
    if (isApp ? isNeeded : marker !== 0xfe) kept.push(segment);
    if (marker !== 0xda) continue;
    // The picture itself follows, up to the next real marker.
    const start = offset;
    for (;;) {
      const next = bytes.indexOf(0xff, offset);
      if (next === -1 || next + 1 >= bytes.length) unreadable();
      const after = bytes[next + 1]!;
      offset = next;
      const isData = after === 0 || (after >= 0xd0 && after <= 0xd7);
      if (!isData && after !== 0xff) break;
      offset += isData ? 2 : 1;
    }
    kept.push(bytes.subarray(start, offset));
  }
  if (orientation !== 1) {
    const tiff = orientationOnly(orientation);
    const label = new TextEncoder().encode(EXIF_LABEL);
    const length = 2 + label.length + tiff.length;
    kept.splice(
      1,
      0,
      concat([
        Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff]),
        label,
        tiff,
      ])
    );
  }
  return concat(kept);
}

/** The parts of a PNG that draw it; the rest is text, dates and EXIF data. */
const PNG_PARTS = new Set(
  "IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP cICP sBIT bKGD pHYs acTL fcTL fdAT".split(
    " "
  )
);

function cleanPng(bytes: Bytes): Bytes {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Bytes[] = [take(bytes, 0, 8)];
  let offset = 8;
  for (;;) {
    take(bytes, offset, 12);
    const chunk = take(bytes, offset, 12 + view.getUint32(offset));
    const name = String.fromCharCode(...chunk.subarray(4, 8));
    if (PNG_PARTS.has(name)) kept.push(chunk);
    if (name === "IEND") return concat(kept);
    offset += chunk.length;
  }
}

const WEBP_PARTS = new Set(["VP8 ", "VP8L", "ALPH", "ANIM", "ANMF", "ICCP"]);
const WEBP_HAS_EXIF = 0x08;
const WEBP_HAS_XMP = 0x04;

function cleanWebp(bytes: Bytes): Bytes {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Bytes[] = [];
  let header: Bytes | null = null;
  let orientation = 1;
  const end = take(bytes, 0, 8 + view.getUint32(4, true)).length;
  for (let offset = 12; offset < end; ) {
    take(bytes, offset, 8);
    const size = view.getUint32(offset + 4, true);
    // Chunks start on even bytes.
    const chunk = take(bytes, offset, 8 + size + (size % 2));
    const name = String.fromCharCode(...chunk.subarray(0, 4));
    if (name === "VP8X") kept.push((header = chunk.slice()));
    else if (WEBP_PARTS.has(name)) kept.push(chunk);
    else if (name === "EXIF") {
      const skip = hasText(chunk, 8, EXIF_LABEL) ? 14 : 8;
      orientation = readOrientation(chunk.subarray(skip));
    }
    offset += chunk.length;
  }
  if (header) {
    header[8]! &= ~(WEBP_HAS_EXIF | WEBP_HAS_XMP);
    if (orientation !== 1) {
      header[8]! |= WEBP_HAS_EXIF;
      const tiff = orientationOnly(orientation);
      const label = new TextEncoder().encode("EXIF");
      kept.push(concat([label, Uint8Array.from([tiff.length, 0, 0, 0]), tiff]));
    }
  }
  const body = concat(kept);
  if (body.length === 0) unreadable();
  const start = bytes.slice(0, 12);
  new DataView(start.buffer).setUint32(4, 4 + body.length, true);
  return concat([start, body]);
}

function cleanGif(bytes: Bytes): Bytes {
  const colorTable = (flags: number) =>
    flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
  /** Where the run of length-prefixed blocks at `offset` ends. */
  const afterBlocks = (offset: number) => {
    for (;;) {
      const size = take(bytes, offset, 1)[0]!;
      offset += 1 + size;
      if (size === 0) return offset;
    }
  };
  let offset = 13 + colorTable(take(bytes, 0, 13)[10]!);
  const kept: Bytes[] = [take(bytes, 0, offset)];
  for (;;) {
    const start = offset;
    const kind = take(bytes, offset, 1)[0]!;
    if (kind === 0x3b) {
      kept.push(take(bytes, start, 1));
      return concat(kept);
    }
    if (kind === 0x2c) {
      const flags = take(bytes, offset, 10)[9]!;
      offset = afterBlocks(offset + 11 + colorTable(flags));
      kept.push(take(bytes, start, offset - start));
      continue;
    }
    if (kind !== 0x21) unreadable();
    const label = take(bytes, offset, 2)[1]!;
    offset = afterBlocks(offset + 2);
    // Comments go, and so does application data other than the loop count.
    const isNeeded =
      label === 0xff
        ? hasText(bytes, start + 3, "NETSCAPE2.0")
        : label !== 0xfe;
    if (isNeeded) kept.push(take(bytes, start, offset - start));
  }
}

/**
 * The same picture without its hidden details, or anything stored after it.
 * Only which way up it goes is kept. Refuses a file it can't follow, rather
 * than let details through.
 */
export function withoutPhotoMetadata(image: LoadedImage): LoadedImage {
  const clean = {
    "image/jpeg": cleanJpeg,
    "image/png": cleanPng,
    "image/webp": cleanWebp,
    "image/gif": cleanGif,
  }[image.mimeType];
  if (!clean) unreadable();
  return { bytes: clean(image.bytes), mimeType: image.mimeType };
}
