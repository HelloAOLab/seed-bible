# Free Use Bible MCP Server

An [MCP](https://modelcontextprotocol.io) server that exposes the [Free Use Bible API](https://bible.helloao.org) (1,500+ translations, defaulting to Seed Bible's choice for each language) through six tools, and lets people signed in with Seed Bible manage their Custom Brandings and their content libraries (see [below](#custom-brandings-signed-in)):

- `getBibleReference`: turns a reference such as `John 3:16`, `Gen 1:1-3` or `Romans 1-16` into a passage result ID. References are read by the app's parser, so short and localized book names, verse lists (`1 Cor 15:3-8, 20`, `John 3:16-18, 4:1`), lists of chapters (`Genesis 1, 3`) and ranges across chapters (`Romans 8:38-9:2`) work as they do in the app. A book on its own (`Romans`) is its first chapter, with a note giving the range for the whole book (`Romans 1-16`). A translation written after the reference (`John 3:16 KJV`) still works for older callers, but the `translation` parameter is the way to choose one; an unknown translation gets an error suggesting ids (`eng_kjv`) rather than the text of another translation. A result can carry a `note`, such as other references the query mentioned or listed verses past the end of a chapter.
- `fetchChapter`: returns the passage text for a result ID from `getBibleReference`.
- `fetchVerse`: returns the text of a passage (verses, a verse list or whole chapters) for a reference such as `John 3:16`, `Gen 1:1-3`, `Romans 8:38-9:2` or `Psalm 23`. A passage across several chapters numbers each verse with its chapter (`9:1.`).
- `getSeedBibleLink`: returns links that open [Seed Bible](https://seedbible.org) at a passage with its verses highlighted, in the [integration reference](../../docs/integration-reference.md)'s form (`https://seedbible.org/?book=JHN&chapter=3&verse=16`). It takes every setting that page documents: `language` (the app's `lang`), `theme`, `fontSize`, `uiSize`, `keepScreenAwake`, `settingsView`, `sessionId` (an id, or a session's share link), `embed` (which also returns an `<iframe>` snippet), and `extensions` to install, with `extensionSet` for ones published outside Seed Bible. References separated by `;` or new lines give one link each, and so does each chapter of a verse list (`John 3:16, 4:1`). Seed Bible shows one chapter at a time, so a passage across chapters links to its first chapter, with a `note` saying where it ends.
- `getVerseOfTheDay`: returns the verse of the day for a date (`YYYY-MM-DD`, defaulting to today in UTC), with its text, categories, and a Seed Bible link. On Christian holidays (such as Christmas and Resurrection Sunday), the verse is one of the holiday's verses, and the result names the holiday. It follows the same [convention](https://bible.helloao.org/docs/reference/datasets/#picking-a-verse-of-the-day) as the SDKs, so it picks the same verse on the same day, and takes an optional `category` and `seed`.
- `listTranslations`: lists the available translations, optionally filtered by language (for example, `spa` or `Spanish`) and by name.

`getBibleReference`, `fetchVerse`, `getSeedBibleLink`, and `getVerseOfTheDay` take an optional `translation` parameter that accepts any translation ID from `listTranslations` (for example, `spa_onbv` or `eng_kjv`), or the short names `AAB`, `BSB`, `WEB`, `WLC` (Hebrew) and `SBL` (Greek). `getSeedBibleLink` also takes the licensed translations Seed Bible offers, `NASB95`, `NASB2020` and `AMP`, whose text isn't in the API. A translation written after the reference (`Ps 23 WEB`) is still read, but isn't the documented way to choose one.

Without a translation, the text tools (`getBibleReference`, `fetchVerse`, and `getVerseOfTheDay`) use Seed Bible's default for the reader's `language`: the app's code (`es`, or a regional one such as `pt-BR`) or the API's (`spa`). They pick it with the same code the app uses (`managers/defaultTranslation.ts`), so the MCP and the app show the same translation: the AAB in English (also the default with no `language`), `spa_onbv` in Spanish, `ARBNAV` in Arabic, and so on. A language Seed Bible has no default translation for gets the app's fallback (Mongolian gets the Russian Synodal Bible), with a `note` saying so and suggesting `listTranslations` for one in that language. When the translation doesn't have the book (Genesis in the Japanese New Testament, `jpn_loc`), the error says so and suggests finding another translation in that language with `listTranslations`; for the verse of the day, the result has `text: null` and that message as its `note`, without links. `getSeedBibleLink` leaves the translation out of the link unless one is chosen, so the app opens the reader's own translation or its default for their language; `language` sets the menus' language, unless Seed Bible's menus aren't in that language, in which case the link names its translation.

## Custom Brandings (signed in)

A second endpoint, `/account/mcp`, signs people in with their [Seed Bible](https://seedbible.org) account and adds tools for managing their [Custom Brandings](https://bible.helloao.org/docs/seed-bible/use-cases.html#give-your-ministry-or-church-its-own-bible) (a ministry's own Seed Bible, with its name, logo, colors, fonts, and default translation). It has every Bible tool above as well, plus the tools below. When signing in is turned on, the instructions `/mcp` gives agents name this endpoint's full address and what it adds, so an agent can tell someone who asks for a branding or content task to connect it instead.

The extra tools are:

- `getSeedBibleAccount`: shows which account the connection is signed in as.
- `listCustomBrandings` (with `kind` to list only samples or only the rest): lists the brandings the person made and the ones shared with them (through a studio), with their share links.
- `getCustomBranding`: shows one branding's name, logo, icons, default translation, themes (with the colors, fonts, and highlight colors each sets and which are the Light, Dark, and fallback defaults), and extension settings.
- `createCustomBranding`: makes a new branding, in its own studio as the app does. With `kind: "sample"`, `preparedFor` and `domain` it's a sample prepared for a ministry: the content import worker makes the studio's service account an admin, and the result has a `claimLink` (the branding's link with `&claim=1`). Someone who signs in with an address at `domain` can claim it, becoming its Manager while its maker is taken off the team. Samples need `CONTENT_IMPORT_URL`, and service accounts set up on that worker.
- `deleteCustomBranding`: deletes a sample nobody has claimed. It refuses without `confirm: true`. The server answers each request with plain JSON (`enableJsonResponse`), so it can't ask the client to confirm through elicitation in the middle of a call.
- `updateCustomBranding`: changes its name and default translation.
- `setCustomBrandingLogo`: uploads a logo (PNG, JPEG, WebP, GIF, or SVG, up to 5 MB) from a public URL or base64, or removes it. Without `themeId` it's the branding's default logo; with one it's that theme's own logo, shown instead of the default while the theme is on (for example a white logo for a dark theme). Setting the default logo also has the host server at `SEED_BIBLE_ORIGIN` draw the branding's app icons from it and saves them with it, as the editor does, so its domain can be installed as an app.
- `setCustomBrandingIcon`: replaces a navigation icon (`books`, `search`, `today`, `share`, `chat`, `discover`) with an SVG, or restores the app's own.
- `updateCustomBrandingAbout`: sets the website the sidebar logo links to and the About card (description, up to six links, email, phone, address, office hours, service times), with the app editor's limits. Only the parts passed change; `null` clears one.
- `listAvailableExtensions`: lists the extensions built into Seed Bible; with `brandingId`, also the extensions from that branding's extension links and how the branding offers each one (`available`, `auto` or `hidden`).
- `setCustomBrandingExtensions`: sets extensions by id, adds or removes extension links (hosted extension sets, fetched with the same private-address checks as logo downloads), and sets the default for every extension without its own setting. The built-in list is copied into `src/built-in-extensions.ts`; a unit test fails when it drifts from `packages/`.
- `getCustomBrandingPreview`: a read-only readiness check for any branding. It reports what's set and what's missing (logo, light and dark themes, default translation, About card, website, published and unpublished content), text in any theme that's hard to read (below), the theme and logo readers get in each mode, coverage by book, items tied to no passage, and the three chapters with the most published items, each with a link that opens it with the branding. It renders no screenshots.
- `createBrandingShowcase`, `updateBrandingShowcase`: make and change a sample's showcase page, the page the user sends the ministry it was made for: a personal note, who to contact (with their Seed Bible user ID, the page shows their profile picture beside the note, or their initials; given only the ID, the note is signed with their profile's name; optionally their title, and an image of their signature, which is uploaded to the user's own files rather than the sample's, and needs dark ink on a transparent background, since the page draws it light on dark backgrounds; taking it off the page leaves the image in the user's files). Changing the contact to a different user ID drops the previous person's name, email, title and signature unless new ones are passed, the passage its reader frames open at (within one chapter, in the branding's default translation), and optionally a published playlist to feature as the ministry's current series (its share link, from the [playlist tools](#playlists) or the app's Share button; drafts and missing playlists are refused, since the ministry opens it signed out), and a published reading plan the same way, with the playlist or on its own. The import worker stores it, one per sample; the tools answer with its link, `https://seedbible.org/showcase/…`, which opens in the visitor's language. `updateBrandingShowcase` with only `brandingId` answers the link again.
- `getThemeOptions`: lists the color keys, fonts, presets, highlight colors, and the Light and Dark base themes' values.
- `addCustomBrandingTheme`, `updateCustomBrandingTheme`, `deleteCustomBrandingTheme`: add, configure, and delete a branding's themes. Setting `primaryColor` moves `primaryFontColor`, `secondaryColor` and `tertiaryColor` along with it unless they were set by hand, as in the app's editor, picking ones that stay readable: button text that reads on the primary color, and shades of it (lighter on a light base, darker on a dark one) that the theme's text and the selected tab's label read on. A shade only moves past the usual one as far as it has to, and the secondary stops a step short of the lightest shade so the tertiary stays distinct. Changing the text colors, the background or the base theme moves the followed colors too, and removing `primaryColor` takes them away with it.

#### Contrast warnings

`getCustomBranding`, the theme tools and `getCustomBrandingPreview` measure each pair of a theme's colors that holds text (the app's `CUSTOMIZATION_CONTRAST_PAIRS`, such as button text on the primary color, the selected tab's primary-colored label on the secondary color and text on secondary buttons, plus each verse highlight's text and words of Jesus) and warn about any under WCAG AA's 4.5:1. Each warning names the pair, both color keys and their colors, the ratio, and a `nearestContrastFixedKey` with its `nearestContrastFixedColor`: the shade of that key's hue nearest its current color that reaches 4.5:1. It's a measurement, not a design choice, so the warning's `detail` states it as a fact rather than an instruction. The shade is measured on a secondary or tertiary surface before a text color, since text colors are read on every surface, and on the primary color only when no shade of the surface would do (a mid-tone such as `#60a5fa` can't be read on any tint of itself). Colors written as names, `rgb()` or `hsl()` are measured like hex ones; a pair with a color that takes part of its look from elsewhere (`transparent`, `inherit`, a see-through alpha) can't be, and the preview's `contrast` check names those. Pairs whose colors are both the base theme's own aren't flagged, here or in the app's editor: they're how Seed Bible itself looks, and the stock Light and Dark themes fall short in a few places (white on the Light theme's orange, words of Jesus in Dark highlights). In the preview, any warning fails the `contrast` check.

- `getCustomBrandingDomain`, `setCustomBrandingDomain`, `checkCustomBrandingDomain`: a shared branding's own domain (such as `bible.church.org`), for its Managers. The first shows whether it has one, whether it's live, when CasualOS last checked it, and the TXT and CNAME records to add at the DNS provider (each also given the way most providers want it typed, without the domain on the end). The second adds, replaces (`replace: true`) or removes it; the third asks CasualOS to look for the records now. They run the app's own setup rules (`managers/customDomainSetup.ts`), so a domain set up here behaves exactly like one set up in the editor's Domain screen, and once one is verified the branding's link becomes `https://<domain>/`. Adding a domain needs `CUSTOM_DOMAIN_TARGET`. The whole setup, for operators and Managers, is in [docs/custom-domains.md](../../docs/custom-domains.md).

### Playlists

A playlist is a series readers go through step by step, such as a sermon series. The playlist tools make and change them the way the app's playlist editor does:

- `createPlaylist`: makes one with its title, description, cover image (downloaded from a public link and copied into the user's own files, as the editor uploads one) and, optionally, its first steps. Without `brandingId` it's saved in the user's own account, where every playlist is public as soon as it's saved. With `brandingId` it's saved in that branding's content library as a draft only its team can open, and its link opens in the branding's look.
- `updatePlaylist`: changes a playlist in one call: its title, description and cover, and a list of `changes` to its steps, applied in order and saved once. Each change is one of:
  - `add`: new steps, at the end or `before`/`after` a step. A step is a passage (`John 3:1-21`, within or across chapters) with an optional plain-text note and note title beside it, a link (a YouTube or Vimeo video, or a video file, plays inside the step; the page's title and image are saved with it, from Seed Bible's link preview), or a note on its own. Notes are stored as the editor's HTML, a paragraph for each blank-line-separated block.
  - `update`: one step in place, keeping whatever isn't passed: a passage step's passage, note, note title or translation; a link step's URL (fetching the new page's preview), title or transcript setting; a note step's title or text. `null` removes an optional field. A note or text sent in an update replaces any formatting the old one had (lists, headings, bold) with plain paragraphs; `getPlaylist` shows a formatted note's list items as `- ` lines and its headings and paragraphs as separate blocks, so its structure is visible. A field the step's kind doesn't have is refused, and so is a compare step's passage, which is changed in the editor. A step can't change kind; delete it and add the new one in its place.
  - `move`: one step to just `before` or `after` another.
  - `delete`: steps by number.

  Every step number in a batch means the step that had that number before the call, as `getPlaylist` listed them, so changes don't renumber each other: "delete 2, then update 5" updates the step that was fifth. Several adds or moves placed after the same step keep their order. One call can add at most 50 steps, and a playlist can have at most 200; both are checked before anything is fetched. If any change can't be made (a step that isn't there, one an earlier change deleted, a field that doesn't fit), the whole call fails and nothing is saved. With `ifUnchangedSince` (the `updatedAt` a playlist tool last answered with), the call is refused, changing nothing, when the playlist has been saved since, in the app or by another call, so changes made against an old read don't land on the wrong steps. The playlist is also read again just before the save, after link previews and the cover are fetched, and the call is refused if a save landed in the meantime. This narrows the gap to the moment between that read and the write but can't close it: the records server has no write-only-if-unchanged.

- `publishPlaylist`: publishes a library's draft, so anyone with its link can open it (and a showcase can feature it), or with `unpublish` takes it back to a draft. It needs a title and at least one step. A playlist in the user's own account is always public.
- `getPlaylist`, `listPlaylists`: show one with its steps, or list the user's own (or, with `brandingId`, a library's drafts and published playlists), each with the link the app's Share button gives.

Steps the editor makes that these tools don't (question and compare steps) are kept and listed, but not added; their notes and titles can be changed with an `update`. A library's playlists are saved with the app's `saveCollection`, so Discover's chapters follow them if they're ever given passages in the editor. The playlist record's schema is `managers/playlistSchema.ts`, shared with the app.

This is what lets an agent turn a ministry's sermon series into a playlist in a sample's library, publish it, and pass its share link to `createBrandingShowcase` in the same run.

### Building a sample Bible

The `build-sample-bible` prompt (arguments: `ministry`, and optionally `website` and `channels`) walks an agent through building a sample for a ministry from its public website and media: research, check for an existing sample, create it and set its look, fill the library with confident matches only, check it with `getCustomBrandingPreview`, choose a chapter that has strong items and a sermon series to go with it, feature one or two of the chapter's items so they show in the showcase page's previews, make the series a short playlist (about two hours of video, at most six videos), suggest whether to make the current series a reading plan too (recommended from seven sermons, one a day for a week) and wait for the user's answer before making it, make the showcase page with the chapter, playlist and any reading plan, and report the links and anything it guessed. A short version is in the server's instructions, so agents that don't use prompts get it too. Both are in `src/sample-prompt.ts`. A unit test fails if the prompt names a tool the server doesn't have.

Pages that open a sample nobody has claimed are sent with `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer` by the web server (`standalone/entry-ssr.tsx`), so they stay out of search results and don't leak their link to the sites they link to.

### Content libraries

A branding's content library holds links (sermons, videos, articles, podcasts) tied to Bible passages; Seed Bible shows published items to readers beside those passages. These tools manage it:

- `getContentLibrary`: shows the library's name, default author, categories, item counts by status, how many of the Bible's 1,189 chapters its published items cover, and any background import.
- `createContentLibrary`: creates a library for a branding that has none (in the branding's studio, so only its owner or a studio admin can), and links it to the branding.
- `updateContentLibrary`: changes the name, default author, and automatic publishing of imports, and adds, renames, hides, or removes categories (removing one takes it off every item).
- `listContent`, `getContentItem`: list items, filtered by status (`draft`, `needs_review`, `published`, `pending`, `failed`), category, passage (`John 3` finds items on any part of it), or text; and show one in full.
- `addContent`: adds one link with its passages (`John 3:16-21`, `Acts 1:13-2:4`, `Psalm 23`). Title, description, image, and author come from Seed Bible's link preview of the page unless given; without passages, the ones its title and description name are used. It's a draft unless `publish` is set.
- `updateContent`: changes an item's link, text, image, author, passages (replace, add, or remove), categories, or status.
- `publishContent`, `unpublishContent`, `deleteContent`: publish items (by id, or everything waiting for review), take them down, or delete them. `publishContent` with `rebuildAll` rewrites every chapter record from the items.
- `addContentFromLinks`: adds many links, skipping ones already in the library. Up to 25 are added right away (for review, or published with `publish`). With the import service configured, more (up to 10,000) are imported in the background, where Seed Bible reads each page to suggest passages; `getContentImportStatus` and `cancelContentImport` follow and stop it.
- `importYouTubePlaylist`: reads a playlist and matches each video to the passages its title names (`Romans 8`, `Gospel of Mark - Chapter 3`, or `Chapter 3` in a playlist whose title names one book), then the ones its description names. `preview` shows the matches without adding anything, marking videos matched only from their description; `passages` sets them for particular videos. With `publish`, videos matched only from their description are still left for review. Up to 200 new videos are added at a time, or more through the import service.

Libraries use the app's format ([`docs/custom-content-database.md`](../../docs/custom-content-database.md)). Reading, publishing and the chapter rebuild run the app's own code from `packages/seed-bible/seed-bible/managers/customContent/`, and passages are read and written by the app's parser, so the tools accept and name passages exactly as the app's editor does. With `CONTENT_IMPORT_URL` set, publishing goes through the content import worker, the library's single writer, as in the app; background imports and YouTube playlists need it too.

### Branding notes

A branding with a content library can also have notes: notes on passages written as the branding, which everyone using it sees in Seed Bible's Discover panel, in a section of their own beside the passage. They're public as soon as they're added, and readers can't reply to them.

- `listBrandingNotes`: lists every note, in Bible order, or only those on a passage's chapters (`John 3`, `Genesis 1-3`).
- `addBrandingNote`: adds a note on one chapter or verses within it (`Romans 8`, `John 3:16-21`), as plain text (a blank line starts a new paragraph), optionally naming the translation it was written about.
- `updateBrandingNote`, `deleteBrandingNotes`: change a note's text or passage, or delete notes.

Notes are stored in the library's record in the app's note format (`managers/annotationSchema.ts`), under the same public chapter markers as a person's notes, so the app reads them the same way, plus a private `seedBibleContentAnnotation` marker the branding's team lists them all by.

Brandings are read from and saved to Seed Bible's records server (`https://auth.seedbible.org`, CasualOS) by the app's own rules: `managers/customizationModel.ts` (the schema, defaults, colors, fonts and icons) and `managers/ThemeManager.tsx` (the Light and Dark base themes). Changes show up in the app and on the branding's link right away. Each edit reads the branding fresh and changes only the fields it's about, so fields a newer app writes are kept.

### How sign-in works

MCP clients sign in with OAuth 2.1: an unauthenticated request to `/account/mcp` gets a `401` pointing at `/.well-known/oauth-protected-resource/account/mcp`, and the client registers itself (`/oauth/register`), sends the person to `/oauth/authorize`, and trades the code at `/oauth/token`. PKCE (S256) is required.

On the authorize page the person enters their email, Seed Bible emails them a code (the same sign-in as the app), and they enter it. The server then holds a Seed Bible session for them, encrypted (AES-GCM) inside the tokens it gives the client. Nothing is stored on the server: registered clients, a sign-in in progress, authorization codes (5 minutes), access tokens (1 hour), and refresh tokens are all sealed with `AUTH_SECRET`. Refreshing near the end of the Seed Bible session swaps it for a new one. Signing out of Seed Bible ends access for every token made from that session, and changing `AUTH_SECRET` signs everyone out.

Seed Bible's records server checks that a sign-in code is entered from the same IP address that asked for it. Both steps run on this server, so that holds whenever the server's outgoing IP address stays the same between them.

The server speaks the Streamable HTTP transport at `/mcp` and runs statelessly on Cloudflare Workers. Its public address is `https://mcp.seedbible.io/mcp`. The production deployment also keeps the name it had in `HelloAOLab/bible-api`, `free-use-bible-mcp`, so links to its old address, `https://free-use-bible-mcp.ao-lab.workers.dev/mcp`, still work when it's deployed to the same Cloudflare account.

## Layout

| File                        | Purpose                                                         |
| --------------------------- | --------------------------------------------------------------- |
| `src/worker.ts`             | Cloudflare Workers entrypoint                                   |
| `src/handler.ts`            | `handleRequest(Request): Response`: routing, CORS, transport    |
| `src/mcp.ts`                | `createBibleMcpServer()`: registers the MCP tools               |
| `src/bible.ts`              | Reference parsing and Free Use Bible API helpers                |
| `src/seed-bible-link.ts`    | Seed Bible links in the integration reference's form            |
| `src/verse-of-the-day.ts`   | The verse of the day, picked by the app's `verseOfTheDay.ts`    |
| `src/oauth.ts`              | OAuth for `/account/mcp`: metadata, registration, sign-in pages |
| `src/sealed.ts`             | Encrypted, expiring tokens that carry the OAuth state           |
| `src/seed-bible-records.ts` | Client for Seed Bible's accounts and records server (CasualOS)  |
| `src/branding.ts`           | Custom Branding records and the edits the tools make            |
| `src/branding-service.ts`   | Finds, reads and saves a signed-in user's brandings             |
| `src/branding-tools.ts`     | The Custom Branding MCP tools                                   |
| `src/domain-tools.ts`       | The Custom Branding domain MCP tools                            |
| `src/images.ts`             | Loads and checks logos and icons before upload                  |
| `src/content-library.ts`    | What the tools add to the app's content library schemas         |
| `src/content-service.ts`    | Opens, reads and saves a branding's content library             |
| `src/content-tools.ts`      | The content library MCP tools                                   |
| `src/preview.ts`            | `getCustomBrandingPreview`: how ready a branding is to show     |
| `src/contrast.ts`           | Contrast warnings for a theme's text colors                     |
| `src/sample-prompt.ts`      | The `build-sample-bible` prompt and its short instructions      |
| `src/showcase-tools.ts`     | `createBrandingShowcase`, `updateBrandingShowcase`              |
| `src/playlist-tools.ts`     | The playlist MCP tools                                          |
| `src/note-tools.ts`         | The branding notes MCP tools                                    |
| `src/website.ts`            | The setup page served to browsers                               |

Tests are in `test/unit/seed-bible-mcp/`, with in-memory stand-ins for the records server and the import worker in `harness.ts`. Like the content import worker, it has no `package.json` of its own: it bundles the MCP SDK, `zod` and the app's code from the repo's `node_modules` and `packages/`.

## Environments

| Environment  | Deployed from | Worker                     | Served at                                     | Signs in as / imports through                              |
| ------------ | ------------- | -------------------------- | --------------------------------------------- | ---------------------------------------------------------- |
| `alpha`      | `develop`     | `free-use-bible-mcp-alpha` | `free-use-bible-mcp-alpha.ao-lab.workers.dev` | `alpha.seedbible.org`, and the alpha content import worker |
| `production` | `main`        | `free-use-bible-mcp`       | `mcp.seedbible.io`                            | `seedbible.org`, and the production content import worker  |

`mcp.seedbible.io` is a custom domain attached to the production worker in the Cloudflare dashboard, not in `wrangler.toml`, so deploys don't touch it and don't need permission over the `seedbible.io` zone. If the worker is ever recreated or moved to another Cloudflare account, attach the domain again there (the worker's Settings → Domains & Routes), or `mcp.seedbible.io` stops answering.

The `deploy-seed-bible-mcp-worker` job in `.github/workflows/cd.yml` deploys it after the app's own checks pass, with the same Cloudflare secrets as the content import worker. It passes `CONTENT_IMPORT_URL` from the `CONTENT_IMPORT_URL` / `CONTENT_IMPORT_ALPHA_URL` variables the app's build uses, so the server and the app share one import worker. It passes `CUSTOM_DOMAIN_TARGET` from the repository variable of the same name, when set. Every `wrangler` command takes `--env alpha` or `--env production`.

## One-time setup

Give each deployment its own `AUTH_SECRET` (any long random string). Without it, `/account/mcp` answers `503` and the Bible tools still work. Changing it signs everyone out.

```bash
cd workers/seed-bible-mcp
openssl rand -base64 32 | wrangler secret put AUTH_SECRET --env alpha
openssl rand -base64 32 | wrangler secret put AUTH_SECRET --env production
```

## Running locally

From the repo root:

```bash
pnpm mcp:dev                # http://localhost:8787/mcp, and /account/mcp
pnpm mcp:dev --no-account   # /account/mcp off for this run
pnpm mcp:dev --new-secret   # replace AUTH_SECRET first, signing out every local client
```

The first run writes an `AUTH_SECRET` to `.dev.vars`, which turns on `/account/mcp`; later runs keep it. Other arguments go to `wrangler dev` (for example, `--port 8788`).

Add `CONTENT_IMPORT_URL=...` to `.dev.vars` to use an import worker. The local server reads the live Free Use Bible API and signs in to real Seed Bible accounts, so the account tools change real brandings and content libraries.

## Configuration

| Variable                      | Default                         | Description                                                                                                                                                                                         |
| ----------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BIBLE_API_BASE`              | `https://bible.helloao.org/api` | Upstream Free Use Bible API                                                                                                                                                                         |
| `AUTH_SECRET`                 | (none)                          | Secret. Seals sign-in tokens; required for `/account/mcp`                                                                                                                                           |
| `SEED_BIBLE_RECORDS_ENDPOINT` | `https://auth.seedbible.org`    | Seed Bible's accounts and records server                                                                                                                                                            |
| `SEED_BIBLE_ORIGIN`           | `https://seedbible.org`         | The `Origin` sent to the records server, which only answers origins it allows. Set per environment in `wrangler.toml`                                                                               |
| `CONTENT_IMPORT_URL`          | (none)                          | The content import worker (`workers/content-import`), for publishing, background imports and YouTube playlists                                                                                      |
| `CUSTOM_DOMAIN_TARGET`        | (none)                          | Where branding domains point their CNAME record, the same as the app server's `CUSTOM_DOMAIN_TARGET` (e.g. `domains.seedbible.org`). Without it, domains can be looked at and checked but not added |

## Setup page

Opening `/`, `/mcp`, or `/account/mcp` in a browser shows a page that explains what the server is and how to connect it to Claude, Claude Code, Codex, ChatGPT, VS Code, Cursor, and other apps (`src/website.ts`). Its setup steps use the URL the page was opened from, so they're right wherever the server is deployed. When `AUTH_SECRET` is set, it also shows the `/account/mcp` address, the Custom Branding tools, and the content library tools.

Only browser page loads get the page: a `GET` that accepts `text/html` and not `text/event-stream`. MCP clients never ask for HTML, so they're unaffected, and other requests to `GET /` (and every request to `GET /health`) still get the JSON status response.
