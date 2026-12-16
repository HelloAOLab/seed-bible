// A sample's showcase page: what its maker sends the ministry it was made
// for, with a note, the sample's reader in frames, and the way to claim it
// or turn it down. Stored by the import worker, which serves it signed out.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import {
  MAX_SHOWCASE_NOTE_LENGTH,
  type Showcase,
  type ShowcaseFields,
  type ShowcasePassage,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import type { ContentImportService } from "../../../packages/seed-bible/seed-bible/managers/customContent/importClient";
import {
  formatContentReference,
  parsePassages,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import {
  BrandingEditError,
  shareLink,
  type LocatedCustomization,
} from "./branding";
import type { BrandingService } from "./branding-service";
import { runStructured } from "./branding-tools";

/** The translation a passage opens in when the branding names none. */
const FALLBACK_TRANSLATION = "BSB";

/** The link that opens a sample's showcase page. */
export function showcaseLink(
  recordName: string,
  brandingId: string,
  token: string
): string {
  const url = new URL(shareLink(recordName, brandingId));
  url.searchParams.set("showcase", token);
  return url.toString();
}

/**
 * The passage `text` names, for the showcase's reader frames. Throws when
 * it names none, or runs past one chapter, which the frames can't show.
 */
export function showcasePassage(
  text: string,
  translation: string
): ShowcasePassage {
  const { references } = parsePassages(text);
  const reference = references[0];
  if (!reference || references.length > 1) {
    throw new BrandingEditError(
      `"${text}" isn't one passage. Give one, such as "John 3:16-17" or "Psalm 23".`
    );
  }
  if (reference.endChapter !== undefined) {
    throw new BrandingEditError(
      `"${text}" runs into another chapter. Pick a passage within one chapter.`
    );
  }
  const verses =
    reference.verse === undefined
      ? null
      : reference.endVerse !== undefined &&
          reference.endVerse !== reference.verse
        ? `${reference.verse}-${reference.endVerse}`
        : String(reference.verse);
  return {
    translation,
    book: reference.book,
    chapter: reference.chapter,
    verses,
    label: formatContentReference(reference),
  };
}

const showcaseOutputSchema = {
  showcaseLink: z
    .string()
    .describe(
      "The showcase page’s link. Only for the user, who sends it to the ministry."
    ),
  brandingId: z.string(),
  preparedFor: z.string(),
  note: z.string().nullable(),
  contact: z
    .object({ name: z.string(), email: z.string().nullable() })
    .nullable(),
  passage: z.string().nullable().describe("The passage its reader opens at."),
  claimed: z.boolean(),
};

function describeShowcase(located: LocatedCustomization, showcase: Showcase) {
  return {
    showcaseLink: showcaseLink(
      located.recordName,
      located.customization.id,
      showcase.token
    ),
    brandingId: located.customization.id,
    preparedFor: showcase.preparedFor,
    note: showcase.note,
    contact: showcase.contact,
    passage: showcase.passage?.label ?? null,
    claimed: showcase.claimed,
  };
}

const showcaseInput = {
  brandingId: z
    .string()
    .min(1)
    .describe(
      'The sample’s id (from listCustomBrandings), e.g. "customization_…". Its exact name also works.'
    ),
  note: z
    .string()
    .max(MAX_SHOWCASE_NOTE_LENGTH)
    .nullable()
    .optional()
    .describe(
      `A short personal note to the ministry, shown near the top of the page (at most ${MAX_SHOWCASE_NOTE_LENGTH} characters). Written by the user, or drafted with them; never sent without their say. null removes it.`
    ),
  contactName: z
    .string()
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .describe(
      "Who the ministry can ask questions: the user’s name, as the note is signed. null removes the contact."
    ),
  contactEmail: z
    .email()
    .max(320)
    .nullable()
    .optional()
    .describe(
      "The contact’s email address, shown on the page as a link. Only one the user gave you for this. null removes it."
    ),
  passage: z
    .string()
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .describe(
      'The passage the page’s reader frames open at, within one chapter, e.g. "John 3:16-17". Pick one of the sample’s strongest chapters (from getCustomBrandingPreview), so its teaching shows beside the text. null opens at John 3.'
    ),
};

type ShowcaseInput = {
  note?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  passage?: string | null;
};

function fieldsFrom(
  input: ShowcaseInput,
  located: LocatedCustomization,
  current: Showcase | null
): ShowcaseFields {
  const fields: ShowcaseFields = {};
  if (input.note !== undefined) {
    fields.note = input.note;
  }
  if (input.contactName !== undefined || input.contactEmail !== undefined) {
    const name =
      input.contactName === undefined
        ? (current?.contact?.name ?? null)
        : input.contactName;
    const email =
      input.contactEmail === undefined
        ? (current?.contact?.email ?? null)
        : input.contactEmail;
    if (!name && email) {
      throw new BrandingEditError(
        "A contact email needs a contactName to go with it."
      );
    }
    fields.contact = name ? { name, email } : null;
  }
  if (input.passage !== undefined) {
    fields.passage =
      input.passage === null
        ? null
        : showcasePassage(
            input.passage,
            located.customization.defaultTranslationId ?? FALLBACK_TRANSLATION
          );
  }
  return fields;
}

export function registerShowcaseTools(
  server: McpServer,
  options: {
    service: BrandingService;
    importService?: { client: ContentImportService; sessionKey: string };
  }
) {
  const { service } = options;

  /** The sample `brandingId` names, if the user can make or change its showcase. */
  const editableSample = async (brandingId: string) => {
    const located = await service.get(brandingId);
    const c = located.customization;
    if (!c.sample) {
      throw new BrandingEditError(
        `"${c.name}" isn’t a sample. Showcase pages are only for samples.`
      );
    }
    if (located.role === "member") {
      throw new BrandingEditError(
        "Only a Manager of this sample’s team can change its showcase."
      );
    }
    if (!options.importService) {
      throw new BrandingEditError(
        "Showcase pages aren’t set up on this server."
      );
    }
    return { located, ...options.importService };
  };

  server.registerTool(
    "createBrandingShowcase",
    {
      description:
        "Make a sample’s showcase page: the page the user sends the ministry it was made for. It shows the sample in the ministry’s colors and logo with a personal note, the reader in light and dark looks on desktop and phone, and buttons to open the Bible or claim it. The ministry can also ask for the sample to be removed from it. One per sample; change it with updateBrandingShowcase. Check the sample with getCustomBrandingPreview first.",
      inputSchema: showcaseInput,
      outputSchema: showcaseOutputSchema,
    },
    (input) =>
      runStructured(async () => {
        const { located, client, sessionKey } = await editableSample(
          input.brandingId
        );
        const c = located.customization;
        const showcase = await client.createShowcase(
          sessionKey,
          located.recordName,
          {
            brandingId: c.id,
            preparedFor: c.sample!.preparedFor,
            ...fieldsFrom(input, located, null),
          }
        );
        return describeShowcase(located, showcase);
      })
  );

  server.registerTool(
    "updateBrandingShowcase",
    {
      description:
        "Change a sample’s showcase page: its note, contact or passage. Only the fields you pass change; null removes one. Its link stays the same. Pass only brandingId to get the page’s link and what it shows.",
      inputSchema: showcaseInput,
      outputSchema: showcaseOutputSchema,
      annotations: { idempotentHint: true },
    },
    (input) =>
      runStructured(async () => {
        const { located, client, sessionKey } = await editableSample(
          input.brandingId
        );
        const changes: ShowcaseInput = {
          note: input.note,
          contactName: input.contactName,
          contactEmail: input.contactEmail,
          passage: input.passage,
        };
        if (Object.values(changes).every((value) => value === undefined)) {
          const current = await client.getStudioShowcase(
            sessionKey,
            located.recordName
          );
          if (!current) {
            throw new BrandingEditError(
              "This sample has no showcase yet. Make one with createBrandingShowcase."
            );
          }
          return describeShowcase(located, current);
        }
        const current =
          changes.contactName !== undefined ||
          changes.contactEmail !== undefined
            ? await client.getStudioShowcase(sessionKey, located.recordName)
            : null;
        const showcase = await client.updateShowcase(
          sessionKey,
          located.recordName,
          fieldsFrom(changes, located, current)
        );
        return describeShowcase(located, showcase);
      })
  );
}
