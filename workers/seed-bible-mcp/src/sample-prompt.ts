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
  "Check the result with getCustomBrandingPreview(), look at the logo on both looks, and check the preview in light and dark for text that is hard to read, then choose a whole chapter for its showcase page that has strong items and that one of the ministry’s sermon series, ideally the current one, teaches from. Feature one or two of the chapter’s items (updateContent with featured: true) so they show in the page’s previews. Make the series a short published playlist in the sample’s library (createPlaylist with its brandingId, then publishPlaylist): about two hours of video in all and at most six videos, so fewer when they’re long. Suggest whether to make the current series a reading plan too, one sermon a day (worth it from about seven sermons with stated passages), and wait for the user’s answer; only if they say yes, make it in the library and publish it (createReadingPlan with its brandingId, then publishReadingPlan). Make the page with createBrandingShowcase(), with that chapter, that playlist, the reading plan if there is one, and a note the user has agreed to. Show the user the links and anything you had to guess before they send it. " +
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

6. Choose the chapter its showcase page opens at, together with the sermon series its playlist will come from. The page introduces the playlist as the ministry's series, so it has to be one of their own, not a mix of unrelated videos.
   - Look for a chapter that has at least one or two strong published items about it, and that a series with enough good videos for a short playlist teaches from. Start with the ministry's current series, then its other recent ones. Compare the top chapters from getCustomBrandingPreview() with the passages in listContent(): a chapter with fewer items but a good series beats the one with the most items. If no chapter has both, use the strongest chapter and leave the playlist out, and tell the user.
   - Use the whole chapter ("Psalm 23") rather than some of its verses ("Psalm 23:1-3"), unless the user asks for specific verses.
   - Feature one or two of that chapter's published items with updateContent(), setting featured to true. They then show at the top of the reader in the showcase page's previews. Pick items that are clearly about the chapter and have a clear title and an image, and never add a passage to an item just to feature it. Leave the chapter's other items unfeatured, so they still show in Discover, and if more than two are already featured there, set featured to false on the extras.

7. Make the playlist: createPlaylist() with the sample's brandingId, the series' title, description and cover art, and a step for each sermon (its passage with a one-line note of the main point, then its video), in preaching order. Include a sermon on the chapter you chose.
   - Keep it short enough to finish: about two hours of video in all, and never more than six videos. That's up to six videos of 20 minutes or less, three or four of 30 to 40 minutes, or two of an hour.
   - These tools don't report how long a video is, so look up each one's length on its own page before adding it. If you can't find the lengths, use at most three videos and tell the user.
   - If the series is longer than that, use a run of consecutive sermons that includes the chosen chapter, and say in the description which part of the series it is. If the ministry posts shorter cuts of the same sermons, prefer those.
   - Check it with getPlaylist(), then publish it with publishPlaylist().
   - If the user already has a published playlist of the series, use that instead, and tell them if it's longer than this.

8. Suggest whether to make a reading plan of the ministry's current series, then wait for the user's answer. Don't create one, even as a draft, until they say yes.
   - Recommend one if the series has at least a week's worth of sermons: seven or more individual messages, each with a stated passage and its own video or page. This holds even if the playlist came from another series. If it's shorter, recommend against it and say how many sermons it has; never pad it with other sermons or split one over several days to reach a week.
   - Tell the user the series' name, how many of its sermons qualify, how many days the plan would take, and your recommendation with the reason, then ask whether to make it. Ask for the showcase page's note and contact details (step 9) in the same message, so they only have to answer once.
   - If they say no, go on to step 9 without a plan. If they say yes, or ask for something different, make it as they asked, by default like this:
     - createReadingPlan() with the sample's brandingId, the series' title, description and cover art, and one session for each sermon in preaching order, so readers take one a day: the sermon's passage first, then its video or page, and a short question to reflect on as the session's note, in your own words.
     - The playlist's length limits don't apply here, since readers spread the plan over days: include every sermon of the series that qualifies.
     - Check it with getReadingPlan(), then publish it with publishReadingPlan().
     - If listReadingPlans() shows the sample already has a plan of the series, update that one instead of making another.

9. Make its showcase page with createBrandingShowcase(), the page the user sends the ministry. Pass the chapter as passage, the playlist's shareLink as playlist, and the reading plan's shareLink, if you made one, as readingPlan. Ask the user for a short note to the ministry and the name (and, if they want, the email address) to sign it with, and pass their user ID from getSeedBibleAccount as contactUserId so their profile picture appears beside the note. If they want, add their title (contactTitle) and an image of their signature (contactSignature: dark ink on a transparent background), which appear with their name under the note. To open the page as a letter, pass a noteHeading too ("Dear Groundwork team,"), and leave it out of the note; their signature then shows instead of their picture. Offer to draft the note, but don't add one they haven't agreed to. If you can open pages in a browser, open the showcase page and check that the featured items show in its previews.

10. Report to the user:
   - the showcase page's link, which is what they send the ministry
   - the sample's link and its claim link (the claim link opens it with "Make it yours" ready)
   - the strongest chapters, with their links
   - the chapter you chose and why, the items you featured on it, and the playlist's number of videos and total length
   - the reading plan's link and how many days it takes, or that the user chose not to have one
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
