# Custom Content Database for Customizations — Design

Status: **Phases 1–5 built, plus RSS feeds (§5.7.2)** · Common Crawl's index server still to try from the deployed worker (§5.7) · Owner: TBD · Last updated: 2026-12-08

## 1. Summary

**Short answer:** a Customization owner pastes links to their content (videos, articles, podcasts). Seed Bible fetches each link's title, description and thumbnail, asks the AI which **categories** it belongs to and which **Bible verses** it covers, and lets the owner review the suggestions. Each Customization's content lives in **its own CasualOS record**, separate from the owner's personal record. Imports run on **Cloudflare Workers** as a queue, so a batch of thousands of links keeps going after the owner closes the editor. Once approved, the content is written into **one entry per Bible chapter** (for example, "everything about John 3"). A Discover provider then answers "what's in this chapter?" with a single record read, no searching required.

Before: the only way to put your own content into Discover was to write an extension with a hand-built JSON file, like `default-content-extension` does with `discoveredContent.json`.

After: a ministry that sets up a Customization can paste 200 YouTube links into the Customization editor, review what the AI tagged, press Publish, and everyone who opens their customization link sees that content in Discover on the right chapters, filterable by the ministry's own categories.

Owners with a website full of content don't even need the links: they enter the site's address, and Seed Bible finds its pages in the Common Crawl web archive and imports the ones they pick (§5.7).

## 2. Goals and non-goals

**Goals**

- Owners build a content library from links, without writing code or JSON.
- Owners can import a whole website by its address, using the pages Common Crawl has archived.
- Categories and relevant verses are suggested automatically, and the owner can correct them.
- Content is stored per chapter so the reader fetches exactly one small record when a chapter opens.
- Anyone viewing the Customization (signed in or not) sees the content in Discover.
- Reuse what already exists: Customization records, `DiscoverManager`, chat providers (such as Apologist) for AI, the reference parsers.

**Non-goals (v1)**

- Several people editing the same library, beyond what sharing the Customization through a studio gives (see §4.1).
- Hosting the content itself. We store links and metadata; the video or article stays where it is.
- Full-text search across the library (the chapter index is for lookup by chapter, not search).
- Translating category names into other languages (they're shown as the owner typed them).

## 3. How it fits into today's code

| Existing piece                                                                                                | What we use it for                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CustomizationsManager` + `SeedBibleCustomization` record                                                     | The library belongs to a Customization. The Customization record gets a small pointer to its library; the active Customization decides which library Discover reads.                            |
| `OsManager` (`recordData`, `getData`, `listAllDataByMarker`, `eraseData`)                                     | Reading and editing the library from the app. Each Customization's content lives in **its own record**, owned by the Customization's owner (§4.1), not in their personal record.                |
| The `publicRead:` marker convention (`CUSTOMIZATION_MARKER`)                                                  | Chapter records must be readable by any viewer of the customization link, so they use a `publicRead:` marker just like the Customization record does.                                           |
| Chat providers (`ChatsManager`), e.g. the Apologist extension                                                 | Category and passage suggestions, through a new optional `classifyContent()` on a chat provider (§5.4). The agent and its key are set up for the Custom Branding under Extensions, as for chat. |
| `extractExplicitRefs` (`packages/transcription/explicit.tsx`), `parseVerseReference*`, `verseReferenceBounds` | Turning "John 3:16-18" text into `{book: "JHN", chapter: 3, verse: 16, endVerse: 18}`, and rejecting impossible references (e.g. "John 30") the AI might produce.                               |
| `DiscoverManager.registerDiscoverProvider` / `registerContentType`                                            | Showing the content. Each category becomes a Discover content type, so category filter chips come for free.                                                                                     |
| `resolveLinkMedia` + `PlaylistLinkContent`                                                                    | Deciding whether a link is an embeddable video (YouTube/Vimeo), a video file, or a plain link, and opening it in a modal — the same thing `default-content-extension` does today.               |
| `getLinkPreview` + `managers/linkPreview.ts`                                                                  | Fetching each link's title, description and image: the records server's link preview API that playlists and reading plans already use (see §5.2). The worker calls the same API.                |
| `getUserInfo` (as used in `LoginManager`) and `FATAL_SESSION_ERROR_CODES` (`SessionGuard.ts`)                 | How the worker checks who is calling, and which errors mean the session is dead (§5.8).                                                                                                         |
| Cloudflare Workers, Queues, D1 and Durable Objects (new, `workers/content-import/`)                           | Running every import (pasted links, CSV, whole sites) as a queue, tracking jobs, and publishing (§5.8).                                                                                         |

## 4. Data model

### 4.1 Where things are stored

Each Customization's content gets **its own CasualOS record**, created when the owner presses "Create content library" and owned by them. Its name is generated, e.g. `seedbible-content-{uuid}`. The Customization record itself stays where it is today, in the owner's personal record (`recordName` = their user id).

**Studio-owned Customizations.** A new Customization starts in a CasualOS studio of its own, with its creator as the studio's admin: the Customization record, its files and its proxies live in the record named after the studio, and every studio member can edit them. Its library is created in the studio too (`createStudioRecord`), which only studio admins ("Managers") may do; studio members ("Editors") can then edit it. Customizations made before this were kept in their creator's own record, and move into a studio when shared from the editor's People screen. A library such an older Customization already had stays owned by the person who created it, since CasualOS can't hand a record over to a studio, so only they can change it.

Why a separate record rather than the owner's personal one:

- **No clutter.** A large library is thousands of entries. In the personal record they'd sit alongside the owner's private highlights, notes and other Customizations, mixing a public library with personal data.
- **Clean deletion.** Deleting a library means deleting one record, instead of hunting down every entry by address prefix.
- **Room to grow.** Permissions can be granted on this record alone. That makes team editing (open question 4) a matter of sharing one record, without giving anyone access to the owner's personal data. The import worker's access can also be limited to it.
- **Sharing between Customizations.** Two Customizations can point at the same library just by naming the same record (open question 3).

Inside the content record these data entries are distinguished by address:

| Record           | Address                                  | Marker                                                                                                                                                                              | Who reads it                                                           |
| ---------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Library manifest | `manifest`                               | `publicRead:seedBibleContentLibrary`                                                                                                                                                | Every viewer, once, when the Customization activates                   |
| Item (the truth) | `item.{itemId}`                          | `seedBibleContentItem` (private)                                                                                                                                                    | The owner and the import worker                                        |
| Chapter record   | `ch.{BOOK}.{chapter}`                    | `publicRead:seedBibleContentChapter`                                                                                                                                                | Every viewer, once per chapter they open                               |
| Chapter index    | `chapters`                               | `publicRead:seedBibleContentLibrary`                                                                                                                                                | Every viewer, once, with the manifest                                  |
| Import status    | `importStatus`                           | `seedBibleContentImport` (private)                                                                                                                                                  | The owner; written by the import worker                                |
| Import access    | `importAccess`                           | `seedBibleContentImport` (private)                                                                                                                                                  | No one; the import worker writes it to check access                    |
| Playlist         | `playlist_{uuid}`                        | `publicRead:playlists` when published, `seedBibleContentPlaylistDraft` (private) while a draft                                                                                      | Anyone with its link; a draft only the owner                           |
| Reading plan     | `plan_{uuid}` and `plan_{uuid}_metadata` | `publicRead:readingPlan` / `publicRead:readingPlanMetadata` when published, `seedBibleContentReadingPlanDraft` / `seedBibleContentReadingPlanDraftMetadata` (private) while a draft | Anyone with its link; a draft only the owner                           |
| Note             | `annotation_{uuid}`                      | `publicRead:annotations/{BOOK}/{chapter}` (and `publicRead:annotations/{translation}/{BOOK}/{chapter}` when it names one), plus `seedBibleContentAnnotation` (private)              | Every viewer, once per chapter they open; the whole set only the owner |

**Playlists and reading plans.** A library can also hold playlists and reading plans, made in the same editors people use for their own. They're stored exactly as a person's are in their own record (same schema, same addresses, same public markers once published), just in the library's record instead, so their pages, share links and the server-rendered previews work unchanged: a link names the library's record in place of a user id (`/en/playlist/seedbible-content-{uuid}.playlist_{uuid}/…`). What differs is drafts. A person's playlists are public as soon as they're saved, and their draft reading plans keep the public markers; a library's stay under private markers until the owner publishes them, so nothing half-made is readable by link. Publishing and unpublishing rewrite the entry under the other marker; a playlist also carries `draft: true` while it's one, so the editor knows which it is when reopened. Each can also name the passages it goes with (`passages`, at most 50, set from its row in the library list). Once it's published, it shows in Discover beside those passages, under its own "Playlists & reading plans" section.

**Notes.** A library can also hold notes on passages, written as the Custom Branding: from its "Add content" page, from the "Save to" choice when someone on its team writes a note in Discover, or with the MCP server's note tools. They're stored exactly as a person's notes are stored in their own record (`managers/annotationSchema.ts`), so the app lists a chapter's notes from the library the same way it lists a friend's, by the chapter's public marker. Discover shows the viewed branding's notes in their own section, as written by the branding, with no way to reply. The private `seedBibleContentAnnotation` marker lets the team list every note at once.

**How they reach Discover.** They go into the same chapter records as links, so Discover needs no extra reads. `publishChapters` lists the library's published playlists and reading plan metadata (`collectionChapters.ts`) and adds one chapter entry for each passage, alongside the links. That entry carries `collection: { kind, locator }`, and its `url` is the item's page path, so an app that doesn't know `collection` still opens it as a link. Every save, publish, unpublish or delete of one rebuilds the chapters it covered before and after (`saveCollection` in `publish.ts`); if that rebuild fails the save still stands, and "Rebuild index" repairs it. Drafts never get entries, since a reader couldn't open them.

**Why the chapter index is separate from the manifest.** The editor writes the manifest (categories, default author); publishing writes the chapter counts. Once publishing moved to the import worker (§5.8), keeping both in one entry would let the editor and the worker each read, change and rewrite it, silently undoing each other's changes. So each entry has exactly one writer.

**Why two copies of each item (item record + chapter entries)?** Items are what the owner edits; chapter records are what readers read. Keeping the full item separate means:

- The reader never downloads things it doesn't need (owner notes, AI confidence, review state, the raw fetched metadata).
- The chapter records can always be **rebuilt from the items** if something goes wrong. Items are the source of truth; chapter records are a derived index, like a book's index pages.

### 4.2 The Customization pointer

`SeedBibleCustomization` gets one optional field:

```ts
/** The record holding the content library shown in Discover while this customization is active. */
contentRecordName?: string;
```

It's optional so every existing Customization record keeps parsing. The record name alone is enough to find the library: a viewer who opened the `?customization={recordName}.{id}` link loads the Customization as today, then reads `manifest` from `contentRecordName`.

### 4.3 Library manifest

```ts
interface ContentLibraryManifest {
  schemaVersion: 1;
  name: string;
  /** The Customization this library was created for (its `recordName.id` locator). */
  customizationLocator: string;
  /** Author given to new items, since link previews don't include one. */
  defaultAuthor?: string;
  /** The owner's categories. AI suggestions are limited to these. */
  categories: ContentCategory[];
  updatedAt: number;
}

/** The `chapters` entry, written only by publishing. */
interface ContentChapterIndex {
  schemaVersion: 1;
  /**
   * Every chapter that has at least one published item, as "BOOK.chapter"
   * keys with a count, e.g. { "JHN.3": 4, "GEN.1": 12 }. Lets Discover skip
   * the network entirely for chapters with no content, and lets the editor
   * show coverage ("content on 214 of 1,189 chapters").
   */
  chapters: Record<string, number>;
  updatedAt: number;
}

interface ContentCategory {
  id: string; // stable slug, survives renames
  name: string; // "Archaeology", "Sermons", "Kids"
  description?: string; // helps the AI pick it correctly
  hiddenByDefault?: boolean; // maps straight onto DiscoverContentTypeDefinition
  priority?: number;
}
```

Size check: 1,189 chapter keys × ~12 bytes ≈ 15 KB in the worst case. Fine to load once.

### 4.4 Item (source of truth, private)

```ts
interface ContentItem {
  id: string;
  url: string;
  status: "pending" | "needs_review" | "published" | "failed";
  /** What the metadata fetch found. Kept so re-classification doesn't refetch. */
  fetched?: {
    preview: LinkPreview | null; // from os.getLinkPreview (managers/linkPreview.ts)
    mediaKind: "embed" | "video" | "link"; // from resolveLinkMedia
    fetchedAt: number;
  };
  /**
   * What the owner sees and can edit. Starts from `fetched.preview`; `author`
   * starts from the manifest's `defaultAuthor`.
   */
  title: string;
  description: string;
  image?: string;
  author?: string;
  /** First is the primary category — it decides which Discover section the item lands in. */
  categoryIds: string[];
  references: ContentReference[];
  /** Facts about the content itself. */
  metadata?: {
    /** A UI language code ("es"); an ISO 639-3 code ("spa") also works. */
    language?: string;
    /** A Bible translation id ("BSB"), used by the "translation" filter. */
    translation?: string;
    /**
     * How long the video at `url` runs, in seconds. Only a YouTube playlist
     * import sets it, and changing the item's link drops it.
     */
    durationSeconds?: number;
  };
  /** Who sees it in Discover; absent means "default". See below. */
  filter?: "default" | "translation" | "always";
  /** Why the item failed, for the editor to show. */
  error?: string;
  createdAt: number;
  updatedAt: number;
}

interface ContentReference {
  book: string; // USFM id, "JHN"
  chapter: number;
  endChapter?: number;
  verse?: number; // absent = whole chapter
  endVerse?: number;
  source: "explicit" | "ai" | "owner";
  /** AI confidence 0–1; owner-added references are 1. */
  confidence: number;
}
```

`source` matters for review: references the owner typed are never overwritten by a later "re-classify", and the editor can show AI-suggested ones differently.

**Language, translation and filter.** An item can say what language it's in and which Bible translation it's for. The filter picks which one of them, if either, decides who sees it:

- `default` (or absent): shown only to readers whose app language _or_ Bible translation is in the item's language. A Spanish sermon shows to someone reading a Spanish Bible, and to someone with the app in Spanish reading an English Bible, but not to someone reading in English with an English app. An item with no language is shown to everyone.
- `translation`: shown only to readers of the item's translation, whatever their language. A sermon set to the BSB shows to everyone reading the BSB, a Spanish speaker included, and to no one reading the WEB, though both are English. Ids are compared ignoring letter case. Saving this filter without a translation is refused (`translation_required`).
- `always`: shown to everyone reading its passages.

The language is still saved alongside a translation, as a fact about the item, but the `translation` filter doesn't look at it; the two filters would contradict each other otherwise. Picking a translation in the editor fills in the language from it when none is set. Setting the filter back to `default` clears the translation, so a stale one doesn't linger.

Codes are compared by language, not spelling: `es`, `es-MX` and `spa` are the same, as are `he` and `iw`. The language, the translation (when the filter is `translation`) and the filter are copied into each chapter entry (below), so Discover filters without reading the private item. Changing any of them on a published item rebuilds its chapters like any other edit.

The editor warns when an item's translation isn't in Seed Bible's catalog (removed, renamed, or never offered, like the NIV), since no reader could ever see it.

### 4.5 Chapter index record (public, what Discover reads)

```ts
interface ContentChapterRecord {
  schemaVersion: 1;
  book: string;
  chapter: number;
  updatedAt: number;
  entries: ContentChapterEntry[];
}

interface ContentChapterEntry {
  itemId: string;
  url: string;
  mediaKind: "embed" | "video" | "link";
  /** Copied from the item; `false` opens a video in a pop-up instead of the reader. */
  playInline?: false;
  /** Copied from the item, playlist or reading plan (§6.3). */
  featured?: true;
  title: string;
  description: string; // trimmed to ~300 characters
  image?: string;
  author?: string;
  categoryIds: string[];
  /** Copied from the item, so Discover can filter by language. */
  language?: string;
  /** Copied from the item when its filter is "translation". */
  translation?: string;
  /** Copied from the item's metadata; shown on the video's Discover thumbnail. */
  durationSeconds?: number;
  /**
   * Present only when not "default". Read as any string, not just the known
   * filters: a copy of the app that meets a filter it doesn't know hides
   * that one entry. Rejecting the record would hide the whole chapter.
   */
  filter?: string;
  /**
   * The verses of *this* chapter the item covers. Empty = the whole chapter.
   * Matches DiscoverContentResult.verses, so selecting a verse in the reader
   * narrows Discover to the items about it.
   */
  verses: number[];
  /** Display label for the full reference, e.g. "Matthew 26:20–30". */
  reference: {
    book: string;
    chapter: number;
    endChapter?: number;
    verse?: number;
    endVerse?: number;
  };
}
```

**Splitting references across chapters.** A reference that spans chapters (e.g. Acts 1:13–2:4) produces an entry in **each** chapter it touches, with `verses` clipped to that chapter. A whole-chapter reference (`ACT 2`) produces `verses: []`. An item with five references in five chapters appears in five chapter records.

**Size.** One entry is roughly 600 bytes. A heavily covered chapter (say 150 items on John 3) is ~90 KB. CasualOS refuses a data entry bigger than the owner's plan allows (`maxItemSizeInBytes`, 500 KB unless the deployment sets otherwise), so a chapter that would pass 200 KB is split into pages: `ch.JHN.3`, `ch.JHN.3.p2`, … The chapter index lists the page count only for chapters that have more than one (`"pages": {"JHN.3": 2}`), so for almost every chapter it looks exactly as before. Discover reads all of a chapter's pages at once and shows each item once, even if a publish running at the same moment moved it from one page to another. When a chapter shrinks, publishing erases the pages it no longer needs; "Rebuild index" finds stray pages by listing the record, so it repairs them even if the index is lost.

## 5. The ingest pipeline

Here is what happens after the owner pastes links:

```
 paste links ──► 1. normalize & dedupe ──► 2. fetch metadata ──► 3. find references
                                                                     │
       publish ◄── 5. owner review ◄── 4. AI classify (categories + more verses)
          │
          ▼
 6. write item records ──► 7. rebuild affected chapter records ──► 8. update manifest
```

Steps 2–4 run on the **import worker**, one queue message per link (§5.8). The browser only submits the links (step 1 runs in both places: the browser for instant feedback, the worker as the authority) and shows progress. Each item is written to the content record as soon as it's classified (`pending` → `needs_review` or `failed`). The import keeps running if the owner closes the editor, so a 5,000-link import works the same way as a 5-link one.

Steps 6–8 (publishing) also run on the worker, through one writer per library, so publishing a large batch doesn't depend on the owner's tab staying open either.

### 5.1 Normalize and dedupe

- Accept one URL per line, or a CSV with columns `url, title, categories, references` for owners who already have a spreadsheet. Any column the CSV fills in is treated as owner-provided and skips the matching automatic step.
- Normalize before comparing (lowercase host, strip `www.`, drop tracking params like `utm_*`, map `youtu.be/ID` and `youtube.com/watch?v=ID` to the same key). A link already in the library is skipped with a note, not duplicated.
- Reject non-`http(s)` URLs.

### 5.2 Fetch metadata

Use the records server's existing link preview API: the `getLinkPreview` procedure that `os.getLinkPreview(url, locale)` wraps in `OsManager`. Playlists and reading plans already use it for their link items. The worker calls the same procedure through the CasualOS SDK with the owner's session key, and trims the result with the same `toLinkPreview`, which drops unsafe image URLs. The CasualOS server does the page fetching, so for single links the worker needs no page fetcher of its own.

It returns `{ title, description, imageUrl, imageAlt, siteName }` from the page's Open Graph tags (the `og:` tags sites publish for link previews). Two gaps to plan around:

- **No author field.** For a YouTube video, `siteName` is "YouTube", not the channel. So the item's `author` starts empty, and the library manifest gets an optional `defaultAuthor` (most libraries are one ministry's own content, e.g. "Expedition Bible") that new items inherit. The owner can override it per item.
- **Descriptions are short.** Open Graph descriptions are usually a summary, capped at 1,000 characters by `toLinkPreview`. A YouTube video's full description, which often lists the passages covered, isn't available. Step 3 therefore finds fewer explicit references than it would with the full text, and the AI does more of the work. For pasted links, if that turns out to matter in practice, the fix belongs in the CasualOS link preview API (e.g. an optional longer description). Pages imported from a whole site (§5.7) don't have this gap: their full text comes from the Common Crawl archive.

The queue limits how many links are processed at once (§5.8), so a large import doesn't flood the preview API.

If the fetch fails, the item isn't lost: it goes to `needs_review` with an empty title and the owner fills it in by hand.

### 5.3 Find references the page states explicitly

Before asking any AI, the app's own reference scanner (`scanVerseReferencesInText`, the one chat and footnotes use) reads the title and description. If a YouTube description says "Today we study Romans 8:28–39", that's a certain reference, saved with `source: "explicit"` and `confidence: 1`. This is cheap and exact, it gives the AI a strong hint, and it runs for every library, with or without AI.

_As built:_ steps 1 and 2 run in the editor (see §5.4 for why). Core uses its own scanner rather than moving `extractExplicitRefs` out of the `transcription` package, because core can't import workspace packages.

### 5.4 AI classification, through chat providers

**Not offered yet.** Everything below is built, but the editor hides it: no agent picker, no "Suggest with AI" buttons, no suggested categories. One switch turns it all back on, `contentFeatures.aiSuggestions` in `components/CustomizationEditPane/contentFeatures.ts`. Passages an item names itself are still found on every import, since that never asks an AI.

**Short answer:** the owner picks a chat agent for the library, for example Apologist, set up with its key and agent under the Custom Branding's Extensions as it is today. Any chat provider can offer suggestions by implementing a new optional function, `classifyContent()`. The editor calls it for each imported item and checks the answer before saving anything.

**The provider API** (`ChatProvider` in `ChatsManager.tsx`):

```ts
classifyContent?: (
  request: ContentClassificationRequest
) => Promise<ContentClassificationResult>;

interface ContentClassificationRequest {
  content: { url: string; title: string; description: string; author?: string };
  categories: { id: string; name: string; description?: string }[];
  knownPassages: string[]; // step 1's passages, e.g. "Romans 8:28-39"
  instructions: string; // a ready-made system/"developer" message
  input: string; // the fields above as the user message
}

interface ContentClassificationResult {
  categoryIds: string[];
  passages: { reference: string; confidence: number }[];
  suggestedCategories?: string[];
}
```

A provider backed by a chat model only has to send `instructions` and `input` as its two messages and return `parseContentClassification(reply)`. That parser tolerates code fences and prose around the JSON. The prompt and all the checks live in core (`managers/customContent/classify.ts`), so every provider gets the same behavior and none is trusted as given.

**Apologist** implements it with one non-streaming request to its chat completions API, using the same model setting and the same request path as chat. With a saved key, that path is the CasualOS sensitive proxy, so the owner's key never reaches the browser.

**The AI is only asked when the owner asks.** By default an imported item only gets step 1: the passages its own text names, found automatically while the editor is open. The chosen agent is asked only when the owner presses a button:

- **Per item:** "Suggest with AI" on any item that isn't published. This also re-asks about an item, replacing its earlier suggestions.
- **In bulk:** "Suggest with {{agent}} for N items" covers every item waiting for review that the AI hasn't been asked about. It runs two at a time and shows "Asking {{agent}}: 12 of 40 · 1 failed". **Stop** lets the items already being asked about finish (they're saved and counted) and starts no more.

This keeps AI use (and the cost on the Custom Branding's key) under the owner's control, and means nothing changes an item behind the owner's back except finding the passages its text names.

**Where it runs, and why.** Chat providers are registered by extensions inside the app, and Apologist's key reaches its server through the owner's CasualOS proxy from the browser. So steps 1–2 run in the editor, not in the import worker:

- The worker still imports in the background (§5.8). Items arrive as `needs_review` with no `classification`.
- While the library is open, step 1 runs by itself on those items and records `classification` without a `providerId`.
- An AI run the owner starts needs the page open until it finishes; the editor says so while it runs.

**Which items are touched:**

- Step 1 (automatic): imported items (`needs_review`) with no `classification` yet. Drafts and published items are left alone.
- AI (on request): the items the owner picks, or in bulk every `needs_review` item whose `classification` has no `providerId`.
- A failure (the provider threw) is recorded on the item and never retried by itself.
- Without a chosen agent, or if its extension isn't installed for the Custom Branding, the AI buttons don't appear and the editor says the agent isn't available.

**Rules applied to every answer** (`applyClassification`):

- **Categories are limited to the owner's list.** Any id not in the list is dropped, at most 3 are kept, and categories the owner already gave (a CSV, an edit) are kept as they are.
- **New category ideas** (`suggestedCategories`) are kept on the item. The editor gathers them across items as "Suggested category: Holy Week (6 items) [Add] [Dismiss]" and never adds one by itself. This keeps the taxonomy the owner's, not the AI's.
- **Every passage is re-read and bounds-checked** by the app's own parser. Anything that doesn't parse or doesn't exist is dropped, and the model never writes book ids directly.
- **Confidence:** passages under 0.5 are dropped. Those at 0.5–0.75 are kept but shown dashed with a "?" for the owner to check. A passage given without a confidence counts as 0.8.
- **Explicit passages from step 1 always win** over an AI duplicate.
- **The owner's own passages are never replaced.** Running again replaces only earlier suggestions.
- **Cap:** at most 10 suggested passages per item, most confident first, so a vague overview doesn't land on hundreds of chapters.
- **Bad answers:** an answer with no JSON is a failure, recorded on the item. Step 1's passages still apply.

### 5.5 Owner review

New items arrive as `needs_review`. The editor (§7) shows each with its title, categories and passages. Each passage chip shows where it came from:

- **Named in the content:** tinted.
- **Suggested by the AI:** outlined.
- **Suggested but unsure:** dashed with a "?".
- **Added by the owner:** grey.

Editing an item and saving it makes all its passages the owner's, since the owner has reviewed them.

An optional per-library setting, **"When you ask the AI, publish items without further review if every passage is named in the content or a confident suggestion"**, publishes an item as soon as AI suggestions the owner asked for arrive, if it has at least one passage and every AI passage is at least 0.75. It never applies to the automatic step 1, and it's only available once an agent is chosen. Publishing goes through the library writer (§5.6).

### 5.6 Publish: write items, rebuild chapters, update manifest

1. Save the item record with `status: "published"`.
2. Work out the **affected chapters** = chapters the item touched before this edit ∪ chapters it touches now. (Both matter: an edit that moves an item from John 3 to John 4 must remove it from John 3.)
3. For each affected chapter, rebuild the chapter record **from all published items** (the writer loads them from the content record with `listData`). If the rebuilt record has no entries, erase it.
4. Save the chapter counts to the `chapters` entry.

Publishing runs on the worker, in the library's **single writer** (a Durable Object per content record, §5.8). Both the owner's "Publish" button and auto-publish send item ids there, so chapter records never have two writers racing each other. Writes are batched: publishing 200 items rebuilds each affected chapter once, not 200 times. Rebuilding from items (rather than patching chapter records in place) means a half-finished publish can always be repaired by a **"Rebuild index"** action that regenerates every chapter record from the items.

**In the editor, publishing never waits.** Clicking Publish moves the item to Published straight away and saves it in the background, so the owner can publish item after item. Each item's saves go out in order (publish then unpublish ends unpublished), and items never wait on each other, since each is its own entry. Rebuilding chapters is the slow part, so the editor batches it: the chapters each change touches are collected, and one rebuild at a time handles everything collected so far, while new changes wait for the next. Each rebuild starts from the items as they are once the changes that asked for it are saved, so none is left out. The summary shows "Updating Discover…" while a rebuild runs. If an item's save fails, it goes back to how it was and the owner is told.

Deleting an item = erase its item record, then rebuild its chapters. Deleting a category = remove its id from every item (items left with no category fall back to an "Other" section), then rebuild.

### 5.7 Importing a whole website from Common Crawl

**Short answer:** instead of pasting links one by one, the owner types in a site, for example `gracecommunity.org/sermons/`. We look the site up in [Common Crawl](https://commoncrawl.org), a free public archive of web pages, to list every page it has saved from that site. The owner picks which pages to import. For those pages we pull the saved HTML from the archive and send each one through the same pipeline as a pasted link (steps 3–6).

Before: a ministry with 400 sermon pages has to collect and paste 400 links. And each item only gets the page's short link-preview summary, so verses are found mostly by the AI guessing (§5.2).

After: the owner enters one address, sees "Found 412 pages under /sermons/", unticks the ones they don't want, and imports. Each item is classified using the **full page text**, so a sermon page that says "Text: John 10:1–18" halfway down is picked up exactly, by the parser, instead of being guessed.

> **Checked against real data.** Tested with real Common Crawl data for gracechurch.org (crawl `CC-MAIN-2026-43`): the worker's own lookup code found the site's 4,448 index entries in 13 small requests, under a second, and real pages were fetched from the archive and read correctly.
>
> **Why the worker doesn't use Common Crawl's lookup server.** The first design asked `index.commoncrawl.org`, Common Crawl's lookup service. From Cloudflare it answered 521 ("web server is down": its Cloudflare front end couldn't reach the server behind it), and from the development environment every connection was dropped. So the worker reads the same index straight from the files Common Crawl publishes on its archive host, `data.commoncrawl.org`, which has worked from everywhere.
>
> What the real data confirmed or changed:
>
> - Index entries carry `url`, `mime`, `mime-detected`, `status`, `digest`, `length`, `offset` and `filename`, with numbers as strings. The worker reads both strings and numbers.
> - Keys drop `www.` and are lowercased, so `www.GraceChurch.org` and `gracechurch.org` are one site.
> - A range request to `data.commoncrawl.org` returns one gzip member holding a WARC `response` record. Page bodies are stored decoded, with no chunking or gzip. Each page took about 300 ms to fetch.
> - Account, sign-in and shop pages are skipped by default. gracechurch.org has 867 `/account/` pages, which had crowded sermons out of the 2,000-page limit.
> - Named accented letters (`&ntilde;`, `&Eacute;`, …) are decoded.
> - Sites that turn Common Crawl's crawler away still have index entries, but only for error pages (desiringgod.org's sermons all answered 403), so they list no pages.
>
> Still worth checking: Common Crawl's current guidance on request rates and user agents, and its terms of use.

#### How Common Crawl is organized (the parts we use)

- Common Crawl publishes a new **crawl** every month or two, each with an id like `CC-MAIN-2026-43`. Every crawl is listed, newest first and with its name ("October 2026"), at `https://data.commoncrawl.org/crawl-data/index.html`.
- Each crawl has a **URL index**: which pages it saved, and where each one is. Every entry is a line `<key> <timestamp> {json}`. The key is the page's address in "SURT" form: the host written backwards, `www.` dropped, all lowercase, so `https://www.gracechurch.org/Sermons/1` is `org,gracechurch)/sermons/1`. The JSON gives the page's `url`, HTTP `status`, `mime` type, `digest` (a fingerprint of the content), and where the page is stored: `filename`, `offset` and `length`.
- The index is published as **files sorted by key**, under `https://data.commoncrawl.org/cc-index/collections/{crawlId}/indexes/`: about 300 gzipped `cdx-*.gz` files, each made of blocks of about 3,000 entries, plus one small top-level file, `cluster.idx` (about 115 MB), that gives the first key of every block and where the block is. Every page of one site shares a key prefix (`org,gracechurch)/`), so a site's entries sit together in a handful of neighboring blocks. Common Crawl also runs a lookup server over these files (`index.commoncrawl.org`), but it wasn't reachable (see the note above).
- The page itself is stored inside a large **WARC file** (the web archive format) at `https://data.commoncrawl.org/{filename}`. We never download the whole file: an HTTP **range request** for bytes `offset` to `offset + length - 1` returns just that one page, as a gzip-compressed WARC record. Unzipped, it holds the HTTP response headers followed by the page's HTML.
- For very large lookups there is also a **columnar index** (the same index as Parquet files, queryable with SQL tools such as Amazon Athena or DuckDB). It isn't needed for one ministry's site; noted in case we ever import at a much larger scale.

#### Why this needs more than the link preview

The link preview API (§5.2) works one URL at a time and returns only Open Graph tags, so it can't list a site's pages or return full text. So site imports add a Common Crawl fetcher to the import worker (§5.8). It has to run there rather than in the browser for three reasons:

1. **Politeness and limits.** Common Crawl is a shared, free service. The worker bounds how much each lookup reads and how many run at once, for all our users together; a hundred owners' browsers each reading the index in parallel couldn't be bounded that way.
2. **The browser may not be allowed to read it.** We don't know whether the index and data hosts send the headers that let a web page read them (CORS). A worker doesn't need them.
3. **The work is heavy for a phone.** Unzipping WARC records and stripping HTML for hundreds of pages doesn't belong in a browser tab.

Once a page is extracted it becomes an ordinary queue message, so classifying and saving work exactly as for a pasted link.

#### The flow

```
 owner enters site ──► A. list pages (index) ──► B. owner picks pages ──► C. fetch & extract (WARC)
                                                                                  │
                                    steps 3–6 of §5 (refs, AI, review, publish) ◄─┘
```

**A. List the site's pages.** `POST /site-imports` on the worker with `{ contentRecordName, site, include?, exclude? }` starts a lookup and returns its id. The editor checks on it with `GET /site-imports/{id}`. The listing runs as queue messages: for each crawl, one that finds which index blocks can hold the site, then one per block that reads it. The pages found are stored as `candidate` rows in the job's D1 table until the owner picks.

Each step is recorded in D1 only together with the queue messages that will finish it, so a queue that refuses a send can never leave work that nothing will run (and an import holding the library's one import slot forever). If starting a lookup or a links import can't queue its first messages, the import is cancelled and the editor says the service couldn't be reached. An index search whose block lookups can't be queued stays unfinished and is retried, and if it runs out of retries, its blocks are marked failed so the listing still finishes. If the owner's pick can't be queued, the import goes back to waiting with the picked pages still offered.

- Query the **latest 3 crawls**, because each crawl only samples a site and a page missing from one is often in another. Keep only `status` 200 with `mime` `text/html`.
- Merge the results: one entry per normalized URL (same rules as §5.1), keeping the **newest capture**. Captures with identical `digest` (the same content under two URLs) are collapsed.
- Apply the owner's path filters. Include patterns like `/sermons/*`, exclude patterns like `/tag/*` or `/page/*`. Sensible defaults drop listing and archive pages (`/tag/`, `/category/`, `/page/N`, `/feed`, `?replytocom=`), which are noise for verse lookup.
- Drop any URL already in the library.
- Cap a job at 2,000 pages (a number to tune). The owner can narrow the filters if they hit it.

**B. The owner picks.** Before any page is downloaded, the editor shows the list grouped by path (`/sermons/` 412 · `/blog/` 96 · `/events/` 40), with each page's title when the index has one and the date it was captured. The owner ticks folders or individual pages, and the chosen URLs are added to the import queue. This step matters: it stops "import my whole site" from filling the library with contact pages and event announcements.

**C. Fetch and extract.** Each queue message for a chosen page makes one range request, unzips the record and pulls out:

- `title`, `description`, `image`: the same Open Graph tags the link preview reads, falling back to `<title>` and the first `<img>` in the main content. Sites usually end every title with their own name ("Good Things – Frontline Bible Church"), which the item's author and link already show, so the title loses a leading or trailing part that's the site's name (`trimSiteName` in core `customContent/titles.ts`; pasted links get the same). A part counts as the site's name only if it matches what the site calls itself (`og:site_name`, `application-name`, its structured data's publisher, or the link preview's site name), the library's default author, or the site's address: a part starting with the address's name ("Frontline Bible Church" on frontlinebible.com), or one the address abbreviates, starting and ending the same way ("Grace Community Church" on gracechurch.org). A title the owner gave in a CSV is never changed, and a title is never trimmed to nothing. Items imported before titles were trimmed get the same treatment from the editor's **"Cleanup titles"** button, which checks every item against its own link and the library's default author, saves the ones that change and rebuilds the chapters of those that are published. Being the owner's own request, it applies to CSV titles too.
- **Main text:** the article body with menus, footers and sidebars removed (a "readability"-style extractor), capped at 20,000 characters.
- **Embedded media:** a YouTube or Vimeo `<iframe>` on the page. Sermon pages often wrap a video. The item keeps the **page** as its `url` (that's what the owner imported) and stores the video as `mediaUrl`, so Discover can open the video player directly (`resolveLinkMedia`).
- **Author and date** when the page states them (`article:author`, `article:published_time`, JSON-LD). This fills the author gap from §5.2 for most sites.

The same message then runs the normal pipeline on the extracted page:

- **Step 3** (explicit references) runs over the **full text**. This is where most of the gain comes from.
- **Step 4** (AI) is asked later, in the editor, only when the owner asks (§5.4). By then the full text has been discarded, so the AI sees the title and description like a pasted link's. This means no page text is ever stored; the full text only ever feeds step 3.

Step 3 over a whole page keeps every passage the title and description name, then the passages the body names most often, up to 10 in all. Sermon pages mention many verses in passing, and an item listed on 40 chapters would be noise. The item is saved with step 1 marked done, so the editor doesn't redo it from the shorter description.

#### What gets stored

Full page text is used during classification and then **discarded**. Only the usual summary fields are saved, so the library holds links and short descriptions, the same as for pasted links. Two additions to the data model:

```ts
// ContentItem (§4.4) gains:
mediaUrl?: string; // video embedded in the page, opened instead of the page itself
playInline?: boolean; // false opens a video in a pop-up instead of the reader (no editor control yet); dropped when the link changes
// Set by website imports; pasted links leave it out.
origin?: { kind: "site"; sourceId: string; crawlId: string; capturedAt: string };

// ContentLibraryManifest (§4.3) gains:
siteSources?: {
  id: string;
  site: string; // "gracecommunity.org/sermons/"
  include: string[];
  exclude: string[];
  lastImportedAt: number;
  newestCrawlId: string; // lets "Check for new pages" look only at newer crawls
}[];
```

`siteSources` turns this into a repeatable action. **"Check for new pages"** re-runs step A against crawls newer than `newestCrawlId` and offers only URLs not already in the library.

#### Limits to tell owners about plainly

- **Not every page is there, and the archive lags.** Common Crawl samples sites and crawls every month or two, so last Sunday's sermon may not be in it yet, and some pages never are. The import screen says how many pages were found and when they were captured, and pasting links (§5.1) remains the way to add anything missing.
- **Sites that block crawlers aren't in it.** Common Crawl follows each site's `robots.txt` rules. If a site has opted out, the lookup finds nothing, and the editor says so instead of showing an empty list with no explanation.
- **Not for YouTube channels.** Video platforms build their pages with scripts and limit crawling, so the archive has little usable data for a channel. A channel import would need a different source (e.g. the YouTube Data API) and is out of scope here.
- **Pages can be stale.** A page may have changed since it was captured. Links always point at the live site, so readers see the current version; only our summary can be out of date.

#### Rights

Common Crawl provides copies of pages, but the content still belongs to each site's owner. We keep only what a link preview would: a title, a short description, an image URL and the link back to the live page. Full text is never stored or shown. Because the expected use is a ministry importing **its own** site, the import screen asks the owner to confirm they own the site or have permission to list its content, the same responsibility they take on when pasting links.

#### Common Crawl safeguards

- Only ever contacts `data.commoncrawl.org`. The owner's input only becomes a **key prefix** to search the index files for, never an address the worker fetches, so the worker can't be used to reach arbitrary or internal addresses this way.
- **Small, bounded reads.** Finding a site in a crawl's index is a binary search of `cluster.idx`: about 13 range requests of 4 KB, then one of up to 64 KB. Each block is one range request of about 250 KB.
- **Range requests are limited by the queue's concurrency** (proposal: 4 at a time for `data.commoncrawl.org`). Each response is limited to its `length` and the extracted text is capped.
- **Not built yet: caching index results.** The plan was a day's cache per crawl and site in Workers KV, so two owners importing the same site, or an owner retrying, don't query Common Crawl twice. Only the list of crawls is cached (for an hour, in memory). Add the cache if the index sees repeated lookups; it needs a KV namespace in `wrangler.toml` and CD.
- **Each crawl is read for at most 20 index blocks** (about 60,000 entries), so one huge site can't run on. Together with the 2,000-page cap, this bounds a lookup's work.
- A page listing is kept until the owner picks from it or cancels, however long that takes. It holds no session key (the key is only stored when the owner picks), so there's nothing that needs to expire. While it waits, it counts as the library's one active import.

**Reading from CloudFront.** `data.commoncrawl.org` is served by Amazon CloudFront. When the CloudFront location that answers doesn't have a file cached yet, it may answer a range request with the whole file (HTTP 200), and caches the file meanwhile; once cached, it answers ranges properly (206). From Cloudflare this happened for many saved-page files under `/crawl-data/`. The worker only ever accepts the exact slice it asked for: a whole-file answer fails as `range_not_honored` (logging what was sent, without reading the file) and is retried, by which time the file is usually cached. Every request is a single `bytes=<first>-<last>` range with whole numbers, since CloudFront answers a range it considers invalid with the whole file too.

**As built.** A lookup that meets a passing failure (a 5xx or 429 from the archive, a whole-file answer, a network error) is retried with the queue's growing delays; after 5 tries it's recorded as failed and the listing finishes without it, and the editor says some pages may be missing. Listing state is two D1 tables (migrations `0002_site_imports.sql`, `0003_index_blocks.sql`): `site_lookups`, one row per lookup (the block a lookup reads is stored on its row), and `import_items` rows in state `candidate`, one per offered page. A page's item id is a hash of its normalized address, so finding it again in another crawl or on a retry updates the same row, which keeps the newest capture. The job moves `listing` → `awaiting_pick` when its last lookup finishes, and `awaiting_pick` → `running` when the owner picks, which is also when the owner's session key is stored: listing needs no key. Picked pages then run through the same queue, slots and retries as pasted links, but are read from the archive instead of through `getLinkPreview`, so the site itself is never contacted.

### 5.7.1 Importing a YouTube playlist

**Short answer:** the owner pastes a playlist link. The worker lists the playlist's public videos with the YouTube Data API, the editor works out each video's passage from its title, and the owner sees every match before importing. A playlist with one video per chapter ("Gospel of Mark - Chapter 1 | LUMO Gospel Films", "… Chapter 2", …) lands one video on each chapter with no AI involved.

- **Listing** (`GET /playlists/:id`, `workers/content-import/src/youtube.ts`) needs the worker's `YOUTUBE_API_KEY` secret, so the key never reaches the browser. The editor reads the id out of the link the owner pasted; the worker only checks it has an id's shape and lets YouTube say whether it can list it. Private and deleted videos are left out, a video the playlist holds twice is listed once, and at most 1,000 videos are listed. Without a key the route answers `playlist_unavailable`. A lookup is kept for 10 minutes (per worker instance), so pressing "Find videos" again doesn't spend the key's quota again.
- **Matching** (`youtubePlaylist.ts`, `chapterPhrases.ts`) reads only titles. On top of ordinary references ("Romans 8"), it reads chapters written out in words: "Chapter 3", "Ch. 3", "Chapters 3 & 4", "Chapter 5:1-20", "Chapter 2 of the Book of Ruth". The book must be named right next to the phrase, with only punctuation between ("Gospel of Mark - Chapter 1"); a book further away is usually something else ("Acts of Kindness, Chapter 2"). A chapter "of" something that isn't a Bible book is that work's chapter and is skipped ("Mark: Chapter 3 of Mere Christianity"). Only full book names count ("Mark", "1 John", "Song of Solomon"), never abbreviations, since "is" or "am" in a title would otherwise read as Isaiah or Amos, and a name's words must be joined by spaces, so "Episode 1 - John" is John, not 1 John. A title with a chapter but no book next to it ("Chapter 3: Gleaning") takes the book the playlist's title names, when it names exactly one.
- **Only playlists read chapter phrases.** Step 1 (§5.3) for pasted links and website pages doesn't: in a playlist, the series makes "Chapter 3" very likely a Bible chapter, while in a single title it often isn't. So a single pasted LUMO video link gets no passage from its title.
- **Importing** sends each video through the normal link import (§5.8), carrying the title, description, thumbnail and channel the API already gave, so the worker doesn't preview the link again. Items are marked `origin: { kind: "playlist", playlistId }`. A video that was matched is saved with step 1 already done (`classification.status = "done"`), because the match may have used the playlist's title, which the editor won't have when it would otherwise redo step 1. An unmatched video goes through the usual step 1 (which also reads its description) and can be sent to the AI.

### 5.7.2 Following an RSS or Atom feed

**Short answer:** the owner pastes a feed's address (a podcast, blog or video channel). The worker remembers it, checks it about every hour, and imports entries it hasn't seen before. Each feed has its own auto-publish setting: _Wait for my review_, or _Publish when a passage is found_, which publishes an entry by itself as soon as its title, description or full text names at least one Bible passage, and leaves the rest for review.

Before: a ministry that posts a sermon every week had to paste each new link into the editor. After: they follow their podcast feed once; on Sunday afternoon the new episode lands in the library, and if its notes say "John 10:1-18", it's already in Discover on John 10.

**Adding a feed.** The editor looks the feed up first (`GET /feeds/lookup?url=`), showing its name, how many entries it holds and how many are already in the library. The owner picks the auto-publish setting, an optional category for new entries, and whether to also import what the feed holds now or only what it publishes from here on. `POST /feeds` sends the entry links not to import (`skipUrls`: the ones already in the library, or all of them); the worker records them as seen and checks the feed straight away.

**Seeing and managing feeds.** The editor's _RSS feeds_ section lists the library's feeds (`GET /feeds?contentRecordName=`) with when each was last checked, why a check failed, what the latest import added and published, and whether it's paused. Each row changes its settings in place (`POST /feeds/{id}`), checks now (`POST /feeds/{id}/check`), or stops following (`POST /feeds/{id}/remove`; items it added stay). Anyone who may change the library may manage its feeds. At most 20 feeds per library.

**Checking** (`src/feeds/`). The scheduled job (every 15 minutes) takes the feeds that are due (up to 500 per run), moves each one's next check an hour on, and sends them to be checked **ten to a queue message** (`{ kind: "feed", feedIds }`). One message per feed would make hourly checks expensive: each message costs about 3 of Cloudflare Queues' free 10,000 daily operations (§5.8), so a feed alone would use about 72 a day, and some 140 feeds would use up the day's allowance that imports need too. Ten to a message brings that to about 7 a day per feed. A message checks its feeds one after another; a feed that fails unexpectedly is logged and checked again at its next time, without holding up the others. Starting an import is the heavy part (dozens of database writes), so once one feed in a batch starts one, the rest go on in a fresh message, which keeps each run inside the worker's per-run limits. "Check now" and a newly added feed send a message of their own. The check downloads the feed with `If-None-Match` / `If-Modified-Since`, so an unchanged feed costs one small request; reads RSS 2.0, RSS 1.0 and Atom (`parse.ts`, plain pattern matching like the page extractor); and compares each entry's normalized link (its guid when it has no link) with the feed's `feed_entries` rows. New entries, at most 200 per check (the rest come at the next), become a **feed import**: an ordinary links import (`import_jobs.kind = 'feed'`) whose items carry their details from the feed, so nothing is previewed. A failing check is noted on the feed and the next one waits longer (1, 2, 4 … hours, at most a day).

**Passages and auto-publish.** Step 1 (§5.3) runs in the worker at check time over the entry's title, description and full text (`content:encoded` / Atom `content`), the way website pages are read. That's what lets a feed publish while no editor is open. An item saved published records its chapter keys on its row (`import_items.publish_keys`); when the feed import ends, the worker rebuilds those chapters once through `LibraryWriter`. If that fails, the keys are kept on the feed (`pending_publish`) and tried again with its next import or the owner's next sign-in. The library-wide AI auto-publish setting (§5.5) is separate and unchanged.

**Feed imports run beside the owner's own.** They don't take the library's one import slot (the unique index skips rows with a `feed_id`), so a feed never blocks the owner from importing; instead each feed has at most one import at a time, and a check that finds one still running waits for the next. They don't write `importStatus`; their outcome is shown on the feed.

**The credential, and why it must be kept fresh.** Checking needs to write to the library as its owner, and CasualOS only offers the owner's session key for that: record keys can write data but can't read the private items publishing rebuilds from (`getData` takes no record key). So unlike an import, a feed keeps the session key of the person who added it, encrypted, for as long as the feed exists. Two things end such a key: it expires (sessions last two weeks), and the app replaces its key about a week before that, which retires the old one. To keep feeds working, an app whose user has added feeds hands each new key to `POST /feeds/session` as soon as it has it (the editor remembers per user, in `localStorage`, which libraries they added feeds to, so no one else's key is sent), and opening the library does the same if one of their feeds is paused. That call gives the key to every feed they added, restarts any of their feed imports that paused, and checks paused feeds straight away. When CasualOS says a feed's key has ended (`FATAL_SESSION_ERROR_CODES`), the feed pauses (`paused_signin`) and its key is erased; the editor says whose sign-in is needed. In practice: a feed keeps working as long as the person who added it opens Seed Bible at least every two weeks. Removing a feed erases its key and cancels its import. A feed in a studio's library avoids all of this when the worker can use the studio's service account (below, "Studio service accounts"): it's checked as that account, with sessions the worker gets for itself, and `POST /feeds/session` leaves it alone unless it has paused, in which case the adder's key takes over.

**Entries an import didn't get to** (it expired after 7 days paused, or the queue refused it) are forgotten from `feed_entries`, so the next check offers them again, as long as the feed still lists them.

### 5.7.3 Each imported item's language

**Short answer:** every import fills in an item's language (§4.4) when it can tell. The owner can also choose one language for a whole import, which wins over anything found. An item whose language can't be found has none, so it shows to every reader until the owner sets one.

Where the language comes from, first match wins:

1. **What the owner gave.** A CSV's `language` column (also read as `lang` or `locale`) takes a code or a name: "es", "spa", "Spanish" and "Español" all give `es`. A value that isn't a language is reported back and that row falls back to the next step. A row with no usable language but a `translation` column (also read as `bible`) takes that translation's language. Next comes the language chosen for the whole import in the import form (the "Language" dropdown, which starts on "Find automatically").
2. **What the source says**, which differs by import:
   - _Website pages:_ Common Crawl's index records the languages its detector read in each page's text (`languages`, main one first, e.g. `spa,eng`). That comes before the page's own `<html lang>`, which many sites leave at a theme's `lang="en"` whatever they're written in. Then the page's `og:locale`, then a `content-language` meta tag.
   - _YouTube videos:_ the video's `defaultAudioLanguage` (the language spoken in it), then its `defaultLanguage` (its title's), then the playlist's `defaultLanguage`. The worker asks YouTube's `videos` endpoint for these, one call per 50 videos; the same call gives each video's length (its `contentDetails.duration`), which is saved as `metadata.durationSeconds` and shown on the video's Discover thumbnail. A live stream has no length and gets none. If that call fails the playlist is still listed, just without languages or lengths. The editor shows each video's language in the playlist preview.
   - _Followed feeds (§5.7.2):_ the language an entry declares (an Atom `xml:lang` on the `<entry>`, or an RSS `<dc:language>` in the item), else the feed's own (RSS `<language>` or `<dc:language>`, or `xml:lang` on the feed). The publisher wrote it for exactly these entries, so it comes before the entry page's own tags. With none, the entry's page is read as for a pasted link (below).
   - _Pasted links:_ the CasualOS link preview's `locale` (the page's `og:locale`), then a `language` or `content-language` meta tag from its list of the page's meta tags. Many pages have neither.
3. **The AI**, when the owner asks it for suggestions (§5.4). Its JSON answer has a `language` field, and its language is used only for an item that has none: it never replaces one the owner chose or an import found. (AI suggestions aren't offered in the editor yet; see `contentFeatures.ts`.)

**A CSV's `translation` column** also sets the item's filter to `translation` (§4.4), so the link shows only to readers of that Bible. It takes a translation id (`BSB`, `spa_rvg`) or a short name (`RVG`), in any letter case, matched against Seed Bible's catalog in the editor before the links go to the worker. A short name two translations share (`NVI` is Spanish, Portuguese and Italian) matches neither, and is reported back with any other name that isn't in the catalog. Those links are imported with the language filter instead. Nothing else an import reads sets a translation: pages rarely say which Bible they quote, and abbreviations in their text are too ambiguous to trust.

All of these go through `normalizeContentLanguage`/`parseLanguage` (`managers/customContent/language.ts`), so `es-ES`, `es_ES` and `spa` are all stored as `es`. A language the app has no translation for keeps its own code (`ha` for Hausa). Codes that name no language (`und`, `zxx`, `mul`) count as none. A website's chosen language is also saved on its `siteSources` entry, so "Check for new pages" uses it again.

### 5.7.4 Who sees what an import brings in

**Short answer:** every import form (links and CSVs, a website, a YouTube playlist, a followed feed) has the same "Who sees it" choice as a single item (§4.4): readers of each item's language (the default), readers of one translation, or everyone. It applies to everything that import brings in.

Before: importing a church's 300 English sermons that were written around the BSB meant opening each item afterwards to set it to "BSB only". Now: the owner picks "Readers of one translation" and the BSB once, and every sermon arrives set that way.

- **How it travels.** The choice is an `ImportAudience` (`{ filter, translation }`, `importApi.ts`). `audienceFields` turns it into an item's `filter` and translation, and drops a `translation` filter that names no translation, which would otherwise hide the items from everyone. The editor won't start an import until a chosen translation filter has its translation.
  - _Links and CSVs, playlists:_ the editor puts it on each link (`ImportItemInput.filter` and `translation`). A CSV row's own `translation` column wins over it for that row.
  - _Websites:_ sent with the lookup (`startSiteImport.audience`), kept on the job, put on each page it offers, and saved on the `siteSources` entry so "Check for new pages" uses it again.
  - _Feeds:_ a feed setting like auto-publish (`audience` on `POST /feeds` and `POST /feeds/{id}`, stored in `feeds.audience_filter` / `audience_translation`, migration `0006`). It applies to entries imported after it's set; what the feed already added keeps its own. Saving a feed's settings replaces all of them, so the editor sends the audience it keeps when changing another setting.
- **Language still fills in.** An import set to one translation still detects each item's language (§5.7.3); it's kept as a fact about the item, as for an item edited by hand.

### 5.8 The import worker (Cloudflare)

**Short answer:** imports and publishing run on Cloudflare Workers. The browser hands over a list of links along with the owner's CasualOS session key. The worker checks the key with CasualOS, puts one message per link on a **Cloudflare Queue**, and processes the links in the background, acting as the owner. The editor shows live progress, but nothing depends on it staying open.

Before (browser-only): a 2,000-link import meant keeping a tab open for an hour, and closing the laptop stopped it.

After: the owner presses Import, sees "Importing 0 of 2,000", and can close the tab. When they come back, the items are waiting in _Needs review_.

#### The pieces

```
 editor ──POST /imports──► API worker ──auth──► CasualOS getUserInfo
                              │
                              ├─► D1: import_jobs + import_items rows (progress, status, encrypted key)
                              └─► Queue "content-import": one message per link
                                        │
                                  queue consumer: claim slot ► link preview / Common Crawl ► write item
                                        │                                                              │
                                        ▼                                                              ▼
                                  D1 item row → done / failed                                content record (CasualOS)
 Publish / auto-publish ──► LibraryWriter (Durable Object, one per content record) ──► chapter entries + manifest
```

- **API worker:** a small HTTP API: `POST /imports`, `GET /imports/{id}`, `POST /imports/{id}/cancel`, `POST /imports/{id}/resume`, `POST /site-imports` (§5.7), `POST /publish`. It only accepts requests from the Seed Bible app's origins (CORS).
- **D1 database** (Cloudflare's SQL database) holds every import as rows (below). The editor polls `GET /imports/{id}` every few seconds for progress.
- **Queue `content-import`:** one message per link, carrying `{ jobId, itemId }`. It never carries the session key. The consumer takes messages in batches (proposal: 10) with a cap on how many batches run at once. That cap is the main lever for staying under the link preview API and Common Crawl limits.
- **Queue consumer:** for each message it claims a slot (below), then fetches the link's details: link preview, or Common Crawl fetch and extract (§5.7). Suggestions (steps 3–4) happen in the editor afterwards (§5.4). It then writes the item to the content record and marks the item's row `done` or `failed`.
- **`LibraryWriter` Durable Object** (one per content record): the only thing that writes chapter entries and the manifest (§5.6).

#### Why D1 for imports, and a Durable Object only for publishing

A Durable Object (a small Cloudflare program that runs one request at a time, with its own storage) is shut down after a minute or two idle, and its storage stays until our code deletes it. So everything an import must remember would have to be saved and reloaded anyway, and every object would need its own cleanup alarm. For job tracking, that is a database row with extra machinery. D1 gives us the same guarantees more simply:

- **Safe concurrent updates.** SQL updates are atomic, so many queue messages finishing at once can't lose updates.
- **Constraints for free.** A unique index enforces "one running import per library".
- **Easy to inspect and clean up.** `SELECT * FROM import_jobs WHERE status = 'running'` shows every running import, and one scheduled job cleans up all of them. Leftovers can't hide in thousands of separate objects.

A Durable Object stays where running one thing at a time is the whole point:

- **`LibraryWriter`:** rebuilding chapter entries is a multi-step job that must never run twice at once for the same library. A Durable Object guarantees that. In D1 we'd be writing our own lock, with timeouts and crash recovery. It keeps nothing between requests. A Durable Object only handles one request at a time until it awaits a `fetch`, and publishing awaits CasualOS for every chapter, so it chains requests itself to make sure two publishes never interleave. A rebuild is repeatable (it starts from the items), so one interrupted by a restart is simply run again. The editor's "Rebuild index" is the backstop. It holds no session key: each publish request brings one, from the editor or, for auto-publish, from the import's row.
  It's idle most of the time and keeps no data, so its lifetime needs no special handling. (A second one, `CommonCrawlGate`, used to space out requests to Common Crawl's lookup server; it went when the worker switched to reading the index files.)

#### The import tables

```sql
CREATE TABLE import_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  content_record_name TEXT NOT NULL,
  kind TEXT NOT NULL,            -- 'links' | 'site'
  status TEXT NOT NULL,          -- 'listing' | 'awaiting_pick' | 'running' | 'paused_signin'
                                 -- | 'cancelled' | 'done' | 'expired'
  session_key_enc BLOB,          -- encrypted; set to NULL as soon as the job stops
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,   -- created_at + 7 days
  active_at INTEGER              -- when it last started a link (spots lost messages)
);

-- At most one active import per library.
CREATE UNIQUE INDEX one_active_import ON import_jobs (content_record_name)
  WHERE status IN ('listing', 'awaiting_pick', 'running', 'paused_signin');

CREATE TABLE import_items (
  job_id TEXT NOT NULL,
  item_id TEXT NOT NULL,         -- also the item's address in the content record
  url TEXT NOT NULL,
  origin TEXT NOT NULL,          -- JSON: paste / csv / site + crawl details
  state TEXT NOT NULL,           -- 'candidate' | 'queued' | 'running' | 'done' | 'failed'
  lease_until INTEGER,           -- set while 'running'
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER,              -- after a passing failure, when it may be tried again
  error TEXT,
  PRIMARY KEY (job_id, item_id)
);
CREATE INDEX import_items_by_state ON import_items (job_id, state);
```

- **Progress isn't stored as counters; it's counted from the rows:** `SELECT state, COUNT(*) FROM import_items WHERE job_id = ? GROUP BY state`. With nothing to keep in step, the numbers can't drift from what actually happened.
- **Fair sharing** (3 links at a time per import) is one statement. An import keeps one queue message per slot, and a message doesn't name a link: it moves the import's next ready link from `queued` to `running` with a lease 10 minutes out, but only if fewer than 3 of the job's items hold an unexpired lease:

  ```sql
  UPDATE import_items SET state = 'running', lease_until = :leaseEnd, attempts = attempts + 1, retry_at = NULL
  WHERE job_id = :job AND item_id = (
      SELECT item_id FROM import_items
      WHERE job_id = :job AND state = 'queued' AND (retry_at IS NULL OR retry_at <= :now)
      ORDER BY rowid LIMIT 1)
    AND (SELECT COUNT(*) FROM import_items
         WHERE job_id = :job AND state = 'running' AND lease_until > :now) < 3;
  ```

  When the link is finished, the message sends one fresh message for the import, which takes the link after it. If no row changed because every slot is taken, the message is dropped: the links running will each carry the import on. If the only links left are waiting to be retried, it sends itself again, delayed until the soonest one is due. A consumer that crashes mid-link never releases its slot, but its lease runs out and the slot frees itself. That item is put back to `queued` by the cleanup job (below), which also sends a message to replace the one that died.

  _Why not one message per link?_ That was the first build: every link was queued up front, and a message that found the slots taken was re-sent 10 seconds later. With hundreds of links waiting, those re-sends used up Cloudflare Queues' free daily limit of 10,000 operations (each message costs about 3) within a single import. Now each link costs one message.

- **Pause and cancel** are a `status` change. The consumer reads the job's status before claiming a slot, so messages still waiting on the queue are dropped instead of being worked on. Resuming sends the import new messages.
- **Finishing.** After marking an item, the consumer checks whether any `queued` or `running` items remain. If none do, it moves the job to `done` with a conditional `UPDATE … WHERE status = 'running'`, so only one consumer wins. The winner erases the key, writes a short summary to the content record's `importStatus` entry ("1,969 imported, 31 failed"), and leaves the rows for the cleanup job.

**D1's limit to keep in mind:** one database runs its writes one at a time. Each link costs about three small writes (claim, finish, and occasionally the finish check), so even hundreds of links a minute across all owners is light work. If we ever outgrow that, jobs can be spread over several databases by content record.

#### Authentication: the owner's session key, checked with CasualOS

The editor sends `Authorization: Bearer {sessionKey}`, the key the app already holds in `OsManager`. Before doing anything, the worker:

1. Parses the user id out of the key (CasualOS session keys carry it, as `OsManager.parsedSessionKey` already relies on).
2. Calls CasualOS `getUserInfo({ userId })` using that key, the same call `LoginManager` makes. Success proves the key is live and belongs to that user. Anything else is rejected with 401.
3. Checks that the user can write to the target content record by writing a small `importAccess` entry to it with the same key. It's an entry of its own so that a start refused afterwards (another import running, nothing to import) never replaces the last import's summary in `importStatus`. If CasualOS refuses, the request is rejected with 403 before anything is queued. Every later write is also made **as the user** with their key, so CasualOS enforces permissions on each one; the worker never needs its own admin access to anyone's records.

**Handling the key carefully.** A session key is a full-account credential, so the worker treats it like a password:

- It is stored only in the job's `import_jobs` row, encrypted with a worker secret. It never goes in queue messages, logs or error reports.
- It is erased (set to `NULL`) the moment the job finishes or is cancelled. The cleanup job erases it from any job past `expires_at` (7 days), including one paused and never resumed.
- If CasualOS answers with one of `FATAL_SESSION_ERROR_CODES` (`session_expired`, `invalid_key`, `user_is_banned`), the job **pauses** (`paused_signin`); it never retries with a dead key. The editor then shows "Sign in again to continue this import", and `POST /imports/{id}/resume` supplies a fresh key. The same narrow list `SessionGuard.ts` uses applies here: a network blip or `server_error` is retried, not treated as a dead session.
- Signing out in the app revokes the session, so the worker's copy stops working too. That's the right outcome: signing out stops your imports.

#### Studio service accounts

**Short answer:** work in a studio's library runs as the studio's own CasualOS account instead of with the key of whoever started it. Before, a two-week session limit meant long imports paused and feeds stopped until their starter signed in again; now they keep going on their own.

- **Signed requests.** CasualOS gained two procedures for trusted services (casual-simulation/casualos#940): `createServiceAccount`, which makes an ordinary account with no special role, and `issueServiceAccountSession`, which gives one of that service's accounts a session lasting about an hour. CasualOS takes them on the strength of an Ed25519 signature, checked against the public key its config holds for the worker (`serviceAccounts.keys`). The worker holds the private key (`SERVICE_KEY_ID`, `SERVICE_PRIVATE_KEY`; `scripts/generateServiceKey.ts` makes one). The signature covers a fixed label, the audience (which deployment it's for), the key id, the procedure, the time, and the exact request body, each request carries a single-use id, and CasualOS refuses requests more than five minutes old.
- **One account per studio.** The worker (`src/serviceAccounts.ts`) makes the account the first time someone in the studio imports, and keeps its user id in the D1 table `service_accounts`, with its latest session (encrypted like any other key) and when that ends.
- **Giving it access.** It must be a member of the studio. The editor and the MCP send the library's `studioId` when they start an import, a website lookup or a feed. The worker lists the studio's members as the caller (which also proves the caller is in the studio), and if the account isn't there and the caller is an admin, it adds the account as a `member`, with the caller's key. Members can read and write the studio's data, which is all the worker does.
- **Using it.** The worker checks the account can write to the library (the same `importAccess` probe), then marks the job or feed with the studio (`studio_id`) instead of storing a key on it. Whenever that work needs CasualOS (a link, a feed check, finishing up, publishing), it takes the studio's stored session, or asks for a new one when less than five minutes of it are left. An import or feed can so run for days without anyone's sign-in.
- **Falling back.** When the account can't be used, the worker stores the caller's key, exactly as it did before service accounts: no key configured, CasualOS not set up for it, the caller isn't in the studio, the account isn't a member and the caller isn't an admin to add it, or the library isn't the studio's (checked first, with the studio's record list, so a library left in someone's own account never gets the account made or added for it). A service key setting that can't be read (not base64, the wrong length) counts as not configured: it's logged, and imports fall back rather than fail. Nothing fails because of it; the work just depends on the caller's session again.
- **When CasualOS can't give a session for a while** (`server_error` and the like), a link waits a minute and tries again without using up one of its tries, however long that takes. An import whose summary can't be written for want of a session is left running, and cleanup finishes it once a session can be had.
- **Shutting it off.** Taking the key out of CasualOS's config refuses new sessions and ends the ones already given. Work that then can't get a session pauses (`paused_signin`, with the worker's own code `service_account_unavailable`), and resuming it carries on with the person's own key. Removing the account from the studio's member list ends its access to that studio alone (next point).
- **When a studio takes the account out.** CasualOS then refuses the account's writes (`not_authorized`). Before, each link would have failed the same way and the import ended "done" with nothing in it; now the import or feed pauses (`paused_signin`) on the first refusal. It keeps its studio, and resuming it carries on with the person's own key unless the account is back by then. The worker marks the account removed (`service_accounts.removed_at`) when it meets a refusal, or when the studio's member list no longer has it after it once did (`joined_at`). It then doesn't add the account back when an admin next imports, since taking it out was the studio's choice. Before calling it removed from a member list, the worker reads the list again: one read before another import added the account would miss it.
- **Putting it back.** `GET /studios/:id/importer` tells anyone in the studio whether the account is `active`, `removed` or `none` (no account yet, or service accounts aren't set up). While it's `removed`, the content library and People screens show a warning (`ImporterRemovedBanner`): a Manager gets an "Add it back" button, an Editor is asked to find a Manager. The button calls `POST /studios/:id/importer`, which adds the account back with the Manager's own key (making it first if the studio never had one), clears the mark only once that has worked, and restarts the studio's imports and feeds that paused without it, so nobody has to resume them one by one.
- **When CasualOS ends a session early** (revoked, not run out), the link that meets it forgets the stored session and tries again straight away with a new one, so the work doesn't pause. If the new session was given less than a minute before it too was refused, the work pauses instead, so a CasualOS that keeps refusing can't make the worker loop.

The private key never leaves the worker's secrets, and a session leaked on its own ends within the hour. The account reaches only studios that added it, so even a leaked key exposes less than a person's key, which reaches everything they own. Personal libraries (not in a studio) still use the caller's key; new brandings start in their own studio, so this only affects older ones.

#### Reliability for large batches

- **Retries.** A link that fails for a passing reason (a timeout, a 429 or 503, a server error) goes back to `queued` with a `retry_at` that grows with each attempt (30 seconds, doubling, at most 15 minutes), and the import carries on with other links meanwhile. After 5 attempts it's marked `failed` with the last reason, so nothing disappears silently. Attempts are counted on the item row, not by the queue, because the next message may take a different link. A pause for sign-in gives back the try it was on: the session ended, the link didn't fail. A message that fails unexpectedly is retried by the queue, and after 5 tries goes to a **dead-letter queue**; the links stay on their rows, and the cleanup job restarts the import if nothing else carries it on.
- **Idempotent.** Each item's id is chosen when the job is created, so a retry overwrites the same item instead of creating a duplicate, and only `queued` items are ever claimed.
- **Never clobbers the owner.** If the owner edited an item while it was queued (its `updatedAt` in the content record is newer than the job's start), the consumer skips it.
- **Resumable.** The item rows say exactly what's left, so resuming sends new messages that work through only the `queued` items.
- **Fair.** Each job has its own slots (above), so one owner's 10,000-link import doesn't starve another owner's 20.
- **Limits.** Cap a single import (proposal: 10,000 links). The unique index allows only one active import per content record.

#### Cleanup

A scheduled worker (a Cron Trigger, proposal: every 15 minutes):

- Puts `running` items whose lease has expired back to `queued`, and sends a message for each, replacing the ones that died with their consumers. A dying consumer counts as one of the link's tries: after 5, the link is marked `failed` (`worker_stopped`) instead, since the page itself may be what stops the consumer, and the import finishes if that was its last link.
- Restarts a running import that has links waiting, none running, and hasn't started one in 20 minutes (`import_jobs.active_at`): its messages were lost, say because the queue refused sends after reaching its daily limit. 20 minutes is longer than the longest wait before a retry, so an import whose links are all waiting to be retried isn't mistaken for one.
- Expires `running` and `paused_signin` jobs past `expires_at`: sets them to `expired`, erases the key, and writes the summary to `importStatus`. A website lookup `awaiting_pick` never expires; it waits for the owner, who can pick or cancel whenever they come back.
- Gives up on a website lookup still `listing` a day after it started (it normally takes minutes, so its remaining lookups have nothing running them): those lookups are marked failed and the owner is offered the pages found so far, with the usual note that some may be missing.
- Deletes finished jobs and their item rows 30 days after they end. The lasting record is the `importStatus` entry and the items themselves, both in the content record.

#### Deployment

The worker is its own project: `workers/content-import/`, with its own `wrangler` config. It sits outside `packages/*` so the extension bundler and the extension-boundary rules don't pick it up. It has two deployments, each with its own database, queues and encryption secret: `alpha`, deployed from `develop`, and `production`, deployed from `main`, both by a job in `.github/workflows/cd.yml`. The app finds its worker through a build-time setting (`VITE_CONTENT_IMPORT_URL`): `main`'s build uses the production worker, and `develop` and every branch preview on alpha.seedbible.org use the alpha one, so testing never touches production data. Setup: `workers/content-import/README.md`.

Code both the app and the worker need, the schemas, chapter index builder, reference parsing and classification prompt, lives in core under `packages/seed-bible/seed-bible/managers/customContent/`, with no browser dependencies. The worker imports it from the `seed-bible` package. That way the browser's editing and the worker's publishing build chapter entries with the same code. (It isn't a separate `packages/content-library/`: core is published to npm and never depends on other workspace packages, so core can't import from one.)

## 6. Reading: the Discover provider

### 6.1 Where it's registered

Core (`CustomContentManager`, §8) registers it, in an `effect` on `customizations.activeCustomization`:

- Active Customization has a `contentRecordName` → load its `manifest`, register one Discover content type per category, register the provider.
- Customization changes or is left → unregister everything (the cleanup functions `registerDiscoverProvider`/`registerContentType` return).

Why core rather than an extension: the library is part of the Customization (edited in the Customization editor, stored next to it), and extensions can't depend on core-owned data that may not exist. The provider is ~60 lines; it doesn't justify a separate package. (Alternative considered: a built-in `custom-content-extension` so the owner could switch it off in the Customization's extension list. Not needed — an owner who doesn't want it just doesn't create a library.)

### 6.2 What `discover({ book, chapter })` does

```ts
discover: async ({ book, chapter }) => {
  const key = `${book}.${chapter}`;
  if (!chapterIndex.chapters[key]) return []; // no network for empty chapters
  const result = await os.getData(contentRecordName, `ch.${key}`);
  if (!result.success || !result.data) return []; // never break other providers
  const parsed = contentChapterRecordSchema.safeParse(result.data);
  if (!parsed.success) return [];
  return parsed.data.entries.map((entry) => ({
    type: "content",
    contentType: `custom-content:${contentRecordName}:${entry.categoryIds[0] ?? "other"}`,
    verses: entry.verses,
    title: entry.title,
    description: entry.description,
    reference: entry.reference,
    author: entry.author,
    image: entry.image,
    // Core opens it: a video plays in the reader, anything else in a pop-up.
    media: {
      url: entry.mediaUrl ?? entry.url,
      playInline: entry.playInline, // whether it's a video is read from the URL
    },
  }));
};
```

- **One read per chapter, at most.** And zero reads for chapters the manifest says are empty. `DiscoverManager` already caches each provider's answer per chapter for the session, so returning to a chapter is free.
- **Categories → filter chips.** Each category is registered as a content type (`title: category.name`, `hiddenByDefault`, `priority` from the category). The primary category (first in `categoryIds`) decides the section, so an item never appears twice in the same chapter. Secondary categories are shown as small tags on the card.
- **Language.** Entries in a language the reader doesn't read are left out (§4.4), unless set to always show. "The reader's languages" are the Bible translation's (`DiscoverContext.language`) and the app's. `DiscoverManager` keys its cache on both, so changing either asks the provider again.
- **Translation.** An entry set to the `translation` filter is shown only when `DiscoverContext.translationId` is its translation. The cache is already keyed by translation, so switching translations asks again.
- **Verse narrowing** works automatically through `verses`: selecting verse 16 in John 3 shows only items about John 3:16 (plus whole-chapter items).
- **Errors return `[]`** and log a warning, so a missing or corrupt chapter record never takes down cross-references or other providers.

### 6.3 Featured content

The owner can **feature** any item, playlist or reading plan in two places, each chosen on its own: at the top of the reader on its passages (`featured`), and on the Today screen (`featuredOnToday`). An item's edit form has a box for each, and every row's menu has _Feature at the top of the reader_ and _Feature on the Today screen_. `FeaturedPlace` (`"reader"` or `"today"`) names the two, and `FEATURED_FIELDS` maps each to its field. The rest of this section is about the reader, until **On Today, too** below. Featured content shows on its passages under its own heading, "From" the branding's name, with no card border. On a wide screen it sits beside the scripture, above the compact Discover panel. Where that panel can't sit beside the text (a narrow window or reader, Discover set to show below the text, or a phone), it goes at the top of the reader, above the book and chapter heading. BibleReader draws both copies on desktop and CSS shows one, since only the window's width decides which. It isn't in the Discover lists as well, so it's never on screen twice.

- **Stored** as `featured: true` on the item (§4.4), and on a library playlist or a reading plan's metadata beside its `passages`. Publishing copies it into each chapter entry, so it changes nothing about when an item is shown: it has to be published, have passages, and pass the reader's language and translation filters, as any other entry does.
- **Read through Discover.** The provider puts `featured: true` on the result. `BibleReadingState.featuredContent` holds the current chapter's featured results, and `discoveredContent` leaves them out. A shared session that hides discovered content hides these too.
- **Opens like any Discover result**: a video plays in the reader's inline player beside the text (above it on an upright phone), a playlist or reading plan opens its page, and other links open in a pop-up. While a video plays in that reader, the featured content is hidden, and it comes back when the player closes.
- **On Today, too.** A branding's Today layout can have a _Featured content_ section, which lists everything published that's featured on Today (`featuredOnToday`, whatever `featured` says). Publishing writes that list to the library's public `featured` entry (beside `recent`, which Today's recent sections read), newest first, and `ActiveContentLibrary.featured` holds it. It includes a published playlist or reading plan that has no passages yet, which is on no chapter but can still be featured on Today. Clicking an item opens its passage in the reader and plays it there (or opens it in a pop-up), and clicking a playlist or reading plan opens its page.
- The MCP server's `addContent` and `updateContent` take `featured` and `featuredOnToday` for items.

### 6.4 Freshness

The provider reads whatever's published. An owner who publishes while a viewer has the app open won't see a change on that viewer's screen until the next session, or until they leave the 50-chapter Discover cache. That's acceptable for curated content. The owner's own app re-registers the provider when the worker reports a publish finished (a new provider object clears that provider's cache in `DiscoverManager`), so the owner sees their changes as soon as they're live.

## 7. Editor UI

A new **"Content"** section in `CustomizationEditPane`, next to Branding and Extensions:

1. **Empty state:** "Add your videos, articles and podcasts to Discover" + **Create content library** (creates the content record and its manifest, then sets `contentRecordName`).
2. **Categories:** a short editable list (name + optional description). Suggest the owner starts with 3–8.
3. **Add content:** two tabs. _Paste links_ is a textarea (one link per line) or a CSV upload, with an **Import** button. _Import a website_ is a site address, optional include/exclude paths and a **Find pages** button. It leads to the page picker grouped by folder (§5.7 step B), and then lists saved sites with **Check for new pages**.
4. **Import progress:** read from the worker ("Importing 1,240 of 2,000 · 31 failed"), with Cancel, and a "Sign in again to continue" prompt if the job paused on an expired session. Closing the editor doesn't stop it.
5. **Items list:** filter tabs _Needs review · Published · Failed_. Each row: thumbnail, title, author, category chips, reference chips (low-confidence ones outlined), Edit / Re-classify / Delete. Bulk "Publish reviewed".
6. **Coverage:** "Content on 214 of 1,189 chapters", with **Show by book**: each of the 66 books as a row of chapter squares (filled where there's content, with the item count on hover), and **Only books with gaps** to hide books that are fully covered. Useful for ministries filling gaps.
7. **RSS feeds:** the library's feeds with their state and settings, and a form to follow another (§5.7.2).
8. **Maintenance:** "Rebuild index" (§5.6, runs on the worker) for recovery, "Cleanup titles" (§5.7) to take site names off titles imported earlier, and **Delete library**, which deletes the content record.

All new strings go into `en.json` only.

## 8. Code layout

| File                                                         | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `managers/CustomContentManager.tsx`                          | Signals for the library and items; create/delete the content record; item edits; talks to the import worker (start, progress, cancel, resume, publish); registers the Discover provider. Receives `os`, `login`, `customizations`, `discover`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `managers/customContent/` (in core)                          | `schema.ts` (zod schemas and record addresses), `chapterIndex.ts` (split references into chapters, affected chapters, build a chapter entry), `publish.ts` (rebuild chapters and the chapter index through a small store interface, so the browser and the worker publish with the same code), `importApi.ts` (the worker's request and response shapes), `importClient.ts` (the editor's client for the worker), `normalizeUrl.ts` (duplicate detection), `importEntries.ts` (pasted links and CSV), `passages.ts` (typed passages; browser only). Everything except `passages.ts` and `classify.ts` has no browser dependencies and is bundled by the worker. `classify.ts` (step 1, the `classifyContent` request and response, and the rules applied to every answer; browser only, like `passages.ts`).                                                                                                                                                                   |
| `managers/customContent/importClient.ts`                     | Typed client for the worker's HTTP API, sending the session key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `workers/content-import/`                                    | `src/api.ts` (routes, CORS, session check), `src/jobs.ts` (D1 queries: create, claim slot, finish, progress), `migrations/` (D1 schema), `src/libraryWriter.ts` (Durable Object), `src/consumer.ts` (queue and dead-letter consumers), `src/cleanup.ts` (Cron Trigger), `src/casualos.ts` (the CasualOS procedure client: `getUserInfo`, data calls, `getLinkPreview`), `src/sessionKeys.ts` (reading and encrypting session keys), `src/platform.ts` (the Cloudflare APIs used, as plain interfaces), `wrangler.toml`. Phase 5 added `src/siteImports.ts` (the website-import routes and index lookups), `src/siteJobs.ts` (their D1 queries), and `src/commonCrawl/` (`cdx.ts` the crawl list and searching and reading the index files, `warc.ts` range requests and WARC records, `extract.ts` reading a page). Core gained `siteImport.ts` (site addresses and path filters, shared with the editor) and `explicitReferences.ts` (step 1, now bundled by the worker too). |
| `components/CustomizationEditPane/ContentLibrarySection.tsx` | The editor UI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `CustomizationsManager.tsx`                                  | Add optional `contentRecordName` to the schema and type.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## 9. Testing plan

Following the repo's testing rules (mock only `OsManager`/CasualOS, test behavior):

- **`chapterIndex`** (pure, no mocks): a cross-chapter range lands in both chapters with correctly clipped verses; a whole-chapter reference gives `verses: []`; moving an item from John 3 to John 4 lists both as affected and removes it from John 3; an empty rebuilt chapter is erased; one item with two categories appears once.
- **`classify`**: category ids not in the library are dropped; impossible references ("John 30:1") are dropped; explicit references win over AI duplicates; malformed AI output retries once then falls back; owner-sourced references survive re-classify.
- **`linkMetadata`** (worker, mock the CasualOS client's `getLinkPreview`): URL normalization dedupes `youtu.be` / `youtube.com/watch` / tracking params; a preview that fails or returns null yields `needs_review` with an empty title, not a lost item; new items inherit the manifest's `defaultAuthor`.
- **Discover provider** (mock `os.getData`): manifest says empty → no `getData` call; missing record or failed read → `[]` and other providers still answer; results carry the right `contentType` and `verses`; switching Customization unregisters the provider and its content types.
- **Worker authentication and key handling** (CasualOS client mocked): a missing or malformed key → 401; `getUserInfo` failing → 401; a key for a user who can't write the content record → 403; the key never appears in a queue message or log line; a `session_expired` during processing pauses the job instead of retrying, and `resume` with a new key carries on from where it stopped; a `server_error` is retried, not treated as a dead session.
- **Worker queue and D1** (run in the Workers runtime with `@cloudflare/vitest-pool-workers`, which provides a real local D1): a retried message overwrites the same item, no duplicate; after 5 failures the item ends up `failed` with its reason; an item the owner edited after queueing is skipped; cancelling stops further messages; a fourth item can't claim a slot while three leases are live, and can once one expires; an import keeps one message per slot rather than one per link; retries wait longer each time without holding up other links; an import whose messages were lost is restarted by cleanup; many items finishing at once mark the job `done` exactly once and write one summary; progress counts match the item rows; starting a second import for the same library is refused.
- **Cleanup**: expired leases go back to `queued`; a paused job past `expires_at` becomes `expired` with its key erased; old rows are deleted.
- **`LibraryWriter`**: concurrent publish requests for overlapping chapters produce the same chapter entries as running them one after another.
- **Site import (worker)**, with recorded index responses and a small WARC fixture, no live network: pages across index result pages are all collected; the newest capture wins and identical `digest`s collapse; include/exclude and default noise filters apply; URLs already in the library are skipped; a WARC record parses to the right HTML, including non-UTF-8 pages; extraction finds the title, main text and an embedded YouTube iframe; a 503 from the index is retried with backoff, not reported as "no pages"; a site with zero captures returns a clear "not in the archive" result; the job cap is enforced.
- **Site import (end to end)**: extracted pages go through steps 3–6 like pasted links; full text is never written to a record; explicit references found deep in the body text are picked up.
- **Signed-out viewer** opening a customization link sees the content (public-read markers on the content record are correct).
- **Separate record**: creating a library writes nothing into the owner's personal record except `contentRecordName` on the Customization; deleting the library removes the content record.

## 10. Rollout

1. **Phase 1 — storage + reading.** The content record, schemas, chapter index builder, Discover provider, and a minimal editor where the owner enters title/URL/categories/references by hand (publishing from the browser for now). Proves the per-chapter lookup end to end, with no AI work and no worker. _Built._
2. **Phase 2 — the import worker.** API worker with session-key authentication, the D1 job tables and cleanup trigger, the queue and dead-letter consumer, `LibraryWriter` (publishing moves to the worker), CD deployment. Items filled from `getLinkPreview`; bulk paste and CSV import. _Built._ Without a configured worker (`VITE_CONTENT_IMPORT_URL` unset), bulk import is hidden and publishing stays in the browser, so development and self-hosted setups keep working. The worker type-checks without `@cloudflare/workers-types`, whose globals clash with the repo's DOM types: the Cloudflare APIs it uses are plain interfaces in `src/platform.ts`, and its tests run the real handlers against SQLite (`node:sqlite`) through those interfaces.
3. **Phase 3 — AI classification and review.** Suggestions through chat providers' optional `classifyContent()` (Apologist implements it), only when the owner asks (per item or in bulk), run by the editor while it's open; step 1 automatically for every library; confidence flags, suggested categories, auto-publish setting. _Built._ Only built-in extensions can offer `classifyContent` for now: sandboxed (third-party) extensions register chat providers through a message protocol that doesn't carry it yet.
4. **Phase 4 — polish.** Coverage view, rebuild index (built in Phase 1), chapter-record paging. _Built._
5. **Phase 5 — whole-site import.** The site-import endpoint, page picker, full-text extraction and "Check for new pages". _Built_, except caching index results (§5.7). Tested on real Common Crawl data; the index server itself is still to try from the deployed worker (see the note at the top of §5.7).

## 11. Open questions

1. **Record size limit.** _Answered:_ the limit is per data entry, not per record: `maxItemSizeInBytes`, 500 KB by default, configurable per subscription tier. Chapter paging (§4.5) keeps every page under 200 KB. Still worth checking: whether our deployment sets a lower limit for free plans.
2. **AI cost and limits.** Suggestions cost one request to the chosen agent per item (e.g. Apologist usage on the Custom Branding's key). A 500-link import is 500 requests. Is that acceptable, or should `classifyContent` take several items at once?
3. **Shared libraries.** Should two Customizations be able to point at the same library (e.g. one ministry with several branded customizations)? With the content in its own record, this is just two Customizations naming the same `contentRecordName`. The open part is the editor: which Customization "owns" the library and what deleting one does to the other.
4. **Collaborators.** Ministries often have a team. Because each library is its own record, CasualOS permissions can grant a teammate write access to just that record. Worth a follow-up design once v1 is in use; the worker's permission check (§5.8) already works per record.
5. **Moderation.** Content is chosen by the owner and shown only inside their Customization, so v1 does no moderation. Should a library ever be shown outside its Customization (e.g. a public directory), that would need revisiting.
6. **Record limits.** _Partly answered in Phase 1:_ `client.createRecord({ recordName, ownerId })` creates the content record, owned by the signed-in user. It can fail with `subscription_limit_reached` when the owner's plan allows no more records; the editor explains this instead of creating the library. Still open: what those limits are on our deployment, and whether heavy users need a fallback.
7. **A narrower credential for the worker.** Partly answered by studio service accounts (§5.8): in a studio's library the worker holds an account that reaches only the studios that added it, not anyone's personal key. Still open: personal libraries.
8. **Long-running imports and session lifetime.** How long do CasualOS sessions last? An import that outlives the session pauses and waits for the owner to sign in again (§5.8). If sessions are short, big imports will pause often.
9. **Cloudflare account and cost.** Which Cloudflare account hosts the worker, and is the expected volume (queue operations, D1 reads and writes, Durable Object requests, KV) inside the plan we want to pay for?
10. **Common Crawl terms and load.** Confirm the current terms of use and the guidance on request rates for the index server and `data.commoncrawl.org`, and whether our expected volume (a few thousand range requests per import) is welcome or should go through the columnar index instead.
