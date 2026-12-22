// The build-sample-bible prompt: how an agent builds a sample Custom
// Branding for a ministry from its public website and media, start to
// finish, with the tools this server has.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";

export const SAMPLE_PROMPT_NAME = "build-sample-bible";

/** The short version, for the server's instructions. */
export const SAMPLE_GUIDANCE =
  'To build a sample Bible for a ministry, follow the build-sample-bible prompt. In short: research the ministry first with your own web tools (name, logo, colors, fonts, language, the Bible translation it uses, its About details, its email domain and its media channels). Check listCustomBrandings({ kind: "sample" }) before making another. ' +
  "Use the translation the ministry uses if Seed Bible carries it; otherwise pick the closest one in its language and tell the user which and why. Set light and dark themes from its colors, including secondaryColor and tertiaryColor, so text on them stays readable. " +
  "Import only from the ministry’s own channels and preview each import. When titles name no passage, look in the video descriptions and the ministry’s own sermon page. Keep confident matches of individual teachings, and leave out full service livestreams, worship sets and announcements: a few dozen strong items beat hundreds of weak ones. If a ministry posts only full services, add them for review and ask the user. " +
  "Check the result with getCustomBrandingPreview(), look at the logo on both looks, and check the preview in light and dark for text that is hard to read, then make its showcase page with createBrandingShowcase(), with a whole chapter as its passage and a note the user has agreed to, featuring the ministry’s current sermon series as a published playlist in the sample’s library (createPlaylist with its brandingId, then publishPlaylist) when there is one. Show the user the links and anything you had to guess before they send it. " +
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
   - its name as it writes it, and its logo. Seed Bible shows the logo in a square, so a wide wordmark shrinks to a sliver, and a white wordmark disappears on a light theme. The site's own square icon (its favicon, apple-touch-icon or a "browser icon" upload, often 180–512px) usually works better than its header logo.
   - its brand colors and fonts. Read them from the live page's computed styles (the most used background, text and button colors) rather than guessing from screenshots.
   - its language, and the Bible translation it preaches from (sermon notes, sermon descriptions and statements of faith often say). Many sites never say; if you can't find it, say so rather than guessing which one they use.
   - its About details: a one-paragraph description, its website, links (giving, socials, plan a visit), contact details and service times
   - the email domain its staff use (e.g. "gracefellowship.org"). Only people with an address at this domain can claim the sample. If you can't find it, ask the user rather than guessing.
   - its media channels: YouTube playlists and live streams, podcast and sermon pages

   Many church sites sit behind a bot check (such as Cloudflare's "Just a moment...") that blocks simple fetches, and some hide their email address from them. If a fetch returns a challenge page, or comes back without colors, fonts or an email, open the site in a browser and read it there.

2. Check for an existing sample: listCustomBrandings({ kind: "sample" }). If one exists for this ministry, ask the user whether to update it instead of making another.

3. Create the sample with createCustomBranding(), with kind "sample", preparedFor set to the ministry's name, and domain set to its email domain. Then:
   - setCustomBrandingLogo() with its logo. If the result says app icons couldn't be made from it, set it once more; if that fails too, tell the user.
   - getThemeOptions(), then updateCustomBrandingTheme() and addCustomBrandingTheme() so it has a light theme and a dark theme in its colors and fonts. Set secondaryColor and tertiaryColor yourself rather than leaving them to be made from primaryColor: Seed Bible puts primary-colored text on them (tab chips, chapter buttons), and the shades it makes from a strong color are often too close to it to read. A pale tint of the brand color works on a light theme, a dark tint on a dark one. On the dark theme, primaryFontColor is the text on buttons: if white on the brand color is hard to read, lighten primaryColor and use a dark primaryFontColor, such as the brand's own dark color. Aim for a contrast ratio of at least 4.5:1 for text.
   - updateCustomBranding() with its default translation. Use listTranslations() to find it. If Seed Bible doesn't carry it, or the ministry never says which it uses, choose the closest translation in the ministry's language and remember to tell the user which one and why.
   - updateCustomBrandingAbout() with its website and About details
   - listAvailableExtensions() and setCustomBrandingExtensions() if any fit the ministry, such as an audio reader

4. Fill the content library. createContentLibrary(), then import from the ministry's own channels only: importYouTubePlaylist() for sermon series (preview first), addContentFromLinks() for sermon pages. Keep confident matches of individual teachings tied to clear passages. Leave out full service livestreams, worship sets, announcements and items with generic titles ("Sunday Service 10:30 AM"). A few dozen strong items beat hundreds of weak ones. Publish the items you keep with publishContent(), and delete the rest.
   - Video titles often name no passage ("Rescue Week 3", "February 9, 2020: Message"), so a playlist preview finds none. Before giving up on a video, look where the ministry writes the passage: the video's description, and the ministry's own sermon page, which often lists the series, passage and speaker for each message (open every "Load more"). Use a passage only when one of these states it; don't work it out from a series' order or a title's theme.
   - Many ministries record the same message more than once (a 9 AM and a 10:45 AM service). Keep one recording of each message.
   - Some ministries post only full service recordings, and their own sermon page links to those recordings as their sermons. Don't publish them on your own, and don't drop them silently either: add the ones with confident passages for review (without publish), and ask the user whether to publish them, saying they are full services.
   - Use only the categories items go into; remove any left empty with updateContentLibrary().

5. Check the result with getCustomBrandingPreview():
   - fix anything its checks report as missing
   - resolve each contrast warning. Its nearestContrastFixedColor is the closest shade of nearestContrastFixedKey that reaches 4.5:1, measured only for contrast; decide which color to change and to what with the ministry's look in mind, keeping its main brand color where you can
   - look at the light and dark logos against their themes and confirm each reads clearly
   - give any unmatched items passages with updateContent(), or delete them
   - if you can open pages in a browser, open the preview link in light and dark mode, at desktop and phone size, and go through the Today page, a chapter, a selected verse, Books (with a book's chapters open), Search, the About card (tap the logo) and the sidebar with its tabs. Look for text that is hard to read on its background, measuring its contrast where you can rather than judging by eye. Fix what the theme causes, and check again. Some colors are fixed in Seed Bible itself, not set by the theme: tell the user about those separately instead of working around them.

6. Make its showcase page with createBrandingShowcase(), the page the user sends the ministry. Set its passage to one of the strongest chapters, as the whole chapter ("Psalm 23") rather than some of its verses ("Psalm 23:1-3"), unless the user asks for specific verses. Ask the user for a short note to the ministry and the name (and, if they want, the email address) to sign it with, and pass their user ID from getSeedBibleAccount as contactUserId so their profile picture appears beside the note. If they want, add their title (contactTitle) and an image of their signature (contactSignature: dark ink on a transparent background), which appear with their name under the note. To open the page as a letter, also pass a greeting they've agreed to, such as "Dear Grace Fellowship team,", and put a blank line between the note's paragraphs; a letter shows the signature, name and title without the profile picture. Offer to draft the note, but don't add one they haven't agreed to. To feature the ministry's current sermon series, make it a playlist in the sample's library: createPlaylist() with the sample's brandingId, the series' title, description and cover art, and a step for each sermon (its passage with a one-line note of the main point, then its video), in preaching order. Check it with getPlaylist(), publish it with publishPlaylist(), and pass its shareLink as playlist. If the user already has a published playlist of the series, use its link instead.

7. Report to the user:
   - the showcase page's link, which is what they send the ministry
   - the sample's link and its claim link (the claim link opens it with "Make it yours" ready)
   - the strongest chapters, with their links
   - anything you had to guess: the translation, colors you picked yourself, a logo that didn't read clearly on one theme, the email domain
   - anything you left unpublished or out, and why (full service recordings, videos with no stated passage)
   - any problems the visual check found that come from Seed Bible itself rather than the theme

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
