import {
  BrandingEditError,
  applyThemeEdit,
  newVariant,
  normalizeColor,
  normalizeFont,
  parseCustomization,
  removeVariant,
  setDefaultVariant,
  shareLink,
  type StoredCustomization,
  type StoredVariant,
} from "../../../workers/seed-bible-mcp/src/branding";
import {
  fillSchemeDefaults,
  getContrastRatio,
  lightenColor,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  DARK_THEME,
  LIGHT_THEME,
} from "../../../packages/seed-bible/seed-bible/managers/ThemeManager";

const reads = (text: string, on: string) => getContrastRatio(text, on) >= 4.5;

function variant(
  id: string,
  baseTheme: string,
  themes: Record<string, string> = {}
): StoredVariant {
  return {
    id,
    name: id,
    baseTheme,
    themes,
    highlightColors: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

function customization(
  variants: StoredVariant[],
  extra: Partial<StoredCustomization> = {}
): StoredCustomization {
  return {
    id: "customization_1",
    name: "Grace",
    variants,
    defaultVariantId: variants[0]!.id,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

describe("parseCustomization()", () => {
  it("keeps fields it does not know about", () => {
    const parsed = parseCustomization({
      ...customization([variant("v1", "light")]),
      extensionSettings: { ext_a: "hidden" },
      someFutureField: { x: 1 },
    });
    expect(parsed).toMatchObject({
      extensionSettings: { ext_a: "hidden" },
      someFutureField: { x: 1 },
    });
  });

  it("fills in the Light default and treats a missing base theme as light", () => {
    const parsed = parseCustomization({
      id: "c",
      name: "Old",
      variants: [
        {
          id: "v1",
          name: "One",
          themes: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "v1",
      createdAt: 1,
      updatedAt: 1,
    });
    expect(parsed?.variants[0]!.baseTheme).toBe("light");
    expect(parsed?.defaultLightVariantId).toBe("v1");
    expect(parsed?.defaultDarkVariantId).toBeUndefined();
  });

  it("rejects records that are not Custom Brandings", () => {
    expect(parseCustomization(null)).toBeNull();
    expect(parseCustomization({ id: "c", name: "x" })).toBeNull();
    expect(
      parseCustomization({
        ...customization([variant("v1", "light")]),
        defaultVariantId: "missing",
      })
    ).toBeNull();
  });
});

describe("applyThemeEdit()", () => {
  it("moves secondary and tertiary along with the primary color, to shades text reads on", () => {
    const edited = applyThemeEdit(
      variant("v", "light"),
      { colors: { primaryColor: "#1E40AF" } },
      5
    );
    const { primaryColor, secondaryColor, tertiaryColor } = edited.themes;
    expect(Object.keys(edited.themes).sort()).toEqual([
      "primaryColor",
      "secondaryColor",
      "tertiaryColor",
    ]);
    expect(primaryColor).toBe("#1e40af");
    // The selected tab's label is the primary color on the secondary one.
    expect(reads(primaryColor!, secondaryColor!)).toBe(true);
    expect(
      reads(LIGHT_THEME.variables.secondaryFontColor, secondaryColor!)
    ).toBe(true);
    expect(reads(LIGHT_THEME.variables.fontColor, secondaryColor!)).toBe(true);
    expect(reads(LIGHT_THEME.variables.fontColor, tertiaryColor!)).toBe(true);
    expect(edited.updatedAt).toBe(5);
  });

  it("darkens the shades on a dark base, so its light text stays readable", () => {
    const edited = applyThemeEdit(
      variant("v", "dark"),
      { colors: { primaryColor: "#60a5fa" } },
      5
    );
    const { secondaryColor, tertiaryColor } = edited.themes;
    expect(
      reads(DARK_THEME.variables.secondaryFontColor, secondaryColor!)
    ).toBe(true);
    expect(reads("#60a5fa", secondaryColor!)).toBe(true);
    expect(reads(DARK_THEME.variables.fontColor, tertiaryColor!)).toBe(true);
  });

  it("gives a light primary color dark text", () => {
    const yellow = applyThemeEdit(
      variant("v", "light"),
      { colors: { primaryColor: "#facc15" } },
      5
    );
    expect(reads(yellow.themes.primaryFontColor!, "#facc15")).toBe(true);

    const back = applyThemeEdit(
      yellow,
      { colors: { primaryColor: "#1e40af" } },
      6
    );
    // The base theme's own white reads on navy, so nothing is stored.
    expect(back.themes.primaryFontColor).toBeUndefined();
  });

  it("keeps a primary text color set by hand or in the same edit", () => {
    const byHand = applyThemeEdit(
      variant("v", "light", { primaryFontColor: "#000000" }),
      { colors: { primaryColor: "#1e40af" } },
      5
    );
    expect(byHand.themes.primaryFontColor).toBe("#000000");
    const sameEdit = applyThemeEdit(
      variant("v", "light"),
      { colors: { primaryColor: "#facc15", primaryFontColor: "#ffffff" } },
      5
    );
    expect(sameEdit.themes.primaryFontColor).toBe("#ffffff");
  });

  it("keeps a secondary color that was set by hand", () => {
    const edited = applyThemeEdit(
      variant("v", "light", {
        primaryColor: "#1e40af",
        secondaryColor: "#ffcc00",
      }),
      { colors: { primaryColor: "#065f46" } },
      5
    );
    expect(edited.themes.secondaryColor).toBe("#ffcc00");
    expect(edited.themes.tertiaryColor).toBe(
      applyThemeEdit(
        variant("v", "light"),
        {
          colors: { primaryColor: "#065f46" },
        },
        5
      ).themes.tertiaryColor
    );
  });

  it("still moves shades an older version worked out from the primary color", () => {
    const edited = applyThemeEdit(
      variant("v", "light", {
        primaryColor: "#1e40af",
        secondaryColor: lightenColor("#1e40af", 0.35),
        tertiaryColor: lightenColor("#1e40af", 0.55),
      }),
      { colors: { primaryColor: "#065f46" } },
      5
    );
    expect(edited.themes.secondaryColor).not.toBe(
      lightenColor("#1e40af", 0.35)
    );
    expect(reads("#065f46", edited.themes.secondaryColor!)).toBe(true);
  });

  it("moves the shades to the new base when the base theme changes", () => {
    const light = applyThemeEdit(
      variant("v", "light"),
      { colors: { primaryColor: "#60a5fa" } },
      5
    );
    const dark = applyThemeEdit(light, { baseTheme: "dark" }, 6);
    expect(
      reads(
        DARK_THEME.variables.secondaryFontColor,
        dark.themes.secondaryColor!
      )
    ).toBe(true);
    expect(dark.themes.secondaryColor).not.toBe(light.themes.secondaryColor);
  });

  it("keeps the shades following the primary color after the text color changes", () => {
    let v = applyThemeEdit(
      variant("v", "light"),
      { colors: { primaryColor: "#123456" } },
      5
    );
    const blue = v.themes.secondaryColor;
    v = applyThemeEdit(v, { colors: { fontColor: "#555555" } }, 6);
    v = applyThemeEdit(v, { colors: { primaryColor: "#6b21a8" } }, 7);
    expect(v.themes.secondaryColor).not.toBe(blue);
    expect(reads("#555555", v.themes.secondaryColor!)).toBe(true);
  });

  it("takes the shades following a removed primary color away with it", () => {
    const set = applyThemeEdit(
      variant("v", "light", { fontColor: "#222222" }),
      { colors: { primaryColor: "#facc15" } },
      5
    );
    const removed = applyThemeEdit(set, { colors: { primaryColor: null } }, 6);
    expect(removed.themes).toEqual({ fontColor: "#222222" });
  });

  it("keeps the secondary and tertiary shades apart for a strong primary color", () => {
    const edited = applyThemeEdit(
      variant("v", "light"),
      { colors: { primaryColor: "#2563eb" } },
      5
    );
    const { secondaryColor, tertiaryColor } = edited.themes;
    expect(secondaryColor).not.toBe(tertiaryColor);
    // The tab label gets as close to readable as it can while leaving room.
    expect(getContrastRatio("#2563eb", secondaryColor!)).toBeGreaterThanOrEqual(
      3
    );
  });

  it("uses a secondary color given in the same edit", () => {
    const edited = applyThemeEdit(
      variant("v", "light"),
      { colors: { primaryColor: "#1e40af", secondaryColor: "#eeeeee" } },
      5
    );
    expect(edited.themes.secondaryColor).toBe("#eeeeee");
  });

  it("resets colors, fonts and highlights given as null", () => {
    const start: StoredVariant = {
      ...variant("v", "dark", {
        background: "#000000",
        fontFamily: "Roboto, sans-serif",
      }),
      highlightColors: { yellow: { color: "#ffff00" } },
    };
    const edited = applyThemeEdit(
      start,
      {
        colors: { background: null },
        fonts: { fontFamily: null },
        highlightColors: { yellow: null },
      },
      5
    );
    expect(edited.themes).toEqual({});
    expect(edited.highlightColors).toEqual({});
  });

  it("sets fonts from presets, Google Font names and stacks", () => {
    const edited = applyThemeEdit(
      variant("v", "light"),
      {
        fonts: {
          fontFamily: "open sans",
          verseFontFamily: "Lora",
          bookTitleFontFamily: "Merriweather, Georgia, serif",
        },
      },
      5
    );
    expect(edited.themes).toEqual({
      fontFamily: "Open Sans, sans-serif",
      verseFontFamily: "Lora, sans-serif",
      bookTitleFontFamily: "Merriweather, Georgia, serif",
    });
  });

  it("merges highlight colors", () => {
    const edited = applyThemeEdit(
      {
        ...variant("v", "light"),
        highlightColors: { yellow: { color: "#ffff00" } },
      },
      { highlightColors: { yellow: { fontColor: "#111" } } },
      5
    );
    expect(edited.highlightColors).toEqual({
      yellow: { color: "#ffff00", fontColor: "#111" },
    });
  });

  it("explains unknown keys and unsafe values", () => {
    const v = variant("v", "light");
    expect(() => applyThemeEdit(v, { colors: { primary: "#fff" } }, 5)).toThrow(
      BrandingEditError
    );
    expect(() =>
      applyThemeEdit(v, { colors: { background: "red; x: y" } }, 5)
    ).toThrow(/isn't a color/);
    expect(() =>
      applyThemeEdit(v, { fonts: { fontFamily: "a, b; c" } }, 5)
    ).toThrow(/isn't a font/);
    expect(() =>
      applyThemeEdit(v, { highlightColors: { teal: { color: "#fff" } } }, 5)
    ).toThrow(/isn't a highlight color/);
    expect(() => applyThemeEdit(v, { name: "  " }, 5)).toThrow();
  });
});

describe("normalizeColor() and normalizeFont()", () => {
  it("accepts CSS colors and rejects anything else", () => {
    expect(normalizeColor("#ABC")).toBe("#abc");
    expect(normalizeColor("rgba(0, 0, 0, 0.5)")).toBe("rgba(0, 0, 0, 0.5)");
    expect(normalizeColor("Navy")).toBe("navy");
    expect(normalizeColor("currentcolor")).toBe("currentColor");
    expect(normalizeColor("url(x)")).toBeNull();
    expect(normalizeColor("#12345")).toBeNull();
    expect(normalizeColor("red}")).toBeNull();
  });

  it("turns a font name into a font value", () => {
    expect(normalizeFont("Newsreader")).toBe("Newsreader, serif");
    expect(normalizeFont('"Lora", serif')).toBe("Lora, serif");
    expect(normalizeFont("")).toBeNull();
  });
});

describe("default themes", () => {
  it("makes a Dark-based theme the Dark default", () => {
    const c = fillSchemeDefaults(
      customization([
        variant("l", "light"),
        variant("d1", "dark"),
        variant("d2", "dark"),
      ])
    );
    expect(c.defaultDarkVariantId).toBe("d1");
    const next = setDefaultVariant(c, "d2");
    expect(next.defaultDarkVariantId).toBe("d2");
    expect(next.defaultLightVariantId).toBe("l");
    // The fallback default stays on the Light theme it was already on.
    expect(next.defaultVariantId).toBe("l");
  });

  it("moves the defaults off a deleted theme", () => {
    const c = fillSchemeDefaults(
      customization([variant("l1", "light"), variant("l2", "light")])
    );
    const next = removeVariant(c, "l1");
    expect(next.variants.map((v) => v.id)).toEqual(["l2"]);
    expect(next.defaultVariantId).toBe("l2");
    expect(next.defaultLightVariantId).toBe("l2");
  });

  it("never deletes the last theme", () => {
    const c = customization([variant("l1", "light")]);
    expect(() => removeVariant(c, "l1")).toThrow(/at least one theme/);
    expect(() => removeVariant(c, "nope")).toThrow(/no theme/);
  });

  it("starts a new theme with no overrides", () => {
    expect(newVariant("v", "Dark", "dark", 3)).toEqual({
      id: "v",
      name: "Dark",
      baseTheme: "dark",
      themes: {},
      highlightColors: {},
      createdAt: 3,
      updatedAt: 3,
    });
  });
});

describe("shareLink()", () => {
  it("links to Seed Bible with the branding applied", () => {
    expect(shareLink("studio_1", "customization_2")).toBe(
      "https://seedbible.org/?customization=studio_1.customization_2"
    );
  });
});
