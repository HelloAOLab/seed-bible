import { crc32, deflateSync } from "node:zlib";
import { withoutPhotoMetadata } from "../../../workers/seed-bible-mcp/src/photo-metadata";

const SECRET = "GPS 51.5007N 0.1246W";
const ascii = (text: string) => Buffer.from(text, "latin1");
const clean = (mimeType: string, bytes: Buffer) =>
  Buffer.from(
    withoutPhotoMetadata({ mimeType, bytes: Uint8Array.from(bytes) }).bytes
  );

/** EXIF data with a picture's orientation, and a place written after it. */
function exif(orientation: number, little = false): Buffer {
  const tiff = Buffer.alloc(26);
  const u16 = (value: number, at: number) =>
    little ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at);
  const u32 = (value: number, at: number) =>
    little ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at);
  tiff.write(little ? "II" : "MM", 0, "latin1");
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(0x0112, 10);
  u16(3, 12);
  u32(1, 14);
  u16(orientation, 18);
  return Buffer.concat([tiff, ascii(SECRET)]);
}

describe("a JPEG", () => {
  const segment = (marker: number, data: Buffer) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, data]);
  };
  const start = Buffer.from([0xff, 0xd8]);
  const end = Buffer.from([0xff, 0xd9]);
  const jfif = segment(0xe0, ascii("JFIF\0\x01\x01"));
  const color = segment(0xe2, ascii("ICC_PROFILE\0\x01\x01colors"));
  const adobe = segment(0xee, ascii("Adobe\0\x64"));
  const tables = segment(0xdb, Buffer.alloc(65, 1));
  // Two scans, with an escaped 0xff and a restart marker inside the first.
  const scans = Buffer.concat([
    segment(0xda, Buffer.from([1, 1, 0])),
    Buffer.from([1, 0xff, 0x00, 2, 0xff, 0xd0, 3]),
    segment(0xda, Buffer.from([1, 1, 0])),
    Buffer.from([4, 5]),
  ]);
  const photo = (orientation: number, little = false) =>
    Buffer.concat([
      start,
      jfif,
      segment(
        0xe1,
        Buffer.concat([ascii("Exif\0\0"), exif(orientation, little)])
      ),
      segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)),
      color,
      segment(0xe2, ascii(`MPF\0${SECRET}`)),
      segment(0xed, ascii(`Photoshop 3.0\0${SECRET}`)),
      adobe,
      segment(0xfe, ascii(SECRET)),
      tables,
      scans,
      end,
      // Phones add a clip or a second picture after the first one's end.
      ascii(SECRET),
    ]);

  it("loses its hidden details, and nothing that draws it", () => {
    expect(clean("image/jpeg", photo(1))).toEqual(
      Buffer.concat([start, jfif, color, adobe, tables, scans, end])
    );
  });

  it.each([true, false])("stays the right way up (little-endian: %s)", (le) => {
    const cleaned = clean("image/jpeg", photo(6, le));

    expect(cleaned.includes(SECRET)).toBe(false);
    const at = cleaned.indexOf("Exif\0\0");
    expect(cleaned.subarray(at + 6, at + 32)).toEqual(exif(6).subarray(0, 26));
    expect(cleaned.subarray(0, 4)).toEqual(Buffer.from([255, 216, 255, 225]));
  });

  it("is refused when it's cut short, rather than let through", () => {
    const whole = photo(1);
    for (const length of [2, 40, whole.length - SECRET.length - 1]) {
      expect(() => clean("image/jpeg", whole.subarray(0, length))).toThrow(
        "damaged"
      );
    }
  });
});

describe("a PNG", () => {
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([ascii(name), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
  const header = chunk(
    "IHDR",
    Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])
  );
  const data = chunk("IDAT", deflateSync(Buffer.from([0, 1, 2, 3])));
  const end = chunk("IEND", Buffer.alloc(0));

  it("loses its text, dates and EXIF data", () => {
    const cleaned = clean(
      "image/png",
      Buffer.concat([
        signature,
        header,
        chunk("tEXt", ascii(`Comment\0${SECRET}`)),
        chunk("eXIf", exif(1)),
        chunk("tIME", Buffer.alloc(7)),
        data,
        end,
        ascii(SECRET),
      ])
    );

    expect(cleaned).toEqual(Buffer.concat([signature, header, data, end]));
  });
});

describe("a WebP", () => {
  const chunk = (name: string, data: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    return Buffer.concat([
      ascii(name),
      size,
      data,
      Buffer.alloc(data.length % 2),
    ]);
  };
  const file = (...chunks: Buffer[]) =>
    chunk("RIFF", Buffer.concat([ascii("WEBP"), ...chunks]));
  const header = (flags: number) =>
    chunk("VP8X", Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const picture = chunk("VP8 ", Buffer.from([1, 2, 3]));

  it("loses its EXIF and XMP data", () => {
    const cleaned = clean(
      "image/webp",
      Buffer.concat([
        file(
          header(0x1c),
          picture,
          chunk("EXIF", exif(1)),
          chunk("XMP ", ascii(SECRET))
        ),
        ascii(SECRET),
      ])
    );

    expect(cleaned).toEqual(file(header(0x10), picture));
  });

  it("stays the right way up", () => {
    expect(
      clean("image/webp", file(header(0x08), picture, chunk("EXIF", exif(8))))
    ).toEqual(
      file(header(0x08), picture, chunk("EXIF", exif(8).subarray(0, 26)))
    );
  });
});

describe("a GIF", () => {
  const blocks = (...parts: string[]) =>
    Buffer.concat([
      ...parts.map((p) => ascii(String.fromCharCode(p.length) + p)),
      Buffer.from([0]),
    ]);
  const extension = (label: number, ...parts: string[]) =>
    Buffer.concat([Buffer.from([0x21, label]), blocks(...parts)]);
  const start = Buffer.concat([
    ascii("GIF89a"),
    Buffer.from([1, 0, 1, 0, 0x80, 0, 0]),
    Buffer.alloc(6, 9),
  ]);
  const loop = extension(0xff, "NETSCAPE2.0", "\x01\0\0");
  const frame = Buffer.concat([
    extension(0xf9, "\0\0\0\0"),
    Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2]),
    blocks("\x44\x01"),
  ]);
  const end = Buffer.from([0x3b]);

  it("loses its comments and XMP data, and still loops", () => {
    const cleaned = clean(
      "image/gif",
      Buffer.concat([
        start,
        loop,
        extension(0xfe, SECRET),
        extension(0xff, "XMP DataXMP", SECRET),
        frame,
        end,
        ascii(SECRET),
      ])
    );

    expect(cleaned).toEqual(Buffer.concat([start, loop, frame, end]));
  });
});
