/**
 * Which of a customization's themes and logos show where. The website widget
 * (`widget/`) uses this on other people's pages, so it imports nothing.
 */

/** The logo to show while `variant` is the theme in effect: its own, else the customization's default one. */
export function getCustomizationLogoUrl(
  customization: { logoUrl?: string | null },
  variant: { logoUrl?: string | null } | null | undefined
): string | null {
  return variant?.logoUrl || customization.logoUrl || null;
}

function pickSchemeDefault(
  variants: readonly { id: string; baseTheme: string }[],
  baseTheme: string,
  current: string | undefined,
  legacyDefaultId: string
): string | undefined {
  const ofScheme = variants.filter((v) => v.baseTheme === baseTheme);
  if (ofScheme.some((v) => v.id === current)) {
    return current;
  }
  return (ofScheme.find((v) => v.id === legacyDefaultId) ?? ofScheme[0])?.id;
}

export function fillSchemeDefaults<
  T extends {
    variants: readonly { id: string; baseTheme: string }[];
    defaultVariantId: string;
    defaultLightVariantId?: string;
    defaultDarkVariantId?: string;
  },
>(customization: T): T {
  const defaultLightVariantId = pickSchemeDefault(
    customization.variants,
    "light",
    customization.defaultLightVariantId,
    customization.defaultVariantId
  );
  const defaultDarkVariantId = pickSchemeDefault(
    customization.variants,
    "dark",
    customization.defaultDarkVariantId,
    customization.defaultVariantId
  );
  const fallback = customization.variants.find(
    (v) => v.id === customization.defaultVariantId
  );
  const fallbackOfItsKind =
    fallback?.baseTheme === "light"
      ? defaultLightVariantId
      : fallback?.baseTheme === "dark"
        ? defaultDarkVariantId
        : fallback?.id;
  return {
    ...customization,
    defaultLightVariantId,
    defaultDarkVariantId,
    defaultVariantId:
      fallbackOfItsKind ??
      defaultLightVariantId ??
      defaultDarkVariantId ??
      customization.variants[0]!.id,
  };
}
