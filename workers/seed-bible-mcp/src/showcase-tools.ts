// A sample's showcase page: what its maker sends the ministry it was made
// for, with a note, the sample's reader in frames, and the way to claim it
// or turn it down. Stored by the import worker, which serves it signed out.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import {
  MAX_SHOWCASE_CONTACT_TITLE_LENGTH,
  MAX_SHOWCASE_NOTE_HEADING_LENGTH,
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
  parseRecordLocator,
  parseSharedPagePath,
  type SharedPageKind,
} from "../../../packages/seed-bible/seed-bible/managers/SharedPagePath";
import { buildShowcasePath } from "../../../packages/seed-bible/seed-bible/managers/ShowcasePath";
import {
  BrandingEditError,
  MAX_LOGO_BYTES,
  SEED_BIBLE_ORIGIN,
  shareLink,
  type LocatedCustomization,
} from "./branding";
import { fail, unwrap, type BrandingService } from "./branding-service";
import { loadImage } from "./images";
import type { RecordsClient } from "./seed-bible-records";
import { runStructured } from "./branding-tools";

/** The translation a passage opens in when the branding names none. */
const FALLBACK_TRANSLATION = "BSB";

/** No JPEG: it can't be transparent, so its paper would show as a box. */
const SIGNATURE_MIME_TYPES = [
  "image/png",
  "image/webp",
  "image/gif",
  "image/svg+xml",
] as const;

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
 * The `{recordName}.{address}` locator of the playlist or reading plan
 * `text` names: its link (`…/en/playlist/{locator}/…`) or the locator itself.
 */
export function sharedLocatorFrom(
  kind: SharedPageKind,
  text: string
): string | null {
  const trimmed = text.trim();
  let locator = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    const page = parseSharedPagePath(url.pathname, "");
    // Older links name it in a parameter called the same as its kind.
    locator =
      page?.kind === kind ? page.locator : (url.searchParams.get(kind) ?? "");
  }
  return parseRecordLocator(locator) ? locator : null;
}

/** What the tool checks of a playlist; the app's `PlaylistSchema` has the rest. */
const playlistShape = z
  .object({
    title: z.string().nullable(),
    items: z.array(z.unknown()),
    draft: z.boolean().optional(),
  })
  .transform(({ title, draft }) => ({ title, draft: !!draft }));

/** The same of a reading plan; the app's `ReadingPlanSchema` has the rest. */
const readingPlanShape = z
  .object({
    title: z.string().nullable(),
    sessions: z.array(z.unknown()),
    status: z.string().optional(),
  })
  .transform(({ title, status }) => ({ title, draft: status === "draft" }));

const FEATURED = {
  playlist: { name: "playlist", shape: playlistShape },
  readingPlan: { name: "reading plan", shape: readingPlanShape },
} as const;

/**
 * The locator of the playlist or reading plan `text` names, once it's known
 * to be one the ministry can open: it exists and isn't a draft.
 */
async function featuredLocator(
  client: RecordsClient,
  kind: SharedPageKind,
  text: string
): Promise<string> {
  const { name, shape } = FEATURED[kind];
  const locator = sharedLocatorFrom(kind, text);
  const parts = locator ? parseRecordLocator(locator) : null;
  if (!locator || !parts) {
    throw new BrandingEditError(
      `"${text}" isn’t a Seed Bible ${name}. Give the ${name}’s link, from its Share button in Seed Bible.`
    );
  }
  const result = await client.getData(parts.recordName, parts.address);
  if (!result.success) {
    if (result.errorCode === "data_not_found") {
      throw new BrandingEditError(
        `That ${name} couldn’t be found. It may have been deleted; check the link.`
      );
    }
    fail(result, `read the ${name}`);
  }
  const found = shape.safeParse(result.data);
  if (!found.success) {
    throw new BrandingEditError(`That link isn’t to a ${name}.`);
  }
  if (found.data.draft) {
    throw new BrandingEditError(
      `"${found.data.title ?? `That ${name}`}" is a draft, so the ministry couldn’t open it. Publish it first.`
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

/**
 * Uploads the signature image `source` names (an http(s) URL, or base64
 * data) and returns its address. It's the user's own rather than the
 * sample's, so it goes in their files, not in the studio the ministry
 * takes over when it claims the sample.
 */
async function uploadSignature(
  context: ShowcaseContext,
  source: string
): Promise<string> {
  const text = source.trim();
  const image = await loadImage(
    /^https?:\/\//i.test(text) ? { url: text } : { base64: text },
    {
      maxBytes: MAX_LOGO_BYTES,
      allowedTypes: SIGNATURE_MIME_TYPES,
      fetchImpl: context.fetchImpl,
    }
  );
  const { client, userId } = context.service;
  return unwrap(
    // Public, since the ministry sees it signed out.
    await client.uploadFile(userId, image.bytes, image.mimeType, [
      "publicRead",
    ]),
    "upload the signature"
  ).url;
}

/** A featured playlist's or reading plan's page, opened in the sample's branding. */
function featuredLink(
  kind: SharedPageKind,
  locator: string,
  located: LocatedCustomization
): string {
  const branding = new URL(
    shareLink(located.recordName, located.customization.id)
  );
  const url = new URL(
    buildSharedPagePath({
      kind,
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
  noteHeading: z.string().nullable(),
  note: z.string().nullable(),
  contact: z
    .object({
      name: z.string(),
      email: z.string().nullable(),
      userId: z
        .string()
        .nullable()
        .describe("Whose profile picture the page shows beside the note."),
      title: z.string().nullable().describe("Shown under their name."),
      signatureUrl: z
        .string()
        .nullable()
        .describe("The image of their signature, shown above their name."),
    })
    .nullable(),
  passage: z.string().nullable().describe("The passage its reader opens at."),
  playlistLink: z
    .string()
    .nullable()
    .describe("The playlist it features as the ministry’s current series."),
  readingPlanLink: z
    .string()
    .nullable()
    .describe("The reading plan it features."),
  claimed: z.boolean(),
};

function describeShowcase(located: LocatedCustomization, showcase: Showcase) {
  return {
    showcaseLink: showcaseLink(showcase.token),
    brandingId: located.customization.id,
    preparedFor: showcase.preparedFor,
    noteHeading: showcase.noteHeading,
    note: showcase.note,
    contact: showcase.contact,
    passage: showcase.passage?.label ?? null,
    playlistLink: showcase.playlist
      ? featuredLink("playlist", showcase.playlist, located)
      : null,
    readingPlanLink: showcase.readingPlan
      ? featuredLink("readingPlan", showcase.readingPlan, located)
      : null,
    claimed: showcase.claimed,
  };
}

const NO_SHOWCASE_YET =
  "This sample has no showcase yet. Make one with createBrandingShowcase.";

const showcaseInput = {
  brandingId: z
    .string()
    .min(1)
    .describe(
      'The sample’s id (from listCustomBrandings), e.g. "customization_…". Its exact name also works.'
    ),
  noteHeading: z
    .string()
    .trim()
    .min(1)
    .max(MAX_SHOWCASE_NOTE_HEADING_LENGTH)
    .nullable()
    .optional()
    .describe(
      `The heading over the note, usually a greeting, e.g. "Dear Groundwork team," (at most ${MAX_SHOWCASE_NOTE_HEADING_LENGTH} characters). With one, the page opens as a letter: the heading, the note and the contact’s signature fill the first screen, in place of the usual headline, so don’t repeat the heading in the note. null goes back to the headline.`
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
      "Who the ministry can ask questions: the user’s name, as the note is signed. Changing only the name keeps the contact’s email, picture, title and signature, so when it’s a different person, pass theirs too, or null to remove each. null removes the contact."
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
      "The contact’s Seed Bible user ID, so the page shows their profile picture (or their initials) beside the note, as it is when someone visits. Usually the user’s own, from getSeedBibleAccount. Without contactName, the note is signed with their profile’s name. Changing it to a different account starts the contact over: the previous person’s name, email, title and signature come off unless you pass new ones. In a letter (see noteHeading) with a contactSignature, the signature shows instead. null removes the picture."
    ),
  contactTitle: z
    .string()
    .trim()
    .min(1)
    .max(MAX_SHOWCASE_CONTACT_TITLE_LENGTH)
    .nullable()
    .optional()
    .describe(
      `The contact’s title, shown under their name where the note is signed, e.g. "Executive Director at AO Lab" (at most ${MAX_SHOWCASE_CONTACT_TITLE_LENGTH} characters). null removes it.`
    ),
  contactSignature: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe(
      "An image of the contact’s signature, shown above their name where the note is signed: a public https URL, or the image as base64 (a data: URL works too). It’s uploaded to the user’s own files, not the sample’s. Dark ink on a transparent background, cropped close to the ink; the page draws it light on dark themes. PNG, WebP, GIF or SVG, up to 5 MB. Only one the user gave you for this. null takes it off the page; the image stays in the user’s files."
    ),
  passage: z
    .string()
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .describe(
      'The passage the page’s reader frames open at, within one chapter. Prefer a whole chapter, e.g. "John 3", over specific verses, e.g. "John 3:16-17". Pick one of the sample’s strongest chapters (from getCustomBrandingPreview), so its teaching shows beside the text, and one that the featured playlist teaches from. The chapter’s items with featured set to true (updateContent) show at the top of the reader there. null opens at John 3.'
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
  readingPlan: z
    .string()
    .min(1)
    .max(2048)
    .nullable()
    .optional()
    .describe(
      "A Seed Bible reading plan the page features, such as one of the ministry’s current series: its link (seedbible.org/en/reading-plan/…) or id. It can go with a playlist, which shows first, or be on its own. It must be published, since the ministry opens it signed out. The page shows its title, description and cover as they are when someone visits. null takes it off the page."
    ),
};

type ShowcaseInput = {
  noteHeading?: string | null;
  note?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactUserId?: string | null;
  contactTitle?: string | null;
  contactSignature?: string | null;
  passage?: string | null;
  playlist?: string | null;
  readingPlan?: string | null;
};

interface ShowcaseContext {
  service: BrandingService;
  located: LocatedCustomization;
  fetchImpl?: typeof fetch;
}

function changesContact(input: ShowcaseInput): boolean {
  return [
    input.contactName,
    input.contactEmail,
    input.contactUserId,
    input.contactTitle,
    input.contactSignature,
  ].some((value) => value !== undefined);
}

async function fieldsFrom(
  context: ShowcaseContext,
  input: ShowcaseInput,
  current: Showcase | null
): Promise<ShowcaseFields> {
  const { located } = context;
  const { client } = context.service;
  const fields: ShowcaseFields = {};
  if (input.noteHeading !== undefined) {
    fields.noteHeading = input.noteHeading;
  }
  if (input.note !== undefined) {
    fields.note = input.note;
  }
  if (input.contactName === null) {
    fields.contact = null;
  } else if (changesContact(input)) {
    // Another account is another person, who mustn't be given the previous
    // one's signature, or their name, title or email.
    const isSomeoneElse =
      !!input.contactUserId &&
      !!current?.contact?.userId &&
      input.contactUserId !== current.contact.userId;
    const kept = isSomeoneElse ? null : current?.contact;
    const email =
      input.contactEmail === undefined
        ? (kept?.email ?? null)
        : input.contactEmail;
    const userId =
      input.contactUserId === undefined
        ? (kept?.userId ?? null)
        : input.contactUserId;
    const profileName = input.contactUserId
      ? await contactProfileName(client, input.contactUserId)
      : null;
    const name =
      input.contactName === undefined
        ? (kept?.name ?? profileName)
        : input.contactName;
    const title =
      input.contactTitle === undefined
        ? (kept?.title ?? null)
        : input.contactTitle;
    const signatureUrl =
      input.contactSignature === undefined
        ? (kept?.signatureUrl ?? null)
        : null;
    if (!name && (email || userId || title || input.contactSignature)) {
      throw new BrandingEditError(
        userId
          ? "That account’s profile has no name to sign the note with. Pass contactName too."
          : "A contact’s email, title or signature needs a contactName to go with it."
      );
    }
    fields.contact = name ? { name, email, userId, title, signatureUrl } : null;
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
        : await featuredLocator(client, "playlist", input.playlist);
  }
  if (input.readingPlan !== undefined) {
    fields.readingPlan =
      input.readingPlan === null
        ? null
        : await featuredLocator(client, "readingPlan", input.readingPlan);
  }
  if (fields.contact && input.contactSignature) {
    // Last, so an input refused above doesn't leave a stray file.
    fields.contact.signatureUrl = await uploadSignature(
      context,
      input.contactSignature
    );
  }
  return fields;
}

export function registerShowcaseTools(
  server: McpServer,
  options: {
    service: BrandingService;
    fetchImpl?: typeof fetch;
    importService?: { client: ContentImportService; sessionKey: string };
  }
) {
  const { service, fetchImpl } = options;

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
        if (
          input.contactSignature &&
          (await client.getStudioShowcase(sessionKey, located.recordName))
        ) {
          // Before uploading, so the refusal doesn't leave a stray file.
          throw new BrandingEditError(
            "This sample already has a showcase. Change it instead, with updateBrandingShowcase."
          );
        }
        const showcase = await client.createShowcase(
          sessionKey,
          located.recordName,
          {
            brandingId: c.id,
            preparedFor: c.sample!.preparedFor,
            ...(await fieldsFrom({ service, located, fetchImpl }, input, null)),
          }
        );
        return describeShowcase(located, showcase);
      })
  );

  server.registerTool(
    "updateBrandingShowcase",
    {
      description:
        "Change a sample’s showcase page: its note heading, note, contact, passage, featured playlist or featured reading plan. Only the fields you pass change, except that a different contactUserId replaces the whole contact; null removes one. Its link stays the same. Pass only brandingId to get the page’s link and what it shows.",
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
          noteHeading: input.noteHeading,
          note: input.note,
          contactName: input.contactName,
          contactEmail: input.contactEmail,
          contactUserId: input.contactUserId,
          contactTitle: input.contactTitle,
          contactSignature: input.contactSignature,
          passage: input.passage,
          playlist: input.playlist,
          readingPlan: input.readingPlan,
        };
        if (Object.values(changes).every((value) => value === undefined)) {
          const current = await client.getStudioShowcase(
            sessionKey,
            located.recordName
          );
          if (!current) {
            throw new BrandingEditError(NO_SHOWCASE_YET);
          }
          return describeShowcase(located, current);
        }
        const current = changesContact(changes)
          ? await client.getStudioShowcase(sessionKey, located.recordName)
          : null;
        if (changes.contactSignature && !current) {
          throw new BrandingEditError(NO_SHOWCASE_YET);
        }
        const showcase = await client.updateShowcase(
          sessionKey,
          located.recordName,
          await fieldsFrom({ service, located, fetchImpl }, changes, current)
        );
        return describeShowcase(located, showcase);
      })
  );
}
