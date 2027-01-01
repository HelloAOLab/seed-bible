import {
  dimStrength,
  fitText,
  layoutVerseImage,
  MIN_TEXT_SIZE,
  VERSE_IMAGE_SIZES,
  wrapText,
  type VerseImageLayout,
  type VerseImagePassage,
  type VerseImageTextBlock,
} from "@packages/seed-bible/seed-bible/components/VerseImageEditor/verseImageLayout";

/** Every character is half as wide as the font size. */
const measure = (text: string, size: number) => [...text].length * size * 0.5;
/** One unit per character. */
const count = (text: string) => [...text].length;

const passage: VerseImagePassage = {
  text: "The LORD is my shepherd; I shall not want.",
  reference: "Psalms 23:1 BSB",
  textDirection: "ltr",
  credit: null,
  fileName: "PSA-23-1",
};

function layout(
  overrides: Partial<Parameters<typeof layoutVerseImage>[0]> = {}
): VerseImageLayout {
  return layoutVerseImage({
    passage,
    shape: "square",
    textSize: "medium",
    align: "center",
    siteMark: "seedbible.org",
    measure,
    measureFooter: measure,
    ...overrides,
  });
}

/** The box a block's text covers, from its lines, size and alignment. */
function bounds(block: VerseImageTextBlock) {
  const boxes = block.lines.map((line) => {
    const width = measure(line.text, block.fontSize);
    const left =
      block.align === "left"
        ? line.x
        : block.align === "right"
          ? line.x - width
          : line.x - width / 2;
    return { left, right: left + width, y: line.y };
  });
  return {
    left: Math.min(...boxes.map((box) => box.left)),
    right: Math.max(...boxes.map((box) => box.right)),
    top: boxes[0]!.y - block.fontSize,
    bottom: boxes[boxes.length - 1]!.y + block.fontSize * 0.3,
  };
}

describe("wrapText()", () => {
  it("breaks between words, without losing any", () => {
    expect(wrapText("I shall not want", 9, count)).toEqual([
      "I shall",
      "not want",
    ]);
  });

  it("breaks a word that is wider than a whole line", () => {
    expect(wrapText("a Mahershalalhashbaz", 8, count)).toEqual([
      "a",
      "Mahersha",
      "lalhashb",
      "az",
    ]);
  });

  it("breaks after a long dash that joins two words, never before it", () => {
    expect(wrapText("steadfastness—righteousness", 16, count)).toEqual([
      "steadfastness—",
      "righteousness",
    ]);
    expect(wrapText("he said—“come now”", 10, count)).toEqual([
      "he said—",
      "“come now”",
    ]);
    // Not a closing mark, which would start the next line.
    expect(wrapText("and then—” she", 9, count)).toEqual([
      "and",
      "then—”",
      "she",
    ]);
    expect(wrapText("grace—and truth", 20, count)).toEqual(["grace—and truth"]);
  });

  it("wraps Chinese, which has no spaces, and never starts a line with a full stop", () => {
    const text = "耶和華是我的牧者，我必不致缺乏。";
    for (let width = 3; width < 16; width++) {
      const lines = wrapText(text, width, count);
      expect(lines.join("")).toBe(text);
      for (const line of lines) {
        expect(count(line)).toBeLessThanOrEqual(width);
      }
    }
    expect(wrapText(text, 8, count).some((line) => /^[，。]/.test(line))).toBe(
      false
    );
  });

  it("keeps an opening quote with the word after it", () => {
    const lines = wrapText("神說「要有光」就有了光", 3, count);
    expect(lines.some((line) => line.endsWith("「"))).toBe(false);
    expect(lines.join("")).toBe("神說「要有光」就有了光");
  });

  it("breaks Tibetan after its syllable marks, never before one", () => {
    const text = "དཀོན་མཆོག་གིས་འཇིག་རྟེན་ལ་བྱམས་པས།";
    for (let width = 8; width < 24; width++) {
      const lines = wrapText(text, width, count);
      expect(lines.join("")).toBe(text);
      for (const line of lines.slice(0, -1)) {
        expect(line).toMatch(/་$/);
      }
      expect(lines.some((line) => /^[་།]/.test(line))).toBe(false);
    }
  });

  it.each([
    ["ordinary spaces", " "],
    ["non-breaking spaces", "\u00a0"],
    ["narrow non-breaking spaces", "\u202f"],
  ])("keeps French punctuation with its word, set apart by %s", (_, space) => {
    const text =
      "Jésus lui dit : « Suis-moi ! » Il se leva ; et le suivit".replace(
        /(?<=«) | (?=[:;!»])/g,
        space
      );
    // From the width of the longest part that can't be broken.
    for (let width = 14; width < 40; width++) {
      const lines = wrapText(text, width, count);
      expect(lines.join(" ")).toBe(text);
      for (const line of lines) {
        expect(line).not.toMatch(/^[:;!»]/);
        expect(line).not.toMatch(/«$/);
      }
    }
  });

  it("keeps a quote mark that has no word after it", () => {
    expect(wrapText("a «", 10, count).join(" ")).toBe("a «");
  });

  it("returns no lines for blank text", () => {
    expect(wrapText("  ", 10, count)).toEqual([]);
  });
});

describe("fitText()", () => {
  const box = {
    maxWidth: 800,
    maxHeight: 600,
    maxSize: 64,
    minSize: 30,
    measure,
  };

  it("uses the size asked for when the text fits", () => {
    expect(fitText("Jesus wept.", box)).toEqual({
      fontSize: 64,
      lines: ["Jesus wept."],
      fits: true,
    });
  });

  it("shrinks longer text to the largest size that fits", () => {
    const text = "word ".repeat(60).trim();
    const fitted = fitText(text, box);

    expect(fitted.fits).toBe(true);
    expect(fitted.fontSize).toBeLessThan(64);
    expect(fitted.lines.join(" ")).toBe(text);
    // One size up must be too tall, or it shrank more than it had to.
    const bigger = fitted.fontSize + 1;
    const lines = wrapText(text, 800, (part) => measure(part, bigger));
    expect(lines.length * bigger * 1.4).toBeGreaterThan(600);
  });

  it("shrinks text rather than cut a long word in two", () => {
    const text = "the name of Maher-shalal-hash-baz;";
    const box = { maxWidth: 300, maxHeight: 2000, minSize: 20, measure };
    const fitted = fitText(text, { ...box, maxSize: 88 });

    expect(fitted.fits).toBe(true);
    expect(fitted.lines.at(-1)).toBe("Maher-shalal-hash-baz;");
    // 22 letters, each half as wide as the text size.
    expect(fitted.fontSize).toBe(27);
  });

  it("only cuts a word that is too wide at every size", () => {
    const fitted = fitText("a".repeat(100), {
      maxWidth: 300,
      maxHeight: 2000,
      maxSize: 40,
      minSize: 20,
      measure,
    });

    expect(fitted).toMatchObject({ fits: true, fontSize: 40 });
    expect(fitted.lines.join("")).toBe("a".repeat(100));
  });

  it("cuts text that can't fit, ending in an ellipsis inside the box", () => {
    const fitted = fitText("word ".repeat(1000), box);

    expect(fitted.fits).toBe(false);
    expect(fitted.fontSize).toBe(30);
    expect(fitted.lines.length * 30 * 1.4).toBeLessThanOrEqual(600);
    expect(fitted.lines[fitted.lines.length - 1]).toMatch(/…$/);
    for (const line of fitted.lines) {
      expect(measure(line, 30)).toBeLessThanOrEqual(800);
    }
  });
});

describe("layoutVerseImage()", () => {
  it.each([
    ["square", 1080, 1080],
    ["portrait", 1080, 1350],
    ["tall", 1080, 1920],
  ] as const)("makes a %s image %i x %i", (shape, width, height) => {
    expect(layout({ shape })).toMatchObject({ width, height, fits: true });
  });

  const lengths = [1, 8, 40, 120, 400, 3000];
  const shapes = ["square", "portrait", "tall"] as const;
  it.each(shapes.flatMap((shape) => lengths.map((n) => [shape, n] as const)))(
    "keeps every line inside a %s image and clear of the others, for %i words",
    (shape, words) => {
      const { marginY } = VERSE_IMAGE_SIZES[shape];
      const result = layout({
        shape,
        textSize: "large",
        passage: {
          ...passage,
          text: "blessed ".repeat(words),
          credit: "Copyright © 1962, 2003 United Bible Societies. ".repeat(4),
        },
      });
      const text = bounds(result.text);
      const reference = bounds(result.reference);
      const credit = bounds(result.credit!);
      const mark = bounds(result.siteMark!);

      for (const box of [text, reference, credit, mark]) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(result.width);
        expect(box.bottom).toBeLessThanOrEqual(result.height);
      }
      expect(text.top).toBeGreaterThanOrEqual(marginY - 1);
      expect(reference.top).toBeGreaterThan(text.bottom);
      expect(credit.top).toBeGreaterThan(reference.bottom);
      expect(mark.left).toBeGreaterThan(credit.right);
    }
  );

  it.each(["left", "center", "right"] as const)(
    "knows the area each line covers when aligned %s",
    (align) => {
      const { text } = layout({ align, textSize: "large" });
      expect(text.lines.length).toBeGreaterThan(1);
      const { left, right } = bounds(text);
      const boxes = text.lines.map((line) => line.box);

      expect(Math.min(...boxes.map((box) => box.left))).toBeCloseTo(left);
      expect(Math.max(...boxes.map((box) => box.left + box.width))).toBeCloseTo(
        right
      );
      for (const { y, box } of text.lines) {
        expect(box.top).toBeLessThan(y);
        expect(box.top + box.height).toBeGreaterThan(y);
      }
    }
  );

  it("says when a passage is too long, even at the smallest size", () => {
    const long = { ...passage, text: "blessed ".repeat(3000) };
    const result = layout({ passage: long });

    expect(result.fits).toBe(false);
    expect(result.text.fontSize).toBe(MIN_TEXT_SIZE);
  });

  it("fits a passage in a tall image that is too long for a square one", () => {
    const long = { ...passage, text: "blessed ".repeat(170) };

    expect(layout({ passage: long, shape: "square" }).fits).toBe(false);
    expect(layout({ passage: long, shape: "tall" }).fits).toBe(true);
  });

  it("lays out a right-to-left translation right to left, with the footer mirrored", () => {
    const result = layout({
      passage: {
        ...passage,
        text: "الرب راعي فلا يعوزني شيء",
        reference: "المزامير 23:1 VDV",
        textDirection: "rtl",
        credit: "Bible Society in Lebanon",
      },
    });

    expect(result.text.direction).toBe("rtl");
    expect(result.reference.direction).toBe("rtl");
    expect(result.credit!.align).toBe("right");
    // The notice itself is English, so its full stop belongs on the right.
    expect(result.credit!.direction).toBe("ltr");
    expect(result.siteMark!.align).toBe("left");
  });

  it("never cuts a long copyright notice: the verse makes room", () => {
    const credit = Array.from({ length: 160 }, (_, i) => `word${i}`).join(" ");
    const long = layout({
      passage: { ...passage, text: "The LORD ".repeat(24).trim(), credit },
    });
    const short = layout({
      passage: { ...passage, text: "The LORD ".repeat(24).trim() },
    });

    expect(long.credit!.lines.map((line) => line.text).join(" ")).toBe(credit);
    expect(long.fits).toBe(true);
    expect(long.text.fontSize).toBeLessThan(short.text.fontSize);
    expect(bounds(long.reference).bottom).toBeLessThan(
      bounds(long.credit!).top
    );
  });

  it("says the verse doesn't fit when a notice leaves it no room", () => {
    const credit = "All rights reserved. ".repeat(200).trim();

    expect(layout({ passage: { ...passage, credit } }).fits).toBe(false);
  });

  it("leaves out the credit and the site name when there are none", () => {
    const result = layout({ siteMark: null });

    expect(result.credit).toBeNull();
    expect(result.siteMark).toBeNull();
  });
});

describe("dimStrength()", () => {
  type Color = { r: number; g: number; b: number };
  const color = (r: number, g: number, b: number): Color => ({ r, g, b });
  const gray = (value: number) => color(value, value, value);
  const WHITE = gray(255);
  const NEAR_BLACK = gray(0x1c);

  const luminance = ({ r, g, b }: Color) => {
    const [red, green, blue] = [r, g, b].map((channel) => {
      const share = channel / 255;
      return share <= 0.04045
        ? share / 12.92
        : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const contrast = (a: Color, b: Color) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high! + 0.05) / (low! + 0.05);
  };
  const cover = (under: Color, over: Color, strength: number) => {
    const mix = (a: number, b: number) => Math.round(a + (b - a) * strength);
    return color(
      mix(under.r, over.r),
      mix(under.g, over.g),
      mix(under.b, over.b)
    );
  };

  it.each([
    ["black", gray(0)],
    ["dark grey", gray(60)],
    ["middle grey", gray(128)],
    ["light grey", gray(200)],
    ["white", WHITE],
    ["red", color(255, 0, 0)],
    ["green", color(0, 255, 0)],
    ["blue", color(0, 0, 255)],
    ["magenta", color(255, 0, 255)],
    ["orange", color(255, 128, 0)],
  ])("makes white and dark text readable (4.5:1) on %s", (_name, behind) => {
    const light = dimStrength([[behind]], "light");
    expect(
      contrast(WHITE, cover(behind, gray(0), light))
    ).toBeGreaterThanOrEqual(4.5);

    const dark = dimStrength([[behind]], "dark");
    expect(
      contrast(NEAR_BLACK, cover(behind, WHITE, dark))
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("doesn't dim a background that is already right", () => {
    expect(dimStrength([[gray(20), gray(50)]], "light")).toBe(0);
    expect(dimStrength([[gray(230), WHITE]], "dark")).toBe(0);
  });

  it("dims for one bright line of an otherwise dark passage", () => {
    const darkLine = Array(100).fill(gray(0));
    const brightLine = Array(100).fill(WHITE);

    const strength = dimStrength(
      [...Array(15).fill(darkLine), brightLine],
      "light"
    );

    expect(
      contrast(WHITE, cover(WHITE, gray(0), strength))
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("lets a few bright specks behind a line be", () => {
    const line = [...Array(95).fill(gray(20)), ...Array(5).fill(WHITE)];
    expect(dimStrength([line], "light")).toBe(0);
  });
});
