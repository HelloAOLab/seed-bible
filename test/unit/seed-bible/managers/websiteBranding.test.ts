import {
  DARK_WEBSITE_PALETTE,
  getDeploymentWebsiteBranding,
  getCustomizationWebsiteBranding,
} from "@packages/seed-bible/seed-bible/managers/websiteBranding";
import type { BrandingConfig } from "../../../../packages/seed-bible/seed-bible/app/appConfig";
import type {
  CustomizationThemeVariant,
  SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/customizationModel";

const variant = (
  id: string,
  baseTheme: string,
  extra: Partial<CustomizationThemeVariant> = {}
) =>
  ({
    id,
    name: id,
    baseTheme,
    themes: {},
    highlightColors: {},
    ...extra,
  }) as CustomizationThemeVariant;

const brandingOf = (customization: Partial<SeedBibleCustomization>) =>
  getCustomizationWebsiteBranding(
    {
      id: "customization_1",
      name: "Grace Church",
      variants: [variant("l", "light")],
      defaultVariantId: "l",
      ...customization,
    } as SeedBibleCustomization,
    "grace.customization_1"
  );

describe("getCustomizationWebsiteBranding", () => {
  it.each([
    ["Grace Church", "Grace Church Bible"],
    ["The Grace Bible", "The Grace Bible"],
  ])("calls %s's Bible %s", (name, expected) => {
    expect(brandingOf({ name }).name).toBe(expected);
  });

  it("takes each scheme's logo and colors from its default theme", () => {
    const { logo, colors } = brandingOf({
      logoUrl: "https://files.example/logo.png",
      variants: [
        variant("l", "light", {
          themes: { primaryColor: "#1f5c46", primaryFontColor: "#fff" },
        }),
        variant("d", "dark", { logoUrl: "https://files.example/white.png" }),
      ],
      defaultLightVariantId: "l",
      defaultDarkVariantId: "d",
    });

    expect(logo).toEqual({
      url: "https://files.example/logo.png",
      darkUrl: "https://files.example/white.png",
    });
    expect(colors?.light).toMatchObject({
      background: "#ffffff",
      button: "#1f5c46",
      buttonText: "#ffffff",
    });
    // This theme sets no colors, so it looks as Seed Bible does.
    expect(colors?.dark).toEqual(DARK_WEBSITE_PALETTE);
  });

  it("uses its only theme for both", () => {
    const { colors } = brandingOf({
      variants: [
        variant("l", "light", { themes: { primaryColor: "#1f5c46" } }),
      ],
    });

    expect(colors?.dark).toEqual(colors?.light);
  });

  it("replaces text that would be hard to read", () => {
    const { colors } = brandingOf({
      variants: [
        variant("l", "light", {
          themes: {
            background: "#ffffff",
            fontColor: "#eeeeee",
            primaryColor: "#ffee00",
            primaryFontColor: "#ffffff",
          },
        }),
      ],
    });

    expect(colors?.light).toMatchObject({
      text: "#111111",
      buttonText: "#111111",
    });
  });

  it("has no colors or logo when the customization sets none a website can show", () => {
    const { logo, colors } = brandingOf({
      logoUrl: "http://insecure/logo.png",
    });

    expect(logo).toBeNull();
    expect(colors).toBeNull();
  });
});

describe("getDeploymentWebsiteBranding", () => {
  it.each([
    ["/img/logo.png", "https://bible.acme.example/img/logo.png"],
    ["https://cdn.example/logo.png", "https://cdn.example/logo.png"],
  ])("gives other websites the whole address of %s", (logo, url) => {
    expect(
      getDeploymentWebsiteBranding(
        { appName: "Acme Bible", logo } as BrandingConfig,
        "https://bible.acme.example"
      )
    ).toMatchObject({ name: "Acme Bible", logo: { url } });
  });
});
