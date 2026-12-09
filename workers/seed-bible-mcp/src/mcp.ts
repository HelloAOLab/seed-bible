// The MCP server: the Bible tools, and the account tools when signed in.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import * as z from "zod/v4";
import {
  DEFAULT_BIBLE_API_BASE,
  chapterUrl,
  closestBookHint,
  defaultTranslationFor,
  fetchPassageText,
  unknownTranslationMessage,
  filterTranslations,
  getAvailableTranslations,
  makeResultId,
  parseQueryToPassage,
  parseQueryToPassages,
  parseResultId,
  resolveTranslationId,
  passageTitle,
  seedBibleUrl,
  type Passage,
} from "./bible";
import { getVerseOfTheDay } from "./verse-of-the-day";
import { registerBrandingTools } from "./branding-tools";
import { BrandingService } from "./branding-service";
import { RecordsClient } from "./seed-bible-records";
import { registerContentTools } from "./content-tools";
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
  /** The fetch used to reach Seed Bible's records server and download images. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

export interface SignedInAccount {
  userId: string;
  sessionKey: string;
}

const BIBLE_INSTRUCTIONS =
  "Use getBibleReference() to interpret a user query into a Bible passage result. " +
  "Then use fetchChapter() to retrieve the full passage text. " +
  "To get the text of a passage directly (verses, a verse list, or whole chapters), use fetchVerse(). " +
  'A book on its own ("Romans") is its first chapter, with a note giving the range for the whole book ("Romans 1-16"). ' +
  "A result can have a note, such as other references the query mentioned or verses left out; pass it on when it matters to the user. " +
  "To link a reader to a chapter on Seed Bible (seedbible.org), use getSeedBibleLink(). " +
  "For the verse of the day (or the verse for a given date), use getVerseOfTheDay(). " +
  "Use listTranslations() to find available translations by language or name, then pass a translation id as the translation parameter. " +
  "Choose a translation with the translation parameter rather than writing it in the reference. " +
  'Without one, the text is in Seed Bible’s default translation for the language parameter (the AAB for English); pass the user’s language (e.g. "es") when it isn’t English.';

const ACCOUNT_INSTRUCTIONS =
  " This connection is signed in to the user’s Seed Bible account. " +
  "A Custom Branding gives a ministry or church its own Seed Bible: its name, logo, navigation icons, theme colors and fonts, and default translation. " +
  "Use listCustomBrandings() to find the user’s brandings and their ids, and getCustomBranding() for one’s details. " +
  "createCustomBranding() makes a new one; updateCustomBranding() changes its name and default translation; setCustomBrandingLogo() and setCustomBrandingIcon() set its images. " +
  "Before changing colors or fonts, call getThemeOptions() for the keys and the base themes’ values, then use updateCustomBrandingTheme(), addCustomBrandingTheme() or deleteCustomBrandingTheme(). " +
  "Changes are saved right away and seen by everyone using the branding, so confirm what the user wants before changing a branding that’s in use. " +
  "Share a branding’s link (from listCustomBrandings) so people can open Seed Bible with it applied. " +
  "A branding can have a content library: links (sermons, videos, articles) tied to Bible passages, which readers find beside those passages. " +
  "Use getContentLibrary() for its settings and categories, and listContent() and getContentItem() to see what’s in it. " +
  "createContentLibrary() starts one; updateContentLibrary() changes its settings and categories. " +
  'Add content with addContent() (one link), addContentFromLinks() (many) or importYouTubePlaylist() (preview first), giving each item the passages it’s about, e.g. "John 3:16-21". ' +
  'Items are drafts or waiting for review until published with publishContent() (or updateContent() with status "published"); published items are public. ' +
  "Change items with updateContent(), and take them down with unpublishContent() or deleteContent().";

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
  'The translation to use: any translation id from listTranslations() (e.g. "spa_onbv"), or one of BSB, WEB, WLC, SBL. Pass it here rather than in the reference.';

const translationParam = z
  .string()
  .optional()
  .describe(
    `${TRANSLATION_DESCRIPTION} Without it, Seed Bible’s default for the language is used.`
  );

const linkTranslationParam = z
  .string()
  .optional()
  .describe(`${TRANSLATION_DESCRIPTION} Without it, the link is to the AAB.`);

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
  // (`fallback`, with `note` when the language has no translation of its own).
  const chooseTranslation = async (
    requested: string | undefined,
    language: string | undefined
  ): Promise<
    | { translation?: string; fallback?: string; note?: string }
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
    return { fallback: fallback.translation, note: fallback.note };
  };

  const server = new McpServer(
    {
      name: "Free Use Bible (BSB/WEB/WLC/SBL)",
      version: "1.0.0",
    },
    {
      instructions: account
        ? BIBLE_INSTRUCTIONS + ACCOUNT_INSTRUCTIONS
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
        results: found.map(({ passage, note: passageNote }) => {
          const note = joinNotes(
            passage.translation === choice.fallback ? choice.note : undefined,
            passageNote
          );
          return {
            id: makeResultId(passage),
            title: passageTitle(passage),
            url: passageUrl(passage),
            ...(note ? { note } : {}),
          };
        }),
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
      const note = joinNotes(
        passage.translation === choice.fallback ? choice.note : undefined,
        found.note,
        fetched.note
      );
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
        'Get a link to a Bible chapter on Seed Bible (https://seedbible.org/{translationId}/{bookId}/{chapter}), from a reference such as "John 3" or "Gen 1:1-3".',
      inputSchema: {
        reference: z
          .string()
          .max(MAX_REFERENCE_LENGTH)
          .describe(
            'A chapter, verse, or verse range reference, e.g. "John 3", "John 3:16" or "Ps 23". Seed Bible links point to the whole chapter; for a passage across chapters, its first chapter.'
          ),
        translation: linkTranslationParam,
      },
    },
    async ({ reference, translation: requestedTranslation }) => {
      const translationId = requestedTranslation
        ? await resolveTranslationId(apiBase, requestedTranslation)
        : undefined;
      if (translationId === null) {
        return unknownTranslation(requestedTranslation!);
      }
      const found = await parseQueryToPassage(
        apiBase,
        reference,
        translationId
      );
      if (!found) {
        return error(
          `Could not interpret "${reference}" as a Bible reference.${closestBookHint(reference)}`
        );
      }

      const { passage, note } = found;
      return json({
        title: passageTitle(passage),
        url: seedBibleUrl(passage.translation, passage.book, passage.chapter),
        metadata: passage,
        ...(note ? { note } : {}),
      });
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
          translation: (choice.translation ?? choice.fallback)!,
          category,
          seed,
        });
        const note = joinNotes(choice.note, verse.note);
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
    registerBrandingTools(server, {
      apiBase,
      service: brandings,
      fetchImpl: options.fetch,
    });
    registerContentTools(server, {
      service: new ContentService({
        brandings,
        importService: options.contentImportUrl
          ? {
              client: createContentImportClient(
                options.contentImportUrl,
                options.fetch
              ),
              sessionKey: account.sessionKey,
            }
          : undefined,
      }),
    });
  }

  return server;
}
