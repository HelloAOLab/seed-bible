// The build-sample-bible prompt: how an agent builds a sample Custom
// Branding for a ministry from its public website and media, start to
// finish, with the tools this server has.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";

export const SAMPLE_PROMPT_NAME = "build-sample-bible";

/** The short version, for the server's instructions. */
export const SAMPLE_GUIDANCE =
  'To build a sample Bible for a ministry, follow the build-sample-bible prompt. In short: research the ministry first with your own web tools (name, logo, colors, fonts, language, the Bible translation it uses, its About details, its email domain and its media channels). Check listCustomBrandings({ kind: "sample" }) before making another. ' +
  "Use the translation the ministry uses if Seed Bible carries it; otherwise pick the closest one in its language and tell the user which and why. Set light and dark themes from its colors. " +
  "Import only from the ministry’s own channels and preview each import. Keep confident matches of individual teachings, and leave out full service livestreams, worship sets and announcements: a few dozen strong items beat hundreds of weak ones. " +
  "Check the result with getCustomBrandingPreview() and look at the logo on both looks, then make its showcase page with createBrandingShowcase(), with a note the user has agreed to, featuring the ministry’s current sermon series as a published playlist in the sample’s library (createPlaylist with its brandingId, then publishPlaylist) when there is one. Show the user the links and anything you had to guess before they send it. " +
  "Never copy a ministry’s text or media into Seed Bible; link to their pages. Never share a sample’s link with anyone but the user. ";

export function samplePromptText(args: {
  ministry: string;
  website?: string;
  channels?: string;
}): string {
  const sources = [
    args.website ? `- Website: ${args.website}` : null,
    args.channels ? `- Media channels: ${args.channels}` : null,
  ].filter(Boolean);
  return `Build a sample Seed Bible for ${args.ministry}: a Custom Branding prepared for them before they've asked for one, which they can claim and make their own.
${sources.length > 0 ? `\nStart from:\n${sources.join("\n")}\n` : ""}
Work through these steps in order.

1. Research the ministry with your own web tools. Find:
   - its name as it writes it, and its logo (a square image works best; an SVG or a large PNG with a transparent background is ideal)
   - its brand colors and fonts
   - its language, and the Bible translation it preaches from (sermon notes and statements of faith often say)
   - its About details: a one-paragraph description, its website, links (giving, socials, plan a visit), contact details and service times
   - the email domain its staff use (e.g. "gracefellowship.org"). Only people with an address at this domain can claim the sample. If you can't find it, ask the user rather than guessing.
   - its media channels: YouTube playlists of sermon series, podcast and sermon pages

2. Check for an existing sample: listCustomBrandings({ kind: "sample" }). If one exists for this ministry, ask the user whether to update it instead of making another.

3. Create the sample with createCustomBranding(), with kind "sample", preparedFor set to the ministry's name, and domain set to its email domain. Then:
   - setCustomBrandingLogo() with its logo
   - getThemeOptions(), then updateCustomBrandingTheme() and addCustomBrandingTheme() so it has a light theme and a dark theme in its colors and fonts
   - updateCustomBranding() with its default translation. Use listTranslations() to find it. If Seed Bible doesn't carry it, choose the closest translation in the ministry's language and remember to tell the user which one and why.
   - updateCustomBrandingAbout() with its website and About details
   - listAvailableExtensions() and setCustomBrandingExtensions() if any fit the ministry, such as an audio reader

4. Fill the content library. createContentLibrary(), then import from the ministry's own channels only: importYouTubePlaylist() for sermon series (preview first), addContentFromLinks() for sermon pages. Keep confident matches of individual teachings tied to clear passages. Leave out full service livestreams, worship sets, announcements and items with generic titles ("Sunday Service 10:30 AM"). A few dozen strong items beat hundreds of weak ones. Publish the items you keep with publishContent(), and delete the rest.

5. Check the result with getCustomBrandingPreview():
   - fix anything its checks report as missing
   - look at the light and dark logos against their themes and confirm each reads clearly
   - give any unmatched items passages with updateContent(), or delete them

6. Make its showcase page with createBrandingShowcase(), the page the user sends the ministry. Open its reader at a passage from one of the strongest chapters. Ask the user for a short note to the ministry and the name (and, if they want, the email address) to sign it with, and pass their user ID from getSeedBibleAccount as contactUserId so their profile picture appears beside the note; offer to draft the note, but don't add one they haven't agreed to. To feature the ministry's current sermon series, make it a playlist in the sample's library: createPlaylist() with the sample's brandingId, the series' title, description and cover art, and a step for each sermon (its passage with a one-line note of the main point, then its video), in preaching order. Check it with getPlaylist(), publish it with publishPlaylist(), and pass its shareLink as playlist. If the user already has a published playlist of the series, use its link instead.

7. Report to the user:
   - the showcase page's link, which is what they send the ministry
   - the sample's link and its claim link (the claim link opens it with "Make it yours" ready)
   - the strongest chapters, with their links
   - anything you had to guess: the translation, colors you picked yourself, a logo that didn't read clearly on one theme, the email domain

Rules:
- Never copy a ministry's text or media into Seed Bible. Content items link to the ministry's own pages.
- Never share the sample's links with anyone except the user who asked for it. The user decides when to send it to the ministry.
- If the ministry turns out to be the wrong fit, or the user changes their mind, delete the sample with deleteCustomBranding() (only with confirm: true after the user agrees).`;
}

export function registerSamplePrompt(server: McpServer) {
  server.registerPrompt(
    SAMPLE_PROMPT_NAME,
    {
      title: "Build a sample Bible",
      description:
        "Build a sample Seed Bible for a ministry from its public website and media, ready to send them to claim.",
      argsSchema: {
        ministry: z
          .string()
          .min(1)
          .max(200)
          .describe("The ministry’s name, e.g. “Grace Fellowship”."),
        website: z
          .string()
          .max(500)
          .optional()
          .describe("Its website, e.g. “gracefellowship.org”."),
        channels: z
          .string()
          .max(1000)
          .optional()
          .describe(
            "Its media channels, such as a YouTube channel or podcast, if you know them."
          ),
      },
    },
    (args) => ({
      messages: [
        {
          role: "user",
          content: { type: "text", text: samplePromptText(args) },
        },
      ],
    })
  );
}
