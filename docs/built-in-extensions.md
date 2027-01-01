# Built-in extensions: contributing to Seed Bible

This guide is for people contributing to the Seed Bible codebase. If you're building an extension in your own project and shipping it from a link, see the [developer guide](./developer-guide.md) instead.

Seed Bible has **built-in extensions**: ones whose source lives in this repo under `packages/`, is reviewed in a pull request, and is compiled into the app. Every extension that ships with Seed Bible today works this way (for example `theographic-extension`, `audio-reader-extension`, `apologist-extension`, `bonfire-extension`, `transcript-ui-extension`, and the reference template, `seed-bible-refresh-example-extension`).

The difference that matters: **a built-in extension isn't sandboxed.** It runs in the app's own page, written with `registerExtension` from `seed-bible` instead of `defineExtension`, and gets the app's entire internal state, the same objects the app itself uses. That's why it can only ship through a reviewed pull request. If you're not a Seed Bible contributor, you want the sandboxed extensions in the [developer guide](./developer-guide.md) instead.

Built-in extensions are discovered at build time: any folder under `packages/` with an `extension.json` is picked up, unless its code imports `seed-bible/extensions`, which makes it a sandboxed extension (see `script/lib/vite-plugin-extensions.ts`). Run `pnpm dev` from the repo root and use the extensions list in Settings to install and uninstall yours while you work on it. `seed-bible-extension-scripts` can also develop one out of the repo: for a project written with `registerExtension`, `dev` puts it into the app's own build through `SEED_BIBLE_EXTRA_EXTENSION_DIRS`, with hot reloading, as if it lived in `packages/`, and `build` writes `dist/monorepo-package/`, its checked source, ready to copy into `packages/<name>/`.

## 1. The app's managers

A built-in extension's `context` is the app's own state. Its functionality lives in a set of **managers** (`packages/seed-bible/seed-bible/managers/`), each owning one area. This is a useful map of "what the app can do," and it's also the map of what an extension can hook into, since extensions get access to (almost) the same manager objects the app itself uses.

- **Bible reading.** Multiple translations, book/chapter navigation, and a "tab" model where each open chapter is a tab, like browser tabs, but for Bible chapters. Tabs can be arranged into multiple side-by-side panels (so you can read two translations, or two different passages, at once).
- **Highlights, bookmarks, and annotations.** Verse highlighting (with color choices), bookmarking a reading position, and free-form notes attached to a location, all persisted to the user's account so they follow the user across devices.
- **Shared reading sessions.** A live, multiplayer version of the reader: one user creates a session, shares a link or invite, and everyone in the session sees the same passage and selections update in real time. This is the CRDT/Yjs-backed multiplayer piece mentioned above.
- **Chat.** An in-app chat panel. Chat "providers" (registered by the app or by extensions) can act as an AI participant in a chat: see [§3](#3-what-built-in-extensions-can-plug-into) for a real example that wires in an external chatbot.
- **Discover.** A contextual side panel that shows extra content for whatever chapter you're reading: cross-references, study notes, or arbitrary custom content. What shows up there comes from "Discover providers," which (again) extensions can register.
- **Playlists and reading plans.** Playlists are ordered, shareable queues of Bible content (and other media) that can be played back sequentially. Reading plans are structured, calendar-driven reading schedules with progress tracking.
- **Friends and notifications.** Friend requests and friendships, and the notifications list on Today and Profile: friend requests, update notices, and push notifications to the user's devices. `context.notifications` lists what's unread and dismissed; [`docs/notifications.md`](notifications.md) explains the design and how to add a new kind of notification.
- **Search.** Full-text Bible search, backed by Typesense.
- **Themes.** Light/dark mode plus configurable color schemes, applied via CSS variables.
- **Internationalization.** The UI is translated into about 75 languages (`packages/seed-bible/seed-bible/i18n/`; see `CLAUDE.md` for the translation workflow), with layout that adapts to right-to-left languages.
- **Onboarding and tutorial.** A first-run welcome flow and a guided tour of the main UI for new users.
- **Extensions.** A plugin system that lets you add all of the above kinds of things (tools, panels, chat providers, discover content) without touching the core app's code. Sandboxed extensions reach these features only through `sb`; built-in ones use the managers directly.

Separately, `patterns/` contains embeddable CasualOS applets (`bible-stack`, `geo-importer`, `house-of-the-lord` and their shared `pattern-typings`) that render inside cross-origin iframes. These are a different mechanism from extensions: see [§4](#4-extensions-vs-patterns).

## 2. Anatomy of a built-in extension

The clearest reference is the reference template extension, `packages/seed-bible-refresh-example-extension/`. A minimal extension package looks like this:

```
my-extension/
├── package.json
├── index.ts              # re-exports the init function as default
├── extension.json         # metadata: id + per-language title/description
└── ext_MyExtension/
    └── init.tsx           # the actual logic
```

**`package.json`**: an ordinary npm package. It needs a dependency on the `seed-bible` workspace package (so it can import `registerExtension` and the app's types):

```json
{
  "name": "@seed-bible/my-extension",
  "type": "module",
  "exports": { ".": { "import": "./ext_MyExtension/init.tsx" } },
  "dependencies": { "seed-bible": "workspace:*" }
}
```

**`extension.json`**: the metadata that the app needs _before_ the extension is even installed, so it can list the extension in the Settings UI:

```json
{
  "id": "my-extension",
  "icon": "icon.svg",
  "screenshots": [
    { "src": "screenshots/pane.webp", "caption": "screenshot-pane" }
  ],
  "translations": {
    "en": {
      "title": "My Extension",
      "description": "What this extension does, in one sentence.",
      "screenshot-pane": "Study a chapter alongside your notes"
    }
  }
}
```

**Icon and screenshots.** Both fields are optional. Their paths are relative to `extension.json` and must name files inside the extension package; built-in extensions cannot use hosted image links. The app bundles these files and supplies their public URLs.

- `icon` is a square `.png`, `.svg`, `.webp`, `.jpg` or `.jpeg`, smaller than 256 KB (262,144 bytes). A square image 256 pixels across is plenty. It replaces the extension's initials in lists, on its page and in the install dialog; a broken icon falls back to initials.
- `screenshots` is a list of up to 8 objects in display order, each with `src` and an optional `caption`. Each file must be `.png`, `.webp`, `.jpg` or `.jpeg` (not SVG), smaller than 1 MB (1,048,576 bytes). Use WebP at about 1280 pixels on the long edge. Screenshots appear on the extension's page, with a full-size viewer when selected.
- A `caption` is a translation key with nonblank English text in `translations.en`, as in the example. Captions use the user's language when available and fall back to English. Opening the page loads any needed translations without installing the extension.

The app build fails on bad media: missing files, paths outside the package, unsupported types, files at or above the size limits, a malformed screenshot list or entry, more than 8 screenshots, or a caption key without English text. The error names the extension, the field or entry and the reason. Omit `screenshots` or use an empty list to show no screenshots.

You can add more keys per language beyond `title`/`description`: those are the strings your extension's own UI uses (via the `useI18n` hook), and per `CLAUDE.md`'s translation convention, **only `en` needs to be complete**; other languages are filled in separately by translators. Note: `extension.json` also supports `dependencies` (an array of other extension IDs this one needs) and `autoinstall: true` (installed by default for every user the first time they see it: see [§2.3](#23-installation-and-persistence)).

**`index.ts`**: just re-exports your init function as the module's default export:

```ts
export { default } from "./ext_MyExtension/init";
```

**`init.tsx`**: the actual extension. This is where `registerExtension()` is called:

```tsx
import { registerExtension, type SeedBibleState } from "seed-bible";

export default function initMyExtension() {
  registerExtension({
    id: "my-extension",
    init: function* (context: SeedBibleState) {
      // ... register tools, panes, providers, etc.: see §3
    },
  });
}
```

### 2.1 The `init` function: what it receives and what it returns

`init(context, dependencies)` is called once your extension is actually being activated:

- **`context`** is the entire app state object (`SeedBibleState`): the same object every manager listed in [§1](#1-the-apps-managers) hangs off of. Your extension reads and calls into it directly: `context.tools.registerToolbarTool(...)`, `context.panes.openPane(...)`, `context.app.toast(...)`, etc. There's no separate, cut-down "extension API": you get the same surface the core app itself uses, which is a deliberate choice: an extension can do everything the core app can do.
- **`dependencies`** is an object keyed by extension ID, containing whatever each of your declared `dependencies` returned from _its own_ `init`. This is how one extension can call functions exposed by another (see [§2.4](#24-dependencies-between-extensions)).

`init` can be written two ways, and you'll see both in this codebase:

1. **A plain function that returns an object.** The returned object is this extension's public export: what other extensions see in their `dependencies` if they depend on this one.
2. **A generator function** (`function* (context) { ... }`): this is the more common pattern, and it's worth explaining if you haven't used JS generators before. Inside a generator, `yield someValue` doesn't return from the function; it pauses and hands `someValue` back to the caller, and hands control back to you the _next_ time the caller asks for the next value. `ExtensionInitalizer` (the thing that runs your `init`) takes advantage of this: every value you `yield` is treated as a **cleanup function**: most tool-registration calls (`registerToolbarTool`, `registerVerseToolbarTool`, an `effect()`, etc.) themselves return a "stop doing this" function, so you `yield` that return value. When the extension is later uninstalled, every yielded cleanup function gets called, undoing exactly what that registration did. When the generator finally `return`s (like an ordinary function would), that return value becomes the extension's public export, exactly as in case 1.

Here's the shape in practice, from the example extension:

```tsx
init: function* (context: SeedBibleState) {
  // Each of these returns an "unregister" function, which we yield so it
  // gets called automatically on uninstall:
  yield context.tools.registerToolbarTool({ /* ... */ });
  yield context.tools.registerVerseToolbarTool({ /* ... */ });
  yield effect(() => { /* react to state changes */ });

  // The final `return` (not a `yield`) is this extension's public export:
  return {
    abc: () => console.log("callable by extensions that depend on this one"),
  };
},
```

If your extension doesn't register anything that needs cleanup, a plain function that just does its setup and returns `{}` (or nothing) is perfectly fine: you don't have to use a generator.

### 2.2 The extension lifecycle

Putting it together, here's the full life of an extension:

1. **Discovery.** For bundled extensions, this happens at build/dev-server time: every `packages/<folder>/extension.json` is scanned and becomes an entry in the app's known extension set. Extensions loaded from a URL come from a hosted extension set (`discoverExtensionSet(url)`, or an `?extensionSet=` link), and they always run sandboxed, never through `registerExtension`.
2. **Registration.** The extension's module is imported and its default export function is _called_. That call runs `registerExtension({ id, init, dependencies })`, which records the extension as "known" but does **not** run `init` yet: only when the app's context is ready and all declared dependencies are already initialized.
3. **Initialization.** Once the app context exists and dependencies (if any) have resolved, `init(context, dependencyExports)` runs. This is where your extension actually adds its tools/panes/providers. If `init` throws, the error is logged and the extension is treated as not-yet-initialized (it'll retry the next time something re-triggers initialization, e.g. a dependency resolving).
4. **Installed state persists.** Once installation succeeds, the extension's ID is saved to `localStorage` and (if the user is logged in) mirrored into their synced profile: so an installed extension is remembered across reloads and follows the user to other devices. (`autoinstall: true` extensions get installed for every user automatically the first time, but a user who then uninstalls one won't have it silently reinstalled later.)
5. **Uninstallation.** When the user uninstalls the extension, every cleanup function it `yield`ed gets called (removing its tools, closing its effects, etc.), and its ID is dropped from the persisted install list.
6. **Reinstallation.** Because the extension's ES module was already evaluated once (JavaScript only runs a module's top-level code the first time it's imported), reinstalling doesn't naturally re-run your code. This is why the contract requires the default export to be a **function**, not just top-level side effects: the loader explicitly calls that cached function reference again on every (re)install attempt, which re-triggers `registerExtension(...)` and a fresh `init()` run. In practice this means: **don't rely on top-level code in your module running more than once**: put your setup inside the function you export as default.

### 2.3 Installation and persistence

A couple of details worth knowing if you're building UI around extensions (or just want to understand why installs behave the way they do):

- Installed-extension IDs are tracked in two places, `localStorage` (works while logged out) and the logged-in user's synced profile (works across devices), and merged together using install/uninstall timestamps, specifically so that uninstalling an extension on one device doesn't get silently undone by a stale copy of "still installed" from another device.
- `autoinstall: true` in `extension.json` means the extension is installed automatically the first time a user's session sees it (e.g. you shipped a new default extension in a release). It is deliberately a one-time nudge: if a user uninstalls it, that decision sticks, even on their next visit or when they sign in on a new device. If a device was signed out when they uninstalled it, the newer change wins when they sign in there: an install made on the account since then brings it back.
- Extensions can also be force-installed via a URL query parameter for testing (`?autoinstall-<extension-id>=true`), independent of the `autoinstall` metadata flag. Opening such a link counts as the user asking for the extension, so it brings back one they had uninstalled.

### 2.4 Dependencies between extensions

An extension can declare `dependencies: ["other-extension-id"]` (in the `registerExtension()` call, or in `extension.json` for a whole package's install-time dependency) to require another extension to be initialized first. The dependency's `init` return value shows up in the dependent's `init(context, dependencies)` second argument, keyed by ID:

```tsx
registerExtension({
  id: "my-extension",
  dependencies: ["other-extension"],
  init: function* (context, dependencies) {
    const other = dependencies["other-extension"]; // whatever "other-extension" returned
    other.someExportedFunction();
  },
});
```

Circular dependencies are detected and rejected (with a console error) rather than causing an infinite loop.

**The extensions in this repo don't depend on each other.** A dependency installs the other extension too, with everything it adds to the app, which is rarely what someone turning on the first one wanted. When two built-in extensions need the same code, it goes in a _shared package_ instead: a folder under `packages/` with a `package.json` but no `extension.json`, so the app never lists or installs it. Each extension imports it like any other module:

| Shared package                 | What it holds                                              | Used by                            |
| ------------------------------ | ---------------------------------------------------------- | ---------------------------------- |
| `@seed-bible/bible-locations`  | The known Bible places and where their map outlines live   | Theographic                        |
| `@seed-bible/maps`             | Maps of places, drawn with Leaflet when one first opens    | Theographic                        |
| `@seed-bible/transcription`    | Transcribing sermon audio and finding the references in it | AI Transcript UI, Twitch publisher |
| `@seed-bible/seed-bible-utils` | Book arrangements, reading history and presence services   | Bible Stack, Scripture Map         |

Nothing has to load these by hand. Every extension's code is already loaded on demand, through an `import()` per extension, and the bundler puts a module that two of those imports share into its own chunk. That chunk downloads the first time any extension that needs it is installed, and the browser reuses it for the next one.

A shared package is plain modules, so anything it keeps lives once per page, not once per extension. When it needs per-app state that should be shared and then cleaned up, hand it out the way `acquireSeedBibleUtils(context)` does: the first extension to ask builds it, each one `yield`s the `release` it gets back, and it's torn down when the last one is uninstalled. A shared package that shows text brings its own translations in a `translations.json` (see `packages/transcription/donation.tsx`; the lint checks its keys under the folder name), since nothing installs it to load them.

`test/unit/script/extensionBoundaries.test.ts` fails if a package under `packages/` with an `extension.json` imports from another one, or declares `dependencies`.

## 3. What built-in extensions can plug into

Because `init` gets the same `context` the core app uses, "what can an extension do" is really "what's on `context`." Below are the extension points you're most likely to use, each with a real example already in this codebase.

#### Toolbar tools: buttons in the reader's main toolbar

`context.tools.registerToolbarTool({...})` adds a button to the reader's toolbar. It needs an `id`, a `title` (a string, or a translation key + default value), an `icon` (a small component), a `priority` (lower numbers sort earlier: extensions should generally use 200–999, after the built-in tools), and either an `onSelect` handler or a `getItems` function that returns a submenu.

The toolbar stays on screen when the user has closed every tab, so the `context.readingState` passed to a toolbar tool's callbacks is `null` then. Check for it before using it.

This opens a custom pane, adapted from the example extension:

```tsx
yield context.tools.registerToolbarTool({
  id: "my-example-tool",
  title: {
    key: "my-example-tool",
    defaultValue: "My Example Tool",
    ns: "example-extension",
  },
  icon: () => <span>TOOL!</span>,
  onSelect: () => {
    context.panes.openPane({
      placement: "side",
      title: "My Example Tool",
      component: () => <div>Hello from my extension!</div>,
    });
  },
  priority: 200,
});
```

#### Verse toolbar tools: actions on selected verses

`context.tools.registerVerseToolbarTool({...})` adds an action that appears when the user has selected one or more verses. `isVisible` can be a function returning `true`/`false` (or a signal), so the tool can hide itself unless it's relevant.

The **compare extension** (`packages/compare-extension/`) uses this: its "Compare" tool only shows while at least one verse is selected, and selecting it opens a pane that shows them next to the same verses in another translation. Its `priority` of 250 places it between the built-in Copy (200) and Share (300) tools.

#### Quick tools: compact icons above the reader

`context.tools.registerQuickTool({...})` is for small, always-visible-when-relevant icons in the reader's top row (next to the bookmark button). The **audio-reader extension** (`packages/audio-reader-extension/`) uses this for a play/pause button that only appears when the current chapter has narration audio available, and its `icon` swaps between a play and pause glyph based on a signal tracking playback state.

#### Below-reader tools

`context.tools.registerBelowReaderTool({...})` adds something to a toolbar shown underneath the reading pane itself (rather than above it).

#### Custom panes: your own UI, anywhere in the app's pane system

`context.panes.openPane({...})` opens an arbitrary Preact component in one of three placements: `"side"` (a docked side panel), `"floating"` (a draggable/resizable window), or `"fullscreen"` (covers the reader). This is how a toolbar tool's `onSelect` typically shows its actual content. Panes can also embed a CasualOS grid or map portal via the `<PortalComponent>` helper (as the example extension does), which is how an extension can render a whole separate CasualOS "pattern" application inside the main app.

#### Maps: show places without starting CasualOS

Maps come from the `@seed-bible/maps` shared package (add it to your extension's `package.json` dependencies as `"workspace:*"`). `openMap({ panes: context.panes, modals: context.modals, isMobile: context.app.isMobile }, { id, title, label, load })` opens a place's map in a floating pane, or on a phone, in a sheet over whatever is open. `load()` fetches `{ data, attribution }`: the place's GeoJSON (in standard `[longitude, latitude]` order) and the credits that data needs. Opening an `id` that's already open brings it forward instead of reloading it, and `isMapOpen(host, id)` tells you whether it's open.

To put a map inside your own UI instead, such as a card, render `<GeoJsonMap data={...} />`. Pass `inline` when it sits in scrolling content, so the mouse wheel and swipes scroll past it; on a phone an inline map is then a still preview, and `onTap` can open the full map.

The map is drawn with [Leaflet](https://leafletjs.com), which the package downloads the first time any map is shown and never at startup. Don't import `leaflet` yourself: a static import would put it back in the startup bundle. The base map (currently OpenStreetMap's public tiles) and its credit are set once, in `MAP_TILE_SOURCE` in `packages/maps/leaflet.ts`. The Theographic extension draws its maps this way.

#### Discover providers: contribute content to the Discover panel

`context.discover.registerDiscoverProvider({ id, title, description, discover })` lets an extension contribute to the "Discover" side panel, which shows extra material for whatever chapter is currently open. `discover(context)` receives the current translation/book/chapter/language and returns a list of results: cross-references, study notes, or arbitrary rendered content. The example extension registers a toy provider that returns a canned cross-reference between Genesis 1 and John 1.

A provider can also contribute to search by adding an optional `search(context)`. It's called with what the reader typed (`query`), the open translation and its language, and an `AbortSignal` that fires when the reader types something else. It returns any result `discover` can, plus `{ type: "verse", ... }` and `{ type: "book", ... }` results (see `DiscoverSearchResult` in `managers/DiscoverManager.tsx`). Both search boxes (the reader's and Today's) ask every provider at once through `DiscoverManager.search()` and show each answer as it arrives, grouped under headings. Seed Bible's own book and verse search are providers too, registered first so they lead the results (`createBibleSearchProviders` in `managers/SearchManager.tsx`). A provider with only search results returns `[]` from `discover`.

#### Chat providers: plug in a conversational participant

`context.chats.registerProvider({ id, name, generateResponse, supportsSharedChats })` adds a chat participant that can generate responses to messages: effectively, "install an AI assistant into the chat panel." The **apologist extension** (`packages/apologist-extension/`) is a complete real example: it reads its configuration from its extension settings, which the URL's query parameters can override, with the API key stored as a sensitive setting (an API domain, key, model, an optional shared-conversation token), and its `generateResponse` forwards the conversation (plus what chapter the user is currently reading, for context) to an external chat-completion API and returns the reply as a chat message.

A chat provider can also implement the optional `classifyContent(request)`, which suggests categories and Bible passages for Custom Branding content libraries. The request carries a ready-made `instructions` prompt and `input`; a provider backed by a chat model can send those as its system and user messages and return `parseContentClassification(reply)` from `managers/customContent/classify.ts`. The app checks every answer (unknown categories and passages that don't exist are dropped), so a provider doesn't need to. Apologist's implementation is in `packages/apologist-extension/ext_Apologist/main/init.tsx`. Only built-in extensions can offer it.

#### Reacting to app state: effects

Since app state lives in signals, an extension reacts to it the same way any component does: with `effect(() => { ... })`, which re-runs whenever any signal it reads changes. The example extension logs the current reading position whenever it changes:

```tsx
yield effect(() => {
  if (context.app.currentReadingState.value) {
    console.log("now reading:", context.app.currentReadingState.value.bookId);
  }
});
```

The audio-reader extension uses the same mechanism to stop playback the instant the user navigates to a different chapter, so a previous chapter's narration never keeps playing under the next one.

#### User feedback and other odds and ends

- `context.app.toast(message)` shows the same bottom-of-screen toast the core app uses.
- `context.sidebar.openChatPanel()` / `context.chats.selectChat(id)`: open the chat sidebar to a specific conversation (used by the apologist extension to jump straight to a restored conversation).
- `context.login`, `context.navigation`, `context.i18n`, and the rest of the managers from [§1](#1-the-apps-managers) are all available the same way.

## 4. Extensions vs. patterns

These are two different mechanisms and it's easy to conflate them because both live in this repo and both are "pluggable":

- An **extension** (`packages/*-extension/`, this guide) runs _inside_ the main Seed Bible app, in the same page, with full access to `SeedBibleState`. It's written the same way the app itself is (Preact/JSX/signals).
- A **pattern** (`patterns/`) is a separate CasualOS application: bot scripts packaged into a `.aux` file: that gets embedded as a _cross-origin_ `ao.bot` iframe via `<PortalComponent>`. It runs in its own sandboxed context with its own CasualOS runtime (`os`, `thisBot`, `configBot` globals), and it communicates with the host page only through the iframe boundary (query params in, and whatever CasualOS's cross-frame APIs allow).

The reason both show up together in the same example: a pane opened by an extension can embed a pattern. The example extension does exactly this: it's an _extension_ (runs in the main app) that opens a pane whose content is a CasualOS _pattern_. The `geo-importer` pattern is a richer CasualOS map applet that can be embedded this way, though the everyday maps of places use the lighter `@seed-bible/maps` instead. If you need custom code running inside a grid/map portal, you need a pattern; if you need to add a feature to the main app's UI or behavior, you need an extension. Patterns are out of scope for this guide: see `DEVELOPERS.md` for the basics of building one.

#### A note on overloaded terminology

You'll also encounter `context.readingExtensions` (backed by `BibleReadingExtensionManager`) in the app state. Despite the name, **this is not the plugin system described in this guide.** It's a narrower, session-level mechanism for customizing reading _navigation_ and _Discover content_ on a per-reading-state basis (e.g. hooking "what happens when the user hits next chapter," or transforming what Discover shows, with data that syncs within a shared session). If you're building a plugin that a user installs from the Settings page, you want `registerExtension` and the app-wide `context.tools`/`context.panes`/`context.discover` APIs covered above: not `readingExtensions`.
