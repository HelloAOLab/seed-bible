// A Custom Branding's content library: links (sermons, videos, articles)
// tied to Bible passages, which readers find beside those chapters. The
// format, chapter rebuild and publishing are the app's own
// (`managers/customContent`); this file adds only the limits the app's
// schema writes inline, and schemas that keep fields this worker doesn't know.
import * as z from "zod/v4";
import {
  contentCategorySchema,
  contentItemSchema,
  contentLibraryManifestSchema,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";

export const MAX_AUTHOR_LENGTH = 200;
export const MAX_CATEGORY_NAME_LENGTH = 100;

// Unknown fields are kept, so what a newer app writes survives an edit here.
export const storedContentItemSchema = contentItemSchema.loose();
export const storedManifestSchema = contentLibraryManifestSchema
  .extend({ categories: z.array(contentCategorySchema.loose()) })
  .loose();
