import * as z from "zod/v4";
import type { CasualOSManager } from "./OsManager";
import {
  buildCustomizationLocator,
  parseCustomization,
  type SeedBibleCustomization,
} from "./customizationModel";

const movedCustomizationSchema = z.object({
  movedTo: z.object({
    recordName: z.string().min(1),
    id: z.string().min(1),
  }),
});

/**
 * The customization at `locator` when the app already has it, or is already
 * loading it, so it needn't be read again; the promise resolves to null when
 * that load found nothing there. Null when the app doesn't have it, and the
 * caller reads it itself.
 */
export type LoadedCustomizationLookup = (
  locator: string
) => Promise<SeedBibleCustomization | null> | null;

/**
 * Reads the customization a `recordName.id` locator names, and the locator
 * it was actually found at. Null when there's none there, or it couldn't be
 * read.
 */
export async function findCustomizationByLocator(
  os: Pick<CasualOSManager, "getData">,
  locator: string,
  followMoves = true
): Promise<{
  customization: SeedBibleCustomization;
  locator: string;
} | null> {
  // `id` is always `customization_<uuid>` (no dots); split on the LAST dot
  // so a recordName that happens to contain one still parses correctly.
  const dotIndex = locator.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === locator.length - 1) {
    console.warn("Invalid customization locator:", locator);
    return null;
  }
  const recordName = locator.slice(0, dotIndex);
  const id = locator.slice(dotIndex + 1);

  try {
    const result = await os.getData(recordName, id);
    if (!result.success || !result.data) {
      console.warn("Customization not found for locator:", locator);
      return null;
    }
    const customization = parseCustomization(result.data);
    if (customization) {
      return { customization, locator };
    }
    // A customization moved into a studio leaves a note at its old address,
    // so links shared before the move still open it. Only one hop is
    // followed, so two notes pointing at each other can't loop.
    const moved = movedCustomizationSchema.safeParse(result.data);
    if (moved.success && followMoves) {
      return findCustomizationByLocator(
        os,
        buildCustomizationLocator(
          moved.data.movedTo.recordName,
          moved.data.movedTo.id
        ),
        false
      );
    }
    console.warn("Invalid customization record for locator:", locator);
    return null;
  } catch (error) {
    console.error("Failed to load customization from locator:", locator, error);
    return null;
  }
}
