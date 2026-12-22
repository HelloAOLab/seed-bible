# Extension security model

Seed Bible runs every extension installed from a link in a sandbox, so users can try an extension without handing it their account or their data. Your extension's code runs in its own iframe, which can't see the Seed Bible page, the user's sign-in, or their data. You list the permissions your extension needs in `extension.json`, and the user approves them when installing. After that, your extension reaches the app only by sending messages to a broker in the Seed Bible page, and the broker checks each message against what the user approved.

This page is for extension developers, and for anyone deciding whether to trust an extension. It explains what the sandbox protects, how it works, what each permission allows, and what users see. To write a sandboxed extension, start with the [developer guide](./developer-guide.md) and keep the [extension API reference](./extension-api.md) open beside it.

---

## 1. Two kinds of extensions

Every extension is one of two kinds. Where the code comes from decides which, never anything the extension says about itself.

| Kind                                  | Where it comes from                                                                                                                                  | How it runs                                     | Permissions                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------- |
| **Built-in**                          | Compiled into the app from the `packages/` folder of the Seed Bible repository, after code review                                                    | In the page, with full access to the app        | Not enforced. Code review is the safeguard.                   |
| **Sandboxed** (installed from a link) | Anything loaded from a URL: a hosted extension set, an `?extensionSet=` link, an extension uploaded with `publish`, or a project running under `dev` | In its own sandboxed iframe, through the broker | Enforced: only what the manifest declares and the user grants |

An extension loaded from a URL always runs sandboxed. There's no setting that trusts a URL with full access. If your extension needs full access, contribute it to the repository as a [built-in extension](./built-in-extensions.md), where it goes through code review.

---

## 2. What the sandbox protects, and what it doesn't

The following table lists the main risks from an extension installed from a link, and how far the sandbox protects against each:

| Risk                                                  | Protected? | How                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stealing the sign-in session to take over the account | **Yes**    | The session lives on the app's origin. The extension's frame has a separate origin (§3.2) that can't read it, and no broker message returns it.                                                                                                                                                                                                                         |
| Reading data the user didn't grant                    | **Yes**    | The data never enters the frame. The broker checks every request.                                                                                                                                                                                                                                                                                                       |
| Changing the app's UI or faking a sign-in dialog      | **Yes**    | The frame can't reach the app's page. Its UI appears only in labeled frames that Seed Bible draws.                                                                                                                                                                                                                                                                      |
| Adding permissions through an update                  | **Yes**    | Permissions come from the manifest, new ones need the user's approval, and the bundle is pinned by its hash.                                                                                                                                                                                                                                                            |
| Installing itself through a shared link               | **Yes**    | Links that offer a sandboxed extension always show the consent dialog (§5.4).                                                                                                                                                                                                                                                                                           |
| Sending _granted_ data to an undeclared server        | **Partly** | The frame's Content Security Policy (§3.3) blocks `fetch` and similar requests to undeclared hosts. But browsers don't fully stop a frame from leaking data; for example, it can navigate itself to another site with the data in the address. Treat the network list as what the extension says it talks to, and treat the data it was granted as the real protection. |
| Freezing the app with an infinite loop                | **Partly** | An extension's frame usually shares the page's process. Seed Bible checks each background frame regularly, and stops an extension that misses two checks in a row for the rest of the visit and tells the user. A tight loop can still stall the page briefly before that happens.                                                                                      |
| A malicious built-in extension                        | **No**     | Built-in extensions run with full access. Code review in the repository is the safeguard.                                                                                                                                                                                                                                                                               |

The sandbox also doesn't protect against the user's own browser extensions or a compromised device.

---

## 3. How the sandbox works

### 3.1 The pieces

```
┌──────────────────────── Seed Bible page (app origin) ─────────────────────────┐
│                                                                               │
│   App state and user data  ◄──── Broker ────►  UI drawn by Seed Bible         │
│   (session, highlights, notes)      │  ▲         (toolbar buttons, pane       │
│                                     │  │          frames, Discover cards)     │
│                    MessagePort      │  │  MessagePort                         │
│              ┌──────────────────────┘  └───────────────────────┐              │
│   ┌──────────▼───────────┐                         ┌───────────▼──────────┐   │
│   │ Background frame     │                         │ View frame           │   │
│   │ (hidden iframe)      │                         │ (iframe inside pane) │   │
│   │ runs the extension's │                         │ renders the          │   │
│   │ main code: tools,    │                         │ extension's Preact   │   │
│   │ providers, effects   │                         │ UI for one pane      │   │
│   └──────────────────────┘                         └──────────────────────┘   │
│        sandbox="allow-scripts": unique opaque origin, own CSP                 │
└───────────────────────────────────────────────────────────────────────────────┘
```

The sandbox has three parts:

- **Background frame.** One hidden iframe for each installed sandboxed extension. It runs the extension's `main` function, for work that needs no visible UI: registering a toolbar button, answering Discover or chat requests, reacting to navigation. It's like the background page of a browser extension.
- **View frames.** When the extension opens a pane, a dialog, or a settings panel, Seed Bible creates a new iframe in that spot and renders one of the extension's named views in it. One extension can have several view frames open at once.
- **The broker.** Code in the Seed Bible page that owns every frame, receives every message from them, checks it against a schema and against the user's grant, and only then calls into the app. The broker is the security boundary.

### 3.2 The iframe

Each frame is created with `sandbox="allow-scripts"` and without `allow-same-origin`. That gives the frame a unique opaque origin: the browser treats it as a website with no address, unrelated to Seed Bible and to every other frame. As a result, the frame has these limits:

- It can't read the app's `localStorage`, cookies, or IndexedDB, so the sign-in session is out of reach.
- It can't touch `window.parent.document`, so it can't read or change the app's page.
- It can't navigate the top-level page, open popups, or submit forms.
- Two extensions can't see each other, because each frame's origin is different.

### 3.3 Loading the code

When it starts a sandboxed extension, Seed Bible takes these steps:

1. Seed Bible fetches the extension's bundle from the URL listed for it in the extension set.
2. It checks the bundle against the `integrity` hash in the manifest (`sha384-…`, the same format as HTML's subresource integrity; `sha256-` and `sha512-` also work). If they don't match, the extension doesn't load. This stops anyone from swapping the code at that URL after the user approved it.
3. It writes the frame's HTML: a small fixed bootstrap script and a Content Security Policy (CSP). A CSP is a list of rules the browser enforces on a page, including which servers it may contact. This policy lets the frame reach only the hosts the user approved (§4) and Google Fonts, for the app's fonts. Requests, images, media, and fonts from anywhere else are refused. The bootstrap loads the verified bundle from a `blob:` URL.

   The policy allows inline and `blob:` scripts. Pinning a single script wouldn't add protection, because the extension's own code already runs in the frame. What the policy limits is where data can go, and that part is strict.

4. It hands the frame one end of a `MessageChannel`, a private two-way pipe. All later messages go over that pipe, never over a `window.postMessage` broadcast, so the broker always knows which frame a message came from. Opaque-origin frames all report their origin as `"null"`, so an origin check alone couldn't tell them apart.

The extension bundles its own copy of Preact and `@preact/signals`. That's safe: two copies of Preact only conflict when they share one component tree, and a sandboxed extension's tree lives entirely inside its own frame.

### 3.4 How an extension is identified

A sandboxed extension's ID is where it's hosted and the ID its manifest declares, joined by `#`, like `https://example.com/extensions/#verse-art`. Where it's hosted means the folder of its bundle URL. Everything kept for an extension (its `sb.storage`, its `sb.identity`, the notes it added, its grant, the set it came from, and its tools' IDs) is kept under that ID.

An extension hosted somewhere else that declares the same ID is a different extension. Installing it asks the user again, and it starts with none of the first one's data. Settings shows the declared ID next to the folder it's hosted in.

### 3.5 What the extension code looks like

The SDK entry point `seed-bible/extensions` gives your extension an `sb` object. It looks like the built-in API, but every call that reaches user data is `async` (it's a message to the broker and a reply), and app state arrives as read-only signals that the broker keeps up to date.

```tsx
import { defineExtension } from "seed-bible/extensions";
import { effect } from "@preact/signals";

export default defineExtension({
  // Runs once, in the extension's hidden background frame.
  main: async (sb) => {
    // Seed Bible draws the button; the click comes back as an event.
    await sb.tools.registerToolbarTool({
      id: "my-tool",
      title: { key: "tool-title", defaultValue: "My Tool" },
      icon: { svg: "<svg viewBox='0 0 24 24'>…</svg>" },
      onSelect: () =>
        void sb.panes.open({
          view: "main",
          placement: "side",
          title: "My Tool",
        }),
    });

    // Needs the `reading:position` permission; without it, this stays null.
    effect(() => {
      const pos = sb.reading.position.value;
      if (pos) console.log("reading", pos.bookId, pos.chapterNumber);
    });

    // Needs `reading:navigate`; without it, this rejects with a
    // SandboxError whose code is "permission_denied".
    await sb.reading.open({ bookId: "JHN", chapter: 3 });
  },

  // Each view renders in its own frame, inside the pane Seed Bible opened.
  views: {
    main: ({ sb }) => <div>Hello from a sandboxed pane</div>,
  },
});
```

Functions passed to Seed Bible, like `onSelect`, never leave the frame. The SDK keeps them in a table and sends an ID instead. When the user clicks, Seed Bible sends back an event naming that ID.

Seed Bible owns every registration. When an extension is uninstalled, loses a permission, or stops responding, Seed Bible removes its buttons, providers, and panes itself and then deletes its frames. An extension can't forget to clean up, and a misbehaving one can't refuse to.

### 3.6 What each extension point becomes

| Built-in API                                                                       | Sandboxed equivalent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools.registerToolbarTool`, `…VerseToolbarTool`, `…QuickTool`, `…BelowReaderTool` | Same shape, but declarative. `icon` is `{ svg }`, an SVG string of up to 16 KB that Seed Bible renders as an `<img src="data:image/svg+xml…">` (SVG inside an `<img>` can't run scripts), or `{ material }`, a [Material Symbols](https://fonts.google.com/icons) name. `isVisible` is a boolean or a signal the extension owns; change it with `tool.update(patch)`. A submenu is an `items` array of plain data.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `panes.openPane({ component })`                                                    | `sb.panes.open({ view, placement, title })`. Seed Bible draws the pane's frame and title bar, labeled with the extension's name, and puts a view frame inside.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `discover.registerDiscoverProvider`                                                | `sb.discover`, with `discover()` (and the optional `search()`, which is sent what the reader types into search; a verse it returns names only the verse, and Seed Bible fills in the words from the translation, so an extension can't pass off its own text as Scripture) as async calls that time out after 5 seconds. Results are plain data that Seed Bible renders: content cards, cross-references, study notes, metadata (people, places, events and so on), videos and websites. A result's image loads only from one of the manifest's `network` hosts. A website opens its `https:` link in a new browser tab. A video plays in the app's own player (a YouTube or Vimeo embed, or a `<video>` element for a video file) only once the reader selects it; any other video link opens in a pop-up with an Open button. Either way its card always shows the link's host name, so the reader sees where it leads first. |
| `chats.registerProvider`                                                           | `sb.chats.registerProvider({ id, name, shared, respond })`, with `respond` as an async call. Needs `chat:respond`, checked again on every message. A reply is a single text message, and an extension that doesn't answer within 60 seconds stays quiet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `modals.openModal`                                                                 | `sb.modals`: a text dialog, or a view frame inside a dialog whose title bar names the extension. One at a time, and only right after the user interacts with the extension. Never a full-screen overlay without Seed Bible's frame around it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `app.toast`                                                                        | Text only, up to 300 characters, shown with the extension's name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `extensionSettings.getValue`, `meta.settings`                                      | Unchanged, and no permission needed: an extension can always read its own settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `extensionSettings.fetchWithSensitiveValues`                                       | `sb.sensitive.fetch()`. The broker sends the request through the CasualOS proxy record, and the secret never enters the frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `extensions.registerSettingsPanel`                                                 | `sb.settings.registerPanel`: a view frame on the extension's Settings tab.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PortalComponent` (embedding an `ao.bot` pattern)                                  | `sb.portals.open`, needing `embed:casualos`. Seed Bible draws a pane with the `ao.bot` iframe in it. A frame nested inside the sandbox would inherit its opaque origin, and `ao.bot` doesn't run there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Theme and language                                                                 | Sent to every frame automatically: the `--sb-*` CSS variables, the language and text direction, and the app's fonts. Sandboxed UI matches the app without asking for anything.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `context.os`, the sign-in session, the app's internal state                        | Not available. No permission grants them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Your extension can't declare `dependencies` on other extensions or export code to them. Seed Bible refuses a sandboxed extension whose manifest declares `dependencies`.

### 3.7 What every sandboxed extension gets without asking

These are safe to give every extension, which keeps the install prompt short:

- **UI contributions:** buttons, panes, and dialogs. The user sees all of these, and they're labeled with the extension's name.
- **Its own settings,** and brokered use of its sensitive settings.
- **Its own storage:** `sb.storage.get` and `sb.storage.set`, a key-value store of up to 256 KB that Seed Bible keeps for it. Opaque-origin frames can't use `localStorage`, so this takes its place.

  The store is kept on the device. While the user is signed in, it's also synced to a private record in their account, readable only by them, so it follows them to other devices. Devices are merged key by key, and the newer write wins. Deleted keys are remembered for 90 days, so an older copy can't bring them back. Signed-out use stays on the device, and each account's copy is kept apart, so one person's extension data never ends up in another person's account on a shared device. Uninstalling clears the account's copy, and other devices drop theirs when they next sync.

- **A pseudonymous user ID:** `sb.identity`, a hash of the user's real ID and the extension's ID, or `null` when the user is signed out. An extension can use it to keep per-user data on its own server without learning who the user is. It's different for every extension, so two extensions can't combine what they know about the same person.
- **Display settings:** the theme, the language, and whether the device is a phone.
- **Public Bible text,** through the Free Use Bible API: `sb.bible.chapter()`.

Registering a Discover provider is the exception: it needs `reading:position`, because each request a provider gets says which chapter is open.

---

## 4. Permissions

### 4.1 Declaring them

Declare permissions in your `extension.json`, next to the `settings` and `sensitive` fields:

```json
{
  "id": "verse-art",
  "version": "1.2.0",
  "translations": { "en": { "title": "Verse Art", "description": "…" } },
  "permissions": ["reading:position", "reading:selection", "highlights:read"],
  "optionalPermissions": ["highlights:write"],
  "network": ["api.verse-art.example"],
  "integrity": "sha384-…"
}
```

Each field controls one part of what your extension can do:

- **`permissions`** are required. The user approves all of them at install, or the extension isn't installed.
- **`optionalPermissions`** are requested later, when they're needed, with `await sb.permissions.request("highlights:write")`. This keeps the install prompt short and lets the user say yes to the extension but no to one of its features. The install dialog lists them under "Only if you agree later", so a later request isn't a surprise.

  The request resolves `true` only if everything asked for is granted. It shows a prompt only when the user is interacting with that extension: the browser reports a click or key press in the last few seconds (`navigator.userActivation`), and it was on one of the extension's own tools, or focus is inside one of its frames. Clicks elsewhere in the app don't count, and neither does anything the frame claims about itself. Otherwise the request rejects. Only one request can be open at a time. After the user declines a permission, later requests for it resolve `false` without asking until the page reloads. A granted optional permission is kept through updates that still list it, and forgotten on uninstall. A permission listed as both required and optional counts as required. `network` hosts can't be optional, because a frame's CSP is fixed when the frame is created.

- **`network`** lists every host the extension may contact with `fetch`. It goes into the frame's CSP. Hosts already named in the `sensitive` section don't need repeating.
- **`embedOrigins`** lists the HTTPS origins a reader may load in a separate pane. Declare it with `embed:external` in `permissions`. Both are required together.
- **`integrity`** pins the bundle (§3.3). `publish` fills it in.
- **`icon`** is a link to a square image shown in place of the extension's initials. It can be relative to the set, and it's kept only if it resolves to an `https:` link (or `http://localhost` during development). It's shown with an `<img>`, so it can't run code. `publish` uploads it alongside the bundle.
- **`version`** is optional. Whether an update needs the user's approval again depends on the permissions and hosts it asks for, not on its version number (§5.2).

The manifest that counts is the one in the hosted extension set, which Seed Bible reads before running any code. The bundle can't ask for anything the manifest doesn't list.

### 4.2 The permission list

Each permission has a risk level, and either **can be required** (the extension can list it under `permissions`) or is **always optional** (it can only appear under `optionalPermissions`, and the user is asked when the feature that needs it is used). A manifest that requires an always-optional permission is refused, with a message saying to move it.

**The rule:** an extension may require what it reads about the user's reading (the passage, the selection, reading history, highlights, and saves) and low-risk actions the user starts: reading aloud, copying, and showing a CasualOS view. It can also require external website access with per-origin consent and a separate reader action for each pane. Anything that changes the user's data, identifies them, reads their private writing, involves other people, or uses the microphone or camera is always optional. High-risk permissions are exactly the always-optional ones, and the consent dialog tags them **Sensitive**.

| Permission          | What it allows                                                                              | How the dialog describes it (English)                        | Risk   | Can be required |
| ------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------ | --------------- |
| `reading:position`  | The current translation, book, and chapter, kept up to date; registering Discover providers | "See which passage you're reading"                           | Low    | Yes             |
| `reading:selection` | The selected verses, and the selection in a tool's `onSelect`                               | "See which verses you select"                                | Low    | Yes             |
| `reading:navigate`  | Open a passage                                                                              | "Open passages"                                              | Low    | Yes             |
| `reading:history`   | Reading history, up to a year at a time                                                     | "See your reading history"                                   | Medium | Yes             |
| `highlights:read`   | The user's highlights, a chapter at a time                                                  | "See your highlights"                                        | Medium | Yes             |
| `highlights:write`  | Add and remove highlights, in the theme's colors (includes `highlights:read`)               | "Add and remove your highlights"                             | High   | No              |
| `notes:read`        | The user's notes, as plain text                                                             | "Read your notes"                                            | High   | No              |
| `notes:write`       | Add notes; change or delete only the ones it added (includes `notes:read`)                  | "Add notes, and change or delete the ones it added"          | High   | No              |
| `saves:read`        | The user's saves                                                                            | "See your saves"                                             | Medium | Yes             |
| `saves:write`       | Add and remove saves (includes `saves:read`)                                                | "Add and remove your saves"                                  | High   | No              |
| `profile:read`      | The user's name, picture, and real account ID                                               | "See your name and profile picture"                          | High   | No              |
| `chat:respond`      | Take part in chats; sees the messages of chats the user adds it to                          | "Read and reply to chats you add it to"                      | Medium | Yes             |
| `chat:shared`       | Also take part in shared chats, with other people's messages (includes `chat:respond`)      | "Read other people's messages in shared chats you add it to" | High   | No              |
| `friends:read`      | The friends list: names and pictures, with pseudonymous IDs                                 | "See who your friends are"                                   | High   | No              |
| `session:read`      | Who's in the shared reading session open in the current tab                                 | "See who's in the shared reading sessions you join"          | High   | No              |
| `audio:playback`    | The app's audio player: its own files, recorded narration, and text-to-speech               | "Play audio and read passages aloud"                         | Low    | Yes             |
| `clipboard:write`   | Copy text to the clipboard                                                                  | "Copy text to your clipboard"                                | Low    | Yes             |
| `embed:casualos`    | Show `ao.bot` grid and map portals in panes                                                 | "Show CasualOS maps and grids"                               | Low    | Yes             |
| `embed:external`    | Offer a website in a host-managed pane                                                      | "Show pages from {{origin}} when you choose to load them"    | Medium | Required only   |
| `device:microphone` | One recording at a time, through a dialog Seed Bible shows                                  | "Record audio with your microphone, when you press Record"   | High   | No              |
| `device:camera`     | One photo at a time, through a dialog Seed Bible shows                                      | "Take photos with your camera, when you press Take photo"    | High   | No              |
| _(network hosts)_   | Requests and images from the listed hosts                                                   | "Connect to api.verse-art.example"                           | n/a    | Required only   |

Why the permissions work this way:

- **Required means the extension is useless without it.** A verse-art extension can't work without the selection, and a chat bot can't work without seeing the chat. Asking once, at install, is the honest way to say so.
- **`chat:respond` can be required** even though it reads messages, because it only sees chats the user adds it to, one chat at a time.
- **Reading notes is always optional,** unlike reading highlights or saves, because notes are the user's own writing, often private reflection.
- **`profile:read` is always optional.** Most extensions that want per-user data need only `sb.identity` (§3.7), which needs no permission and isn't the user's real ID.
- **Write permissions include read.** Granting `highlights:write` also grants `highlights:read`, and turning off `highlights:read` in Settings also turns off `highlights:write`.
- **Writes that need an account fail when the user is signed out,** with the error code `unavailable`, rather than asking the user to sign in.
- **Text an extension writes is never treated as HTML.** Notes are read and written as plain text, and anything an extension writes is escaped.
- **Highlights need a permission even though they're public in CasualOS.** Inside the app, an extension would learn which public highlights belong to this user. That link is the private part.
- **Only notes record which extension wrote them,** with an `extension:<id>` tag. That's what lets an extension change or delete its own notes and no one else's. Highlights and saves have no field for that mark, so `highlights:write` and `saves:write` cover all of them, which is part of why they're always optional.
- **People are never identified by their real IDs.** Friends and session participants get the same kind of pseudonymous ID as `sb.identity`, so an extension can tell people apart, and even match a friend to the `sb.identity` that person's copy of the extension sees, without learning who anyone is. Friends and sessions are still always optional, because who someone knows and reads with is about other people who never agreed to anything.
- **The microphone and camera go through Seed Bible, not the frame.** Browsers allow microphone and camera access only in a page with a real origin, and a sandboxed frame's origin is opaque. So Seed Bible opens the device itself, in a dialog titled with the extension's name. Nothing is captured until the user presses the dialog's button, and the extension gets only the finished recording or photo, never a live stream. Real-time uses, such as live transcription or video calls, aren't possible from a sandboxed extension.
- **Actions the user starts need a recent interaction with the extension:** starting or resuming audio, copying, recording, and taking photos, like dialogs and permission requests (§4.1).
- **Audio plays through the app's player,** so it shows in the reader's playback controls, where the user can always pause or stop it. It ends when the user plays something else there or closes the tab. An extension can pause, seek, or stop only what it started. Audio files load in the app's page, so they must come from the manifest's `network` hosts.
- **External websites load on reader approval.** The host checks `embed:external` and the exact HTTPS origin in `embedOrigins`. The extension frame retains `frame-src 'none'`. The host labels the pane with the origin and waits for **Load website** by default. An unchecked option at install or update lets the reader skip the prompt for one site in that extension. The host checks browser activation in a visible tab and requires either a recent tool selection or focus in the calling view. A tool selection is consumed once. A delayed mount rechecks activation and the saved preference. Remounting a pane cannot replay automatic approval. A startup request still shows the prompt. The Permissions tab lets the reader reverse the choice without restarting the extension. Removing a site drops its saved choice. A separate sandboxed wrapper restricts frame navigation to that origin, including redirects. The website can run scripts with an opaque origin. It receives no Seed Bible API channel, and the sandbox blocks forms, popups and top-level navigation.
- **The website controls its own content.** For catalog installs, the release digest covers the exact declarations reviewed in the Admin pane. Direct installs use the same permission checks. Content at those addresses can change and can request other resources. The website receives the requested URL and the reader's IP address. The frame suppresses the referrer and requests credentialless loading where supported. Other browsers may attach cookies. The sandbox prevents access to reader and extension state, but a website may still recognize a visitor. See [website compatibility](./developer-guide.md#website-compatibility). An embed grant gives the extension no additional `network` hosts.
- **A CasualOS portal runs outside the sandbox.** `embed:casualos` opens an `ao.bot` iframe that Seed Bible draws, so the pattern runs on `ao.bot` with whatever `ao.bot` can do in that browser. The extension chooses the pattern and instance, can't set the query parameters Seed Bible reserves, and can only message portals it opened. It's low risk for Seed Bible's own data, which `ao.bot` can't reach, but nobody reviews the pattern itself.

### 4.3 Never available

No permission grants these, and the broker has no message for them:

- The sign-in session, `context.os`, or any direct CasualOS client.
- Signing in or out, changing the account email, or deleting the account.
- Installing, uninstalling, or configuring other extensions, or reading their data or settings.
- Adding CSS to the app, or drawing anything outside a frame Seed Bible draws.
- Changing the app's own settings, theme, or Customizations.

---

## 5. What the user sees

### 5.1 At install

Choosing **Install** in Settings → Extensions opens a dialog before any of the extension's code runs:

> **Install Verse Art?**
> Version 1.2.0 · from **verse-art.example**
>
> _Seed Bible hasn't reviewed this extension. It runs separately and only gets what's listed here._
>
> **Right away**
>
> - **Your reading:** See which passage you're reading · See which verses you select
> - **The internet:** Connect to **api.verse-art.example**
>
> **Only if you agree later**
>
> - **Your highlights, notes and saves:** Add and remove your highlights `Sensitive`
>
> Cancel · **Install**

Permissions are grouped into cards by what they reach: your reading; your highlights, notes and saves; you and the people you read with; audio and maps; your device; and the internet. High-risk permissions carry a **Sensitive** tag.

The "from" line shows the host of the bundle URL, so a user can see when an extension called "Official Bible Tools" is served from somewhere unexpected. A bundle uploaded to Seed Bible's own storage with `publish` is the exception, because that host tells the user nothing. For those, the line names the uploader, from the public profile of their account ("a Seed Bible User" if they haven't set a name), with their picture and a **Friend**, **Not a friend**, or **You** badge. The uploader chooses that name, so it says who published the extension, not that they're trustworthy.

When an extension asks for an optional permission while running, the dialog shows the extension's tile, a sentence naming what it wants ("Verse Art wants access to your highlights"), what it will be able to do, and up to three sensitive things it still won't be able to do. The user chooses **Not now** or **Allow**. The answer covers the whole request; the user can't grant part of it.

### 5.2 Updates

When a new version asks for nothing new, it updates without a prompt. When it asks for anything new (a permission, a network host or an embedded website origin), Seed Bible shows a dialog, "Verse Art wants new permissions", listing only what's new, with **Cancel** and **Allow**. The new version runs only if the user chooses **Allow**. If they cancel, the candidate version does not run. A store installation keeps the previously approved working release.

### 5.3 Managing permissions

Every extension in Settings → Extensions has its own page. Before it's installed, the page shows what the extension can do, in the same cards as the install dialog, and an **Install** button. After it's installed, the page has these tabs:

- **About.** On a phone, **Uninstall** is on this tab. On a computer, it sits beside the extension's name.
- **Settings,** when the extension has any.
- **Permissions,** for a sandboxed extension that's running. What the extension needs to work at all, and the hosts it can contact, are marked **Needed**. Each optional permission has a switch. Changing a switch saves the grant and restarts the extension with exactly the new set, and a banner confirms the change. Uninstalling is the only way to take away something marked Needed.

Readers can open **Extensions** on desktop or **Settings → Extensions** on mobile. They can search localized titles and descriptions, combine a category with an installation filter, and return from details without losing the search. A direct install keeps its publisher source until the reader chooses to switch to the store release.

The reader loads [a static catalog](extension-registry.md) and promotional images for discovery. Featured placement does not grant verification or permission to run code. The details page checks the selected manifest. Installation requires a current listing, matching immutable release and the usual permission checks.

With `EXTENSION_REGISTRY_URL` unset, the reader uses built-in picks. A successful empty catalog removes all registry picks and offers. If a refresh fails, readers can retry while browsing the last valid catalog or bundled defaults. A cached listing alone cannot authorize an installation. Hidden or unlisted installations can still be removed under **Installed**, even if the original registry is unavailable.

Grants are saved with the user's installed extensions, on the device and in their profile, so approving on one device carries to the others, and turning a permission off on one device isn't undone by another.

### 5.4 Links that offer an install

Three kinds of link can name extensions to install. For sandboxed extensions, all three stop at the consent dialog:

- **`?autoinstall-<id>=true`** opens the consent dialog for that extension. It never installs it without the user choosing **Install**.
- **A shared `?customization=` link** that names extensions to install shows the consent dialog for each sandboxed one. If the user cancels, the dialog appears again the next time the customization is applied.
- **`?extensionSet=<url>`** loads a hosted set for that visit without adding it to public discovery. Combined with `autoinstall-<id>=true`, it opens that extension's consent dialog. With the set named in the link, `<id>` can be the ID the extension declares; without it, a sandboxed extension is offered only for its full ID, including where it's hosted (§3.4).

Sets load only over `https:` (or from `localhost`, for development) and without cookies. After the user installs an extension from a set, Seed Bible remembers the set's URL, on the device and in the profile, so the extension loads again on later visits and other devices. Uninstalling forgets it.

`autoinstall: true` in a manifest is ignored for sandboxed extensions.

---

## 6. Developer tools

These tools check your extension against the sandbox's rules while you build it:

- **`create-seed-bible-extension`** generates a sandboxed project: `defineExtension` from `seed-bible/extensions`, a `permissions` array in `extension.json`, and a test that uses `createTestHost` from `seed-bible/extensions/testing`. The test host runs the extension through the real SDK against a stand-in for the app, and checks every call against the permissions the test grants. The app and the test host read the permission each call needs from the same table, and the command-line tools are tested against it, so they agree.
- **`seed-bible-extension-scripts dev`** serves the extension from `localhost` and opens Seed Bible with an `?extensionSet=` link to it. You find a missing permission on your own machine, not in a user's bug report. The consent dialog appears once, and the grant is remembered like any other.
- **`check`** reads your code for `sb.*` calls. A call whose permission isn't declared is an error, and a declared permission nothing uses is a warning. `build` and `publish` run it for you.
- **`build`** produces the sandbox bundle, with Preact deduplicated, so a project on a different Preact version than Seed Bible's still works. **`package`** writes the same bundle as static files for any host. **`publish`** uploads it to Seed Bible's storage and fills in `integrity`.
- **Errors are explicit.** A call without permission rejects with a `SandboxError` whose `code` is `"permission_denied"`, never a silent `undefined`.
- A view that fails to load or render is reported in the console with the extension's ID, instead of leaving a blank pane.

A project written with `registerExtension` from `seed-bible` is a [built-in extension](./built-in-extensions.md). A project that imports `seed-bible/extensions` always runs sandboxed; there's no option to run it in the page.
