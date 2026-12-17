// getCustomBrandingPreview: a read-only look at how ready a branding is to
// show someone, for the agent and the person it's working for. It renders
// nothing; it reports what's set, what's missing, and links to open.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import {
  fillSchemeDefaults,
  MIN_READABLE_CONTRAST_RATIO,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  chapterCoverage,
  countPublishedChapters,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/chapterIndex";
import { contentBookName } from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import {
  CONTENT_ITEM_STATUSES,
  type ContentItem,
  type ContentItemStatus,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  baseThemeOf,
  kindOf,
  shareLink,
  claimLink,
  type LocatedCustomization,
  type StoredVariant,
} from "./branding";
import { runStructured } from "./branding-tools";
import { themeContrastWarnings, themeUnmeasuredPairs } from "./contrast";
import type { ContentService } from "./content-service";
import { seedBibleLinks } from "./seed-bible-link";

/** Chapters listed as the strongest. */
export const TOP_CHAPTERS = 3;
/** Items without passages listed by name; the rest are only counted. */
export const UNMATCHED_LISTED = 20;

const WAITING_STATUSES: readonly ContentItemStatus[] = [
  "draft",
  "pending",
  "needs_review",
];

const CHECK_IDS = [
  "logo",
  "lightTheme",
  "darkTheme",
  "contrast",
  "defaultTranslation",
  "about",
  "website",
  "publishedContent",
  "waitingContent",
] as const;

export interface PreviewCheck {
  check: (typeof CHECK_IDS)[number];
  ok: boolean;
  detail: string;
}

export const previewOutputSchema = {
  branding: z.object({
    id: z.string(),
    name: z.string(),
    kind: z.enum(["standard", "sample"]),
    preparedFor: z.string().optional(),
    claimDomain: z.string().optional(),
  }),
  previewLink: z
    .string()
    .describe("Opens Seed Bible with the branding applied."),
  claimLink: z
    .string()
    .optional()
    .describe("For a sample: opens it with its “Make it yours” claim open."),
  ready: z.boolean().describe("Every check passed."),
  checks: z.array(
    z.object({
      check: z.enum(CHECK_IDS),
      ok: z.boolean(),
      detail: z.string(),
    })
  ),
  looks: z
    .object({
      light: z
        .object({
          theme: z.string(),
          logoUrl: z.string().nullable(),
        })
        .nullable(),
      dark: z
        .object({
          theme: z.string(),
          logoUrl: z.string().nullable(),
        })
        .nullable(),
    })
    .describe(
      "The theme and logo readers see in light and dark mode. Look at each logo against its theme to check it reads clearly."
    ),
  contrast: z
    .array(
      z.object({
        themeId: z.string(),
        theme: z.string(),
        pair: z.string(),
        foreground: z.object({ key: z.string(), color: z.string() }),
        background: z.object({ key: z.string(), color: z.string() }),
        ratio: z.number(),
        nearestContrastFixedKey: z
          .string()
          .describe(
            "The color key nearestContrastFixedColor was measured on: a secondary or tertiary surface before a text color, and the primary color only when no surface shade reaches 4.5:1."
          ),
        nearestContrastFixedColor: z
          .string()
          .nullable()
          .describe(
            "The shade of that key's hue nearest its current color that reaches 4.5:1. Null when no shade of it does."
          ),
        detail: z.string(),
      })
    )
    .describe(
      `Text in each theme with less than ${MIN_READABLE_CONTRAST_RATIO}:1 contrast against what it sits on (WCAG AA), worst first within each theme. Fix each with updateCustomBrandingTheme().`
    ),
  content: z
    .object({
      items: z.object({
        total: z.number(),
        byStatus: z.record(z.string(), z.number()),
      }),
      chaptersWithContent: z.number(),
      chaptersInBible: z.number(),
      books: z
        .array(
          z.object({
            book: z.string(),
            chaptersWithContent: z.number(),
            chapters: z.number(),
          })
        )
        .describe("Books with published content, in Bible order."),
      topChapters: z
        .array(
          z.object({
            chapter: z.string(),
            publishedItems: z.number(),
            link: z.string(),
          })
        )
        .describe(
          "The chapters with the most published items, each with a link that opens it with the branding."
        ),
      unmatched: z
        .object({
          count: z.number(),
          items: z.array(
            z.object({
              id: z.string(),
              title: z.string(),
              url: z.string(),
              status: z.enum(CONTENT_ITEM_STATUSES),
            })
          ),
        })
        .describe(
          `Items tied to no passage, which readers can't find beside the text. The first ${UNMATCHED_LISTED} are listed.`
        ),
    })
    .nullable()
    .describe("Null when the branding has no content library."),
};

type Look = { theme: string; logoUrl: string | null } | null;

function lookFor(
  variants: readonly StoredVariant[],
  id: string | undefined,
  brandLogo: string | null
): Look {
  const variant = variants.find((v) => v.id === id);
  return variant
    ? { theme: variant.name, logoUrl: variant.logoUrl ?? brandLogo }
    : null;
}

function check(
  id: PreviewCheck["check"],
  ok: boolean,
  okDetail: string,
  missingDetail: string
): PreviewCheck {
  return { check: id, ok, detail: ok ? okDetail : missingDetail };
}

/** Builds the preview from a branding and, if it has a library, its items. */
export function buildBrandingPreview(
  located: LocatedCustomization,
  items: readonly ContentItem[] | null
) {
  const { customization: c, recordName } = located;
  const locator = `${recordName}.${c.id}`;
  const brandLogo = c.logoUrl ?? null;
  const schemes = c.variants.length > 0 ? fillSchemeDefaults(c) : c;
  const looks = {
    light: lookFor(c.variants, schemes.defaultLightVariantId, brandLogo),
    dark: lookFor(c.variants, schemes.defaultDarkVariantId, brandLogo),
  };
  const fallback = c.variants.find((v) => v.id === c.defaultVariantId);

  const contrast = c.variants.flatMap((v) =>
    themeContrastWarnings(v, baseThemeOf(v)).map((w) => ({
      themeId: v.id,
      theme: v.name,
      ...w,
    }))
  );
  const themesWithIssues = [...new Set(contrast.map((w) => w.theme))];
  const unmeasured = c.variants.flatMap((v) =>
    themeUnmeasuredPairs(v, baseThemeOf(v)).map(
      (pair) => `${pair} in “${v.name}”`
    )
  );
  const unmeasuredNote =
    unmeasured.length > 0
      ? ` Not measured, because a color is transparent, inherited or see-through: ${unmeasured.join("; ")}.`
      : "";

  const content = items ? describeContent(items, c, locator) : null;
  const published = content?.items.byStatus.published ?? 0;
  const waiting = content
    ? WAITING_STATUSES.reduce((n, s) => n + (content.items.byStatus[s] ?? 0), 0)
    : 0;
  const description = c.about?.description?.trim();

  const checks: PreviewCheck[] = [
    check(
      "logo",
      !!brandLogo || c.variants.some((v) => v.logoUrl),
      "A logo is set. Look at it on both the light and dark looks to check it reads clearly.",
      "No logo yet. Set one with setCustomBrandingLogo()."
    ),
    check(
      "lightTheme",
      !!looks.light,
      `Light mode uses “${looks.light?.theme}”.`,
      `No theme is built on the light base, so light mode falls back to “${fallback?.name ?? "the default"}”. Add one with addCustomBrandingTheme().`
    ),
    check(
      "darkTheme",
      !!looks.dark,
      `Dark mode uses “${looks.dark?.theme}”.`,
      `No theme is built on the dark base, so dark mode falls back to “${fallback?.name ?? "the default"}”. Add one with addCustomBrandingTheme().`
    ),
    check(
      "contrast",
      contrast.length === 0,
      `Text the themes change has at least ${MIN_READABLE_CONTRAST_RATIO}:1 contrast with what it sits on.${unmeasuredNote}`,
      `${contrast.length} color pair${contrast.length === 1 ? " is" : "s are"} hard to read (under ${MIN_READABLE_CONTRAST_RATIO}:1) in ${themesWithIssues.map((t) => `“${t}”`).join(", ")}. contrast lists each pair, with the nearest shade of one of its colors that reaches it.${unmeasuredNote}`
    ),
    check(
      "defaultTranslation",
      !!c.defaultTranslationId,
      `The default translation is ${c.defaultTranslationId}.`,
      "No default translation, so readers get Seed Bible’s default for their language. Set one with updateCustomBranding()."
    ),
    check(
      "about",
      !!description,
      "The About card has a description.",
      "The About card has no description. Fill it in with updateCustomBrandingAbout()."
    ),
    check(
      "website",
      !!c.websiteUrl,
      `The website is ${c.websiteUrl}.`,
      "No website is set. Add it with updateCustomBrandingAbout()."
    ),
    check(
      "publishedContent",
      published > 0,
      `${published} published item${published === 1 ? "" : "s"} across ${content?.chaptersWithContent ?? 0} chapters.`,
      content
        ? "Nothing in the content library is published, so readers see none of it."
        : "There’s no content library yet. Start one with createContentLibrary()."
    ),
    check(
      "waitingContent",
      waiting === 0,
      "Nothing is waiting to be published.",
      `${waiting} item${waiting === 1 ? " is" : "s are"} not published yet (drafts, pending, or waiting for review). Publish the confident ones and delete the rest.`
    ),
  ];

  return {
    branding: {
      id: c.id,
      name: c.name,
      kind: kindOf(c),
      ...(c.sample
        ? { preparedFor: c.sample.preparedFor, claimDomain: c.sample.domain }
        : {}),
    },
    previewLink: shareLink(recordName, c.id),
    ...(c.sample ? { claimLink: claimLink(recordName, c.id) } : {}),
    ready: checks.every((x) => x.ok),
    checks,
    looks,
    contrast,
    content,
  };
}

function describeContent(
  items: readonly ContentItem[],
  c: LocatedCustomization["customization"],
  locator: string
) {
  const byStatus: Record<string, number> = {};
  for (const item of items) {
    byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
  }
  const coverage = chapterCoverage(countPublishedChapters(items));
  // Bible order breaks ties, so the same library always picks the same chapters.
  const ranked = coverage.books
    .flatMap((b) =>
      b.items.map((count, i) => ({ book: b.book, chapter: i + 1, count }))
    )
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count);
  const unmatched = items.filter(
    (item) => item.references.length === 0 && item.status !== "failed"
  );
  return {
    items: { total: items.length, byStatus },
    chaptersWithContent: coverage.covered,
    chaptersInBible: coverage.total,
    books: coverage.books
      .filter((b) => b.covered > 0)
      .map((b) => ({
        book: contentBookName(b.book, undefined),
        chaptersWithContent: b.covered,
        chapters: b.items.length,
      })),
    topChapters: ranked.slice(0, TOP_CHAPTERS).map((x) => {
      const [link] = seedBibleLinks(
        {
          translation: c.defaultTranslationId ?? "",
          book: x.book,
          chapter: x.chapter,
          verses: null,
        },
        { translation: c.defaultTranslationId, customization: locator }
      );
      return {
        chapter: `${contentBookName(x.book, undefined)} ${x.chapter}`,
        publishedItems: x.count,
        link: link!.url,
      };
    }),
    unmatched: {
      count: unmatched.length,
      items: unmatched.slice(0, UNMATCHED_LISTED).map((item) => ({
        id: item.id,
        title: item.title,
        url: item.url,
        status: item.status,
      })),
    },
  };
}

export function registerPreviewTool(
  server: McpServer,
  options: { service: ContentService }
) {
  const { service } = options;
  server.registerTool(
    "getCustomBrandingPreview",
    {
      description:
        "Check how ready a Custom Branding is to show someone: what’s set and what’s missing (logo, light and dark themes, default translation, About card, website, published content), text in any theme too low in contrast to read (with the nearest shade of one of its colors that reads), the theme and logo readers get in light and dark mode, content coverage by book, items tied to no passage, and the chapters with the most published items, with links that open each with the branding. Call it before showing a branding or a sample to the user.",
      inputSchema: {
        brandingId: z
          .string()
          .min(1)
          .describe(
            'The Custom Branding’s id (from listCustomBrandings), e.g. "customization_…". Its exact name also works.'
          ),
      },
      outputSchema: previewOutputSchema,
      annotations: { readOnlyHint: true },
    },
    ({ brandingId }) =>
      runStructured(async () => {
        const located = await service.brandings.get(brandingId);
        const recordName = located.customization.contentRecordName;
        const items = recordName ? await service.loadItems(recordName) : null;
        return buildBrandingPreview(located, items);
      })
  );
}
