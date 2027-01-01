// The MCP server: the Bible tools, and the account tools when signed in.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import * as z from "zod/v4";
import {
  DEFAULT_BIBLE_API_BASE,
  DEFAULT_TRANSLATION,
  chapterUrl,
  closestBookHint,
  defaultTranslationFor,
  fetchPassageText,
  getBooks,
  linkOnlyTranslation,
  unknownTranslationMessage,
  filterTranslations,
  getAvailableTranslations,
  makeResultId,
  parseQueryToPassage,
  parseQueryToPassages,
  parseResultId,
  resolveTranslationId,
  passageTitle,
  uiLanguageFor,
  type LanguageDefault,
  type Passage,
} from "./bible";
import { contentBookName } from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import {
  FONT_SIZES,
  SETTINGS_VIEWS,
  THEMES,
  UI_SIZES,
  seedBibleIframe,
  seedBibleLinks,
  sessionIdFrom,
} from "./seed-bible-link";
import { getVerseOfTheDay } from "./verse-of-the-day";
import { registerBrandingTools } from "./branding-tools";
import { registerShowcaseTools } from "./showcase-tools";
import { registerDomainTools } from "./domain-tools";
import { BrandingService } from "./branding-service";
import { RecordsClient } from "./seed-bible-records";
import { registerContentTools } from "./content-tools";
import { registerNoteTools } from "./note-tools";
import { registerPreviewTool } from "./preview";
import { ImageLibrary } from "./image-library";
import { registerImageTools } from "./image-tools";
import type { ImageUploadLink } from "./image-upload";
import { registerPlaylistTools } from "./playlist-tools";
import { registerReadingPlanTools } from "./reading-plan-tools";
import { registerSamplePrompt, SAMPLE_GUIDANCE } from "./sample-prompt";
import { ContentService } from "./content-service";
import { createContentImportClient } from "../../../packages/seed-bible/seed-bible/managers/customContent/importClient";

export interface BibleMcpOptions {
  /** Base URL of the Free Use Bible API. Defaults to https://bible.helloao.org/api */
  apiBase?: string;
  /** Seed Bible's accounts and records server. Defaults to https://auth.seedbible.org */
  recordsEndpoint?: string;
  /** The web origin sent to the records server. Defaults to https://seedbible.org */
  seedBibleOrigin?: string;
  /**
   * Seed Bible's content import service. Without it, links are added
   * directly (a few at a time) and publishing rebuilds chapters here.
   */
  contentImportUrl?: string;
  /**
   * The host name Custom Branding domains point their CNAME record at to
   * reach Seed Bible's host server (the app server's CUSTOM_DOMAIN_TARGET).
   * Without it, domains can be looked at and checked but not added.
   */
  customDomainTarget?: string;
  /** The fetch used to reach Seed Bible's records server and download images. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /**
   * The full URL of the signed-in endpoint, named in the instructions of a
   * connection that isn't signed in. Leave it out when signing in is off.
   */
  accountEndpointUrl?: string;
  /**
   * Makes a link to the page where the signed-in user picks an image, which
   * names the account by `email`. Without it, there's no tool for one.
   */
  createImageUploadLink?: (email: string | null) => Promise<ImageUploadLink>;
}

export interface SignedInAccount {
  userId: string;
  sessionKey: string;
  /** Whether they agreed to share the images saved in their account. */
  canUseImages: boolean;
}

const BIBLE_INSTRUCTIONS =
  "Use getBibleReference() to interpret a user query into a Bible passage result. " +
  "Then use fetchChapter() to retrieve the full passage text. " +
  "To get the text of a passage directly (verses, a verse list, or whole chapters), use fetchVerse(). " +
  'A book on its own ("Romans") is its first chapter, with a note giving the range for the whole book ("Romans 1-16"). ' +
  "A result can have a note, such as other references the query mentioned or verses left out; pass it on when it matters to the user. " +
  "To link a reader to a passage on Seed Bible (seedbible.org), or embed one in a website, use getSeedBibleLink(); its settings can also set the reader’s language, theme and text size, join a shared reading session, or install extensions. " +
  "For the verse of the day (or the verse for a given date), use getVerseOfTheDay(). " +
  "Use listTranslations() to find available translations by language or name, then pass a translation id as the translation parameter. " +
  "Choose a translation with the translation parameter rather than writing it in the reference. " +
  'Without one, the text is in Seed Bible’s default translation for the language parameter (the AAB for English); pass the user’s language (e.g. "es") when it isn’t English. ' +
  "A link without a translation leaves the choice to Seed Bible: the reader’s own translation, or its default for their language.";

function signInInstructions(accountEndpointUrl: string): string {
  return (
    " This connection isn’t signed in. " +
    `Users with a Seed Bible account can connect ${accountEndpointUrl} instead (it signs them in with their Seed Bible email) for these Bible tools plus tools to manage their Custom Brandings (a ministry or church’s own Seed Bible: name, logo, colors, fonts, default translation, domain) and content libraries (sermons, videos and articles tied to passages). ` +
    "If the user asks for something those tools do, tell them to add that address as a connector; this connection can’t sign in."
  );
}

const IMAGE_INSTRUCTIONS =
  "listMyImages() lists the images saved in the user’s own account, viewMyImage() shows one to you and to them, and addMyImage() saves one, which only the user can open. When the user attached a picture to the chat and you can’t pass it to addMyImage(), getImageUploadLink() gives them a page to add it themselves. An image’s id works as a playlist’s or reading plan’s coverImage; that makes a copy everyone can see, so only do it when the user picked the image for that. ";

const NO_IMAGES_INSTRUCTIONS =
  "The images saved in the user’s account aren’t available, because this app was connected before Seed Bible asked permission to share them. If the user wants to see, add or use one, tell them to disconnect Seed Bible in this app and connect it again. ";

const accountInstructions = (canUseImages: boolean) =>
  " This connection is signed in to the user’s Seed Bible account. " +
  "A Custom Branding gives a ministry or church its own Seed Bible: its name, logo, navigation icons, theme colors and fonts, and default translation. " +
  "Use listCustomBrandings() to find the user’s brandings and their ids, and getCustomBranding() for one’s details. " +
  "createCustomBranding() makes a new one; updateCustomBranding() changes its name and default translation; setCustomBrandingLogo() and setCustomBrandingIcon() set its images. " +
  "updateCustomBrandingAbout() fills in its website and the About card readers see when they tap its logo (description, links, contact details, service times). " +
  "listAvailableExtensions() shows the extensions a branding can offer, and setCustomBrandingExtensions() makes each one available, auto-installed or hidden. " +
  "Before changing colors or fonts, call getThemeOptions() for the keys and the base themes’ values, then use updateCustomBrandingTheme(), addCustomBrandingTheme() or deleteCustomBrandingTheme(). " +
  "Changes are saved right away and seen by everyone using the branding, so confirm what the user wants before changing a branding that’s in use. " +
  'A sample is a branding prepared for a ministry before they’ve asked for one: createCustomBranding() with kind "sample", preparedFor (the ministry’s name) and domain (the email domain that can claim it). Someone who signs in with an address at that domain can claim it from its claimLink and becomes its Manager, and the user is taken off its team. deleteCustomBranding() deletes a sample nobody has claimed, only with confirm: true after the user agrees. ' +
  SAMPLE_GUIDANCE +
  "getCustomBrandingPreview() checks how ready any branding is to show someone, with links to its strongest chapters, and flags text in any theme under 4.5:1 contrast, with the nearest shade of one of its colors that reads; the theme tools return the same contrastWarnings after each change. " +
  "createBrandingShowcase() makes a sample’s showcase page, the page the user sends the ministry, with a personal note and the reader open at a passage; updateBrandingShowcase() changes it. " +
  "A playlist is a series readers go through step by step: passages with notes, links and videos, and notes of their own. createPlaylist() makes one (with brandingId, in that branding’s content library, as a draft), updatePlaylist() changes its title, description and cover and applies a list of step changes (add, update, move, delete) in one save, with step numbers from before the call and ifUnchangedSince to refuse it if the playlist changed since you read it; send all the changes you mean to make in one call, publishPlaylist() publishes a library’s draft, and listPlaylists() and getPlaylist() show them with their share links. " +
  "To feature a ministry’s sermon series on a sample’s showcase, make it a playlist in the sample’s library, publish it, and pass its shareLink as the showcase’s playlist; a published reading plan goes in as its readingPlan, with a playlist or on its own. " +
  "A reading plan is read over days, with each reader’s progress kept: sessions (one sitting’s reading each) made of the same kinds of steps as a playlist. createReadingPlan() makes one (with brandingId, in that branding’s content library, as a draft), updateReadingPlan() changes its details, paces, sessions and readings in one save, publishReadingPlan() publishes a draft, deleteReadingPlan() deletes one for good, only with confirm: true after the user agrees, and listReadingPlans() and getReadingPlan() show them with their share links. " +
  (canUseImages ? IMAGE_INSTRUCTIONS : NO_IMAGES_INSTRUCTIONS) +
  "Share a branding’s link (from listCustomBrandings) so people can open Seed Bible with it applied. " +
  "A shared branding’s Managers can give it its own domain, such as bible.church.org: getCustomBrandingDomain() shows how its setup stands and the DNS records to add at the domain’s DNS provider, setCustomBrandingDomain() adds, changes or removes it, and checkCustomBrandingDomain() asks for its DNS records to be checked now. " +
  "A branding can have a content library: links (sermons, videos, articles) tied to Bible passages, which readers find beside those passages. " +
  "Use getContentLibrary() for its settings and categories, and listContent() and getContentItem() to see what’s in it. " +
  "createContentLibrary() starts one; updateContentLibrary() changes its settings and categories. " +
  'Add content with addContent() (one link), addContentFromLinks() (many) or importYouTubePlaylist() (preview first), giving each item the passages it’s about, e.g. "John 3:16-21". ' +
  'Items are drafts or waiting for review until published with publishContent() (or updateContent() with status "published"); published items are public. ' +
  "Change items with updateContent(), and take them down with unpublishContent() or deleteContent(). " +
  "A branding with a content library can also have notes: notes on passages written as the branding, shown to everyone using it in Discover beside those passages, as soon as they're added. " +
  "Use listBrandingNotes() to see them, addBrandingNote() to write one, updateBrandingNote() to change one and deleteBrandingNotes() to remove them.";

function json(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
  };
}

function error(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true,
  };
}

// Longer text is refused before it reaches the reference reader, whose list
// matching slows down sharply on long text. No real reference comes close.
const MAX_REFERENCE_LENGTH = 1000;

const TRANSLATION_DESCRIPTION =
  'The translation to use: any translation id from listTranslations() (e.g. "spa_onbv"), or one of AAB, BSB, WEB, WLC, SBL. Pass it here rather than in the reference.';

const translationParam = z
  .string()
  .optional()
  .describe(
    `${TRANSLATION_DESCRIPTION} Without it, Seed Bible’s default for the language is used.`
  );

const languageParam = z
  .string()
  .optional()
  .describe(
    'The reader’s language, as a code such as "es" or "spa". When no translation is chosen, the text is in Seed Bible’s default translation for that language (e.g. spa_onbv for Spanish). Defaults to English (the AAB).'
  );

function joinNotes(...notes: (string | undefined)[]): string | undefined {
  return notes.filter(Boolean).join(" ") || undefined;
}

/**
 * Create a new MCP server instance with the Bible tools registered.
 *
 * The server holds no per-connection state, so it is safe to create one per
 * request (as the Workers entrypoint does) or share one across requests.
 */
export function createBibleMcpServer(
  options: BibleMcpOptions = {},
  account?: SignedInAccount
): McpServer {
  const apiBase = (options.apiBase || DEFAULT_BIBLE_API_BASE).replace(
    /\/+$/,
    ""
  );
  const passageUrl = (passage: Passage) =>
    chapterUrl(apiBase, passage.translation, passage.book, passage.chapter);
  const unknownTranslation = async (translation: string) =>
    error(await unknownTranslationMessage(apiBase, translation));

  // The translation a request reads from: the translation parameter, else
  // one named in the reference, else Seed Bible's default for the language
  // (`fallback`, with `note` when Seed Bible has no default for the language).
  const chooseTranslation = async (
    requested: string | undefined,
    language: string | undefined
  ): Promise<
    | { translation?: string; fallback?: LanguageDefault }
    | { error: ReturnType<typeof error> }
  > => {
    if (requested) {
      const translation = await resolveTranslationId(apiBase, requested);
      return translation
        ? { translation }
        : { error: await unknownTranslation(requested) };
    }
    const fallback = await defaultTranslationFor(apiBase, language);
    if (!fallback) {
      return {
        error: error(
          `Unknown language "${language}". Use a language code such as "es" or "spa"; listTranslations() shows each translation’s language.`
        ),
      };
    }
    return { fallback };
  };

  const server = new McpServer(
    {
      name: "Seed Bible",
      version: "1.0.0",
    },
    {
      instructions: account
        ? BIBLE_INSTRUCTIONS + accountInstructions(account.canUseImages)
        : options.accountEndpointUrl
          ? BIBLE_INSTRUCTIONS + signInInstructions(options.accountEndpointUrl)
          : BIBLE_INSTRUCTIONS,
      // The default Ajv validator compiles schemas with `new Function`,
      // which Cloudflare Workers forbids. The cfworker validator is pure JS
      // and works on every runtime.
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
    }
  );

  server.registerTool(
    "getBibleReference",
    {
      description:
        'Interpret a natural-language query into a Bible passage result, or one result for each book a shortened name could mean ("Phil 1" is Philippians 1 or Philemon 1).',
      inputSchema: {
        query: z
          .string()
          .max(MAX_REFERENCE_LENGTH)
          .describe(
            'A passage reference, e.g. "John 3:16", "Gen 1:1-3", "Romans 8:38-9:2" or "Jude" (a whole book).'
          ),
        translation: translationParam,
        language: languageParam,
      },
    },
    async ({ query, translation: requestedTranslation, language }) => {
      const choice = await chooseTranslation(requestedTranslation, language);
      if ("error" in choice) return choice.error;
      const found = await parseQueryToPassages(
        apiBase,
        query,
        choice.translation,
        choice.fallback
      );
      return json({
        results: found.map(({ passage, note }) => ({
          id: makeResultId(passage),
          title: passageTitle(passage),
          url: passageUrl(passage),
          ...(note ? { note } : {}),
        })),
      });
    }
  );

  server.registerTool(
    "fetchChapter",
    {
      description:
        'Retrieve the full passage text for a result id from getBibleReference(). A passage across several chapters numbers each verse with its chapter ("9:1.").',
      inputSchema: {
        id: z.string().describe("A result id returned by getBibleReference()."),
      },
    },
    async ({ id }) => {
      const fromId = parseResultId(id);
      const translation = await resolveTranslationId(
        apiBase,
        fromId.translation
      );
      if (!translation) return unknownTranslation(fromId.translation);
      const passage = { ...fromId, translation };
      const title = passageTitle(passage);
      const { text, note } = await fetchPassageText(apiBase, passage);
      if (!text) {
        return error(`${title} was not found.`);
      }
      return json({
        id,
        title,
        text,
        url: passageUrl(passage),
        metadata: passage,
        ...(note ? { note } : {}),
      });
    }
  );

  server.registerTool(
    "fetchVerse",
    {
      description:
        'Retrieve the text of a Bible passage: a verse, a range of verses (even into the next chapter), a list of verses, or whole chapters, from a reference such as "John 3:16", "John 3:16-18", "Romans 8:38-9:2", "1 Cor 15:3-8, 20" or "Psalm 23". A passage across several chapters numbers each verse with its chapter ("9:1.").',
      inputSchema: {
        reference: z
          .string()
          .max(MAX_REFERENCE_LENGTH)
          .describe(
            'A passage reference, e.g. "John 3:16", "Gen 1:1-3", "Acts 2:28,31,38", "John 3:16-18, 4:1" or "Psalm 23".'
          ),
        translation: translationParam,
        language: languageParam,
      },
    },
    async ({ reference, translation: requestedTranslation, language }) => {
      const choice = await chooseTranslation(requestedTranslation, language);
      if ("error" in choice) return choice.error;
      const found = await parseQueryToPassage(
        apiBase,
        reference,
        choice.translation,
        choice.fallback
      );
      if (!found) {
        return error(
          `Could not interpret "${reference}" as a Bible reference.${closestBookHint(reference)}`
        );
      }

      const { passage } = found;
      const title = passageTitle(passage);
      const fetched = await fetchPassageText(apiBase, passage);
      let text = fetched.text;
      const note = joinNotes(found.note, fetched.note);
      if (!text) {
        return error(`${title} was not found.`);
      }
      if (!passage.more && /^\d+$/.test(passage.verses ?? "")) {
        // Drop the "N. " prefix that fetchPassageText() adds; it's
        // redundant for a single verse.
        text = text.replace(/^\d+\. /, "");
      }

      return json({
        id: makeResultId(passage),
        title,
        text,
        url: passageUrl(passage),
        metadata: passage,
        ...(note ? { note } : {}),
      });
    }
  );

  server.registerTool(
    "getSeedBibleLink",
    {
      description:
        "Get links that open Seed Bible (https://seedbible.org) at a passage, with its verses highlighted. " +
        "Optional settings choose the translation, the reader’s language, the theme, the text and menu sizes, a settings page to open, a shared reading session to join, extensions to install, and a compact layout for embedding in a website (which also returns an <iframe> snippet). " +
        'Several references separated by ";" give one link each.',
      inputSchema: {
        reference: z
          .string()
          .max(MAX_REFERENCE_LENGTH)
          .describe(
            'A book, chapter, verse, range or verse list, e.g. "Jude", "John 3", "John 3:16" or "Romans 8:28, 31, 38". Separate several with ";".'
          ),
        translation: z
          .string()
          .optional()
          .describe(
            `${TRANSLATION_DESCRIPTION} Licensed translations Seed Bible offers work here too: NASB95, NASB2020 and AMP. Without one, the link leaves the choice to Seed Bible, which opens the reader’s own translation or its default for their language.`
          ),
        language: z
          .string()
          .optional()
          .describe(
            'The reader’s language, as a code such as "es". Seed Bible’s menus are shown in it, and without a translation it picks Seed Bible’s translation for that language.'
          ),
        theme: z
          .enum(THEMES)
          .optional()
          .describe("The color theme; system follows the device’s setting."),
        fontSize: z
          .enum(FONT_SIZES)
          .optional()
          .describe("The size of the Bible text."),
        uiSize: z
          .enum(UI_SIZES)
          .optional()
          .describe("The size of the menus and buttons."),
        keepScreenAwake: z
          .boolean()
          .optional()
          .describe("Keep a phone’s screen from dimming while reading."),
        settingsView: z
          .enum(SETTINGS_VIEWS)
          .optional()
          .describe("A settings page to open when the link opens."),
        sessionId: z
          .string()
          .optional()
          .describe(
            "A shared reading session to join: its session id, or the whole link from the session’s share button. Only pass one the user gave; never make one up."
          ),
        embed: z
          .boolean()
          .optional()
          .describe(
            "Use the compact layout for embedding in another website, and also return an <iframe> snippet to paste into it."
          ),
        extensions: z
          .array(z.string().regex(/^[\w.-]+$/))
          .optional()
          .describe(
            'Ids of extensions to install when the link opens, e.g. ["compare-extension"]. Seed Bible’s own extensions install right away; the reader is asked before installing one published outside Seed Bible.'
          ),
        extensionSet: z
          .url({ protocol: /^https$/ })
          .optional()
          .describe(
            "For extensions published outside Seed Bible: the https link to their extension set, which lists them."
          ),
      },
    },
    async ({
      reference,
      translation: requested,
      language,
      sessionId: session,
      ...settings
    }) => {
      let translation: string | undefined;
      if (requested) {
        translation =
          linkOnlyTranslation(requested) ??
          (await resolveTranslationId(apiBase, requested)) ??
          undefined;
        if (!translation) return unknownTranslation(requested);
      }

      // References are read with the books of the language's translation
      // ("Juan 3:16" in Spanish), but the link leaves it to the app.
      let readIn = DEFAULT_TRANSLATION;
      let lang: string | undefined;
      let languageTranslation: string | undefined;
      if (language) {
        const fallback = await defaultTranslationFor(apiBase, language);
        if (!fallback) {
          return error(
            `Unknown language "${language}". Use a language code such as "es" or "spa"; listTranslations() shows each translation’s language.`
          );
        }
        readIn = fallback.translation;
        lang = uiLanguageFor(language) ?? undefined;
        // Seed Bible's menus aren't in this language, so the app can't pick
        // from it: the link names the translation instead.
        if (!lang) languageTranslation = fallback.translation;
      }

      let sessionId: string | undefined;
      if (session !== undefined) {
        sessionId = sessionIdFrom(session) ?? undefined;
        if (!sessionId) {
          return error(
            "That isn’t a shared reading session. Copy the link from the session’s share button, or pass its session id."
          );
        }
      }

      // "&" separates references too, and an escaped one ("&amp;") would
      // otherwise be split at its ";".
      const pieces = reference
        .replace(/&amp;/gi, "&")
        .split(/[;&\n]/)
        .map((part) => part.trim())
        .filter(Boolean);
      if (pieces.length === 0) {
        return error("Give a Bible reference to link to.");
      }

      type LinkEntry =
        | {
            reference: string;
            title: string;
            url: string;
            iframe?: string;
            note?: string;
          }
        | { reference: string; error: string };
      interface ReadPiece {
        entries: LinkEntry[];
        /** What a following piece of only numbers continues. */
        context?: { bookName: string; translation?: string };
      }

      const readPiece = async (
        typed: string,
        after?: ReadPiece
      ): Promise<ReadPiece> => {
        const failed = (message: string): ReadPiece => ({
          entries: [{ reference: typed, error: message }],
        });
        const notUnderstood = `Could not interpret "${typed}" as a Bible reference.`;
        if (after && !after.context) return failed(notUnderstood);
        // A piece after ";" that's only numbers is a new chapter of the book
        // before it ("Romans 8:28; 12" is Romans 12), in its translation.
        const inherited = after?.context?.translation;
        try {
          const found = await parseQueryToPassage(
            apiBase,
            after ? `${after.context!.bookName} ${typed}` : typed,
            translation ?? inherited,
            { translation: readIn },
            { forLink: true }
          );
          if (!found) {
            return failed(
              after ? notUnderstood : notUnderstood + closestBookHint(typed)
            );
          }
          const { passage, note, namedTranslation } = found;
          const named =
            inherited ?? (namedTranslation ? passage.translation : undefined);
          const books = await getBooks(apiBase, passage.translation);
          const bookName = contentBookName(passage.book, books);
          const links = seedBibleLinks(
            passage,
            {
              ...settings,
              translation: translation ?? named ?? languageTranslation,
              lang,
              sessionId,
            },
            bookName
          );
          return {
            entries: links.map((link) => {
              const linkNote = joinNotes(note, link.note);
              return {
                reference: typed,
                title: link.title,
                url: link.url,
                ...(settings.embed
                  ? {
                      iframe: seedBibleIframe(
                        link.url,
                        `${link.title} on Seed Bible`
                      ),
                    }
                  : {}),
                ...(linkNote ? { note: linkNote } : {}),
              };
            }),
            context: { bookName, ...(named ? { translation: named } : {}) },
          };
        } catch (err) {
          return failed(err instanceof Error ? err.message : String(err));
        }
      };

      // Pieces are read together, except one of only numbers, which waits
      // for the piece before it.
      const reads: Promise<ReadPiece>[] = [];
      for (const [i, typed] of pieces.entries()) {
        reads.push(
          i > 0 && /^\d[\d\s:,–-]*[.?!]?$/.test(typed)
            ? reads[i - 1]!.then((before) => readPiece(typed, before))
            : readPiece(typed)
        );
      }
      const results = (await Promise.all(reads)).map((read) => read.entries);

      const links = results.flat();
      if (links.every((link) => "error" in link)) {
        return error(links.map((link) => link.error).join(" "));
      }
      return json({ links });
    }
  );

  server.registerTool(
    "getVerseOfTheDay",
    {
      description:
        "Get the verse of the day for a date, with its text. The verse is picked from a curated list of well-known verses by a fixed convention, so every app that follows it shows the same verse on the same day, and a verse does not repeat within a calendar year. On Christian holidays (such as Christmas, Good Friday, and Resurrection Sunday) it is one of the holiday's verses, and the result names the holiday.",
      inputSchema: {
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe(
            'The date as YYYY-MM-DD, e.g. "2026-01-01". Defaults to today in UTC; pass the user\'s local date when you know it.'
          ),
        translation: translationParam,
        language: languageParam,
        category: z
          .string()
          .optional()
          .describe(
            "Only pick from the verses in this category: comfort, courage, faith, forgiveness, gratitude, guidance, hope, inspiration, joy, love, peace, praise, prayer, provision, salvation, strength, or wisdom, or a holiday's verses: epiphany, ash-wednesday, palm-sunday, maundy-thursday, good-friday, resurrection-sunday, post-resurrection-sunday, ascension-day, pentecost, all-hallows-eve, all-saints-day, advent-sunday, christmas-eve, or christmas. Verses in a category repeat sooner than a year."
          ),
        seed: z
          .string()
          .optional()
          .describe(
            "A seed for a different (but equally valid) order of verses. Leave it out to get the standard verse of the day."
          ),
      },
    },
    async ({
      date,
      translation: requestedTranslation,
      language,
      category,
      seed,
    }) => {
      const choice = await chooseTranslation(requestedTranslation, language);
      if ("error" in choice) return choice.error;
      try {
        const verse = await getVerseOfTheDay(apiBase, {
          date,
          translation: (choice.translation ?? choice.fallback?.translation)!,
          category,
          seed,
        });
        const note = joinNotes(choice.fallback?.note, verse.note);
        return json({ ...verse, ...(note ? { note } : {}) });
      } catch (err) {
        return error(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "listTranslations",
    {
      description:
        "List the Bible translations available in the Free Use Bible API, optionally filtered by language and/or name.",
      inputSchema: {
        language: z
          .string()
          .optional()
          .describe(
            'Filter by language: an ISO 639-3 code (e.g. "spa") or the language name in English or the language itself (e.g. "Spanish", "Español"). If any translation matches exactly, only exact matches are returned; otherwise partial matches are returned (e.g. "Span").'
          ),
        name: z
          .string()
          .optional()
          .describe(
            'Filter by the translation id, name, English name, or short name (e.g. "BSB", "Reina", "King James"). If any translation matches exactly, only exact matches are returned; otherwise partial matches are returned.'
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe(
            "The maximum number of translations to return. Defaults to 50."
          ),
      },
    },
    async ({ language, name, limit }) => {
      const all = await getAvailableTranslations(apiBase);
      const matches = filterTranslations(all, { language, name });
      return json({
        total: matches.length,
        translations: matches.slice(0, limit ?? 50),
      });
    }
  );

  if (account) {
    const brandings = new BrandingService({
      client: new RecordsClient(
        options.recordsEndpoint,
        account.sessionKey,
        options.fetch,
        options.seedBibleOrigin
      ),
      userId: account.userId,
    });
    const importService = options.contentImportUrl
      ? {
          client: createContentImportClient(
            options.contentImportUrl,
            options.fetch
          ),
          sessionKey: account.sessionKey,
        }
      : undefined;
    registerBrandingTools(server, {
      apiBase,
      seedBibleOrigin: options.seedBibleOrigin,
      service: brandings,
      fetchImpl: options.fetch,
      importService,
    });
    registerDomainTools(server, {
      service: brandings,
      target: options.customDomainTarget?.trim().toLowerCase() || null,
    });
    const content = new ContentService({ brandings, importService });
    registerContentTools(server, { service: content });
    registerNoteTools(server, { service: content });
    registerPreviewTool(server, { service: content });
    const images = new ImageLibrary(brandings, options.fetch);
    const { createImageUploadLink } = options;
    if (account.canUseImages) {
      registerImageTools(server, {
        images,
        fetchImpl: options.fetch,
        createUploadLink:
          createImageUploadLink &&
          (async () =>
            createImageUploadLink((await brandings.getAccount()).email)),
      });
    }
    registerPlaylistTools(server, {
      apiBase,
      service: content,
      images,
      canUseImages: account.canUseImages,
      fetchImpl: options.fetch,
    });
    registerReadingPlanTools(server, {
      apiBase,
      service: content,
      images,
      canUseImages: account.canUseImages,
      fetchImpl: options.fetch,
    });
    registerShowcaseTools(server, {
      service: brandings,
      fetchImpl: options.fetch,
      importService,
    });
    registerSamplePrompt(server);
  }

  return server;
}
