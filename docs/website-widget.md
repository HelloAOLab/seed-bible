# Seed Bible website widget

One `<script>` tag on your website adds a link to Seed Bible: a small, dismissible card, a badge or just an icon. Clicking it opens Seed Bible in a new tab. You can use it in two ways:

- **To link to Seed Bible.** Any website can do this. The widget says **Open in Seed Bible**, and can open the passage your page is about.
- **To offer your extension.** If your site has a Seed Bible extension, the widget says **Add to Seed Bible**. It also offers to install your extension, and can open it at the thing the visitor was looking at (for example, your article about Romans 8).

The [badge and widget builder](https://bible.helloao.org/docs/seed-bible/integrate/#add-a-badge-or-widget-to-your-website) writes the code for you, either as this script tag or as plain HTML.

Seed Bible itself can write it too: open **Share** on a passage, playlist, reading plan or your own profile, and choose **Add to a website**.

- [Linking to Seed Bible](#linking-to-seed-bible)
- [Using plain HTML instead](#using-plain-html-instead)
- [Offering your extension](#offering-your-extension)
- [Attributes](#attributes)
- [Choosing a layout](#choosing-a-layout)
- [What visitors see](#what-visitors-see)
- [Using your own words](#using-your-own-words)
- [Languages](#languages)
- [Passing state to your extension](#passing-state-to-your-extension)
- [Privacy](#privacy)
- [Making the link yourself](#making-the-link-yourself)
- [Troubleshooting](#troubleshooting)

## Linking to Seed Bible

Put this anywhere in your page:

```html
<script
  src="https://seedbible.org/widget.js"
  data-passage="ROM.8"
  async
></script>
```

`data-passage` is optional. Without it, the link just opens Seed Bible.

## Using plain HTML instead

You don't have to run our script on your site. A badge is just an image inside a link:

```html
<a href="https://seedbible.org/?book=ROM&amp;chapter=8&amp;lang=en">
  <img
    src="https://bible.helloao.org/docs/badges/open-in-seed-bible-black.svg"
    alt="Open in Seed Bible: Romans 8"
    width="194"
    height="64"
  />
</a>
```

This is also the better choice for search engines, which may not see a link that a script adds. Set `lang` to your page's language: the link then redirects permanently to that chapter's own page, so search engines count it as a link to that page. Without `lang`, the page depends on each reader's language, and the redirect is only temporary.

What plain HTML can't do is remember that a visitor closed the card, follow your page's language by itself, or show your extension's own name and icon in the visitor's language. It can float in a corner of the window, but a card closed there is back on the next page.

The [builder](https://bible.helloao.org/docs/seed-bible/integrate/#add-a-badge-or-widget-to-your-website) also makes a card, an icon and a text link, and a card or icon for the corner of the window, in your page's language where we have it (see [Languages](#languages)). The [integration reference](./integration-reference.md) lists everything a link can set, like the translation.

## Offering your extension

You need an extension published as an extension set: a JSON file listing your extension, which `seed-bible-extension-scripts package` or `publish` makes for you. See the [developer guide](./developer-guide.md) to build one. Then name your set and extension in the tag:

```html
<script
  src="https://seedbible.org/widget.js"
  data-extension-set="https://example.org/seed-bible/extensions.json"
  data-extension-id="example-commentary"
  data-state='{"passage":"ROM.8"}'
  async
></script>
```

Both `data-extension-set` and `data-extension-id` are needed. With only one of them, nothing is shown, and the browser console says why.

The widget doesn't depend on your site's framework or CSS. It draws itself inside its own [shadow DOM](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM) (a private corner of the page), so your styles can't change it, and its styles can't change your page.

If your site has a Content Security Policy, allow `https://seedbible.org` in `script-src` and `https://i.seedbible.org` in `connect-src` (for the anonymous count of times the widget is shown; it works without it). If your page isn't in English, also allow `https://bible.helloao.org` in `connect-src`, so the card can name the passage in your page's language. With `data-branding`, also allow `https://auth.seedbible.org` in `connect-src`. To offer an extension, also allow your extension set's host in `connect-src` and your icon's host in `img-src`.

## Attributes

| Attribute            | Required         | What it does                                                                                                                                                                                                                                 |
| -------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-extension-set` | For an extension | Your extension set's URL. It can be relative to the page. It must be `https:`, and it's fetched without cookies, so it must allow cross-origin requests (`Access-Control-Allow-Origin`).                                                     |
| `data-extension-id`  | For an extension | The `id` your extension declares in its `extension.json`.                                                                                                                                                                                    |
| `data-state`         | No               | A string handed to your extension when it opens. See [Passing state to your extension](#passing-state-to-your-extension). At most 2,000 characters; anything longer is left out with a warning.                                              |
| `data-passage`       | No               | The passage to open: a book's [three-letter code](./integration-reference.md#reading-parameters) and a chapter, like `ROM.8`. Add verses to highlight them: `ROM.8.28`, `ROM.8.1-4` or `ROM.8.28,31`. It works with or without an extension. |
| `data-link`          | No               | A link to open instead of a passage, such as a playlist's. See [Linking to a playlist, plan or person](#linking-to-a-playlist-plan-or-person). It must start with `https://`.                                                                |
| `data-heading`       | No               | Your own heading for this page, in place of the card's usual title. See [Using your own words](#using-your-own-words). At most 60 characters; anything longer is shortened with a warning.                                                   |
| `data-message`       | No               | Your own message for this page, in place of the card's usual description. At most 140 characters; anything longer is shortened with a warning.                                                                                               |
| `data-branding`      | No               | Your Custom Branding's ID, to always show its current name, logo and colors. See [Using your own picture and colors](#using-your-own-picture-and-colors).                                                                                    |
| `data-name`          | No               | What to call Seed Bible, such as `Grace Church Bible` for your Custom Branding: **Open in Grace Church Bible**. At most 60 characters.                                                                                                       |
| `data-logo`          | No               | The `https://` address of your logo, to show in place of the Seed Bible icon in every layout.                                                                                                                                                |
| `data-dark-logo`     | No               | Another for dark visitors, such as a white logo.                                                                                                                                                                                             |
| `data-image`         | No               | A picture for the card, in place of the Seed Bible icon. See [Using your own picture and colors](#using-your-own-picture-and-colors).                                                                                                        |
| `data-colors`        | No               | Your own colors, in place of black and white.                                                                                                                                                                                                |
| `data-layout`        | No               | `widget` (the default), `inline`, `icon-widget` or `icon-inline`: a card or just an icon, in the corner of the window or in your page. See [Choosing a layout](#choosing-a-layout).                                                          |
| `data-theme`         | No               | `light` or `dark`. Without it, the card follows the visitor's system setting.                                                                                                                                                                |
| `data-animate`       | No               | Add it to have the widget grow from the Seed Bible icon the first time it's seen. Without it, the widget is simply there. See [Animating it](#animating-it).                                                                                 |
| `data-lang`          | No               | The language to use, like `es`. Without it, the widget matches your page. See [Languages](#languages).                                                                                                                                       |

Use a different `data-state` on each page if your extension can open at different things. Several widgets can share a page: corner cards stack up from the bottom-right corner rather than covering each other, but one card per page is usually enough.

## Choosing a layout

| `data-layout`          | Shows                                                          | Where                                 | Can be dismissed |
| ---------------------- | -------------------------------------------------------------- | ------------------------------------- | ---------------- |
| `widget` (the default) | A card about your extension, or Seed Bible                     | The bottom-right corner of the window | Yes              |
| `inline`               | Only the **Add to Seed Bible** or **Open in Seed Bible** badge | Where the `<script>` tag is           | No               |
| `icon-widget`          | Only the Seed Bible icon                                       | The bottom-right corner of the window | No               |
| `icon-inline`          | Only the Seed Bible icon                                       | Where the `<script>` tag is           | No               |

- **The card** has the badge along its bottom edge on a computer. On a screen 600 pixels wide or less, like a phone's, it's a slim bar with an **Add** or **Open** button, so it covers less of your page.
- **The inline layouts** sit in a line of text the way an image does: to center one, center the text of the element around it.
- **The corner icon** always stays in view, so check that it doesn't cover anything on your page, especially on phones.
- **The icon layouts** don't say what they do, except in a tooltip on hover (which phones don't have) and to screen readers. Use them where the page around them makes it clear.

A page can use more than one:

```html
<p style="text-align: center">
  <script
    src="https://seedbible.org/widget.js"
    data-extension-set="https://example.org/seed-bible/extensions.json"
    data-extension-id="example-commentary"
    data-layout="inline"
    async
  ></script>
</p>
```

### Animating it

Add `data-animate` to draw a visitor's eye to the widget. The Seed Bible icon grows in a box just big enough for it, the way it does in the app, then the box widens, the icon slides over and the words appear. It takes about two seconds.

```html
<script
  src="https://seedbible.org/widget.js"
  data-passage="ROM.8"
  data-layout="inline"
  data-animate
  async
></script>
```

- **It plays once on each page,** when the widget comes into view, and ends as the same widget you'd have without it.
- **The card** starts as the badge in its corner, then rises from it. On a phone, the slim bar widens from its icon. The icon layouts only grow the icon.
- **Nothing on your page moves.** The finished widget's space is set aside from the start.
- **Visitors who ask their device for less motion** see the finished widget right away.

## What visitors see

Without an extension, the card shows the Seed Bible icon, a short heading that names the passage (**Read 1 Kings 10** for `1KI.10`, or **Read the Bible** without `data-passage`) and a line about Seed Bible, in [your page's language](#languages). Clicking **Open in Seed Bible** opens Seed Bible, with nothing to install or sign in to.

With an extension, the card shows your extension's icon, title and one-line description, all read from your extension set, in the visitor's language when your set has it (English otherwise). The slim bar on phones leaves out the description.

Either card has:

- **Add to Seed Bible** (or **Open in Seed Bible**), a link that opens Seed Bible in a new tab.
- A **Dismiss** button (×). Once a visitor dismisses the card, it stays hidden on your site for them, on every page. That's remembered in their browser. The other layouts have no Dismiss button, and stay even if the visitor dismissed the card.

No layout takes keyboard focus by itself. Every control can be reached with the keyboard, and is labelled for screen readers.

When a visitor clicks **Add to Seed Bible**:

1. **If they're signed out,** Seed Bible first asks them to sign in, so your extension is saved to their account. They can close that and carry on without an account. Someone who already has your extension isn't asked.
2. **If your extension isn't installed yet,** Seed Bible shows its install dialog, which says what your extension may do and the site it comes from. Nothing is installed unless they choose **Install**.
3. **If it's already installed,** there's no dialog: your extension just starts.
4. **With `data-state`, your extension receives it** (see below) and decides what to show. **Without it,** Seed Bible opens your extension's page in its Extensions list, so the visitor can see it was added and what it does.

Seed Bible then removes the link from the address bar, so reloading the tab doesn't ask, install or open anything again.

**In the Seed Bible apps for iPhone and Android,** extensions from other websites can't be added, because app store rules don't allow apps to run code they didn't ship with. If the link opens in the app, the app says so and suggests opening the link in a web browser instead.

## Linking to a playlist, plan or person

To open something other than a passage, copy its link from Seed Bible's share button and put it in `data-link`:

```html
<script
  src="https://seedbible.org/widget.js"
  data-link="https://seedbible.org/en/playlist/…/the-romans-road"
  data-heading="The Romans Road"
  data-message="Key verses in Romans about sin and salvation."
  async
></script>
```

It works for a playlist, a reading plan, a Custom Branding (a ministry's own version of Seed Bible, also on its own domain), or your own "add me as a friend" link. The easiest way is to paste the link into the [builder](https://bible.helloao.org/docs/seed-bible/integrate/#add-a-badge-or-widget-to-your-website), which looks up the title and description and writes the code.

- **Add a heading.** The script doesn't look up the title itself, so without `data-heading` the card says **Read the Bible**. A link with `book` and `chapter` in it is the exception: the card names that passage.
- **The link is opened as it is.** `data-lang` changes the widget's own words, but not the language in the link. If you use both `data-link` and `data-passage`, `data-link` is used.
- **A friend link is public.** Anyone who sees your page can use it to send you a friend request.

## Using your own words

By default the card says the same thing on every page. To say something that fits the page, add `data-heading`, `data-message` or both:

```html
<script
  src="https://seedbible.org/widget.js"
  data-extension-set="https://example.org/seed-bible/extensions.json"
  data-extension-id="example-commentary"
  data-state='{"passage":"ROM.8"}'
  data-heading="Reading Romans 8?"
  data-message="Open it in Seed Bible with our notes alongside."
  async
></script>
```

- **Leave one out** and the card uses its usual title or description for it.
- **Your extension is always named.** With your own heading, its title moves to a smaller line under the message, so visitors know what they're adding. The icon and the **Add to Seed Bible** button stay the same.
- **On phones, only the heading shows.** The slim bar has no room for the message, so put what matters most in the heading. One longer than two lines is cut off there.
- **It's for the card only** (`data-layout="widget"`). The badge always says **Add to Seed Bible** or **Open in Seed Bible**, and the icon says nothing.
- **It's plain text.** HTML is shown as written.
- **It isn't translated.** An extension's title and description follow the visitor's language, but your own words show exactly as you wrote them, so write them in your page's language.
- **Dismissing still covers your whole site.** A visitor who closes the card on one page won't see it on another, even with different words.

## Using your own picture and colors

The widget can show your logo and use your name and colors. The builder fills these in when you paste a link to your Custom Branding, a playlist with a cover, or a friend link:

```html
<script
  src="https://seedbible.org/widget.js"
  data-link="https://seedbible.org/?customization=…"
  data-branding="…"
  data-name="Grace Church Bible"
  data-heading="Grace Church"
  data-logo="https://example.org/logo.png"
  data-dark-logo="https://example.org/logo-white.png"
  data-colors="#f7f7f6 #363c38 #ba0c2f #ffffff"
  data-dark-colors="#1b1b1b #f4f4f4 #e0526b #111111"
  async
></script>
```

- **`data-branding`** is your Custom Branding's ID, the same as after `customization=` in its link. Each time the widget is shown, it looks up the branding's current name, logo and colors, so when you change them in Seed Bible, your website follows without new code. It uses `data-name`, `data-logo`, `data-colors` and their dark versions only when it can't load the branding. To choose your own instead, leave `data-branding` out.
- **`data-logo`** replaces the Seed Bible icon everywhere: on the card, the badge and the icon-only layouts. It's shown whole, on the first of your `data-colors`. If it can't be loaded, the Seed Bible icon comes back.
- **`data-image`** is a picture for the card only, such as a cover or a photo, shown instead of the logo beside the text. Both are links starting with `https://`, in a small square, so a square picture works best.
- **`data-image-style`** says how it fits: `logo` (the default) shows all of it, `cover` fills the square, and `round` fills a circle, for a photo of a person.
- **`data-colors`** is four colors, each as `#` and six digits: the background, the text, the button and the button's text. They're also used by the badge and the icon. Choose colors that are easy to read together, because the widget uses them as they are.
- **`data-dark-logo`**, **`data-dark-image`** and **`data-dark-colors`** are for visitors whose device is set to dark. Without them, everyone gets the same ones.
- **With an extension**, the card shows the extension's own icon instead of `data-image`.

## Languages

The widget speaks your page's language, as given by the `lang` attribute of the element it's in, usually `<html lang="es">`. In a language that's written right to left, like Arabic, it's laid out that way too. To choose another language, add `data-lang`:

```html
<script
  src="https://seedbible.org/widget.js"
  data-passage="ROM.8"
  data-lang="es"
  async
></script>
```

- **`data-lang` also opens Seed Bible in that language.** Without it, each visitor gets Seed Bible in their own.
- **Your extension's title and description** follow `data-lang` if you set it, and otherwise the visitor's language.
- **Some languages show in English for now.** The words come from Seed Bible's own translations, and a language is used once all of the widget's words are translated into it. Nothing on your page needs to change when it's added.
- **The passage is named the way that language's Bible names it,** like "1 Reyes 10". The card looks the name up when it's shown. If Seed Bible has no Bible in that language, or the name can't be loaded, the card says "Read this passage" in that language instead.
- **The name "Seed Bible" stays the same** in every language.

## Passing state to your extension

Whatever you put in `data-state` reaches your extension as `sb.app.launchState`, a plain string, in its `main` function. Seed Bible never reads it; you decide its format. JSON works well:

```ts
export default defineExtension({
  main: async (sb) => {
    // ...register tools as usual...

    const launch = sb.app.launchState;
    if (launch) {
      const { passage } = JSON.parse(launch) as { passage?: string };
      await sb.panes.open({
        view: "article",
        placement: "side",
        title: "Example Commentary",
        props: { passage: passage ?? null },
      });
    }
  },
  views: {
    /* ... */
  },
});
```

It arrives once: the first time your extension starts after the link was opened. Seed Bible then removes it from the address bar, so reloading the page doesn't repeat it. If the visitor declines the install, the state is dropped.

**Treat it as untrusted.** Anyone can write a link with any state in it for your extension, so check it the way you'd check any input from a URL: parse it inside a `try`, and don't trust any field without checking it. See [`sb.app`](./extension-api.md#sbapp) in the extension API reference.

## Privacy

The widget learns nothing about your visitors, and tells your page nothing about them:

- **It doesn't know who uses Seed Bible.** Browsers keep Seed Bible's storage separate when it's loaded from another site, so the widget can't see whether the visitor is signed in or has your extension. Everyone sees the same card. Showing it only to Seed Bible users, using new browser sign-in features, may come later.
- **Your page can't find out either.** Nothing about the visitor's Seed Bible account is sent back to your page.
- **What Seed Bible counts.** Each time the card is shown, the widget sends Seed Bible an anonymous count, with your extension's ID and the host of your extension set if it offers one: a new random ID each time, no cookies, no location lookup, and nothing about the visitor or the page. Clicks and completed installs are counted inside Seed Bible.
- **One more request on pages that aren't in English.** To name the passage, the card loads a list of book names from `bible.helloao.org`, our Bible API. The browser tells it your site's host, but not which page or passage it's for, and sends no cookies.
- **One more request with `data-branding`.** The widget loads your Custom Branding from `auth.seedbible.org`, where Seed Bible keeps it, also without cookies or your page's address.

## Making the link yourself

To offer your extension from your own button, link to Seed Bible directly:

```
https://seedbible.org/?extensionSet=<set URL>&autoinstall-<id>=true&launch-<id>=<state>
```

Each value must be URL-encoded (with `encodeURIComponent` in JavaScript). `launch-<id>` is optional. Add `&via=widget` only for links made by the widget itself.

`<id>` can be the ID your extension declares, because the link names your set. Without `extensionSet`, use your extension's full ID, which includes where it's hosted; the extension security guide explains it (§3.4 of [`extension-security.md`](./extension-security.md)).

## Troubleshooting

The widget writes a warning in the browser console, starting with `Seed Bible widget:`, whenever it can't show the card:

- **`data-extension-set is missing`** or **`data-extension-id is missing`**: only one of the two is there. Add the other, or remove both to only link to Seed Bible.
- **`must be an https: URL`**: the set has to be served over HTTPS.
- **`couldn't load the extension set`**: the URL is wrong, the server returned an error, or it doesn't allow cross-origin requests.
- **`has no extension '<id>'`**: `data-extension-id` doesn't match the `id` in your `extension.json`.
- **`has no title and description to show`**: your set lists the extension, but its `translations` are missing a `title` or `description`. The card needs both, in English (`en`) at least.
- **`couldn't load the Custom Branding`**: the ID in `data-branding` is wrong, the branding was deleted, or your site's Content Security Policy blocks `auth.seedbible.org`. The widget still shows, with the look in your code.

If nothing appears and there's no warning, the visitor (or you, while testing) probably dismissed the card. Clear the site's local storage, or try a private window.
