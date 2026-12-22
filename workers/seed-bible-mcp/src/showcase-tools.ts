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
  buildSharedPagePath,
  parsePlaylistPagePath,
  parseRecordLocator,
} from "../../../packages/seed-bible/seed-bible/managers/SharedPagePath";
import { buildShowcasePath } from "../../../packages/seed-bible/seed-bible/managers/ShowcasePath";
import {
  BrandingEditError,
  SEED_BIBLE_ORIGIN,
  shareLink,
  type LocatedCustomization,
} from "./branding";
import { fail, type BrandingService } from "./branding-service";
import type { RecordsClient } from "./seed-bible-records";
import { runStructured } from "./branding-tools";

/** The translation a passage opens in when the branding names none. */
const FALLBACK_TRANSLATION = "BSB";

/**
 * The link that opens a sample's showcase page; the showcase names its
 * branding. It names no language, so the ministry sees the page in theirs.
 */
export function showcaseLink(token: string): string {
  return new URL(
    buildShowcasePath({ language: null, token }),
    SEED_BIBLE_ORIGIN
  ).toString();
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

/**
 * The `{recordName}.{address}` locator of the playlist `text` names: a
 * playlist's link (`…/en/playlist/{locator}/…`) or the locator itself.
 */
export function playlistLocatorFrom(text: string): string | null {
  const trimmed = text.trim();
  let locator = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    locator =
      parsePlaylistPagePath(url.pathname, "")?.locator ??
      url.searchParams.get("playlist") ??
      "";
  }
  return parseRecordLocator(locator) ? locator : null;
}

/** What the tool checks of a playlist; the app's `PlaylistSchema` has the rest. */
const playlistShape = z.object({
  title: z.string().nullable(),
  items: z.array(z.unknown()),
  draft: z.boolean().optional(),
});

/**
 * The locator of the playlist `text` names, once it's known to be one the
 * ministry can open: it exists and isn't a draft.
 */
async function featuredPlaylist(
  client: RecordsClient,
  text: string
): Promise<string> {
  const locator = playlistLocatorFrom(text);
  const parts = locator ? parseRecordLocator(locator) : null;
  if (!locator || !parts) {
    throw new BrandingEditError(
      `"${text}" isn’t a Seed Bible playlist. Give the playlist’s link, from its Share button in Seed Bible.`
    );
  }
  const result = await client.getData(parts.recordName, parts.address);
  if (!result.success) {
    if (result.errorCode === "data_not_found") {
      throw new BrandingEditError(
        "That playlist couldn’t be found. It may have been deleted; check the link."
      );
    }
    fail(result, "read the playlist");
  }
  const playlist = playlistShape.safeParse(result.data);
  if (!playlist.success) {
    throw new BrandingEditError("That link isn’t to a playlist.");
  }
  if (playlist.data.draft) {
    throw new BrandingEditError(
      `"${playlist.data.title ?? "That playlist"}" is a draft, so the ministry couldn’t open it. Publish it in Seed Bible first.`
    );
  }
  return locator;
}

/**
 * The name on the profile of the account `userId` names, once it's known to
 * be a real account; null when they haven't set a name or profile.
 */
async function contactProfileName(
  client: RecordsClient,
  userId: string
): Promise<string | null> {
  const result = await client.getData(userId, "profile");
  if (!result.success) {
    if (result.errorCode === "data_not_found") {
      return null;
    }
    if (result.errorCode === "record_not_found") {
      throw new BrandingEditError(
        `No Seed Bible account has the ID "${userId}". getSeedBibleAccount gives the signed-in user’s.`
      );
    }
    fail(result, "read the contact’s profile");
  }
  const profile = z
    .object({ name: z.string().optional() })
    .safeParse(result.data);
  return (profile.success && profile.data.name?.trim()) || null;
}

/** A featured playlist's page, opened in the sample's branding. */
function playlistLink(locator: string, located: LocatedCustomization): string {
  const branding = new URL(
    shareLink(located.recordName, located.customization.id)
  );
  const url = new URL(
    buildSharedPagePath({
      kind: "playlist",
      language: "en",
      locator,
      title: null,
    }),
    branding.origin
  );
  url.search = branding.search;
  return url.toString();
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
    .object({
      name: z.string(),
      email: z.string().nullable(),
      userId: z
        .string()
        .nullable()
        .describe("Whose profile picture the page shows beside the note."),
    })
    .nullable(),
  passage: z.string().nullable().describe("The passage its reader opens at."),
  playlistLink: z
    .string()
    .nullable()
    .describe("The playlist it features as the ministry’s current series."),
  claimed: z.boolean(),
};

function describeShowcase(located: LocatedCustomization, showcase: Showcase) {
  return {
    showcaseLink: showcaseLink(showcase.token),
    brandingId: located.customization.id,
    preparedFor: showcase.preparedFor,
    note: showcase.note,
    contact: showcase.contact,
    passage: showcase.passage?.label ?? null,
    playlistLink: showcase.playlist
      ? playlistLink(showcase.playlist, located)
      : null,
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
  contactUserId: z
    .string()
    .min(1)
    .max(200)
    .nullable()
    .optional()
    .describe(
      "The contact’s Seed Bible user ID, so the page shows their profile picture (or their initials) beside the note, as it is when someone visits. Usually the user’s own, from getSeedBibleAccount. Without contactName, the note is signed with their profile’s name. null removes the picture."
    ),
  passage: z
    .string()
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .describe(
      'The passage the page’s reader frames open at, within one chapter. Prefer a whole chapter, e.g. "John 3", over specific verses, e.g. "John 3:16-17". Pick one of the sample’s strongest chapters (from getCustomBrandingPreview), so its teaching shows beside the text. null opens at John 3.'
    ),
  playlist: z
    .string()
    .min(1)
    .max(2048)
    .nullable()
    .optional()
    .describe(
      "A Seed Bible playlist the page features as the ministry’s current series: its link (seedbible.org/en/playlist/…), which the user copies from the playlist’s Share button. It must be published, since the ministry opens it signed out. The page shows its title, description and cover as they are when someone visits. null takes it off the page."
    ),
};

type ShowcaseInput = {
  note?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactUserId?: string | null;
  passage?: string | null;
  playlist?: string | null;
};

async function fieldsFrom(
  client: RecordsClient,
  input: ShowcaseInput,
  located: LocatedCustomization,
  current: Showcase | null
): Promise<ShowcaseFields> {
  const fields: ShowcaseFields = {};
  if (input.note !== undefined) {
    fields.note = input.note;
  }
  if (input.contactName === null) {
    fields.contact = null;
  } else if (
    input.contactName !== undefined ||
    input.contactEmail !== undefined ||
    input.contactUserId !== undefined
  ) {
    const email =
      input.contactEmail === undefined
        ? (current?.contact?.email ?? null)
        : input.contactEmail;
    const userId =
      input.contactUserId === undefined
        ? (current?.contact?.userId ?? null)
        : input.contactUserId;
    const profileName = input.contactUserId
      ? await contactProfileName(client, input.contactUserId)
      : null;
    const name =
      input.contactName === undefined
        ? (current?.contact?.name ?? profileName)
        : input.contactName;
    if (!name && (email || userId)) {
      throw new BrandingEditError(
        userId
          ? "That account’s profile has no name to sign the note with. Pass contactName too."
          : "A contact email needs a contactName to go with it."
      );
    }
    fields.contact = name ? { name, email, userId } : null;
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
  if (input.playlist !== undefined) {
    fields.playlist =
      input.playlist === null
        ? null
        : await featuredPlaylist(client, input.playlist);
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
            ...(await fieldsFrom(service.client, input, located, null)),
          }
        );
        return describeShowcase(located, showcase);
      })
  );

  server.registerTool(
    "updateBrandingShowcase",
    {
      description:
        "Change a sample’s showcase page: its note, contact, passage or featured playlist. Only the fields you pass change; null removes one. Its link stays the same. Pass only brandingId to get the page’s link and what it shows.",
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
          contactUserId: input.contactUserId,
          passage: input.passage,
          playlist: input.playlist,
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
          changes.contactEmail !== undefined ||
          changes.contactUserId !== undefined
            ? await client.getStudioShowcase(sessionKey, located.recordName)
            : null;
        const showcase = await client.updateShowcase(
          sessionKey,
          located.recordName,
          await fieldsFrom(service.client, changes, located, current)
        );
        return describeShowcase(located, showcase);
      })
  );
}
