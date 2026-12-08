// The MCP server: the Bible tools, and the account tools when signed in.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import * as z from "zod/v4";
import {
  DEFAULT_BIBLE_API_BASE,
  LINK_ONLY_TRANSLATIONS,
  PassageTooLongError,
  chapterUrl,
  fetchPassageText,
  filterTranslations,
  getAvailableTranslations,
  makeResultId,
  parsePassageQuery,
  parseResultId,
  resolveTranslationId,
  passageTitle,
  splitReferences,
  translationLanguage,
  unknownTranslationMessage,
} from "./bible";
import {
  formatLocation,
  formatVerses,
  getTranslationBooks,
  spansChapters,
  type Passage,
} from "./passages";
import {
  FONT_SIZES,
  SETTINGS_VIEWS,
  THEMES,
  UI_SIZES,
  UI_LANGUAGES,
  linkLanguageAndTranslation,
  seedBibleIframe,
  sessionIdFrom,
  uiLanguageFrom,
  seedBibleLink,
} from "./seed-bible-link";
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
  "To get the text of a verse or verse range directly, use fetchVerse(). " +
  "To link a reader to a passage on Seed Bible (seedbible.org), or embed it in a site, use getSeedBibleLink(). " +
  "For the verse of the day (or the verse for a given date), use getVerseOfTheDay(). " +
  "Use listTranslations() to find available translations by language or name, then pass a translation id as the translation parameter. " +
  "References can name BSB, WEB (ENGWEBP), Hebrew WLC (heb_wlc), or SBL Greek NT (grc_sbl) directly; other translations need the translation parameter.";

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

/** The text tools' translation when none is named. */
const DEFAULT_TEXT_TRANSLATION = "BSB";

const translationParam = z
  .string()
  .optional()
  .describe(
    'The translation to use: any translation id from listTranslations() (e.g. "spa_onbv"), or one of BSB, WEB, WLC, SBL. Overrides a translation named in the reference. Defaults to BSB.'
  );

function isLinkOnly(translation: string): boolean {
  return LINK_ONLY_TRANSLATIONS.includes(translation);
}

function linkOnlyTranslation(translation: string) {
  return error(
    `${translation} is licensed, so its text isn't in the Free Use Bible API. getSeedBibleLink() can still open it in Seed Bible.`
  );
}

function notesField(notes: string[] | undefined) {
  return notes?.length ? { note: notes.join(" ") } : {};
}

function passageMetadata(translation: string | undefined, passage: Passage) {
  return {
    ...(translation ? { translation } : {}),
    book: passage.book,
    chapter: passage.chapter,
    verses: spansChapters(passage)
      ? (passage.verse?.toString() ?? null)
      : passage.verses.length > 0
        ? formatVerses(passage.verses)
        : null,
    ...(spansChapters(passage)
      ? {
          endChapter: passage.endChapter,
          ...(passage.endVerse ? { endVerse: passage.endVerse } : {}),
        }
      : {}),
    location: formatLocation(passage),
  };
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

  async function unknownTranslation(translation: string) {
    return error(await unknownTranslationMessage(apiBase, translation));
  }

  /** A translation the caller asked for, as an API id. */
  async function resolveRequested(
    requested: string | undefined
  ): Promise<{ id?: string } | { error: ReturnType<typeof error> }> {
    if (!requested) return {};
    const linkOnly = LINK_ONLY_TRANSLATIONS.find(
      (t) => t.toLowerCase() === requested.trim().toLowerCase()
    );
    if (linkOnly) return { error: linkOnlyTranslation(linkOnly) };
    const id = await resolveTranslationId(apiBase, requested);
    return id ? { id } : { error: await unknownTranslation(requested) };
  }

  server.registerTool(
    "getBibleReference",
    {
      description:
        "Interpret a natural-language query into a single Bible passage result.",
      inputSchema: {
        query: z
          .string()
          .describe(
            'A passage reference, e.g. "John 3:16", "Ps 23", "Romans 8:38-9:2", "1 Cor 15:3-8, 20" or "Gen 1:1-3 WEB".'
          ),
        translation: translationParam,
      },
    },
    async ({ query, translation: requestedTranslation }) => {
      const requested = await resolveRequested(requestedTranslation);
      if ("error" in requested) return requested.error;
      const parsed = await parsePassageQuery(apiBase, query, requested.id);
      if (!parsed.ok) return json({ results: [], note: parsed.error });

      const translation = parsed.translation ?? DEFAULT_TEXT_TRANSLATION;
      const { passage } = parsed;
      return json({
        results: [
          {
            id: makeResultId(translation, passage),
            title: passageTitle(translation, passage),
            url: chapterUrl(
              apiBase,
              translation,
              passage.book,
              passage.chapter
            ),
            ...notesField(parsed.notes),
          },
        ],
      });
    }
  );

  server.registerTool(
    "fetchChapter",
    {
      description:
        "Retrieve the full passage text for a result id from getBibleReference().",
      inputSchema: {
        id: z.string().describe("A result id returned by getBibleReference()."),
      },
    },
    async ({ id }) => {
      const result = parseResultId(id);
      if (!result) {
        return error(
          `"${id}" is not a result id. Use getBibleReference() to get one.`
        );
      }
      const { translation, passage } = result;
      if (isLinkOnly(translation)) return linkOnlyTranslation(translation);
      let text: string;
      try {
        text = await fetchPassageText(apiBase, translation, passage);
      } catch (err) {
        if (err instanceof PassageTooLongError) return error(err.message);
        throw err;
      }

      return json({
        id,
        title: passageTitle(translation, passage),
        text,
        url: chapterUrl(apiBase, translation, passage.book, passage.chapter),
        metadata: passageMetadata(translation, passage),
      });
    }
  );

  server.registerTool(
    "fetchVerse",
    {
      description:
        'Retrieve the text of a Bible verse, a verse range, or a list of verses, from a reference such as "John 3:16", "John 3:16-18", "1 Cor 15:3-8, 20" or "Romans 8:38-9:2".',
      inputSchema: {
        reference: z
          .string()
          .describe(
            'A verse reference, optionally followed by a translation, e.g. "John 3:16", "Gen 1:1-3" or "Ps 23:1-6 WEB".'
          ),
        translation: translationParam,
      },
    },
    async ({ reference, translation: requestedTranslation }) => {
      const requested = await resolveRequested(requestedTranslation);
      if ("error" in requested) return requested.error;
      const parsed = await parsePassageQuery(apiBase, reference, requested.id);
      if (!parsed.ok) return error(parsed.error);
      const { passage } = parsed;
      const namesVerses = spansChapters(passage)
        ? passage.verse !== undefined
        : passage.verses.length > 0;
      if (!namesVerses) {
        return error(
          `"${reference}" names no verse. Use getBibleReference() and fetchChapter() for whole chapters.`
        );
      }

      const translation = parsed.translation ?? DEFAULT_TEXT_TRANSLATION;
      if (isLinkOnly(translation)) return linkOnlyTranslation(translation);
      const title = passageTitle(translation, passage);
      let text: string;
      try {
        text = await fetchPassageText(apiBase, translation, passage);
      } catch (err) {
        if (err instanceof PassageTooLongError) return error(err.message);
        throw err;
      }
      if (!text) {
        return error(`${title} was not found.`);
      }
      const single =
        !spansChapters(passage) &&
        passage.verses.length === 1 &&
        passage.verses[0]![0] === passage.verses[0]![1];
      if (single) {
        // Drop the "N. " prefix; it's redundant for a single verse.
        text = text.replace(/^\d+\. /, "");
      }

      return json({
        id: makeResultId(translation, passage),
        title,
        text,
        url: chapterUrl(apiBase, translation, passage.book, passage.chapter),
        metadata: passageMetadata(translation, passage),
        ...notesField(parsed.notes),
      });
    }
  );

  server.registerTool(
    "getSeedBibleLink",
    {
      description:
        "Get a link that opens Seed Bible (https://seedbible.org) at a passage, with its verses highlighted, in the app's own form: https://seedbible.org/{language}/{translation}/{book}/{chapter}?verse=… " +
        "Optional settings pick the translation, interface language, theme, text and interface size, a settings page, a shared reading session, extensions to install, and an embeddable layout (which also returns an <iframe> snippet). " +
        'Several references separated by ";" give one link each. Without a translation, the link uses Seed Bible\'s default for the language (AAB for English).',
      inputSchema: {
        reference: z
          .string()
          .describe(
            'A book, chapter, verse, range or verse list, optionally followed by a translation, e.g. "Jude", "John 3", "John 3:16", "Romans 8:28, 31, 38" or "Ps 23 WEB". Separate several with ";".'
          ),
        translation: z
          .string()
          .optional()
          .describe(
            'A translation id from listTranslations() (e.g. "spa_onbv"), one of BSB, WEB, WLC, SBL, or a licensed one Seed Bible offers (NASB95, NASB2020, AMP). Overrides a translation named in the reference. Leave out for Seed Bible\'s default for the language.'
          ),
        lang: z
          .string()
          .optional()
          .describe(
            'The interface language: a code such as "en", "es" or "ar", or its name ("Spanish", "Español"). Defaults to the translation\'s own language, or English. Without a translation it also picks Seed Bible\'s default translation for that language.'
          ),
        theme: z.enum(THEMES).optional().describe("The color theme."),
        fontSize: z
          .enum(FONT_SIZES)
          .optional()
          .describe("The size of the Bible text."),
        uiSize: z
          .enum(UI_SIZES)
          .optional()
          .describe("The size of menus and buttons."),
        keepScreenAwake: z
          .boolean()
          .optional()
          .describe("Keep the phone's screen from dimming while reading."),
        settingsView: z
          .enum(SETTINGS_VIEWS)
          .optional()
          .describe("A settings page to open on arrival."),
        sessionId: z
          .string()
          .optional()
          .describe(
            "A shared reading session to join: the session id, or the whole link from the session's share button. Never make one up."
          ),
        embed: z
          .boolean()
          .optional()
          .describe(
            "Use the compact layout for embedding in another site, and return an <iframe> snippet."
          ),
        extensions: z
          .array(z.string().regex(/^[\w.-]+$/))
          .optional()
          .describe(
            'Extension ids to install when the link opens, e.g. ["word-study-extension"].'
          ),
        extensionSet: z
          .url()
          .optional()
          .describe(
            "The URL of an extension set, for extensions published outside Seed Bible (seed-bible-extension-scripts publish prints it)."
          ),
      },
    },
    async ({ reference, translation: requestedTranslation, ...settings }) => {
      let translation: string | undefined;
      if (requestedTranslation) {
        const linkOnly = LINK_ONLY_TRANSLATIONS.find(
          (t) => t.toLowerCase() === requestedTranslation.trim().toLowerCase()
        );
        translation =
          linkOnly ??
          (await resolveTranslationId(apiBase, requestedTranslation)) ??
          undefined;
        if (!translation) return unknownTranslation(requestedTranslation);
      }

      if (settings.lang !== undefined) {
        const lang = uiLanguageFrom(settings.lang);
        if (!lang) {
          return error(
            `Unknown language "${settings.lang}". Use one of Seed Bible's interface language codes: ${UI_LANGUAGES.join(", ")}.`
          );
        }
        settings.lang = lang;
      }
      if (settings.sessionId !== undefined) {
        const sessionId = sessionIdFrom(settings.sessionId);
        if (!sessionId) {
          return error(
            "That isn't a shared session. Copy the link from the session's share button, or pass its session id."
          );
        }
        settings.sessionId = sessionId;
      }

      const references = splitReferences(reference);
      if (references.length === 0) {
        return error("Give a Bible reference to link to.");
      }

      const english = await getTranslationBooks(apiBase, "BSB");
      const links = await Promise.all(
        references.map(async (typed) => {
          const parsed = await parsePassageQuery(apiBase, typed, translation);
          if (!parsed.ok) return { reference: typed, error: parsed.error };
          const { passage } = parsed;
          const linkOptions = {
            ...settings,
            translation: translation ?? parsed.translation,
            translationLanguage: await translationLanguage(
              apiBase,
              translation ?? parsed.translation
            ),
          };
          const link = seedBibleLink(passage, linkOptions);
          const opensIn = linkLanguageAndTranslation(linkOptions);
          const name =
            english.find((b) => b.id === passage.book)?.commonName ??
            passage.book;
          const title = `${name} ${formatLocation(passage)}`;
          return {
            reference: typed,
            title,
            ...link,
            ...(settings.embed
              ? { iframe: seedBibleIframe(link.url, `${title} on Seed Bible`) }
              : {}),
            ...notesField(parsed.notes),
            metadata: {
              ...passageMetadata(opensIn.translation, passage),
              language: opensIn.language,
            },
          };
        })
      );

      if (links.length === 1) {
        const [only] = links;
        if (!only || "error" in only) return error(only?.error ?? "");
        return json(only);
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
    async ({ date, translation: requestedTranslation, category, seed }) => {
      const translationId = requestedTranslation
        ? await resolveTranslationId(apiBase, requestedTranslation)
        : undefined;
      if (translationId === null) {
        return unknownTranslation(requestedTranslation!);
      }
      try {
        return json(
          await getVerseOfTheDay(apiBase, {
            date,
            translation: translationId,
            category,
            seed,
          })
        );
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
