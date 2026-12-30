# Seed Bible Extension API Reference

This is the reference for everything a third-party (sandboxed) extension can call. It lists every part of the `sb` object, what each call takes and returns, which permission it needs, and how it can fail. It also covers `extension.json` and the test helper.

If you haven't built an extension before, start with the [quick start](./developer-guide.md#1-quick-start) in the developer guide, then §4 of the guide, which walks through the same API by example. For _why_ things work the way they do (why your code runs in an iframe, why some permissions can't be required), see [`extension-security.md`](./extension-security.md).

This document covers extensions written with `defineExtension` from `seed-bible/extensions`. That's every extension installed from a link. Built-in extensions, which are compiled into Seed Bible from its repository and use `registerExtension`, are trusted and get the app's full internal state instead; that's covered in [Built-in extensions](./built-in-extensions.md), not here.

---

## Contents

1. [Conventions that apply everywhere](#1-conventions-that-apply-everywhere)
2. [`defineExtension` and views](#2-defineextension-and-views)
3. [The `sb` object](#3-the-sb-object)
   - [`sb.extensionId`](#sbextensionid) · [`sb.permissions`](#sbpermissions) · [`sb.i18n`](#sbi18n) · [`sb.app`](#sbapp) · [`sb.identity`](#sbidentity)
   - [`sb.tools`](#sbtools) · [`sb.panes`](#sbpanes) · [`sb.modals`](#sbmodals)
   - [`sb.storage`](#sbstorage) · [`sb.settings`](#sbsettings) · [`sb.sensitive`](#sbsensitive)
   - [`sb.reading`](#sbreading) · [`sb.bible`](#sbbible) · [`sb.history`](#sbhistory)
   - [`sb.highlights`](#sbhighlights) · [`sb.notes`](#sbnotes) · [`sb.saves`](#sbsaves) · [`sb.playlists`](#sbplaylists)
   - [`sb.profile`](#sbprofile) · [`sb.friends`](#sbfriends) · [`sb.session`](#sbsession)
   - [`sb.discover`](#sbdiscover) · [`sb.chats`](#sbchats)
   - [`sb.audio`](#sbaudio) · [`sb.clipboard`](#sbclipboard) · [`sb.devices`](#sbdevices) · [`sb.portals`](#sbportals)
4. [Shared types](#4-shared-types)
5. [Errors](#5-errors)
6. [Limits](#6-limits)
7. [Permissions at a glance](#7-permissions-at-a-glance)
8. [`extension.json`](#8-extensionjson)
9. [Testing with `createTestHost`](#9-testing-with-createtesthost)

---

## 1. Conventions that apply everywhere

**Imports.** Everything comes from three entry points of the `seed-bible` npm package:

```ts
import { defineExtension, SandboxError } from "seed-bible/extensions";
import { Button, BottomSheet } from "seed-bible/components"; // shared UI, optional
import { createTestHost } from "seed-bible/extensions/testing"; // tests only
```

`seed-bible/extensions` also exports the types used below (`SandboxContext`, `SandboxPermission`, `SandboxNote`, …) and two constants: `SANDBOX_PERMISSIONS` (the list of every permission name) and `SANDBOX_PERMISSION_INFO` (each permission's risk level and whether it can be required).

**Every call is a message.** Your code runs in an iframe that can't see the app. Each `sb.*` method sends a message to the app, which checks it and sends back an answer. So almost every method returns a `Promise`, even ones that look like they should be instant (like `sb.app.toast`). Always `await` them, or at least attach a `.catch`, so a refusal doesn't go unnoticed.

**Live values are signals.** Things that change while your extension runs (the reading position, the language, who's in the session) are [Preact signals](https://preactjs.com/guide/v10/signals/): objects with a `.value` that always holds the latest value. Reading `.value` inside a Preact component re-renders the component when it changes. Outside a component, use `effect` from `@preact/signals`:

```ts
import { effect } from "@preact/signals";

effect(() => {
  console.log("Now reading", sb.reading.position.value);
});
```

**Main code vs. views.** Your extension runs in two kinds of frame:

- The **background frame** runs `main` once, when the extension starts. It's hidden and lives until the extension is uninstalled or the page reloads.
- A **view frame** is created each time one of your `views` is shown: in a pane, a dialog, or your Settings tab. It's destroyed when that pane or dialog closes.

Both get the same `sb` object, but a few calls only work from the background frame, because they register something that must outlive any one pane: `sb.tools.*`, `sb.discover.registerProvider`, `sb.chats.registerProvider` and `sb.settings.registerPanel`. Calling them from a view rejects with `invalid_request`.

**"Only right after the user interacts with your extension."** Some calls show something the user didn't ask for, or start something noisy, so the app only allows them as a direct response to the user. That means: within a few seconds of the user selecting one of your tools, or while the user is clicking or typing inside one of your panes or dialogs. In practice, call them from a tool's `onSelect` or a click handler in a view. At any other time they reject with `invalid_request`. These calls are marked **Needs interaction** below.

**Ids you choose** (tool ids, pane ids, provider ids, submenu item ids) must be 1–64 characters of letters, digits, `_`, `.` or `-`. They're scoped to your extension, so they can't collide with another extension's.

**Bible references** use:

- `bookId`: a three-character uppercase book code, as in USFM: `GEN`, `PSA`, `MAT`, `JHN`, `1CO`, `REV`.
- `translationId`: the id of a translation in the [Free Use Bible API](https://bible.helloao.org), such as `BSB`.
- `chapter` / `verse`: whole numbers starting at 1 (at most 200).

One naming difference to watch for: the reading position and selected verses call the chapter `chapterNumber`, while every method you call takes `chapter`.

**Titles** (`SandboxTitle`) are either a plain string or `{ key, defaultValue }`, where `key` is looked up in your `extension.json` translations for the user's language, so the app can show it translated. Up to 120 characters (a `key` can be up to 200).

**JSON values** (`SandboxJsonValue`) are anything `JSON.stringify` can round-trip: strings, numbers, booleans, `null`, arrays and plain objects of those. No functions, `Date`s, `Map`s or class instances.

---

## 2. `defineExtension` and views

```ts
function defineExtension(definition: {
  main?: (sb: SandboxContext) => void | Promise<void>;
  views?: Record<string, (props: SandboxViewProps) => ComponentChild>;
}): SandboxExtension;
```

The module's **default export must be what `defineExtension` returns**. Seed Bible looks for it to start your extension.

- **`main`** runs once in the background frame. Register tools and providers here. If it throws (or its promise rejects), the error is logged in the console. Anything `main` registered before the error stays registered, so register your tools only once the setup they depend on has succeeded.
- **`views`** is a map from a name you choose to a Preact component. You show one by name with `sb.panes.open({ view })`, `sb.modals.open({ view })` or `sb.settings.registerPanel(view)`. A name that isn't in `views` shows "Unknown view" in the pane.

Each view component receives:

| Prop      | Type                                  | What it is                                                             |
| --------- | ------------------------------------- | ---------------------------------------------------------------------- |
| `sb`      | `SandboxContext`                      | The same API as `main` gets, for this view's frame.                    |
| `props`   | `SandboxJsonValue`                    | Whatever was passed as `props` when it was opened (`null` if nothing). |
| `surface` | `"pane"` \| `"modal"` \| `"settings"` | Where it's being shown.                                                |
| `paneId`  | `string`                              | The pane's id (for a dialog or settings panel, an id for that).        |

**Theme, fonts and language are applied for you.** Each frame's `<html>` gets the user's `lang` and `dir`, the app's fonts are loaded, and every `--sb-*` CSS variable of the active theme is defined, so `color: var(--sb-font-color)` and `background: var(--sb-background)` match the app and follow it when the user switches to dark mode. The page background and text color are already set this way, and your own CSS can override them.

**Import CSS as usual.** The frame can't load a separate stylesheet file, so `seed-bible-extension-scripts` puts every CSS file your code imports (`import "./panel.css"`) inside the bundle, and adds it to the frame's page before your code runs. Inline `style` props work too.

**Seed Bible's shared components bring their own styles.** Import them from `seed-bible/components` (`Button`, `CloseButton`, `BottomSheet` and the rest) and they look the way they do in the app, in the user's theme.

```tsx
export default defineExtension({
  main: async (sb) => {
    await sb.tools.registerToolbarTool({
      id: "hello",
      title: "Hello",
      icon: { material: "waving_hand" },
      onSelect: () =>
        void sb.panes.open({
          view: "hello",
          placement: "side",
          title: "Hello",
        }),
    });
  },
  views: {
    hello: ({ sb }) => (
      <p>{sb.i18n.t("greeting", { defaultValue: "Hello!" })}</p>
    ),
  },
});
```

---

## 3. The `sb` object

Each entry below says which permission it needs (if any), whether it's main-code only, and whether it needs a user interaction. "Rejects with `x`" means the promise rejects with a [`SandboxError`](#5-errors) whose `code` is `x`. Every call can also reject with `invalid_request` if its arguments are the wrong shape or out of range; that isn't repeated for each one.

### `sb.extensionId`

```ts
readonly extensionId: string;
```

The id Seed Bible knows your extension by: the folder its bundle is hosted in, then `#`, then the `id` from `extension.json`. For example `https://example.com/extensions/#verse-art`. Two copies of an extension with the same `id` hosted in different places are different extensions, with separate storage and permissions.

### `sb.permissions`

Where your extension stands on permissions, and a way to ask for optional ones. See [§4 of the developer guide](./developer-guide.md#asking-for-optional-permissions) for when to use optional permissions.

```ts
permissions: {
  granted: ReadonlySignal<readonly SandboxPermission[]>;
  optional: readonly SandboxPermission[];
  has(permission: SandboxPermission): boolean;
  request(permissions: SandboxPermission | SandboxPermission[]): Promise<boolean>;
};
```

- **`granted`**: what the user has granted right now, including what those imply (`highlights:write` includes `highlights:read`, for example). Updates when the user grants something.
- **`optional`**: what your `extension.json` lists under `optionalPermissions`.
- **`has(permission)`**: `true` if it's granted right now.
- **`request(permissions)`**: **Needs interaction.** Asks the user for one or more optional permissions in one dialog. Resolves:
  - `true`, without asking, if everything is already granted;
  - `true` if the user agrees, `false` if they decline;
  - `false`, without asking, if the user already declined one of them since the page loaded.

  Rejects with `invalid_request` if a permission that isn't granted yet isn't listed under `optionalPermissions`, or if it isn't a response to the user. Rejects with `limit_exceeded` if a request from your extension is already showing.

When the user turns an optional permission off in Settings, your extension is restarted with the new set. So check `has()` when a feature runs, rather than once at startup.

### `sb.i18n`

Translations, through [i18next](https://www.i18next.com), the translator Seed Bible itself uses. `t` is i18next's own `t`, so [its documentation](https://www.i18next.com/translation-function/essentials) applies as it stands. The one difference: it reads your extension's strings unless you name another set.

```ts
i18n: {
  language: ReadonlySignal<string>;           // e.g. "en", "es"
  direction: ReadonlySignal<"ltr" | "rtl">;
  t(key: string, options?: Record<string, unknown>): string;
};
```

**Your own strings** come from the `translations` section of `extension.json`. `t` looks `key` up in the current language, falls back to `en`, then to `defaultValue`, then to the key itself. The other options fill in `{{name}}` placeholders:

```ts
sb.i18n.t("verses-found", { defaultValue: "Found {{count}} verses", count: 3 });
```

**Plurals.** With a `count`, a `key_one` or `key_other` string wins over `key`, picked by the language's rules:

```json
"verses-found_one": "Found {{count}} verse",
"verses-found_other": "Found {{count}} verses"
```

**Seed Bible's own strings** are the `seed-bible` set, so a button can say "Close" the way the app does, in every language the app has:

```ts
sb.i18n.t("close", { ns: "seed-bible", defaultValue: "Close" });
```

Always pass `defaultValue` for these. Seed Bible's keys aren't part of this API: one can be renamed or removed, and your extension then shows `defaultValue` instead of the bare key. The two sets never mix: without `ns`, `t` only reads your strings, even when a key exists only in Seed Bible's.

**In a view**, the `useI18n` hook gives the same `t`: `useI18n(sb.extensionId)` for your strings, and `useI18n()` for Seed Bible's. Seed Bible's shared components use the same hook, so they show the user's language too.

```tsx
import { useI18n, type SandboxViewProps } from "seed-bible/extensions";

function Toolbar({ sb }: SandboxViewProps) {
  const { t } = useI18n(sb.extensionId);
  return <p>{t("verses-found", { count: 3 })}</p>;
}
```

`t` reads the current language each time, so calling it inside a component re-renders it in the new language when the user switches.

An older form, `sb.i18n.t(key, "Default text", values)`, still works, for extensions written before `t` became i18next's. The hook's `t` only takes the options form.

**Keys can't contain `:`.** The translator reads `a:b` as the key `b` in a set of strings named `a`, so the string is never found. A `.` is fine. Inside a string, `$t(other-key)` is replaced with that key's text.

### `sb.app`

```ts
app: {
  isMobile: ReadonlySignal<boolean>;
  toast(message: string): Promise<void>;
};
```

- **`isMobile`**: whether the app is in its phone layout. Your frame's `<html>` carries the same answer as `data-sb-app-layout="mobile"` or `data-sb-app-layout="desktop"`, so CSS can follow it with `:where(html[data-sb-app-layout="mobile"]) .your-class` instead of checking the frame's width.
- **`toast(message)`**: shows a short, temporary message (1–300 characters), prefixed with your extension's name so the user knows where it came from.

### `sb.identity`

```ts
identity: ReadonlySignal<string | null>;
```

An id for the signed-in user that's **the same every time for your extension, but different for every extension, and not the user's real account id**. Use it to keep per-user data on your own server without learning who the user is. `null` when signed out. Needs no permission.

A friend's or session participant's `id` (see [`sb.friends`](#sbfriends) and [`sb.session`](#sbsession)) is built the same way, so it matches that person's own `sb.identity` in your extension.

### `sb.tools`

Buttons in the app's toolbars. **Main code only.** No permission needed to register one.

```ts
tools: {
  registerToolbarTool(tool: SandboxToolOptions): Promise<SandboxToolHandle>;
  registerVerseToolbarTool(tool: SandboxToolOptions): Promise<SandboxToolHandle>;
  registerQuickTool(tool: SandboxToolOptions): Promise<SandboxToolHandle>;
  registerBelowReaderTool(tool: SandboxToolOptions): Promise<SandboxToolHandle>;
};
```

| Method                     | Where the button appears                               |
| -------------------------- | ------------------------------------------------------ |
| `registerToolbarTool`      | The reader's main toolbar.                             |
| `registerVerseToolbarTool` | The toolbar that appears when the user selects verses. |
| `registerQuickTool`        | The row of compact icons above the reader.             |
| `registerBelowReaderTool`  | Below the chapter text.                                |

**`SandboxToolOptions`:**

| Field        | Type                                   | Notes                                                                                                                           |
| ------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | `string`                               | Required. Registering again with the same id replaces the tool.                                                                 |
| `title`      | `SandboxTitle`                         | Required. The button's label or tooltip.                                                                                        |
| `icon`       | `SandboxIcon`                          | Required. `{ material: "palette" }` (a [Material Symbols](https://fonts.google.com/icons) name) or `{ svg: "<svg …>…</svg>" }`. |
| `priority`   | `number`                               | Optional. Lower comes first; defaults to 500. Clamped to 200–999, so your tools always come after the app's own.                |
| `isVisible`  | `boolean` \| `ReadonlySignal<boolean>` | Optional. Pass a signal and the button shows and hides as it changes.                                                           |
| `isDisabled` | `boolean` \| `ReadonlySignal<boolean>` | Optional. Same, for greying it out.                                                                                             |
| `onSelect`   | `(context) => void \| Promise<void>`   | Called when the user selects it. `context.selection` holds the selected verses, and is empty without `reading:selection`.       |
| `items`      | `SandboxToolItemOptions[]`             | A submenu, instead of `onSelect` (giving both throws). 1–20 items, each `{ id, title, icon?, isDisabled?, onSelect }`.          |

An SVG icon is shown inside an `<img>`, where it can't run scripts or load anything; it must start with `<svg` and be at most 16 KB.

**`SandboxToolHandle`:**

- **`update(patch)`**: changes any field except `id` and `onSelect`. Passing `items` replaces the whole submenu, handlers included.
- **`unregister()`**: removes the button.

An extension can have at most **20 tools**; registering a 21st rejects with `limit_exceeded`. Selecting a tool counts as a user interaction, so `onSelect` can open dialogs, copy to the clipboard, ask for permissions and so on.

```ts
import { signal } from "@preact/signals";

const following = signal(false);
await sb.tools.registerQuickTool({
  id: "follow",
  title: { key: "follow", defaultValue: "Follow along" },
  icon: { material: "sync" },
  isDisabled: following, // updates the button as `following` changes
  onSelect: () => {
    following.value = true;
  },
});
```

### `sb.panes`

Panes are the app's resizable windows. You choose which of your `views` goes inside; the app draws the frame around it (title, close button, and a badge with your extension's name).

```ts
panes: {
  open(options: SandboxPaneOptions): Promise<SandboxPaneHandle>;
  close(paneId: string): Promise<void>;
};
```

**`SandboxPaneOptions`:**

| Field       | Type                                       | Notes                                                                                                                                 |
| ----------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `view`      | `string`                                   | Required. A key of your `views`.                                                                                                      |
| `placement` | `"side"` \| `"floating"` \| `"fullscreen"` | Required.                                                                                                                             |
| `title`     | `SandboxTitle`                             | Required.                                                                                                                             |
| `props`     | `SandboxJsonValue`                         | Optional. Handed to the view. At most 64 KB as JSON.                                                                                  |
| `id`        | `string`                                   | Optional. Opening with an id that's already open replaces that pane's content (with the new `props`) instead of opening a second one. |
| `width`     | `number`                                   | Optional, in pixels (120–4000). Defaults to 480 if only `height` is given.                                                            |
| `height`    | `number`                                   | Optional, in pixels (80–4000). Defaults to 320 if only `width` is given.                                                              |

**`SandboxPaneHandle`:**

- **`paneId`**: the pane's id, for `sb.panes.close`.
- **`close()`**: closes it.
- **`onClose(listener)`**: called once when the pane closes, whether your code or the user closed it.

`close` rejects with `not_found` if the pane isn't open (or isn't yours). An extension can have at most **5 panes** open at once (CasualOS portals count); opening a sixth rejects with `limit_exceeded`. Panes can be opened from main code or from a view.

### `sb.modals`

Dialogs in front of the app, titled "_Your extension's name_: _title_". **Needs interaction.** One at a time: opening a second while one is showing rejects with `limit_exceeded`.

```ts
modals: {
  alert(dialog: { title: string; message: string }): Promise<void>;
  open(dialog: { title: string; view: string; props?: SandboxJsonValue }): Promise<void>;
};
```

- **`alert`** shows a message (1–2,000 characters) with an OK button.
- **`open`** shows one of your `views` in the dialog, with `surface: "modal"`.

Both resolve when the dialog closes. To close an `open` dialog from inside its view, there's no API for that; the user closes it.

### `sb.storage`

A small key/value store that belongs to your extension. The frame has no `localStorage`, so use this instead. No permission needed.

```ts
storage: {
  get<T extends SandboxJsonValue = SandboxJsonValue>(key: string): Promise<T | null>;
  set(key: string, value: SandboxJsonValue): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
};
```

- Keys are 1–200 characters. Values are any JSON value. `get` resolves `null` for a key that isn't set.
- Everything together must fit in **256 KB** (as JSON). A `set` that would go over rejects with `limit_exceeded`.
- While the user is signed out, `set` and `remove` also reject with `limit_exceeded` if the browser can't save (its storage is full or blocked), and the stored value stays as it was.
- **Signed in:** it syncs to a private record in the user's account, so it follows them to their other devices. If two devices write the same key, the later write wins.
- **Signed out:** it stays on this device.
- It's deleted everywhere when the user uninstalls your extension.

Don't store secrets the user types in here: use [sensitive settings](#sbsensitive) instead, which your code never sees.

### `sb.settings`

Your extension's settings, declared in the `settings` section of `extension.json` (see [§8](#8-extensionjson)). The user changes them on your extension's Settings tab.

```ts
settings: {
  get(key: string): Promise<string | number | boolean | null>;
  registerPanel(view: string): Promise<void>;
};
```

- **`get(key)`**: the setting's current value. That's the user's own value if they set one, else the default from the Customization they're using, else the `default` in `extension.json`, else `null`. Always `null` for a sensitive setting (its value never reaches your code) or a key you didn't declare. No permission needed.
- **`registerPanel(view)`**: **Main code only.** Shows one of your `views` on your extension's Settings tab (with `surface: "settings"`), for settings UI the generated form can't express. Calling it again replaces the panel.

Settings aren't pushed to you when they change; read them again when you need them (for example, when a pane opens).

### `sb.sensitive`

Sends an HTTPS request with the user's sensitive settings (API keys, tokens) filled in **by the server**, so the values never enter your extension. No permission needed, beyond declaring the destination in `extension.json` (see [§8](#sensitive-settings)).

```ts
sensitive: {
  fetch(request: {
    url: string;
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD"; // default "GET"
    body?: unknown;   // sent as JSON; a string is sent as-is; ignored for GET/HEAD
    proxy?: string;   // which `sensitive` entry, if several declare this host
  }): Promise<{ status: number; ok: boolean; contentType: string | null; body: string }>;
};
```

- `url` must be `https:` on a host your `sensitive` section declares. If the user pointed that entry at a different host when saving their values, the request goes there instead, with your URL's path and query.
- It resolves for any HTTP status, like `fetch`; check `ok` or `status`. `body` is the response as text (call `JSON.parse` yourself).
- Rejects with `unavailable` when it can't be sent. The message starts with a reason: `signed_out`, `not_set` (the user hasn't entered the values yet), `unknown_destination` (no `sensitive` entry declares that host), `ambiguous_destination` (several do; pass `proxy`), `invalid_url`, `not_loaded` (the user's sensitive settings couldn't be loaded) or `request_failed`.
- Rejects with `limit_exceeded` if the response is larger than 1 MB.

```ts
const response = await sb.sensitive.fetch({
  url: "https://api.example.com/v1/lookup",
  method: "POST",
  body: { reference: "JHN 3:16" },
});
if (response.ok) {
  const data = JSON.parse(response.body);
}
```

### `sb.reading`

What the user is reading, and a way to take them somewhere.

```ts
reading: {
  position: ReadonlySignal<SandboxReadingPosition | null>;
  selection: ReadonlySignal<SandboxSelectedVerse[]>;
  open(ref: { bookId: string; chapter: number; verse?: number }): Promise<void>;
};
```

| Member      | Permission          | Notes                                                                                                                                                             |
| ----------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `position`  | `reading:position`  | `{ translationId, bookId, chapterNumber }` of the reader in view. Each field can be `null` (nothing open yet). The whole signal is `null` without the permission. |
| `selection` | `reading:selection` | The verses the user has selected, as `{ translationId, bookId, chapterNumber, verse }`. Always empty without the permission.                                      |
| `open(ref)` | `reading:navigate`  | Moves the reader to a book and chapter, and scrolls to `verse` if given. Rejects with `permission_denied` without it.                                             |

### `sb.bible`

Public Bible text, commentaries and datasets from the [Free Use Bible API](https://bible.helloao.org). No permission needed.

```ts
bible: {
  // Translations
  translations(): Promise<SandboxTranslation[]>;
  books(ref: { translationId: string }):
    Promise<{ translation: SandboxTranslation; books: SandboxBook[] }>;
  chapter(ref: { translationId: string; bookId: string; chapter: number }):
    Promise<SandboxChapter>;

  // Search
  search(query: SandboxSearchQuery): Promise<SandboxSearchResults>;

  // Commentaries
  commentaries(): Promise<SandboxCommentary[]>;
  commentaryBooks(ref: { commentaryId: string }):
    Promise<{ commentary: SandboxCommentary; books: SandboxCommentaryBook[] }>;
  commentaryChapter(ref: { commentaryId: string; bookId: string; chapter: number }):
    Promise<SandboxCommentaryChapter>;
  commentaryProfiles(ref: { commentaryId: string }): Promise<SandboxCommentaryProfile[]>;
  commentaryProfile(ref: { commentaryId: string; profileId: string }):
    Promise<SandboxCommentaryProfile & { content: string[] }>;

  // Datasets, such as cross-references
  datasets(): Promise<SandboxDataset[]>;
  datasetBooks(ref: { datasetId: string }):
    Promise<{ dataset: SandboxDataset; books: SandboxDatasetBook[] }>;
  datasetChapter(ref: { datasetId: string; bookId: string; chapter: number }):
    Promise<SandboxDatasetChapter>;
};
```

**Translations.** `translations()` lists every translation the user can pick from. `books()` lists a translation's books in its own order, and `chapter()` loads one chapter:

- `verses` is each verse as plain text, without headings. Use it when you only need the words.
- `content` is the chapter in reading order: `heading`, `lineBreak` (a paragraph or stanza break), `hebrewSubtitle` (a psalm's superscription) and `verse` pieces. Use it to lay the chapter out. Each verse and subtitle lists the ids of its `footnotes`, so you know where to put each footnote's mark.
- `next` and `previous` are the chapters either side, crossing into the next or previous book (`{ bookId: "EXO", chapter: 1 }` after Genesis 50). They're null at either end of the Bible.

```ts
const { books } = await sb.bible.books({ translationId: "BSB" });
const first = books[0];
if (!first) throw new Error("No books in this translation");
const ref = { bookId: first.id, chapter: first.firstChapterNumber };
const chapter = await sb.bible.chapter({ translationId: "BSB", ...ref });
// Read on: chapter.next is where the next call goes.
```

**Search.** `search()` finds verses in one translation, by words (`"living water"`) or by reference (`"John 4:10"`), best match first. Narrow it to a book with `bookId`, and to one chapter of that book with `chapter`. Results come a page at a time: `perPage` (1–50, default 10) to a page, and `page` from 1 to 100. `found` is how many verses match in all, so `Math.ceil(found / perPage)` is the number of pages.

```ts
const { results, found } = await sb.bible.search({
  translationId: "BSB",
  query: "living water",
  bookId: "JHN",
});
for (const { reference, text } of results) console.log(reference, text);
```

An empty query, or a `chapter` without a `bookId`, is refused with `invalid_request`.

**Offline.** Translations the user has downloaded are read from their device, so with no connection:

- `translations()` still answers, with the translations the app already knows about. Each has `downloaded: true` if it can be read now.
- `books()` and `chapter()` work for downloaded translations, and reject with `unavailable` for anything else.
- Search runs on Seed Bible's search server, so it rejects with `unavailable`, even for downloaded translations.
- Commentaries and datasets can't be downloaded, so those calls reject with `unavailable` (unless the same thing was already loaded this session).

**Commentaries** have notes on chapters and verses (`commentaryChapter`), and some have articles about people, places and topics (`commentaryProfiles`, then `commentaryProfile` for one article's paragraphs). **Datasets** are verse-level data; `open-cross-ref` is cross-references. `datasetChapter` lists each verse that has entries, with the passages it points to (each with a relevance `score` when the dataset has one).

Every call rejects with `unavailable` if what it asks for can't be loaded: offline, or an id or chapter that doesn't exist. Ids that can't be ids (`"../x"`) are refused with `invalid_request` before anything is fetched.

### `sb.history`

**Needs `reading:history`.**

```ts
history: {
  list(range: { from: number; to: number }): Promise<SandboxReadingEvent[]>;
};
```

The user's reading history between `from` and `to` (milliseconds since 1970, as from `Date.now()`). `to` can be at most a year after `from`. Each event is one sitting with one chapter: `{ bookId, chapter, start, end }`, with `start` and `end` in milliseconds. At most 5,000 events are returned.

### `sb.highlights`

The user's verse highlights. Reading needs **`highlights:read`**; adding and removing need **`highlights:write`** (which can only be optional).

```ts
highlights: {
  colors(): Promise<string[]>;
  list(ref: { translationId: string; bookId: string; chapter: number }): Promise<SandboxHighlight[]>;
  add(ref: { translationId; bookId; chapter; verses: number[]; colorId: string }): Promise<void>;
  remove(ref: { translationId; bookId; chapter; verses: number[] }): Promise<void>;
};
```

- **`colors()`** (no permission): the highlight color ids the current theme offers. Use one of these as `colorId`; any other rejects with `invalid_request`.
- **`list(ref)`**: the chapter's highlights, each `{ verse, colorId }`, where `verse` is a single verse number or an inclusive `[start, end]` range.
- **`add(ref)`**: highlights 1–200 verses in one color.
- **`remove(ref)`**: removes the highlight from those verses.

### `sb.notes`

The user's notes on a chapter. Reading needs **`notes:read`**; writing needs **`notes:write`**. Both can only be optional, because notes are private writing.

```ts
notes: {
  list(ref: { bookId: string; chapter: number }): Promise<SandboxNote[]>;
  create(note: { translationId?: string; bookId: string; chapter: number; verses?: number[]; text: string }): Promise<{ id: string }>;
  update(note: { id: string; bookId: string; chapter: number; text: string }): Promise<void>;
  delete(note: { id: string; bookId: string; chapter: number }): Promise<void>;
};
```

- Notes are **plain text** here. Formatting in notes the user wrote is dropped when you read them; blank lines in text you write become paragraphs.
- **`list`** resolves `[]` when the user is signed out. Each `SandboxNote` is `{ id, translationId, verses, text, createdAt, updatedAt, addedByThisExtension }`. `verses` is `null` for a note on the whole chapter. `translationId` is the translation the note was written in, and `null` for notes that don't say (ones written before notes recorded it, or created without one). Every note on the chapter is listed, whatever its translation.
- **`create`** attaches the note to `verses`, or to the whole chapter if omitted. Text is 1–10,000 characters. The note is marked as your extension's, so the user can tell where it came from. Pass `translationId` when the note is about one translation's wording: Seed Bible shows it beside the note. Without it the note names no translation.
- **`update` / `delete`** only work on notes your extension created (`addedByThisExtension: true`). Others reject with `permission_denied`; an id that isn't in that chapter rejects with `not_found`.
- **Writing needs the user to be signed in.** `create`, `update` and `delete` reject with `unavailable` when they aren't, rather than prompting them to sign in.

### `sb.saves`

The user's saved verses and chapters (bookmarks). Reading needs **`saves:read`**; writing needs **`saves:write`** (which can only be optional).

```ts
saves: {
  list(): Promise<SandboxSave[]>;
  add(save: { translationId; bookId; chapter; verse?: number | [number, number]; categories?: string[] }): Promise<void>;
  remove(id: string): Promise<void>;
};
```

- **`list()`**: every save, each `{ id, translationId, bookId, chapter, verse, categories, createdAt }`. `verse` is `null` for a whole chapter, a number, or an inclusive `[start, end]` range.
- **`add(save)`**: saves a chapter, verse or range, optionally in 1–10 categories (each 1–64 characters).
- **`remove(id)`**: rejects with `not_found` if there's no save with that id.
- `add` and `remove` reject with `unavailable` when the user is signed out.

### `sb.playlists`

The user's own playlists: lists of passages, notes and links that they play through and share with other people. Reading needs **`playlists:read`**; writing needs **`playlists:write`** (which can only be optional, because a playlist the user shares shows everyone what your extension wrote into it).

```ts
playlists: {
  list(): Promise<SandboxPlaylistSummary[]>;
  get(id: string): Promise<SandboxPlaylist>;
  create(playlist: { title: string; description?: string; items?: SandboxNewPlaylistItem[] }): Promise<SandboxPlaylistSummary | null>;
  addItems(id: string, items: SandboxNewPlaylistItem[]): Promise<SandboxPlaylistSummary | null>;
};
```

- **Only the user's own playlists.** Playlists in a Custom Branding's content library, and friends' playlists, aren't listed and can't be read or changed here.
- **`list()`**: each playlist without its steps, as `{ id, title, description, itemCount, shareUrl, createdAt, updatedAt }`. `shareUrl` is the playlist's page, the link the user shares it by. Resolves `[]` when signed out. If the playlists are still loading, it waits for them, and rejects with `unavailable` if they can't be loaded, so an empty list always means there are none to show.
- **`get(id)`**: the same, plus `items`, its steps in order (see [`SandboxPlaylistItem`](#4-shared-types)). Notes come back as plain text. Rejects with `not_found` for an id that isn't one of the user's playlists.
- **`create(playlist)`**: makes a playlist with a title (1–200 characters) and up to 200 steps, saved straight away in the user's account.
- **`addItems(id, items)`**: adds 1–200 steps to the end of a playlist. Rejects with `unavailable` while the user has that playlist open in the editor, since saving there would drop what you added; try again later. A playlist can have at most 1,000 steps (`limit_exceeded`).
- **Steps** (`SandboxNewPlaylistItem`) are a `passage` (a chapter, verse or range, with an optional translation and a note), a `note` (text between passages, such as a question to think about), or a `link` (an `https:` web page or video, without a username or password in its address). Text is plain: blank lines become paragraphs, as for notes.
- **Links are shown to the user first.** If `items` has any links, Seed Bible lists each one, with its full address, and asks the user before saving anything. If they say no, the call resolves `null` and nothing is saved. Because this opens a dialog, it only works right after the user interacts with your extension (`invalid_request` otherwise). Steps without links need no confirmation, and can be written from your main code at any time.
- `get`, `create` and `addItems` reject with `unavailable` when the user is signed out, or when the playlist couldn't be saved.

```ts
const plan = await sb.playlists.create({
  title: "Advent readings",
  items: [
    {
      type: "passage",
      passage: { bookId: "ISA", chapter: 9, verse: 2, endVerse: 7 },
    },
    { type: "note", text: "What does this promise mean to you?" },
  ],
});
if (plan) {
  await sb.clipboard.writeText(plan.shareUrl);
}
```

### `sb.profile`

**Needs `profile:read`** (which can only be optional, since it identifies the user).

```ts
profile: { get(): Promise<SandboxProfile | null> };
```

Resolves `{ userId, name, pictureUrl }`, where **`userId` is the user's real account id**, or `null` when signed out. If you only need to tell users apart, use [`sb.identity`](#sbidentity) instead, which needs no permission.

### `sb.friends`

**Needs `friends:read`** (optional only).

```ts
friends: { list(): Promise<SandboxFriend[]> };
```

The user's friends, each `{ id, name, pictureUrl }`. `id` is pseudonymous like [`sb.identity`](#sbidentity): stable for your extension, not their real id, and equal to that friend's own `sb.identity` in your extension. `name` and `pictureUrl` can be `null`. Resolves `[]` when signed out.

### `sb.session`

**Needs `session:read`** (optional only).

```ts
session: {
  current: ReadonlySignal<SandboxSharedSession | null>;
}
```

The shared reading session open in the current tab, kept up to date, as `{ participants }`. `null` when there's no shared session, and always `null` without the permission. Each participant is:

| Field      | Type             | Notes                                                                                                                       |
| ---------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `id`       | `string`         | Pseudonymous, as for friends. A guest who isn't signed in gets an id for their connection, which changes if they reconnect. |
| `name`     | `string \| null` | `null` if they haven't set a name or aren't signed in.                                                                      |
| `isHost`   | `boolean`        | Whether they started the session.                                                                                           |
| `isActive` | `boolean`        | Whether they're connected right now.                                                                                        |
| `isYou`    | `boolean`        | Whether this is the user your extension is running for.                                                                     |

At most 100 participants are listed.

### `sb.discover`

Adds your content to the Discover panel, which shows material related to the chapter being read. **Main code only. Needs `reading:position`**, since your provider is told which chapter is open every time it's asked.

```ts
discover: {
  registerProvider(provider: {
    id: string;
    title: string;          // 1–100 characters
    description: string;    // up to 300 characters
    discover(request: SandboxDiscoverRequest): SandboxDiscoverResult[] | Promise<SandboxDiscoverResult[]>;
    search?(request: SandboxDiscoverSearchRequest): SandboxDiscoverSearchResult[] | Promise<SandboxDiscoverSearchResult[]>;
    onSelect?(resultId: string): void;
  }): Promise<{ unregister(): Promise<void> }>;
};
```

The app calls `discover` whenever the Discover panel needs results, with `{ providerId, translationId, bookId, chapter, language }`. Return up to 50 results, each one of:

| `type`              | Fields                                                                                                                    | Shown as                                                                                                                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `"content"`         | `id`, `title`, `description`, `reference`, and optional `verses`, `author`, `image`                                       | A card. Selecting it calls your `onSelect(id)`. (This doesn't count as a user interaction, so open a pane from it rather than a dialog.)                                                                                                                                                   |
| `"cross-reference"` | `reference`, `crossReference`                                                                                             | A link from one passage to another.                                                                                                                                                                                                                                                        |
| `"study-note"`      | `reference`, `text` (1–5,000 characters)                                                                                  | A note on the passage.                                                                                                                                                                                                                                                                     |
| `"metadata"`        | `id`, `kind`, `name`, `reference`, and optional `description`, `verses`, `aliases`, `facts`, `image`                      | A card in the section for its `kind` (People, Places, Events, Groups, Objects or Topics), listing its other names and facts. Selecting it calls your `onSelect(id)`.                                                                                                                       |
| `"video"`           | `title`, `reference`, `url`, and optional `description`, `verses`, `thumbnail`, `durationSeconds`, `author`, `playInline` | A card in the Videos section showing the author, the link's host name and the length. Selecting a YouTube, Vimeo or video-file link plays it in the reader, beside the scripture (`playInline: false` opens it in a pop-up instead); any other link opens in a pop-up with an Open button. |
| `"website"`         | `title`, `reference`, `url`, and optional `description`, `verses`, `image`, `author`                                      | A card in the Websites section showing the author and the link's host name. Selecting it opens `url` in a new browser tab.                                                                                                                                                                 |

`reference` is a [`SandboxReference`](#4-shared-types). `image` and `thumbnail` must be `https:` URLs on one of your `network` hosts, or they're dropped. `author` defaults to your extension's name.

A `metadata` result describes something the passage mentions. These sections are shared with the app's built-in providers (like Theographic's people, places and events), and come after the other sections, since a chapter can mention dozens of people. `kind` is one of `"person"`, `"place"`, `"event"`, `"group"` (a tribe, nation or party), `"object"` (like the ark or the temple) or `"topic"`. `aliases` is up to 10 other names, and `facts` up to 20 `{ label, value }` pairs, like `{ label: "Born", value: "c. 1000 BC" }`. Give `verses` so the card shows up when the reader selects one of them.

A `video` or `website` result's `url` can be on any host, but must be `https:`; a result with any other link is dropped. Because the reader leaves the app when they follow it, the card always shows the link's host name, so they can see where it goes first.

```ts
await sb.discover.registerProvider({
  id: "people",
  title: "People in the passage",
  description: "Who's who in this chapter.",
  discover: ({ bookId, chapter }) => [
    {
      type: "metadata",
      id: "nicodemus",
      kind: "person",
      name: "Nicodemus",
      description: "A Pharisee who came to Jesus by night.",
      reference: { bookId, chapter },
      verses: [1, 4, 9],
      facts: [{ label: "Group", value: "Pharisees" }],
    },
    {
      type: "video",
      title: "Overview: John",
      reference: { bookId, chapter },
      url: "https://video.example.org/watch?v=john",
      durationSeconds: 485,
      author: "Example Studio",
    },
  ],
  onSelect: (id) =>
    void sb.panes.open({ view: "person", title: "Person", props: { id } }),
});
```

If `discover` takes longer than **5 seconds**, throws, or returns something that doesn't match, your provider shows nothing for that request (the error is logged in the console). Results are data, not markup: you can't render your own UI in the Discover panel.

#### Search

A provider can also answer what the reader types into search, by adding an optional `search`. Without one, your provider only shows in the Discover panel. (If it only has search results, return `[]` from `discover`.)

The app calls `search` once typing pauses, with `{ providerId, query, translationId, language }`: `query` is what the reader typed (trimmed, up to 200 characters), and `translationId` and `language` are the translation they have open. Return up to 50 results, best match first. Any result `discover` can return works here too, plus two more:

| `type`    | Fields                                                                       | Shown as                                                                                                                                                                                                                                                         |
| --------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"verse"` | `translationId`, `bookId`, `chapter`, `verse`                                | A verse in the Verses section. Selecting it opens the verse. You name only which verse; Seed Bible looks up its words and its reference in that translation, so a result can't put words in the Bible's mouth. A verse the translation doesn't have is left out. |
| `"book"`  | `bookId`, `name` (1–100 characters), and optional `chapter`, `translationId` | A book in the Books section. Selecting it opens `chapter`, or the book's first chapter.                                                                                                                                                                          |

Results from every provider are shown together, grouped under headings: books and verses first (Seed Bible's own come before any extension's), then each kind of content. The same 5-second limit applies; a search that fails or doesn't match simply leaves your results out.

```ts
await sb.discover.registerProvider({
  id: "sermons",
  title: "Sermons",
  description: "Sermons on the passage.",
  discover: () => [],
  search: async ({ query }) =>
    (await findSermons(query)).map((sermon) => ({
      type: "content",
      id: sermon.id,
      title: sermon.title,
      description: sermon.summary,
      reference: sermon.passage,
    })),
  onSelect: (id) =>
    void sb.panes.open({ view: "sermon", title: "Sermon", props: { id } }),
});
```

### `sb.chats`

Adds a participant to the app's chats, like an assistant the user can talk to. **Main code only. Needs `chat:respond`.** Taking part in chats with other people (`shared: true`) also needs **`chat:shared`**, which can only be optional.

```ts
chats: {
  registerProvider(provider: {
    id: string;
    name: string;           // 1–100 characters, shown as the participant's name
    shared?: boolean;       // may be added to chats with other people
    respond(request: SandboxChatRequest): string | null | Promise<string | null>;
  }): Promise<{ unregister(): Promise<void> }>;
};
```

Your provider only sees chats the user adds it to. Each time it's asked to reply, `respond` gets:

- `chatId`: which chat.
- `shared`: whether other people are in it.
- `messages`: the last 100 text messages, oldest first, each `{ author, fromThisProvider, text, timeMs }`. `author` is a display name or `null`.

Return the reply as a string (at most 20,000 characters are shown), or `null` (or an empty string) to say nothing. A reply is one complete message; streaming isn't supported. If `respond` takes longer than **60 seconds** or throws, no reply is posted.

Registering with `shared: true` without `chat:shared` rejects with `permission_denied`.

### `sb.audio`

The app's own audio player. **Needs `audio:playback`.** What you play shows in the reader's playback controls, where the user can pause, scrub and stop it; it keeps playing when your pane closes, and starting it pauses whatever else the app was playing. Your extension plays one thing at a time: starting another replaces it.

```ts
audio: {
  play(url: string): Promise<{ finished: boolean }>;
  playNarration(ref: { translationId; bookId; chapter; reader?: string }): Promise<{ finished: boolean }>;
  narrators(ref: { translationId; bookId; chapter }): Promise<string[]>;
  readAloud(ref: { translationId; bookId; chapter; fromVerse?: number; toVerse?: number }): Promise<{ finished: boolean }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(position: number): Promise<void>;
  stop(): Promise<void>;
  playback: ReadonlySignal<SandboxPlayback | null>;
};
```

| Method               | Notes                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `play(url)`          | **Needs interaction.** An audio file. Must be `https:` on one of your `network` hosts, since it plays in the app's page.                                                                          |
| `narrators(ref)`     | The names of the readers who recorded this chapter. `[]` if none did.                                                                                                                             |
| `playNarration(ref)` | **Needs interaction.** The app's recorded narration, by `reader` (a name from `narrators`) or the first available. Rejects with `not_found` if the chapter has none, so fall back to `readAloud`. |
| `readAloud(ref)`     | **Needs interaction.** The app's text-to-speech, for the whole chapter or `fromVerse`–`toVerse`.                                                                                                  |
| `pause()` / `stop()` | Only ever affect what your extension is playing.                                                                                                                                                  |
| `resume()`           | **Needs interaction.**                                                                                                                                                                            |
| `seek(position)`     | Seconds, or for `readAloud`, the index of the verse to read.                                                                                                                                      |

Each `play…` method **resolves when playback ends**: `finished: true` if it played to the end, `false` if it was stopped (by you, by the user, by something else taking over that tab's player, or by the tab closing). `play`, `playNarration` and `readAloud` reject with `unavailable` if there's no reader open to play in.

`playback` holds what your extension is playing, or `null`: `{ kind, unit, isPlaying, position, duration }`, where `kind` is `"file"`, `"narration"` or `"speech"`, `unit` is `"seconds"` or (for speech) `"verses"`, and `duration` is `null` until the audio reports its length.

Unlike the app's own narration, yours doesn't highlight verses as they're read or count toward reading history. (A frame can also play audio itself with an `<audio>` element from a `network` host, without any permission, but it stops when the frame closes and has no controls in the app.)

### `sb.clipboard`

**Needs `clipboard:write`. Needs interaction.**

```ts
clipboard: { writeText(text: string): Promise<void> };
```

Copies up to 100,000 characters of text to the clipboard. Reading the clipboard isn't possible.

### `sb.devices`

The microphone and camera, through a dialog the app shows. **Needs interaction.** Your frames can't use `getUserMedia` themselves, so instead the app shows its own dialog, titled with your extension's name. The device is only on while that dialog is open, nothing is captured until the user presses the button, and you only get the result.

```ts
devices: {
  recordAudio(options?: { maxSeconds?: number }): Promise<Blob | null>;
  takePhoto(): Promise<Blob | null>;
};
```

- **`recordAudio`** needs **`device:microphone`**. Records up to `maxSeconds` (default 60, at most 300).
- **`takePhoto`** needs **`device:camera`**. Resolves a JPEG.
- Both resolve `null` if the user cancels, and reject with `unavailable` if the device can't be used (for example, the user blocked it in the browser). Only one can be open at a time (`limit_exceeded` otherwise).
- Both permissions can only be optional.

There's no live stream, so real-time uses (speech recognition while the user talks, video calls) aren't possible.

### `sb.portals`

Opens a CasualOS grid or map portal (an `ao.bot` pattern) in a pane the app draws. **Needs `embed:casualos`.**

```ts
portals: {
  open(options: SandboxPortalOptions): Promise<SandboxPortalHandle>;
};
```

**`SandboxPortalOptions`:**

| Field                   | Type                                       | Notes                                                                                                                                            |
| ----------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `portalType`            | `"grid"` \| `"map"`                        | Required.                                                                                                                                        |
| `placement`             | `"side"` \| `"floating"` \| `"fullscreen"` | Required.                                                                                                                                        |
| `title`                 | `SandboxTitle`                             | Required.                                                                                                                                        |
| `pattern`               | `{ name }` \| `{ aux: "https://…" }`       | Optional. A published pattern by name, or an `.aux` file by URL. Without one, the portal opens empty.                                            |
| `portal`                | `string`                                   | Optional. The portal's name. Defaults to `"home"`.                                                                                               |
| `inst`                  | `string`                                   | Optional. The CasualOS instance. Without it, each open gets a fresh one.                                                                         |
| `query`                 | `Record<string, string>`                   | Optional. Up to 20 extra query parameters for the pattern. Can't set `inst`, `staticInst`, `gridPortal`, `mapPortal`, `pattern` or `patternAux`. |
| `id`, `width`, `height` |                                            | As for [`sb.panes.open`](#sbpanes).                                                                                                              |

The handle has everything a [pane handle](#sbpanes) has, plus:

- **`send(message)`**: posts a JSON message (at most 64 KB) into the portal. Rejects with `unavailable` if the portal hasn't finished loading yet.
- **`onMessage(listener)`**: called with each message the pattern sends with `os.sendEmbedMessage`.

The portal isn't inside your sandbox: the pattern runs on `ao.bot`, with whatever `ao.bot` itself can do in the user's browser. Portals count toward the 5-pane limit.

---

## 4. Shared types

All of these are exported as types from `seed-bible/extensions`.

```ts
type SandboxTitle = string | { key: string; defaultValue: string };
type SandboxIcon = { material: string } | { svg: string };

interface SandboxReadingPosition {
  translationId: string | null;
  bookId: string | null;
  chapterNumber: number | null;
}

interface SandboxSelectedVerse {
  translationId: string | null;
  bookId: string;
  chapterNumber: number;
  verse: number;
}

interface SandboxVerseRef {
  bookId: string;
  chapter: number;
  verse?: number;
}

/** A passage, possibly spanning verses or chapters. Used by Discover. */
interface SandboxReference {
  bookId: string;
  chapter: number;
  verse?: number;
  endChapter?: number;
  endVerse?: number;
}

interface SandboxHighlight {
  verse: number | [number, number];
  colorId: string;
}

interface SandboxNote {
  id: string;
  translationId: string | null; // null: the note doesn't say
  verses: number[] | null; // null: the whole chapter
  text: string;
  createdAt: number | null; // ms since 1970
  updatedAt: number | null;
  addedByThisExtension: boolean;
}

interface SandboxSave {
  id: string;
  translationId: string;
  bookId: string;
  chapter: number;
  verse: number | [number, number] | null;
  categories: string[];
  createdAt: number;
}

interface SandboxPlaylistSummary {
  id: string;
  title: string | null;
  description: string | null;
  itemCount: number;
  shareUrl: string; // the playlist's page
  createdAt: number; // ms since 1970
  updatedAt: number;
}

interface SandboxPlaylist extends SandboxPlaylistSummary {
  items: SandboxPlaylistItem[];
}

type SandboxPlaylistItem =
  | {
      type: "passage";
      passage: SandboxReference;
      translationId: string | null; // null: follows the reader's translation
      note: string | null; // plain text
      noteTitle: string | null;
      compareWith: SandboxReference[]; // a compare step's other passages; else []
    }
  | { type: "note"; title: string | null; text: string }
  | { type: "link"; title: string | null; url: string };

type SandboxNewPlaylistItem =
  | {
      type: "passage";
      passage: SandboxReference;
      translationId?: string;
      note?: string; // up to 10,000 characters
      noteTitle?: string; // up to 200
    }
  | { type: "note"; title?: string; text: string } // text: 1–10,000 characters
  | { type: "link"; url: string; title?: string }; // https: only; shown to the user first

interface SandboxReadingEvent {
  bookId: string;
  chapter: number;
  start: number; // ms since 1970
  end: number;
}

interface SandboxProfile {
  userId: string; // the real account id
  name: string;
  pictureUrl: string | null;
}

interface SandboxFriend {
  id: string; // pseudonymous
  name: string | null;
  pictureUrl: string | null;
}

interface SandboxPlayback {
  kind: "file" | "narration" | "speech";
  unit: "seconds" | "verses";
  isPlaying: boolean;
  position: number;
  duration: number | null;
}
```

The `sb.bible` types:

```ts
interface SandboxTranslation {
  id: string; // "BSB"
  name: string; // In its own language
  englishName: string;
  shortName: string;
  language: string; // ISO 639-3, like "eng"
  languageName: string | null;
  languageEnglishName: string | null;
  textDirection: "ltr" | "rtl";
  website: string;
  licenseUrl: string;
  licenseNotice: string | null; // Show it with the text when it's set
  numberOfBooks: number;
  totalNumberOfChapters: number;
  totalNumberOfVerses: number;
  downloaded: boolean; // Readable with no connection
}

interface SandboxBook {
  id: string; // "JHN"
  name: string;
  commonName: string;
  title: string | null;
  order: number;
  numberOfChapters: number;
  firstChapterNumber: number;
  lastChapterNumber: number;
  totalNumberOfVerses: number;
  isApocryphal: boolean;
}

interface SandboxChapterRef {
  bookId: string;
  chapter: number;
}

interface SandboxChapter {
  translationId: string;
  bookId: string;
  chapter: number;
  verses: { number: number; text: string }[];
  content: SandboxChapterContent[];
  footnotes: SandboxFootnote[];
  next: SandboxChapterRef | null;
  previous: SandboxChapterRef | null;
}

type SandboxChapterContent =
  | { type: "heading"; text: string }
  | { type: "lineBreak" }
  | { type: "hebrewSubtitle"; text: string; footnotes: number[] }
  | { type: "verse"; number: number; text: string; footnotes: number[] };

interface SandboxFootnote {
  id: number;
  text: string;
  caller: string | null; // The mark to show, like "a"; "+" means any
  verse: number | null;
}

interface SandboxSearchQuery {
  translationId: string;
  query: string; // 1–200 characters
  bookId?: string;
  chapter?: number; // Needs bookId
  page?: number; // From 1 to 100
  perPage?: number; // 1–50, default 10
}

interface SandboxSearchResults {
  results: SandboxSearchResult[]; // Best match first
  found: number; // Matches across every page
  page: number;
}

interface SandboxSearchResult {
  translationId: string;
  bookId: string;
  chapter: number;
  verse: number;
  text: string;
  reference: string; // "John 3:16"
}

interface SandboxCommentary {
  id: string; // "adam-clarke"
  name: string;
  englishName: string;
  language: string;
  languageName: string | null;
  languageEnglishName: string | null;
  textDirection: "ltr" | "rtl";
  website: string;
  licenseUrl: string;
  numberOfBooks: number;
  totalNumberOfChapters: number;
  totalNumberOfVerses: number;
}

interface SandboxCommentaryBook {
  id: string;
  name: string;
  commonName: string;
  order: number;
  introduction: string | null;
  numberOfChapters: number;
  firstChapterNumber: number | null;
  lastChapterNumber: number | null;
  totalNumberOfVerses: number;
}

interface SandboxCommentaryChapter {
  commentaryId: string;
  bookId: string;
  chapter: number;
  introduction: string | null;
  verses: { number: number; text: string }[];
  next: SandboxChapterRef | null;
  previous: SandboxChapterRef | null;
}

interface SandboxCommentaryProfile {
  id: string;
  subject: string;
  reference: SandboxReference | null;
}

interface SandboxDataset {
  id: string; // "open-cross-ref"
  name: string;
  englishName: string;
  language: string;
  languageName: string | null;
  languageEnglishName: string | null;
  textDirection: "ltr" | "rtl";
  website: string;
  licenseUrl: string;
  numberOfBooks: number;
  totalNumberOfChapters: number;
  totalNumberOfVerses: number;
  totalNumberOfReferences: number;
}

interface SandboxDatasetBook {
  id: string;
  order: number;
  numberOfChapters: number;
  firstChapterNumber: number;
  lastChapterNumber: number | null;
  totalNumberOfVerses: number;
  totalNumberOfReferences: number;
}

interface SandboxDatasetChapter {
  datasetId: string;
  bookId: string;
  chapter: number;
  verses: {
    verse: number;
    references: (SandboxReference & { score?: number })[];
  }[];
}
```

---

## 5. Errors

When the app refuses or can't complete a call, the promise rejects with a `SandboxError`:

```ts
class SandboxError extends Error {
  readonly code:
    | "permission_denied"
    | "invalid_request"
    | "not_found"
    | "limit_exceeded"
    | "unavailable"
    | "internal";
}
```

| `code`              | What it means                                                                                                                                       | What to do                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `permission_denied` | The call needs a permission your extension doesn't have right now (or, for notes, it isn't your note).                                              | Check `sb.permissions.has()` first, or ask with `sb.permissions.request()`. |
| `invalid_request`   | The arguments are the wrong shape or out of range; a main-only call came from a view; or a call that needs a user interaction came at another time. | A bug in your code. The `message` says exactly what was wrong.              |
| `not_found`         | The thing you named doesn't exist: a pane that's closed, a note, save or playlist id, narration for a chapter that has none.                        | Handle it as an ordinary outcome.                                           |
| `limit_exceeded`    | Too many tools or panes, storage is full, a dialog is already open, a playlist is full, or a response is too large. See [§6](#6-limits).            | Free something up, or do less at once.                                      |
| `unavailable`       | Not possible right now: the user is signed out, a service failed, a device couldn't be used, there's no reader open, or a playlist is being edited. | Tell the user, and let them try again later.                                |
| `internal`          | Something went wrong in the app itself.                                                                                                             | Report it to Seed Bible.                                                    |

```ts
import { SandboxError } from "seed-bible/extensions";

try {
  await sb.notes.create({ bookId: "JHN", chapter: 3, text: "…" });
} catch (err) {
  if (err instanceof SandboxError && err.code === "unavailable") {
    void sb.app.toast(
      sb.i18n.t("sign-in-to-save", { defaultValue: "Sign in to save notes." })
    );
  } else {
    throw err;
  }
}
```

Errors thrown inside your own callbacks (a tool's `onSelect`, a provider's `discover` or `respond`) don't reach the user. They're logged to the browser console, and for providers the app treats them as "no results" or "no reply".

**If your background frame stops responding** (it crashes, or a long synchronous loop blocks it), the app notices within 45 seconds, stops your extension, and tells the user. It stays stopped until the page reloads.

---

## 6. Limits

| What                                                             | Limit                                |
| ---------------------------------------------------------------- | ------------------------------------ |
| Tools per extension                                              | 20                                   |
| Submenu items per tool                                           | 20                                   |
| Open panes and portals per extension                             | 5                                    |
| Dialogs open at once (`sb.modals`)                               | 1                                    |
| Microphone or camera dialogs open at once                        | 1                                    |
| `props` for a pane, or a portal message                          | 64 KB as JSON                        |
| `sb.storage`, all keys together                                  | 256 KB as JSON                       |
| Storage key length                                               | 200 characters                       |
| Toast message                                                    | 300 characters                       |
| Title                                                            | 120 (a translation key: 200)         |
| SVG icon                                                         | 16 KB                                |
| Note text                                                        | 10,000 characters                    |
| Playlist steps per `create` or `addItems` / in one playlist      | 200 / 1,000                          |
| Playlist title                                                   | 200 characters                       |
| Clipboard text                                                   | 100,000 characters                   |
| `sb.sensitive.fetch` response                                    | 1 MB                                 |
| `sb.history.list` range / results                                | 1 year / 5,000 events                |
| Discover results per request / time to answer                    | 50 / 5 seconds                       |
| Chat messages given to `respond` / time to answer / reply length | 100 / 60 seconds / 20,000 characters |
| Recording length                                                 | 60 s by default, 300 s at most       |
| Session participants listed                                      | 100                                  |

---

## 7. Permissions at a glance

"Required OK" means the permission can go under `permissions` in `extension.json`, so the user grants it when installing. "Optional only" means it must go under `optionalPermissions` and be asked for with `sb.permissions.request` when the feature that needs it is used; a manifest that lists it under `permissions` won't install.

| Permission          | Unlocks                                                        | Can be required | Includes          |
| ------------------- | -------------------------------------------------------------- | --------------- | ----------------- |
| `reading:position`  | `sb.reading.position`, `sb.discover.registerProvider`          | Yes             |                   |
| `reading:selection` | `sb.reading.selection`, selected verses in a tool's `onSelect` | Yes             |                   |
| `reading:navigate`  | `sb.reading.open`                                              | Yes             |                   |
| `reading:history`   | `sb.history.list`                                              | Yes             |                   |
| `highlights:read`   | `sb.highlights.list`                                           | Yes             |                   |
| `highlights:write`  | `sb.highlights.add`, `sb.highlights.remove`                    | Optional only   | `highlights:read` |
| `notes:read`        | `sb.notes.list`                                                | Optional only   |                   |
| `notes:write`       | `sb.notes.create`, `update`, `delete`                          | Optional only   | `notes:read`      |
| `saves:read`        | `sb.saves.list`                                                | Yes             |                   |
| `saves:write`       | `sb.saves.add`, `sb.saves.remove`                              | Optional only   | `saves:read`      |
| `playlists:read`    | `sb.playlists.list`, `sb.playlists.get`                        | Yes             |                   |
| `playlists:write`   | `sb.playlists.create`, `sb.playlists.addItems`                 | Optional only   | `playlists:read`  |
| `profile:read`      | `sb.profile.get`                                               | Optional only   |                   |
| `chat:respond`      | `sb.chats.registerProvider`                                    | Yes             |                   |
| `chat:shared`       | `shared: true` on a chat provider                              | Optional only   | `chat:respond`    |
| `friends:read`      | `sb.friends.list`                                              | Optional only   |                   |
| `session:read`      | `sb.session.current`                                           | Optional only   |                   |
| `audio:playback`    | `sb.audio.*`                                                   | Yes             |                   |
| `clipboard:write`   | `sb.clipboard.writeText`                                       | Yes             |                   |
| `embed:casualos`    | `sb.portals.*`                                                 | Yes             |                   |
| `device:microphone` | `sb.devices.recordAudio`                                       | Optional only   |                   |
| `device:camera`     | `sb.devices.takePhoto`                                         | Optional only   |                   |

**Needs no permission:** `sb.extensionId`, `sb.permissions`, `sb.i18n`, `sb.app`, `sb.identity`, `sb.tools`, `sb.panes`, `sb.modals`, `sb.storage`, `sb.settings`, `sb.sensitive`, `sb.bible`, `sb.highlights.colors`.

`seed-bible-extension-scripts check` (which `build` and `publish` run) reads your code for these calls and stops with an error if one needs a permission your `extension.json` doesn't declare.

---

## 8. `extension.json`

The manifest sits at the root of your project. `seed-bible-extension-scripts` validates it, and adds the `integrity` hash when it packages, publishes, or serves it with `dev`, so you don't write that yourself.

```json
{
  "id": "verse-art",
  "version": "1.2.0",
  "icon": "icon.png",
  "permissions": ["reading:selection"],
  "optionalPermissions": ["clipboard:write", "highlights:write"],
  "network": ["api.verse-art.example", "cdn.verse-art.example"],
  "settings": {
    "style": {
      "type": "string",
      "default": "watercolor",
      "enum": ["watercolor", "ink"]
    },
    "apiKey": { "type": "string", "sensitive": "verseArtApi" }
  },
  "sensitive": {
    "verseArtApi": {
      "host": "api.verse-art.example",
      "requestMapping": { "headers.x-api-key": "apiKey" }
    }
  },
  "translations": {
    "en": {
      "title": "Verse Art",
      "description": "Turn verses into shareable images.",
      "setting-style-title": "Style",
      "setting-style-option-watercolor": "Watercolor",
      "setting-style-option-ink": "Ink",
      "setting-apiKey-title": "API key",
      "sensitive-verseArtApi-title": "Verse Art service"
    }
  }
}
```

| Field                 | Notes                                                                                                                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | Required. Your extension's name, unique among your own extensions. Combined with where it's hosted to make [`sb.extensionId`](#sbextensionid).                                                                                                                                                                                   |
| `version`             | A string, such as `"1.2.0"`.                                                                                                                                                                                                                                                                                                     |
| `icon`                | A square image in your project (`.png`, `.svg`, `.webp` or `.jpg`, under 256 KB), or an `https:` link to one. Shown wherever your extension is listed and in the install dialog, instead of colored initials. `publish` uploads it, `package` copies it next to the bundle, and `check` refuses one Seed Bible couldn't show.    |
| `permissions`         | Permissions the user must grant to install. Only the "Can be required" ones from [§7](#7-permissions-at-a-glance).                                                                                                                                                                                                               |
| `optionalPermissions` | Permissions you may ask for later with `sb.permissions.request`. A permission in both lists counts as required.                                                                                                                                                                                                                  |
| `network`             | Every host your frames may contact (`fetch`, images, media, fonts), as bare hosts like `api.example.com` or `example.com:8443`. Everything else is blocked. Can't be optional.                                                                                                                                                   |
| `settings`            | Settings the user can change on your extension's Settings tab. See below.                                                                                                                                                                                                                                                        |
| `sensitive`           | Destinations for sensitive settings. See below.                                                                                                                                                                                                                                                                                  |
| `translations`        | Strings by language code. `title` and `description` name your extension in the app; other keys are yours for `sb.i18n.t` and `{ key }` titles, with `_one` and `_other` forms for [plurals](#sbi18n). Keys can't contain `:`. Required: `en` must have a `title` and a `description`, and it's the fallback for other languages. |

**A manifest that names a permission this version of Seed Bible doesn't know won't install**, rather than install without it. A sandboxed extension can't declare `dependencies`, and `autoinstall` is ignored: it's never installed without the user being asked.

**Network requests** from your frames arrive with `Origin: null`, so the server must allow that in its CORS headers (`Access-Control-Allow-Origin: *` does).

### Settings

Each key of `settings` is a setting, with one of these types:

| `type`      | Optional fields                                                                                                   | Form control                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `"string"`  | `default`; `enum` (a list of allowed values); `sensitive` (see below; can't be combined with `default` or `enum`) | Text field, or a dropdown with `enum` |
| `"number"`  | `default`; `minimum` and `maximum` (inclusive); `multipleOf` (`1` means whole numbers)                            | Number field                          |
| `"boolean"` | `default`                                                                                                         | Switch                                |

The form labels each setting from your translations: `setting-<key>-title`, `setting-<key>-description`, and for `enum` options, `setting-<key>-option-<value>`. A value the user stored that no longer fits the definition (after you change it) is ignored, and the next fallback is used.

<a id="sensitive-settings"></a>

### Sensitive settings

A string setting with `"sensitive": "<entry>"` holds something secret, like an API key. Its value is stored on the server in a CasualOS proxy record, never sent back to the browser, and never readable by your extension: `sb.settings.get` returns `null` for it. Instead, the server adds it to requests you send with [`sb.sensitive.fetch`](#sbsensitive).

Each entry of the `sensitive` section is one destination, shared by every setting that names it:

- **`host`**: where requests go (`api.example.com`, or with a port). The user can choose a different host when they save their values; your code keeps using this one in URLs, and the request is redirected.
- **`requestMapping`**: where each setting's value goes in the request, as `"<request property>": "<setting key>"`. The supported properties are:
  - `headers.authorization`: the `Authorization` header, as-is.
  - `headers.authorization.bearer`: the `Authorization` header, as `Bearer <value>`.
  - `headers.x-<name>`: a custom header such as `x-api-key`. Headers that could spoof routing or the sender (`x-forwarded-*`, `x-real-ip`, `x-original-url` and similar) aren't allowed.
  - `body.<path>`: a property of the JSON body, such as `body.client_id`.

The Settings tab labels the group with `sensitive-<entry>-title`.

---

## 9. Testing with `createTestHost`

`createTestHost` runs your extension in a unit test, against a stand-in for Seed Bible that speaks the same protocol as the app. Every call is checked against the permissions the test grants, so a missing permission fails the test the way it would fail in the app.

```ts
import { createTestHost } from "seed-bible/extensions/testing";

function createTestHost(
  extension: SandboxExtension,
  options?: TestHostOptions
): Promise<TestHost>;
```

**`TestHostOptions`:**

| Option            | Default                                  | What it does                                                                                                                          |
| ----------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `granted`         | `[]`                                     | Permissions granted from the start, as if required by the manifest.                                                                   |
| `optional`        | `[]`                                     | What the manifest lists under `optionalPermissions`.                                                                                  |
| `allowRequests`   | `true`                                   | How the "user" answers `sb.permissions.request`. `false` declines.                                                                    |
| `state`           | sensible defaults                        | The app state frames start with: `position`, `selection`, `language`, `identity`, `session`, `isMobile`, …                            |
| `translations`    | `state.strings`, for its `language` only | Your strings by language, as in the `translations` section of `extension.json`. Pass `extension.json`'s own to test what users see.   |
| `appTranslations` | none                                     | Seed Bible's own strings by language, for `ns: "seed-bible"` and shared components. Without them, each call shows its `defaultValue`. |
| `settings`        | `{}`                                     | Values for `sb.settings.get`.                                                                                                         |
| `playlists`       | `[]`                                     | The user's playlists `sb.playlists` starts with, as `SandboxPlaylist`s.                                                               |
| `approveLinks`    | `true`                                   | How the "user" answers when Seed Bible shows them links being saved to a playlist. `false` declines, so the call resolves to `null`.  |
| `answers`         | none                                     | Answers for calls the stand-in doesn't simulate, or replacements for ones it does. See below.                                         |
| `extensionId`     | `"test-extension"`                       | The value of `sb.extensionId`.                                                                                                        |

**What the stand-in simulates:** tools, panes, opening portals, toasts, `sb.reading.open`, storage, settings, the clipboard, the user's playlists (`sb.playlists`, including the links check and the 1,000-step limit), Discover and chat provider registration, and permission requests. Everything else (Bible text, highlights, notes, saves, history, profile, friends, audio, devices, modals, sensitive requests) needs an answer in `answers`, keyed by the protocol's method name. Without one, the call fails with a message telling you which method to answer:

```ts
const host = await createTestHost(extension, {
  answers: {
    "bible.datasetChapter": () => ({
      datasetId: "open-cross-ref",
      bookId: "JHN",
      chapter: 3,
      verses: [
        { verse: 16, references: [{ bookId: "ROM", chapter: 5, verse: 8 }] },
      ],
    }),
    "highlights.list": () => [{ verse: 16, colorId: "yellow" }],
  },
  granted: ["highlights:read"],
});
```

The method name is the `sb` path without the `sb.`: `sb.notes.create` is `"notes.create"`, `sb.audio.readAloud` is `"audio.readAloud"`. (`sb.modals.alert` and `sb.modals.open` are both `"modals.open"`.)

**`TestHost`** records what your extension did and lets you act as the user:

| Member                                                        | What it is                                                                                                                              |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                                                       | Settles when `main` has finished; rejects with its error.                                                                               |
| `tools`                                                       | Registered tools by id, with their current definition (title, icon, `visible`, `disabled`, `items`).                                    |
| `panes`                                                       | Open panes and portals by pane id: `{ paneId, view, options }`. `view` is `null` for a portal.                                          |
| `toasts`                                                      | Every toast message, in order.                                                                                                          |
| `opened`                                                      | Every `sb.reading.open` reference.                                                                                                      |
| `storage`                                                     | The extension's storage, as a `Map`.                                                                                                    |
| `clipboard`                                                   | Everything copied.                                                                                                                      |
| `playlists`                                                   | The user's playlists, with any your extension made or added steps to.                                                                   |
| `linkApprovals`                                               | The links the user was asked to approve before they were saved to a playlist, one list per ask.                                         |
| `calls`                                                       | Every call that passed the permission check, as `{ method, params }`.                                                                   |
| `requests`                                                    | Every permission prompt the user would have seen, with the answer.                                                                      |
| `discoverProviders`, `chatProviders`                          | The ids of registered providers.                                                                                                        |
| `granted()`                                                   | What's granted now, implied permissions included.                                                                                       |
| `selectTool(id, { itemId?, selection? })`                     | Selects a tool (or a submenu item) and waits for its handler.                                                                           |
| `setState(partialState)`                                      | Changes the app state, e.g. moves the reader with `{ position }`. A new `language` also sends that language's strings, as the app does. |
| `discover(providerId, request)`                               | Asks a Discover provider for results.                                                                                                   |
| `chat(providerId, request)`                                   | Asks a chat provider for its reply.                                                                                                     |
| `renderView(view, { props?, surface?, paneId?, container? })` | Renders a view into the test's document with its own `sb`; returns the element.                                                         |
| `flush()`                                                     | Waits until every message already sent between the extension and the stand-in has arrived.                                              |
| `dispose()`                                                   | Closes everything. Call it after each test.                                                                                             |

In the stand-in, every call counts as a user interaction, so a test doesn't have to simulate clicks to use calls marked **Needs interaction**.

```ts
import extension from "../src/main";
import { createTestHost } from "seed-bible/extensions/testing";

it("copies the selected verse reference", async () => {
  const host = await createTestHost(extension, {
    granted: ["reading:selection"],
    optional: ["clipboard:write"],
  });
  await host.ready;
  await host.selectTool("copy-ref", {
    selection: [
      { translationId: "BSB", bookId: "JHN", chapterNumber: 3, verse: 16 },
    ],
  });
  expect(host.requests).toEqual([
    { permissions: ["clipboard:write"], granted: true },
  ]);
  expect(host.clipboard).toEqual(["John 3:16"]);
  host.dispose();
});
```

For complete, working tests, see the [example extension's tests](../test/unit/sandboxed-example-extension/) and the `src/init.test.tsx` that `create-seed-bible-extension` generates.
