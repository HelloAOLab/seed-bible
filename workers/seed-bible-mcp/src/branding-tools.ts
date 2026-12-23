// MCP tools for managing a signed-in user's Seed Bible Custom Brandings.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import { resolveTranslationId } from "./bible";
import {
  BrandingEditError,
  COLOR_KEYS,
  FONT_KEYS,
  MAX_LOGO_BYTES,
  applyAboutEdit,
  applyThemeEdit,
  describeAbout,
  describeCustomization,
  describeThemeOptions,
  describeVariant,
  findVariant,
  kindOf,
  newCustomization,
  newVariant,
  removeVariant,
  setDefaultVariant,
  summarizeCustomization,
  type StoredCustomization,
  type ThemeEdit,
} from "./branding";
import {
  BRAND_ABOUT_LIMITS,
  CUSTOMIZATION_ICON_IDS,
  DEFAULT_EXTENSION_AVAILABILITY_VALUES,
  MAX_CUSTOM_ICON_BYTES,
  MAX_SAMPLE_PREPARED_FOR_LENGTH,
  parseEmailDomain,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import { DEFAULT_HIGHLIGHT_IDS } from "../../../packages/seed-bible/seed-bible/managers/ThemeManager";
import { SeedBibleError, type BrandingService } from "./branding-service";
import type { ContentImportService } from "../../../packages/seed-bible/seed-bible/managers/customContent/importClient";
import { ContentLibraryError } from "../../../packages/seed-bible/seed-bible/managers/customContent/publish";
import {
  EXTENSION_MODES,
  applyExtensionsEdit,
  fetchLinksForChanges,
  describeExtensions,
  fetchExtensionSet,
  type LinkedExtension,
} from "./extensions";
import { ImageInputError, LOGO_MIME_TYPES, loadImage } from "./images";
import { DEFAULT_SEED_BIBLE_ORIGIN } from "./seed-bible-records";
import {
  BRANDING_ICONS_API_PATH,
  makeAppIcons,
  type AppIcons,
} from "../../../packages/seed-bible/seed-bible/app/brandingIcons";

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

/** Runs a tool, turning the errors meant for people into tool errors. */
async function run(body: () => Promise<unknown>) {
  return runWith(body, json);
}

/** `run` for a tool with an outputSchema: the result goes out as structuredContent too. */
export async function runStructured(
  body: () => Promise<Record<string, unknown>>
) {
  return runWith(body, (value) => ({
    ...json(value),
    structuredContent: value,
  }));
}

async function runWith<T, R>(body: () => Promise<T>, respond: (value: T) => R) {
  try {
    return respond(await body());
  } catch (err) {
    if (
      err instanceof SeedBibleError ||
      err instanceof BrandingEditError ||
      err instanceof ContentLibraryError ||
      err instanceof ImageInputError
    ) {
      return error(err.message);
    }
    console.error("Branding tool failed:", err);
    return error(
      `Something went wrong: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

const brandingId = z
  .string()
  .min(1)
  .describe(
    'The Custom Branding’s id (from listCustomBrandings), e.g. "customization_…". Its exact name also works.'
  );

const colorValue = z
  .string()
  .nullable()
  .describe(
    'A CSS color such as "#1e40af", or null to reset to the base theme.'
  );

const colorsParam = z
  .record(z.string(), colorValue)
  .optional()
  .describe(
    `Theme colors to set, by key. Keys: ${COLOR_KEYS.join(", ")}. Use getThemeOptions() for labels and the base themes' values. A null value resets that color to the base theme.`
  );

const fontsParam = z
  .record(z.string(), z.string().nullable())
  .optional()
  .describe(
    `Theme fonts to set, by key. Keys: ${FONT_KEYS.join(", ")}. Values: a preset (Newsreader, System UI, Roboto, Open Sans, Playfair Display, Cormorant Garamond, Plus Jakarta Sans), any Google Font name (e.g. "Lora"), or a CSS font stack. A null value resets that font.`
  );

const highlightColorsParam = z
  .record(
    z.string(),
    z
      .object({
        color: colorValue.optional(),
        fontColor: colorValue.optional(),
        wordsOfJesusFontColor: colorValue.optional(),
      })
      .nullable()
  )
  .optional()
  .describe(
    `Verse highlight colors to set, by highlight id (${DEFAULT_HIGHLIGHT_IDS.join(", ")}). Each sets any of color (background), fontColor and wordsOfJesusFontColor. A null value resets the whole highlight.`
  );

const baseThemeParam = z
  .enum(["light", "dark"])
  .describe(
    "The built-in theme this theme starts from. Anything the theme doesn’t set comes from it, and it decides whether this is a Light or a Dark theme."
  );

const webUrl = z.url({ protocol: /^https?$/ }).max(1024);

const aboutOutput = z.object({
  description: z.string().optional(),
  links: z.array(z.object({ label: z.string(), url: z.string() })).optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  officeHours: z.string().optional(),
  services: z
    .array(z.object({ name: z.string(), time: z.string() }))
    .optional(),
});

const optionalText = (max: number, what: string) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .describe(`${what} Up to ${max} characters. null clears it.`);

const extensionModeParam = z
  .enum(EXTENSION_MODES)
  .describe(
    '"available": readers can install it themselves from Settings → Extensions. "auto": installed for every reader while the branding is on. "hidden": not offered.'
  );

const settingValue = z.union([z.string().max(5000), z.boolean(), z.number()]);

const extensionsOutput = {
  extensions: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullable(),
      description: z.string().nullable(),
      builtIn: z.boolean(),
      link: z.string().optional(),
      mode: z.enum(EXTENSION_MODES).optional(),
      followsDefault: z.boolean().optional(),
      settings: z
        .array(
          // Loose: a linked extension's definitions are its publisher's JSON.
          z.looseObject({
            key: z.string(),
            type: z.enum(["string", "boolean", "number"]),
            title: z.string(),
            description: z.string().optional(),
            value: settingValue.optional(),
          })
        )
        .optional(),
    })
  ),
  defaultMode: z.enum(DEFAULT_EXTENSION_AVAILABILITY_VALUES).optional(),
  links: z
    .array(z.object({ url: z.string(), error: z.string().optional() }))
    .optional(),
  notes: z.array(z.string()),
};

export interface BrandingToolsOptions {
  apiBase: string;
  /** The Seed Bible site whose host server draws app icons from logos. */
  seedBibleOrigin?: string;
  /** The signed-in user's branding service. */
  service: BrandingService;
  fetchImpl?: typeof fetch;
  /**
   * The content import worker, as the signed-in user: it runs samples, as
   * each sample's studio's service account. Without it, samples can't be made.
   */
  importService?: { client: ContentImportService; sessionKey: string };
}

export function registerBrandingTools(
  server: McpServer,
  options: BrandingToolsOptions
): void {
  const { service, apiBase } = options;

  const resolveTranslation = async (value: string) => {
    const id = await resolveTranslationId(apiBase, value);
    if (!id) {
      throw new BrandingEditError(
        `Unknown translation "${value}". Use listTranslations() to find translation ids.`
      );
    }
    return id;
  };

  server.registerTool(
    "getSeedBibleAccount",
    {
      description:
        "Show which Seed Bible account this connection is signed in as.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => run(() => service.getAccount())
  );

  server.registerTool(
    "listCustomBrandings",
    {
      description:
        "List the signed-in user’s Seed Bible Custom Brandings: the ones they made and the ones shared with them. A Custom Branding gives a ministry or church its own Seed Bible, with its name, logo, colors, fonts and default translation. Each result has its id, name, the user’s role, its themes, its kind, and the link that opens Seed Bible with it applied. A sample also has the ministry it was prepared for, the email domain that can claim it, and its claim link.",
      inputSchema: {
        kind: z
          .enum(["standard", "sample"])
          .optional()
          .describe(
            '"sample" lists only samples nobody has claimed yet; "standard" only the rest. Leave it out for all.'
          ),
      },
      annotations: { readOnlyHint: true },
    },
    ({ kind }) =>
      run(async () => {
        const all = (await service.list()).filter(
          (l) => !kind || kindOf(l.customization) === kind
        );
        return {
          total: all.length,
          brandings: all.map(summarizeCustomization),
        };
      })
  );

  server.registerTool(
    "getCustomBranding",
    {
      description:
        "Get the details of one Custom Branding: its name, logo, icons, default translation, link, its themes (colors, fonts and highlight colors each theme sets, and which theme is the Light, Dark and fallback default), and its extension settings.",
      inputSchema: { brandingId },
      annotations: { readOnlyHint: true },
    },
    ({ brandingId }) =>
      run(async () => describeCustomization(await service.get(brandingId)))
  );

  server.registerTool(
    "createCustomBranding",
    {
      description:
        'Create a new Custom Branding for the signed-in user. It starts with one theme based on the built-in Light theme; use the other tools to set its logo, details and themes. Returns the new branding’s details, including its link. With kind "sample", it’s a sample prepared for a ministry that hasn’t asked for one yet: Seed Bible shows a "Sample prepared for …" banner with a Make it yours button, and someone who signs in with an email address at `domain` can claim it, becoming its Manager while the user is taken off its team. The result’s claimLink opens it with the claim started. Check listCustomBrandings({ kind: "sample" }) for an existing sample for the ministry first.',
      inputSchema: {
        name: z
          .string()
          .min(1)
          .max(200)
          .describe("The branding’s name, e.g. the church or ministry’s name."),
        defaultTranslationId: z
          .string()
          .optional()
          .describe(
            'The translation readers start in, e.g. "BSB" or a translation id from listTranslations(). Leave it out to use Seed Bible’s default for each reader’s language.'
          ),
        kind: z
          .enum(["standard", "sample"])
          .optional()
          .describe(
            '"sample" for a sample prepared for a ministry, which they can claim. Leave it out for an ordinary branding.'
          ),
        preparedFor: z
          .string()
          .min(1)
          .max(MAX_SAMPLE_PREPARED_FOR_LENGTH)
          .optional()
          .describe(
            'For a sample: the ministry it’s for, as its banner names it, e.g. "Grace Fellowship". Required with kind "sample".'
          ),
        domain: z
          .string()
          .min(1)
          .max(253)
          .optional()
          .describe(
            'For a sample: the email domain that can claim it, e.g. "gracefellowship.org", usually the ministry’s website’s. Anyone who signs in with an address at exactly this domain can claim it, so a pastor can forward the link to a colleague. Required with kind "sample".'
          ),
      },
    },
    ({ name, defaultTranslationId, kind, preparedFor, domain }) =>
      run(async () => {
        const isSample = kind === "sample";
        const sampleDomain = domain ? parseEmailDomain(domain) : null;
        if (isSample) {
          if (!preparedFor?.trim() || !domain) {
            throw new BrandingEditError(
              "A sample needs preparedFor (the ministry’s name) and domain (the email domain that can claim it)."
            );
          }
          if (!sampleDomain) {
            throw new BrandingEditError(
              `"${domain}" isn't an email domain. Use one such as "gracefellowship.org".`
            );
          }
          if (!options.importService) {
            throw new BrandingEditError(
              "Samples aren’t set up on this server (it needs CONTENT_IMPORT_URL)."
            );
          }
        } else if (preparedFor !== undefined || domain !== undefined) {
          throw new BrandingEditError(
            'preparedFor and domain are only for kind "sample".'
          );
        }
        const translation = defaultTranslationId
          ? await resolveTranslation(defaultTranslationId)
          : undefined;
        const now = service.timestamp();
        const located = await service.create(
          name.trim(),
          (studioId) => {
            const c = newCustomization({
              id: service.generateId("customization"),
              name: name.trim(),
              studioId,
              variant: newVariant(
                service.generateId("variant"),
                "Light",
                "light",
                now
              ),
              now,
            });
            return {
              ...c,
              ...(translation ? { defaultTranslationId: translation } : {}),
              ...(isSample
                ? {
                    sample: {
                      preparedFor: preparedFor!.trim(),
                      domain: sampleDomain!,
                      createdBy: service.userId,
                      createdAt: now,
                    },
                  }
                : {}),
            };
          },
          isSample
            ? async (created) => {
                const { client, sessionKey } = options.importService!;
                await client.registerSample(sessionKey, {
                  studioId: created.recordName,
                  brandingId: created.customization.id,
                  domain: sampleDomain!,
                });
              }
            : undefined
        );
        return describeCustomization(located);
      })
  );

  server.registerTool(
    "deleteCustomBranding",
    {
      description:
        "Delete a sample Custom Branding nobody has claimed, so its link stops working and it can’t be claimed. Only samples can be deleted here; other brandings are deleted in Seed Bible. This can’t be undone: ask the user first, and pass confirm: true only once they’ve said yes.",
      inputSchema: {
        brandingId,
        confirm: z
          .boolean()
          .optional()
          .describe(
            "true once the user has agreed to delete it. Without it, nothing is deleted."
          ),
      },
      outputSchema: {
        deleted: z.string(),
        name: z.string(),
      },
      annotations: { destructiveHint: true },
    },
    ({ brandingId, confirm }) =>
      runStructured(async () => {
        const located = await service.get(brandingId);
        const c = located.customization;
        if (!c.sample) {
          throw new BrandingEditError(
            `"${c.name}" isn’t a sample, so it can’t be deleted here. Delete it in Seed Bible.`
          );
        }
        if (located.role === "member") {
          throw new BrandingEditError(
            "Only a Manager of this branding’s team can delete it."
          );
        }
        if (confirm !== true) {
          throw new BrandingEditError(
            `Nothing was deleted. Ask the user to confirm deleting the sample "${c.name}" prepared for ${c.sample.preparedFor}, then call again with confirm: true.`
          );
        }
        await service.remove(located);
        if (options.importService) {
          const { client, sessionKey } = options.importService;
          await client.forgetSample(sessionKey, located.recordName);
        }
        return { deleted: c.id, name: c.name };
      })
  );

  server.registerTool(
    "updateCustomBranding",
    {
      description:
        "Change a Custom Branding’s general details: its name and the translation readers start in. Only the fields you pass change.",
      inputSchema: {
        brandingId,
        name: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe("A new name for the branding."),
        defaultTranslationId: z
          .string()
          .nullable()
          .optional()
          .describe(
            'The translation readers start in, e.g. "BSB" or a translation id from listTranslations(). null removes it, so readers get Seed Bible’s default for their language.'
          ),
      },
    },
    ({ brandingId, name, defaultTranslationId }) =>
      run(async () => {
        if (name === undefined && defaultTranslationId === undefined) {
          throw new BrandingEditError(
            "Nothing to change: pass a name or a defaultTranslationId."
          );
        }
        const translation =
          typeof defaultTranslationId === "string"
            ? await resolveTranslation(defaultTranslationId)
            : defaultTranslationId;
        const located = await service.update(brandingId, (c) => {
          const next = { ...c };
          if (name !== undefined) {
            const trimmed = name.trim();
            if (!trimmed) {
              throw new BrandingEditError(
                "A Custom Branding’s name can’t be empty."
              );
            }
            next.name = trimmed;
          }
          if (translation === null) {
            delete next.defaultTranslationId;
          } else if (translation !== undefined) {
            next.defaultTranslationId = translation;
          }
          return next;
        });
        return summarizeCustomization(located);
      })
  );

  server.registerTool(
    "setCustomBrandingLogo",
    {
      description:
        "Set or remove a Custom Branding’s logo. The image is uploaded to Seed Bible, from a public URL or from base64 data. PNG, JPEG, WebP, GIF or SVG, up to 5 MB. Seed Bible shows the logo in a square, so a square image with some padding looks best. Without themeId this is the branding’s default logo, shown on every theme; app icons for installing the branding’s domain as an app are made from it too. With themeId it’s that theme’s own logo, shown instead of the default one while the theme is on; use it when the default logo is hard to see on a theme, such as dark lettering on a dark theme. The browser tab icon follows the device’s light or dark setting, using the logo of the branding’s default Light or Dark theme.",
      inputSchema: {
        brandingId,
        themeId: z
          .string()
          .min(1)
          .optional()
          .describe(
            "To set or remove one theme’s own logo instead of the default one: the theme’s id (from getCustomBranding). Its exact name also works. Removing a theme’s logo makes it show the default logo again."
          ),
        imageUrl: z
          .string()
          .url()
          .optional()
          .describe("A public https URL of the logo image."),
        imageBase64: z
          .string()
          .optional()
          .describe(
            "The logo image as base64 (a data: URL works too). Use when the image isn’t online."
          ),
        remove: z
          .boolean()
          .optional()
          .describe("true removes the logo instead of setting one."),
      },
    },
    ({ brandingId, themeId, imageUrl, imageBase64, remove }) =>
      run(async () => {
        const withLogo = (
          c: StoredCustomization,
          url: string | null
        ): StoredCustomization => {
          if (!themeId) {
            // Icons made from the previous default logo no longer match it.
            const next = { ...c, logoUrl: url };
            delete next.appIcons;
            return next;
          }
          const variant = findVariant(c, themeId);
          const updatedAt = service.timestamp();
          return {
            ...c,
            variants: c.variants.map((v) =>
              v.id === variant.id ? { ...v, logoUrl: url, updatedAt } : v
            ),
          };
        };
        if (remove) {
          if (imageUrl || imageBase64) {
            throw new BrandingEditError(
              "Pass either remove or an image, not both."
            );
          }
          const located = await service.update(brandingId, (c) =>
            withLogo(c, null)
          );
          return summarizeCustomization(located);
        }
        const image = await loadImage(
          { url: imageUrl, base64: imageBase64 },
          {
            maxBytes: MAX_LOGO_BYTES,
            allowedTypes: LOGO_MIME_TYPES,
            fetchImpl: options.fetchImpl,
          }
        );
        const target = await service.get(brandingId);
        if (themeId) {
          // Before uploading, so a wrong theme doesn't leave a stray file.
          findVariant(target.customization, themeId);
        }
        const url = await service.uploadFile(
          target,
          image.bytes,
          image.mimeType
        );
        if (themeId) {
          const located = await service.update(target.customization.id, (c) =>
            withLogo(c, url)
          );
          return summarizeCustomization(located);
        }
        // The same icons the editor makes from the default logo, so the
        // branding's domain can be installed as an app. The logo is set
        // either way.
        let appIcons: AppIcons | null = null;
        try {
          appIcons = await makeAppIcons(
            new URL(
              BRANDING_ICONS_API_PATH,
              options.seedBibleOrigin ?? DEFAULT_SEED_BIBLE_ORIGIN
            ),
            url,
            (png) => service.uploadFile(target, png, "image/png"),
            options.fetchImpl
          );
        } catch (error) {
          console.warn("Couldn't make app icons from the logo:", error);
        }
        const located = await service.update(target.customization.id, (c) => {
          const next = withLogo(c, url);
          return appIcons ? { ...next, appIcons } : next;
        });
        return {
          ...summarizeCustomization(located),
          appIcons: appIcons
            ? "Made from the logo, for installing the branding's domain as an app."
            : "Couldn't be made from this logo right now. Its domain uses Seed Bible's own icons until the logo is set again here or the branding is next saved in the editor.",
        };
      })
  );

  server.registerTool(
    "setCustomBrandingIcon",
    {
      description: `Replace one of Seed Bible's navigation icons with an SVG for a Custom Branding, or put the app's own icon back. Icons: books, search, today, share, chat, discover. The SVG is used as a single-color mask, so only its shape matters; up to 256 KB.`,
      inputSchema: {
        brandingId,
        icon: z
          .enum(CUSTOMIZATION_ICON_IDS)
          .describe("Which navigation icon to replace."),
        svg: z
          .string()
          .optional()
          .describe("The icon’s SVG markup, starting with <svg."),
        svgUrl: z
          .string()
          .url()
          .optional()
          .describe("A public https URL of the SVG file."),
        remove: z
          .boolean()
          .optional()
          .describe("true puts the app’s own icon back."),
      },
    },
    ({ brandingId, icon, svg, svgUrl, remove }) =>
      run(async () => {
        if (remove) {
          if (svg || svgUrl) {
            throw new BrandingEditError(
              "Pass either remove or an SVG, not both."
            );
          }
          const located = await service.update(brandingId, (c) => {
            const icons = { ...c.icons };
            delete icons[icon];
            return { ...c, icons };
          });
          return describeCustomization(located).icons;
        }
        const image = await loadImage(
          { url: svgUrl, svg },
          {
            maxBytes: MAX_CUSTOM_ICON_BYTES,
            allowedTypes: ["image/svg+xml"],
            fetchImpl: options.fetchImpl,
          }
        );
        const target = await service.get(brandingId);
        const url = await service.uploadFile(
          target,
          image.bytes,
          image.mimeType
        );
        const located = await service.update(target.customization.id, (c) => ({
          ...c,
          icons: { ...c.icons, [icon]: url },
        }));
        return describeCustomization(located).icons;
      })
  );

  server.registerTool(
    "updateCustomBrandingAbout",
    {
      description:
        "Fill in a Custom Branding’s website and About card: the description, links, contact details and service times readers see when they tap the branding’s logo, as in the Customize panel’s About section. The sidebar logo links to the website. Only the parts you pass change; null clears one. links and services replace the whole list.",
      inputSchema: {
        brandingId,
        website: webUrl
          .nullable()
          .optional()
          .describe(
            "The ministry’s own website (http or https), which the sidebar logo links to. null removes it."
          ),
        description: optionalText(
          BRAND_ABOUT_LIMITS.description,
          "What the ministry says about itself, such as its mission, in its own words."
        ),
        links: z
          .array(
            z.object({
              label: z
                .string()
                .max(BRAND_ABOUT_LIMITS.linkLabel)
                .optional()
                .describe(
                  'What the link is called, e.g. "Give" or "YouTube". Leave it out to show the site’s name.'
                ),
              url: webUrl.describe("The link (http or https)."),
            })
          )
          .max(BRAND_ABOUT_LIMITS.links)
          .nullable()
          .optional()
          .describe(
            `Up to ${BRAND_ABOUT_LIMITS.links} links, such as giving, social media, podcast or app pages, in the order to show them. Replaces the current links; [] or null removes them.`
          ),
        email: z
          .email()
          .nullable()
          .optional()
          .describe("A contact email address. null clears it."),
        phone: optionalText(
          BRAND_ABOUT_LIMITS.phone,
          "A contact phone number, as the ministry writes it."
        ),
        address: optionalText(
          BRAND_ABOUT_LIMITS.address,
          "The street address of the church or office."
        ),
        officeHours: optionalText(
          BRAND_ABOUT_LIMITS.officeHours,
          'Office hours, as the ministry writes them, e.g. "Mon–Fri, 9 AM–5 PM".'
        ),
        services: z
          .array(
            z.object({
              name: z
                .string()
                .max(BRAND_ABOUT_LIMITS.serviceName)
                .optional()
                .describe(
                  'e.g. "Sunday Worship". Leave it out to call it a service.'
                ),
              time: z
                .string()
                .min(1)
                .max(BRAND_ABOUT_LIMITS.serviceTime)
                .describe('e.g. "Sundays, 9 AM and 11 AM".'),
            })
          )
          .max(BRAND_ABOUT_LIMITS.services)
          .nullable()
          .optional()
          .describe(
            `Up to ${BRAND_ABOUT_LIMITS.services} regular gatherings, such as Sunday services. Replaces the current list; [] or null removes them.`
          ),
      },
      outputSchema: {
        brandingId: z.string(),
        name: z.string(),
        website: z.string().nullable(),
        about: aboutOutput,
      },
      annotations: { idempotentHint: true },
    },
    ({ brandingId, ...edit }) =>
      runStructured(async () => {
        if (Object.values(edit).every((value) => value === undefined)) {
          throw new BrandingEditError(
            "Nothing to change: pass the website or a part of the About card."
          );
        }
        const located = await service.update(brandingId, (c) =>
          applyAboutEdit(c, edit)
        );
        return describeAbout(located);
      })
  );

  server.registerTool(
    "listAvailableExtensions",
    {
      description:
        "List the extensions a Custom Branding can offer its readers: every extension built into Seed Bible, with its id, name and description. With brandingId, also each extension from that branding’s extension links, and how the branding offers each one (available, auto or hidden). An extension with settings lists them, such as the Apologist agent’s name and icon, with the branding’s own values. Use the ids with setCustomBrandingExtensions().",
      inputSchema: {
        brandingId: brandingId
          .optional()
          .describe(
            "A Custom Branding’s id, to see how it offers each extension and the extensions from its links."
          ),
      },
      outputSchema: extensionsOutput,
      annotations: { readOnlyHint: true },
    },
    ({ brandingId }) =>
      runStructured(async () => {
        const located = brandingId ? await service.get(brandingId) : null;
        return {
          ...(await describeExtensions(
            located?.customization ?? null,
            new Map(),
            options.fetchImpl
          )),
        };
      })
  );

  server.registerTool(
    "setCustomBrandingExtensions",
    {
      description:
        "Choose which extensions a Custom Branding offers its readers and their settings, as in the Customize panel’s Extensions section. Each entry sets one extension’s mode, settings or both by id (from listAvailableExtensions), or adds an extension link (a hosted extension set, https) and sets its extensions. Only the extensions and settings you list change. Setting values are public and only apply to readers who haven’t chosen their own; API keys and other secrets can’t be set here. Readers still approve each extension’s permissions, and the iPhone and Android apps only offer built-in extensions.",
      inputSchema: {
        brandingId,
        extensions: z
          .array(
            z.union([
              z.object({
                id: z
                  .string()
                  .min(1)
                  .describe(
                    "The extension’s id, from listAvailableExtensions()."
                  ),
                mode: z
                  .enum([...EXTENSION_MODES, "default"])
                  .optional()
                  .describe(
                    `${extensionModeParam.description} "default": follow the branding’s defaultMode. Leave it out to change only settings.`
                  ),
                settings: z
                  .record(z.string(), settingValue.nullable())
                  .optional()
                  .describe(
                    'Values for the extension’s settings, by the keys listAvailableExtensions() gives, e.g. {"name": "Ask Grace"}. null removes the branding’s value.'
                  ),
              }),
              z.object({
                url: z
                  .url({ protocol: /^https$/ })
                  .max(1024)
                  .describe(
                    "An extension link: the https address of a hosted extension set. It’s added to the branding, and its extensions can then be set by id."
                  ),
                mode: extensionModeParam
                  .optional()
                  .describe(
                    `How to offer every extension from the link. Leave it out to make each available, keeping any mode already set. ${extensionModeParam.description}`
                  ),
              }),
            ])
          )
          .max(50)
          .optional()
          .describe("The extensions to set, applied in order."),
        removeLinks: z
          .array(z.string())
          .max(20)
          .optional()
          .describe(
            "Extension links to remove from the branding. What was set for their extensions is removed too."
          ),
        defaultMode: z
          .enum(DEFAULT_EXTENSION_AVAILABILITY_VALUES)
          .optional()
          .describe(
            'How to offer every extension the branding has no setting for, including ones added to Seed Bible later: "available" or "hidden". "auto" isn’t allowed here, so nothing installs for readers without being chosen.'
          ),
      },
      outputSchema: extensionsOutput,
      annotations: { idempotentHint: true },
    },
    ({ brandingId, extensions = [], removeLinks = [], defaultMode }) =>
      runStructured(async () => {
        if (
          extensions.length === 0 &&
          removeLinks.length === 0 &&
          !defaultMode
        ) {
          throw new BrandingEditError(
            "Nothing to change: pass extensions, removeLinks or defaultMode."
          );
        }
        const unchanged = extensions.find(
          (change) =>
            "id" in change &&
            !change.mode &&
            Object.keys(change.settings ?? {}).length === 0
        );
        if (unchanged && "id" in unchanged) {
          throw new BrandingEditError(
            `Nothing to change for "${unchanged.id}": pass mode or settings.`
          );
        }
        // Fetched before saving, so a link that doesn't load changes nothing.
        const fetched = new Map<string, LinkedExtension[]>();
        for (const change of extensions) {
          if ("url" in change && !fetched.has(change.url)) {
            fetched.set(
              change.url,
              await fetchExtensionSet(change.url, options.fetchImpl)
            );
          }
        }
        await fetchLinksForChanges(
          await service.get(brandingId),
          extensions,
          fetched,
          options.fetchImpl
        );
        const located = await service.update(brandingId, (c) =>
          applyExtensionsEdit(
            c,
            { changes: extensions, removeLinks, defaultMode },
            fetched
          )
        );
        return {
          ...(await describeExtensions(
            located.customization,
            fetched,
            options.fetchImpl
          )),
        };
      })
  );

  server.registerTool(
    "getThemeOptions",
    {
      description:
        "List what a Custom Branding theme can set: the base themes, every color key (with its label and the Light and Dark values it inherits), the font keys and presets, the verse highlight colors, and the icons. Call this before configuring a theme.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => json(describeThemeOptions())
  );

  const themeEditParams = {
    colors: colorsParam,
    fonts: fontsParam,
    highlightColors: highlightColorsParam,
    makeDefault: z
      .boolean()
      .optional()
      .describe(
        "true makes this the default theme for its kind: the Light default for a Light-based theme, the Dark default for a Dark-based one."
      ),
  };

  server.registerTool(
    "addCustomBrandingTheme",
    {
      description:
        "Add a theme to a Custom Branding, such as a Dark version of its colors. Readers can pick between a branding’s themes; the Light and Dark defaults are used for readers in light and dark mode.",
      inputSchema: {
        brandingId,
        name: z
          .string()
          .min(1)
          .max(100)
          .describe('The theme’s name, e.g. "Dark".'),
        baseTheme: baseThemeParam,
        ...themeEditParams,
      },
    },
    ({
      brandingId,
      name,
      baseTheme,
      colors,
      fonts,
      highlightColors,
      makeDefault,
    }) =>
      run(async () => {
        let addedId = "";
        const located = await service.update(brandingId, (c) => {
          const now = service.timestamp();
          const variant = applyThemeEdit(
            newVariant(
              service.generateId("variant"),
              name.trim() || "Theme",
              baseTheme,
              now
            ),
            { colors, fonts, highlightColors },
            now
          );
          addedId = variant.id;
          const next = { ...c, variants: [...c.variants, variant] };
          return makeDefault ? setDefaultVariant(next, variant.id) : next;
        });
        const c = located.customization;
        return describeVariant(c, c.variants.find((v) => v.id === addedId)!);
      })
  );

  server.registerTool(
    "updateCustomBrandingTheme",
    {
      description:
        "Configure one of a Custom Branding’s themes: rename it, change its base theme, set or reset colors, fonts and verse highlight colors, or make it a default. Only what you pass changes. Setting primaryColor also sets primaryFontColor, secondaryColor and tertiaryColor to readable colors that go with it, unless they were changed by hand. The result’s contrastWarnings lists text that’s still hard to read, with the nearest shade of one of its colors that reads.",
      inputSchema: {
        brandingId,
        themeId: z
          .string()
          .min(1)
          .describe(
            "The theme’s id (from getCustomBranding). Its exact name also works."
          ),
        name: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe("A new name for the theme."),
        baseTheme: baseThemeParam.optional(),
        ...themeEditParams,
      },
    },
    ({
      brandingId,
      themeId,
      name,
      baseTheme,
      colors,
      fonts,
      highlightColors,
      makeDefault,
    }) =>
      run(async () => {
        let editedId = "";
        const located = await service.update(brandingId, (c) => {
          const variant = findVariant(c, themeId);
          editedId = variant.id;
          const edit: ThemeEdit = {
            name,
            baseTheme,
            colors,
            fonts,
            highlightColors,
          };
          const edited = applyThemeEdit(variant, edit, service.timestamp());
          const next = {
            ...c,
            variants: c.variants.map((v) => (v.id === variant.id ? edited : v)),
          };
          return makeDefault ? setDefaultVariant(next, variant.id) : next;
        });
        const c = located.customization;
        return describeVariant(c, c.variants.find((v) => v.id === editedId)!);
      })
  );

  server.registerTool(
    "deleteCustomBrandingTheme",
    {
      description:
        "Delete one of a Custom Branding’s themes. A branding keeps at least one theme; if the deleted theme was a default, another theme of the same kind takes its place.",
      inputSchema: {
        brandingId,
        themeId: z
          .string()
          .min(1)
          .describe("The id of the theme to delete (from getCustomBranding)."),
      },
      annotations: { destructiveHint: true },
    },
    ({ brandingId, themeId }) =>
      run(async () => {
        const located = await service.update(brandingId, (c) =>
          removeVariant(c, themeId)
        );
        const c = located.customization;
        return {
          deleted: themeId,
          themes: c.variants.map((v) => describeVariant(c, v)),
        };
      })
  );
}
