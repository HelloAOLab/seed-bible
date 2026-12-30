# Seed Bible Developer Guide

This guide is for developers who want to build an extension for Seed Bible: a toolbar button, a panel, a source of study content, a chat assistant, or anything else that adds to the reader. You build it in your own project, test it on your own machine, and ship it from wherever you like. You can share a direct install link without approval or submit a release for review in the Extensions store. You don't need a copy of the Seed Bible source code.

It assumes you're comfortable with web development (HTML, TypeScript, npm packages). It doesn't assume you know **Preact**, **JSX** or **signals**, the tools extensions are written with; [§2](#2-what-is-seed-bible) explains each in a few lines.

**Start with the [quick start](#1-quick-start)**: it gets an extension running in Seed Bible in a few minutes. The rest of the guide explains what you just made. Two other documents go with this one:

- **[Extension API reference](./extension-api.md)**: every `sb` call, `extension.json` field, error and limit. Keep it open while you write code.
- **[Extension security model](./extension-security.md)**: why extensions run the way they do, and what that protects users from.

If you're contributing to Seed Bible itself, and want to add an extension that ships inside the app, see [Built-in extensions](./built-in-extensions.md).

---

## Contents

1. [Quick start](#1-quick-start)
2. [What is Seed Bible?](#2-what-is-seed-bible)
3. [How an extension works](#3-how-an-extension-works)
4. [Writing an extension](#4-writing-an-extension)
5. [Testing it](#5-testing-it)
6. [Running, building and shipping](#6-running-building-and-shipping)
7. [Where to go from here](#7-where-to-go-from-here)

---

## 1. Quick start

This creates a new extension project with `create-seed-bible-extension`, runs it in a real copy of Seed Bible on your machine, and gets it ready to share.

### What you need

- **Node.js 22 or newer**, with **npm 11 or newer** (`npm install -g npm@latest`). npm 10, which comes with Node.js 22, crashes while installing a new project's tools. pnpm works too: use `pnpm` wherever this guide says `npm`.
- To use `npm run dev`, which downloads Seed Bible and runs it locally so you can try your extension in it: **Node.js 24.15 or newer**, **git**, **[pnpm](https://pnpm.io/installation)** (version 11 or newer) and **[Bun](https://bun.sh)** (version 1.3.14 or newer).

### Step 1: Create the project

```bash
npm create seed-bible-extension@latest verse-art
```

(`pnpm create seed-bible-extension verse-art` and `npx create-seed-bible-extension@latest verse-art` do the same thing.)

This makes a `verse-art/` folder with a working extension in it. The name you give becomes the extension's id, lowercased with hyphens, so `"Verse Art"` becomes `verse-art`. The files that matter most:

```
verse-art/
├── extension.json      the extension's id, version, permissions and text
├── src/
│   ├── init.tsx        the extension itself
│   └── init.test.tsx   its tests
└── package.json        scripts for running, testing and shipping it
```

### Step 2: Run it

```bash
cd verse-art
npm install
npm run dev
```

The first `npm run dev` takes a few minutes: it downloads the version of Seed Bible your project targets and installs its dependencies. Later runs reuse that copy, so they only check for updates and reinstall what changed.

When it's ready, it opens Seed Bible at `http://localhost:3002` with a dialog offering to install your extension. Select **Install**. A star button named after your extension appears in the reader's toolbar. Select it: it asks to see which passage you're reading, then opens a pane that says how many times you've opened it.

### Step 3: Change something

Open `src/init.tsx`. Change the toolbar button's icon from `star` to `palette`:

```tsx
icon: { material: "palette" },
```

Save, and reload the Seed Bible page. The button now shows a palette. `npm run dev` rebuilds your extension every time you save, and Seed Bible remembers that it's installed, so a reload is all you need.

Icon names come from [Material Symbols](https://fonts.google.com/icons). The text of the button and the pane is in the `translations` section of `extension.json`.

### Step 4: Test it

```bash
npm test
```

This runs `src/init.test.tsx`, which runs your extension against a stand-in for Seed Bible and checks what it does: that its button exists, that the button opens the pane, and that it still works if the user says no to the permission. [§5](#5-testing-it) explains how.

### Step 5: Share it

When you're ready for other people to use it, there are two ways to ship it:

- **`npm run publish`** uploads it to Seed Bible's own storage, so you don't need a host. The first time, it asks you to log in with your email address. It prints a direct install link and an extension set URL.
- **`npm run package`** writes a folder of files you can put on any static host: GitHub Pages, Cloudflare, Netlify, your own server. The project already includes a GitHub Actions workflow that does this on every push to `main`.

Share the direct install link or your hosted install page. Seed Bible shows readers the requested permissions before they install. For store review, sign in to Seed Bible and open **Extensions → My submissions**. [§6](#6-running-building-and-shipping) has the details.

---

## 2. What is Seed Bible?

Seed Bible is a free, open-source Bible. Because faith is lived together, it's also collaborative and extensible, and it's built especially for small communities: the groups of 3, 4 or 12 where people do life together, such as house churches and small groups. It's a website that can also be installed like an app on a phone or desktop. People read several translations side by side, highlight verses, take notes, save passages, build playlists that mix Scripture with other media, chat, and read together in live shared sessions where everyone sees the same passage. Their data is stored in their account, so it follows them to their other devices.

![The Seed Bible reader in dark mode, showing John 1 with section headings and verse numbers. Open chapters are listed as tabs down the left edge, and a toolbar at the bottom has buttons for Today, Books, Search and Discover.](images/reader-dark.png)

Seed Bible is built for three groups:

- **Developers,** who build together on one open platform instead of each building a separate Bible app.
- **Ministries and churches,** which can run Seed Bible as their own Bible, with their own name, logo, default translation, themes and extensions. It's especially suited to media to movements: ministries that use media to engage a culture, then walk with the people who respond, connecting them with local believers who read Scripture with them and go on to reach others.
- **Creators,** who make playlists and other content for their communities. Seed Bible is meant for people who create, not only for people who consume.

An extension adds to that. What it can add:

- **Buttons** in the reader's toolbars: the main toolbar, the toolbar that appears when verses are selected, a row of compact icons above the reader, and below the chapter text.
- **Panes**: the app's windows, docked beside the reader, floating over it, or full screen, showing your own UI.
- **Dialogs**, and a panel on your extension's page in Settings.
- **Content in the Discover panel**, which shows material related to the chapter being read: cross-references, study notes, or cards that link to your own content.
- **A chat participant**, such as an assistant the user can talk to.
- **Use of the user's data and the app's features**, when the user allows it: their reading position and selection, highlights, notes, saves, reading history, the app's audio player and text-to-speech, the clipboard, the microphone and camera, and [CasualOS](https://github.com/casual-simulation/casualos) maps and 3D experiences.

### Preact, JSX and signals in two minutes

Extensions are written in TypeScript with three tools. If you've used React, you already know most of this.

- **Preact** is a small library with almost the same API as React: components, props and hooks. Anywhere you'd write React, the same ideas apply.
- **JSX** is the HTML-like syntax in `.tsx` files (`<p>{title}</p>`). It's the same JSX as React, and compiles to plain function calls that build the UI.
- **Signals** (`@preact/signals`) hold values that change. A signal is a box around a value: `const count = signal(0)` gives you `count.value` to read or write. Anything that reads `count.value` (a component, a `computed()`, an `effect()`) runs again automatically when it changes, with no dependency list to keep up to date. Think of a spreadsheet cell: everything that refers to it updates when it changes. Seed Bible hands you things that change, like the passage being read, as signals.

---

## 3. How an extension works

**Your code runs in a sandbox.** Seed Bible loads your extension into hidden iframes with their own, unique origin, separate from the app's page. Your code can't see the app's page, the user's login, or their data. It reaches Seed Bible only through one object, `sb`, which the SDK (`seed-bible/extensions`) gives you. Every `sb` call is a message to the app, and the app checks each one against what the user allowed before doing anything. That's what lets people install an extension from anyone without worrying about it: it can only do what they agreed to.

**Permissions are declared up front.** `extension.json` lists the permissions your extension needs. Before anything of yours runs, Seed Bible shows the user, in plain language, what the extension will be able to do, and they agree or not. Permissions that matter most to privacy (changing the user's data, identifying them, reading their notes, involving other people, the microphone or camera) can't be required at install. Your extension asks for them later, at the moment the user tries the feature that needs them, and must keep working if they say no.

**Two kinds of frame.** Your extension has:

- one hidden **background frame**, which runs your `main` function once when the extension starts. It registers your buttons and providers, and handles them being used. It lives until the extension is uninstalled or the page is reloaded.
- a **view frame** for each pane, dialog or settings panel you show. Seed Bible draws the pane itself (its border, title and close button, and a badge with your extension's name), and renders one of your `views` inside it in its own frame. The view frame goes away when the pane closes.

**Your extension's life:**

1. **Install.** The reader opens a direct install link or chooses Install in the store, then reviews the requested permissions.
2. **Start.** Seed Bible downloads your bundle, checks it against the hash in your manifest (so the code can't be swapped after the fact), and runs `main`. This happens again on every visit, on every device the user is signed in on.
3. **Use.** The user selects your buttons and opens your panes. Your code calls `sb`.
4. **Update.** When you publish a new version, it's used on the user's next visit. If it asks for no new permissions, it loads without a prompt. If it asks for more, the user sees only what's new, and it doesn't load until they agree.
5. **Uninstall.** Everything you registered is removed, your storage is deleted, and Seed Bible forgets what the user granted, so reinstalling asks again.

**What a sandboxed extension can't do.** It can't depend on other extensions, and it's never installed without the user being asked. A chat provider replies with one whole message (no streaming), and a Discover provider answers with data (`content`, `cross-reference` or `study-note` results), not its own markup. If your background frame stops responding, Seed Bible stops the extension until the page reloads.

---

## 4. Writing an extension

### The shape of an extension

The module's default export is the result of `defineExtension`:

```tsx
import { defineExtension } from "seed-bible/extensions";

export default defineExtension({
  // Runs once in the background frame when the extension starts.
  main: async (sb) => {
    await sb.tools.registerVerseToolbarTool({
      id: "share-art",
      title: { key: "share-art", defaultValue: "Make art" },
      icon: { material: "palette" },
      onSelect: ({ selection }) =>
        void sb.panes.open({
          view: "art",
          placement: "side",
          title: "Verse art",
          props: { verses: selection.map((v) => v.verse) },
        }),
    });
  },
  // One entry per kind of pane; each renders in its own frame.
  views: {
    art: ({ sb, props }) => (
      <p>
        {sb.i18n.t("art-intro")} {JSON.stringify(props)}
      </p>
    ),
  },
});
```

- **`main`** runs once in the background frame. Register your buttons and providers here. Only `main` can register them; a view can't.
- **`views`** maps a name to a Preact component. You show one by name with `sb.panes.open({ view })`, `sb.modals.open({ view })` or `sb.settings.registerPanel(view)`. Each view gets its own `sb`, plus the `props` it was opened with.

Each frame's theme colors, fonts, language and text direction are set for you, so `var(--sb-font-color)`, `var(--sb-background)` and the app's other `--sb-*` CSS variables work in your styles, and follow the user into dark mode.

### What `sb` offers

The [API reference](./extension-api.md#3-the-sb-object) has every call in detail. In short:

- **`sb.tools.registerToolbarTool`** / **`registerVerseToolbarTool`** / **`registerQuickTool`** / **`registerBelowReaderTool`**: buttons. `icon` is `{ material: "<Material Symbols name>" }` or `{ svg: "<svg…>" }`; `isVisible`/`isDisabled` are booleans or signals; a submenu is a list of `items`, each with its own `onSelect`. Each returns a handle with `update()` and `unregister()`. Priorities are kept between 200 and 999, after the app's own tools.
- **`sb.panes.open({ view, placement, title, props })`** and **`sb.panes.close(id)`**. `props` must be JSON.
- **`sb.app.toast(message)`** (shown with your extension's name) and **`sb.app.isMobile`**.
- **`sb.storage.get/set/remove/keys`**: your own JSON key/value store, up to 256 KB. The frame has no `localStorage`. While the user is signed in it syncs to a private record in their account, so it follows them to their other devices (the newer write to a key wins). Signed out, it stays on the device. It's cleared everywhere when the user uninstalls your extension.
- **`sb.settings.get(key)`**: your own non-sensitive settings from `extension.json`, which the user changes on your extension's page in Settings.
- **`sb.i18n.t(key, options)`**, **`sb.i18n.language`** and **`sb.i18n.direction`**: `t` is i18next's, reading your `extension.json` translations (with `_one`/`_other` forms for plurals). `{ ns: "seed-bible" }` reads Seed Bible's own strings, like "Close"; always pass `defaultValue` for those, since their keys can change. In a view, `useI18n(sb.extensionId)` gives the same `t` for your strings, and `useI18n()` for Seed Bible's. See [`sb.i18n`](./extension-api.md#sbi18n).
- **`sb.reading.position`**, **`sb.reading.selection`** and **`sb.reading.open(ref)`**, if granted (below).

A call that isn't allowed rejects with a `SandboxError` whose `code` says why: `permission_denied`, `invalid_request`, `not_found`, `limit_exceeded`, `unavailable` or `internal`. The [reference](./extension-api.md#5-errors) says what each means and what to do about it.

### Permissions and network hosts

Declare them in `extension.json`. The user sees them, in plain language, before anything of yours runs:

```json
{
  "id": "verse-art",
  "version": "1.0.0",
  "icon": "icon.png",
  "screenshots": [
    { "src": "screenshots/art.webp", "caption": "screenshot-art" }
  ],
  "permissions": ["reading:selection"],
  "optionalPermissions": ["reading:position"],
  "network": ["api.verse-art.example"],
  "translations": {
    "en": {
      "title": "Verse Art",
      "description": "…",
      "screenshot-art": "Turn selected verses into artwork"
    }
  }
}
```

| Permission          | What it gives you                                                                                     | Can be required |
| ------------------- | ----------------------------------------------------------------------------------------------------- | --------------- |
| `reading:position`  | `sb.reading.position`: the current translation, book and chapter, kept up to date; Discover providers | Yes             |
| `reading:selection` | `sb.reading.selection`, and the selected verses in a tool's `onSelect`                                | Yes             |
| `reading:navigate`  | `sb.reading.open({ bookId, chapter, verse })`                                                         | Yes             |
| `reading:history`   | `sb.history.list({ from, to })`                                                                       | Yes             |
| `highlights:read`   | `sb.highlights.list(...)`                                                                             | Yes             |
| `highlights:write`  | `sb.highlights.add(...)` / `remove(...)` (and reading)                                                | No              |
| `notes:read`        | `sb.notes.list(...)`, as plain text                                                                   | No              |
| `notes:write`       | `sb.notes.create(...)`, and `update`/`delete` for the notes it added (and reading)                    | No              |
| `saves:read`        | `sb.saves.list()`                                                                                     | Yes             |
| `saves:write`       | `sb.saves.add(...)` / `remove(id)` (and reading)                                                      | No              |
| `profile:read`      | `sb.profile.get()`: name, picture and real account id                                                 | No              |
| `chat:respond`      | `sb.chats.registerProvider(...)`, for chats the user adds it to                                       | Yes             |
| `chat:shared`       | `shared: true` on a chat provider, for chats with other people (and `chat:respond`)                   | No              |
| `friends:read`      | `sb.friends.list()`: names and pictures, with pseudonymous ids                                        | No              |
| `session:read`      | `sb.session.current`: who's in the shared reading session open in the current tab                     | No              |
| `audio:playback`    | `sb.audio`: the app's audio player, for your audio files, recorded narration and text-to-speech       | Yes             |
| `clipboard:write`   | `sb.clipboard.writeText(text)`                                                                        | Yes             |
| `embed:casualos`    | `sb.portals.open(...)`: a CasualOS grid or map portal (an `ao.bot` pattern) in a pane                 | Yes             |
| `embed:external`    | `sb.embeds.open(...)` for sites listed in `embedOrigins`                                              | Required only   |
| `device:microphone` | `sb.devices.recordAudio()`: a recording, through a dialog the app shows                               | No              |
| `device:camera`     | `sb.devices.takePhoto()`: a photo, through a dialog the app shows                                     | No              |

**"Can be required: No"** means the permission can only go under `optionalPermissions`, and you ask for it with `sb.permissions.request` when the feature that needs it is used. A manifest that lists one under `permissions` won't install, and `npm run check` (which `build` and `publish` run) stops with a message saying which to move. The rule: anything that changes the user's data, identifies them, reads their private notes, involves other people, or uses the microphone or camera is always optional. Users can also turn optional permissions on and off themselves, on your extension's page in Settings → Extensions. That restarts your extension with the new set, so read `sb.permissions.has()` rather than assuming.

`network` lists every host your frames may contact (`fetch`, images, media, fonts); anything else is blocked. Requests arrive with `Origin: null`, so the server must allow that in its CORS headers (`Access-Control-Allow-Origin: *` does). A manifest that names a permission this version of Seed Bible doesn't know won't install, rather than install without it. Network hosts can't be optional.

**Icon.** `icon` is a square image in your project (`.png`, `.svg`, `.webp`, `.jpg` or `.jpeg`, under 256 KB; 256 pixels across is plenty). Seed Bible shows it wherever your extension is listed, on its page and in the install dialog, in place of the colored initials it shows otherwise. `publish` uploads it to its own link and puts that link in the manifest; `package` copies it next to the bundle and `dev` serves it. You can also give a full `https:` link to an image hosted elsewhere. `check` refuses an icon Seed Bible couldn't show.

**Screenshots.** The optional `screenshots` list holds up to 8 objects, in display order, each with an image `src` and an optional `caption`. Local files must be inside your project, use `.png`, `.webp`, `.jpg` or `.jpeg` (not SVG), and be smaller than 1 MB (1,048,576 bytes) each. WebP at about 1280 pixels on the long edge is recommended. `caption` is a translation key, not the caption itself: give it nonblank English text in `translations.en`, as above. Other languages fall back to English. Screenshots appear on the extension's page before or after installation; selecting a thumbnail opens the full-size viewer.

You can also use full `https:` links for screenshot sources. `check` accepts these without downloading or checking the image's type or size. `package`, `dev` and `publish` keep those links as they are. Local screenshots are copied by `package`, served by `dev` and uploaded by `publish`, keeping their order and captions. In a hosted extension set, relative image links resolve against the set's URL; Seed Bible keeps only HTTPS links (or HTTP on localhost while developing). Images that fail to load are left out.

**Needs no permission:** `sb.identity` (an id for the user that's the same every time for your extension, different for every extension, not their real id, and null when signed out), `sb.bible` for public Bible text, search, commentaries and datasets (translations, books, chapters, verse search, cross-references; downloaded translations work offline), `sb.sensitive.fetch(...)` for requests that carry the user's sensitive settings such as API keys (see the [`sensitive` section](./extension-api.md#sensitive-settings) of `extension.json`), `sb.modals.alert`/`open`, and `sb.settings.registerPanel(view)` for a view on your extension's Settings page.

### Asking for optional permissions

Use `optionalPermissions` for features the reader can decline. External embeds require install-time approval and cannot be optional. The install dialog only asks for `permissions`; it mentions the optional ones as things you may ask for later. Ask for one when the feature that needs it is used:

```tsx
await sb.tools.registerToolbarTool({
  id: "follow-along",
  title: "Follow along",
  icon: { material: "sync" },
  onSelect: async () => {
    if (await sb.permissions.request("reading:position")) {
      startFollowing(sb.reading.position);
    } else {
      void sb.app.toast(
        "Following along needs to see which passage you're reading."
      );
    }
  },
});
```

`sb.permissions.request(permission | permission[])` resolves `true` once everything asked for is granted. It resolves straight away, without a prompt, when that's already the case. If the user says no, later requests for that permission resolve `false` without asking again until the page reloads, so design the feature to carry on without it. `sb.permissions.granted` (a signal), `sb.permissions.has()` and `sb.permissions.optional` tell you where things stand. What the user grants is remembered, including through updates that still list it.

### Only right after the user interacts with your extension

Some calls show something or start something the user didn't ask for, so Seed Bible only allows them as a direct response to the user: `sb.permissions.request`, `sb.modals`, starting or resuming audio (`sb.audio.play`, `playNarration`, `readAloud`, `resume`), `sb.clipboard.writeText`, `sb.devices.recordAudio` and `sb.devices.takePhoto`. At any other time they reject with `invalid_request`. Call them from a tool's `onSelect`, or a click in one of your panes.

### People, without their real ids

A friend's or session participant's `id` is pseudonymous the same way `sb.identity` is: stable for your extension, different for every extension, never the real account id. It's also the same as that person's own `sb.identity` in your extension, so you can match people up on your own server. Guests in a session (not signed in) get an id for their connection instead, which changes when they reconnect. `sb.session.current` is null when there's no shared session in the current tab.

### Writing user data needs an account

`notes.create`, `saves.add` and similar reject with `unavailable` when the user is signed out, rather than prompting them to sign in. Tell the user, and let them try again after signing in.

### The app's audio player

`sb.audio` plays through the same player as the app's own narration: it shows in the reader's playback controls for the tab in view, where the user can pause, scrub and stop it, it keeps playing when your pane closes, and starting it pauses whatever else the app was playing. Your extension plays one thing at a time; starting another replaces it.

- `play(url)`: an audio file, `https:` on one of your `network` hosts (it plays in the app's page, so only from hosts the user approved).
- `narrators({ translationId, bookId, chapter })` and `playNarration({ ..., reader? })`: the app's recorded narration of a chapter, by a named reader or the first there is. It rejects with `not_found` when there's none, so fall back to `readAloud`.
- `readAloud({ translationId, bookId, chapter, fromVerse?, toVerse? })`: the app's text-to-speech. Its position counts verses, not seconds.
- `pause()`, `resume()`, `seek(position)` and `stop()` only ever reach what your extension is playing. `sb.audio.playback` is a signal with what that is (`kind`, `isPlaying`, `position`, `duration`, `unit`), or null.

Each `play…` resolves when playback ends, with `finished: false` if it was stopped rather than played to the end: by you, by the user, by something else taking over that tab's player, or by the tab closing. Unlike the app's own narration, yours doesn't highlight verses as they're read or count toward reading history. A frame can still play audio by itself with an `<audio>` element from a `network` host, without any permission, but it stops when the frame closes and has no controls in the app.

### The microphone and camera

Your frames can't use `getUserMedia` (browsers only allow it in pages with a real origin, and your frame's origin is opaque). Instead, `recordAudio({ maxSeconds })` and `takePhoto()` ask the app to show its own dialog, titled with your extension's name. The device is only on while that dialog is open, nothing is recorded until the user presses Record (or Take photo), and you get back just the result, as a `Blob`, or `null` if they cancelled. There's no live stream, so real-time uses (speech recognition as they talk, video calls) aren't possible. Recordings are at most `maxSeconds` long (60 by default, up to 300). The browser also asks the user for the device the first time, on Seed Bible's behalf.

### External websites

To offer an interactive page such as a map, add these fields to `extension.json`.
Use one to twenty exact HTTPS origins. Each entry includes the scheme, a DNS name and, if needed, a port. Omit paths, wildcards, IP addresses and credentials.

```json
{
  "permissions": ["embed:external"],
  "embedOrigins": ["https://maps.example.org"]
}
```

Call [`sb.embeds.open`](./extension-api.md#sbembeds) from a tool the reader selects.

```ts
const map = await sb.embeds.open({
  title: "Paul’s journeys",
  url: "https://maps.example.org/journeys/paul",
  placement: "floating",
  size: { width: 760, height: 620 },
});
```

The reader sees the destination and chooses **Load website** by default. During installation or in the extension’s Permissions tab, they can skip this prompt for a site they open themselves. Background requests still show the prompt. Removing the site clears this preference. Adding a site requires fresh consent.

Declare `network` separately if the extension fetches data itself. These same rules apply to a direct install and a catalog release. The immutable release digest covers the declared origins as well as the bundle integrity. Submit the packaged files through **Extensions → My submissions**. Administrators see website changes before approval. If you keep an external publisher URL, request fresh proof after changing a declaration, even when the JavaScript is unchanged.

#### Website compatibility

Test the page inside a reader pane. A successful HTTP response alone cannot tell you whether the interactive parts work.

- **Framing.** The site’s `Content-Security-Policy: frame-ancestors` and `X-Frame-Options` must permit the complete frame hierarchy, including an opaque parent. The pane’s own `frame-src` restricts navigation to the chosen origin. Use the final HTTPS address. A redirect to a different host or port is blocked even if both sites are declared.
- **Scripts and storage.** The page can run scripts but has an opaque origin. It cannot rely on `localStorage`, `document.cookie`, forms, popups or navigating the top window. The host requests credentialless loading where supported. Other browsers may send cookies according to their privacy settings. Design for signed-out readers.
- **Assets and APIs.** Module scripts, fonts and fetches can require CORS even when served by the website’s own hostname. Requests may carry `Origin: null`. For public, credential-free resources, `Access-Control-Allow-Origin: *` can be appropriate. Never trust `null` as an authenticated caller. Check the browser console and exercise the controls in the pane.
- **Privacy.** The website receives the URL and the reader’s IP address and can request its own resources. Keep credentials, private notes and other sensitive data out of URLs. The reader sends no referrer or extension SDK channel to the site.

### CasualOS portals

`sb.portals.open({ pattern, portalType, portal?, inst?, query?, placement, title })` opens an `ao.bot` grid or map portal in a pane the app draws: a [CasualOS](https://github.com/casual-simulation/casualos) map or 3D experience. It isn't inside your frame (a frame nested in the sandbox couldn't run `ao.bot`). `pattern` is `{ name }` or `{ aux: "https://…" }`. Without `inst`, each open gets a fresh instance. `query` can't set `inst`, `staticInst`, `gridPortal`, `mapPortal`, `pattern` or `patternAux`. The handle's `send(message)` posts to the portal, and `onMessage(listener)` receives what its `os.sendEmbedMessage` sends. The pattern runs on `ao.bot`, outside Seed Bible's sandbox, with whatever `ao.bot` itself can do in the user's browser.

### A full example

The [sandboxed example extension](../packages/sandboxed-example-extension/) in the Seed Bible repository uses most of the API in one place: tools, a pane that reads its settings, a Discover provider, a sensitive request, and CasualOS portals behind an optional permission, with [tests](../test/unit/sandboxed-example-extension/).

---

## 5. Testing it

`createTestHost` from `seed-bible/extensions/testing` runs your extension in a unit test, against a stand-in for Seed Bible, through the same SDK and messages as the app. Every call is checked against the permissions the test grants, so a test catches a missing permission the way the app would. `npm test` runs your tests with [Vitest](https://vitest.dev).

```tsx
import { expect, it } from "vitest";
import { createTestHost } from "seed-bible/extensions/testing";
import extension from "./init";

it("opens the art pane for the selected verses", async () => {
  const host = await createTestHost(extension, {
    granted: ["reading:selection"],
  });
  await host.ready; // main has finished
  await host.selectTool("share-art", {
    selection: [
      { translationId: "BSB", bookId: "JHN", chapterNumber: 3, verse: 16 },
    ],
  });
  expect([...host.panes.values()]).toEqual([
    expect.objectContaining({ view: "art" }),
  ]);
});
```

- `host.tools`, `host.panes`, `host.toasts`, `host.storage`, `host.opened`, `host.clipboard` and `host.calls` record what the extension did.
- `host.renderView(name)` renders a view into the test's document; `host.setState({ position })` moves the reader; `host.discover(...)` and `host.chat(...)` ask its providers.
- `allowRequests: false` makes the "user" decline optional permissions.
- For anything the stand-in doesn't simulate (Bible text, highlights, sensitive requests…), pass an answer in `answers: { "bible.chapter": () => chapter }`. Without one, the call fails with a message saying so.

The [API reference](./extension-api.md#9-testing-with-createtesthost) lists every option.

---

## 6. Running, building and shipping

Your project's `package.json` scripts call `seed-bible-extension-scripts`. Its [README](../packages/seed-bible-extension-scripts/README.md) is the full reference, with step-by-step hosting on GitHub Pages and Cloudflare, and what to do when an install fails.

| Script                                                          | What it does                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `npm run dev`                                                   | Runs Seed Bible locally with your extension, rebuilding it as you save.        |
| `npm run check`                                                 | Type-checks, and checks `extension.json`'s permissions against your code.      |
| `npm run lint` / `lint:fix`                                     | Lints with ESLint.                                                             |
| `npm test`                                                      | Runs the tests.                                                                |
| `npm run build`                                                 | Checks, tests, and builds `dist/standalone/index.js`.                          |
| `npm run package`                                               | Builds `dist/site/`: files to upload to any static host, with an install page. |
| `npm run deploy:cloudflare-pages` / `deploy:cloudflare-workers` | Packages and deploys to Cloudflare.                                            |
| `npm run publish`                                               | Builds and uploads to Seed Bible's own storage, with no host needed.           |

### `check`

Type-checks the project, then checks `extension.json` the way Seed Bible will when installing it: every permission is one it knows, and none that can only be optional is listed as required. It also reads your code for the `sb.*` calls that need a permission (`sb.highlights.add`, `sb.reading.position`, …). One whose permission `extension.json` doesn't declare is an error, since Seed Bible would refuse it every time. A declared permission nothing seems to use is a warning, since it only makes the install prompt longer. It reads the code as text, so it can't see a call made some roundabout way.

### `dev`

Runs your extension in a real Seed Bible, the way users will get it. It builds the bundle and rebuilds it whenever you save, serves it from `http://localhost:5174`, starts Seed Bible on `http://localhost:3002`, and opens it with a link that offers to install your extension. Approve it once; after that, reload the page to run your latest code. Seed Bible remembers the extension, and a change to `extension.json` that asks for more shows the update prompt, as a real update would.

Which Seed Bible it runs follows your project's `seed-bible` dependency, the way an Android app's `targetSdkVersion` picks the platform it's built against:

- A version range (`"seed-bible": "^1.14.0"`) runs the newest release that satisfies it. Each release gets its own cached copy, so to move to a newer Seed Bible, raise the version in `package.json` and the next `dev` uses it.
- A local path (`"seed-bible": "link:../seed-bible/packages/seed-bible"`) runs the checkout that path points into, so your own changes to Seed Bible show up immediately.
- `--seed-bible-version <range|branch>` overrides it for one run, e.g. `npm run dev -- --seed-bible-version develop` for unreleased changes. `--repo <path>` uses an existing checkout. `--port` and `--extension-port` change the two ports.

`dev` stops with an error if the chosen version is too old to install an extension from a link, instead of starting without it.

### `build`

Runs `check` and the tests, then writes `dist/standalone/index.js`: one ES module with Preact and everything else your code imports bundled in. That's the file Seed Bible loads.

### `package`: host it yourself

Writes `dist/site/`, a folder of static files that installs your extension from any static host, at any address:

- the bundle, named by its hash, so it can be cached for good;
- `extension-set.json`, the link Seed Bible installs from, which points at the bundle and pins its hash;
- an `index.html` with an "Install in Seed Bible" button;
- the host config Seed Bible needs to fetch the files (`_headers` for Cloudflare and Netlify, `.nojekyll` for GitHub Pages).

A new project can deploy it three ways: to GitHub Pages with the included `.github/workflows/deploy-pages.yml` (on every push to `main`, once the repository's Pages source is set to GitHub Actions), or with `npm run deploy:cloudflare-pages` or `npm run deploy:cloudflare-workers`. Share the hosted page. Its **Install in Seed Bible** button opens the permission prompt. `--app-url` points the install button at another Seed Bible.

### `publish`: no host needed

Runs `build`, uploads the bundle to Seed Bible's own storage, and prints the extension's link along with a ready-made install link. The link stays the same every time you publish, so everyone who installed from it gets the new version on their next visit. The first `publish` asks you to log in (an email address, then the code it emails you) and creates a long-lived key, which it prints and asks you to save as `SEED_BIBLE_RECORD_KEY`. Every later `publish`, including in CI, uses that instead. `--dry-run` shows what it would upload without uploading anything.

### How users install it

**Direct install.** Share the install link printed by `publish` or the install page created by `package`. Both open Seed Bible with `?extensionSet=<encoded set URL>&autoinstall-<id>=true`. Readers review permissions and can decline before any extension code runs. Seed Bible remembers the source of an accepted install on the device and in the user's profile. Use HTTPS for the set and bundle, or HTTP on localhost during development.

**Store install.** On the main Seed Bible site, open **Extensions → My submissions** with your existing account. [Submit the packaged files](../registry/README.md#submit-a-release) and check the same view for private feedback. An administrator reviews each release in **Admin → Extension submissions**. Approval publishes the immutable release and updates the public catalog. Direct installations continue to follow the publisher’s source. To switch, open the installed extension, choose **View store version**, review its permissions and choose **Switch to store version**.

The Seed Bible apps for iPhone and Android can't install extensions from a link, because app store rules don't let an app run code that wasn't reviewed with it. There, users only get the extensions built into Seed Bible. An extension someone installed on the website keeps working there, but doesn't load in the apps.

---

## 7. Where to go from here

- Keep the [API reference](./extension-api.md) open while you work: it lists every `sb` call, `extension.json` field, error and limit. Your editor shows the same documentation when you hover over an `sb` call.
- Read the [sandboxed example extension](../packages/sandboxed-example-extension/) for a fuller example than the starter project.
- Read the [security model](./extension-security.md) to understand what the sandbox protects users from, and what it doesn't.
- Only need to link to a passage or embed the reader, not build an extension? See the [integration reference](./integration-reference.md).
- Found something the API can't do? [Open an issue](https://github.com/HelloAOLab/seed-bible/issues) describing what you're trying to build.
