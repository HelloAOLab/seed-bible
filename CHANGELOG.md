# Changelog

## TBD

### ✨ Added

- Play the Chapter and Verse Guessing Game from Today: five verses a day, one guess at each, with up to 200 points for how close you get and a 20-point bonus for each exact verse. ([#2517](https://github.com/HelloAOLab/seed-bible/pull/2517))
  - Play in the AAB, the BSB or any other translation, or practice with as many extra rounds as you like.
  - Friends' scores show in Today's community feed on their own, one row a day that opens to everyone's, and the next morning it says who won. You can stop sharing yours.
  - Play it all, and copy your result to share, without signing in. Sign in later and your streak comes with you.
  - The toolbar steps out of the way while you play. Close the game to bring it back.
  - Challenge anyone with a link to the same verses and your score to beat.
  - The game has a tab of its own beside your chapters, so you can look something up and come back to it.
  - The gear at the top holds the game's translation, book order, book sizes and sharing.
  - Line the books up in the Contemporary or the Tanakh order (Torah, Prophets, Writings). Settings now calls the first one Contemporary too. The order never changes your score.
- Lay out the Today screen for a Custom Branding: a new Today screen section in the editor shows the real Today screen, where each section can be picked, dragged into place, hidden or removed. The church's own sections sit together in a group, which can be dragged around the built-in sections as a whole.
  - Add the church's own sections: an announcement (with an optional button and the days it shows), recent sermons and videos from the content library, and a featured reading plan with each person's progress.
  - The church's sections sit together under a heading ("From {name}" unless you write one), which visitors can fold away; visitors can also dismiss an announcement.
  - First-time visitors see the church's sections under the Welcome screen.
- Mark a Custom Branding content library item with its language, so it only shows in Discover to readers whose app or Bible is in that language. Set an item to "Always show" to show it to everyone. ([#2299](https://github.com/HelloAOLab/seed-bible/pull/2299))
  - Imports fill in each item's language when they can tell: from a website page's text, a YouTube video's details, the language a followed feed declares, or a pasted link's page. A CSV can have a language column, and each import can set one language for everything it brings in.
  - Or show an item only to readers of one Bible translation, such as the BSB, whatever their language. A CSV's translation column does the same for each link.
  - Each import (links, a CSV, a website, a YouTube playlist or a followed feed) can choose who sees everything it brings in, instead of setting each item afterwards.
- Keep playlists and reading plans in a Custom Branding's content library. Start one from Add content, which now also holds each way of adding links: by hand or pasted, from a website, from a YouTube playlist, or from an RSS feed; they're made in the same editors as your own and listed with the library's links.
  - Save a draft as often as you like: only you can open it. Publish it when it's ready to get a link to share, and unpublish it to take it back to a draft.
  - Its share link opens Seed Bible in your Custom Branding, so readers see your look and your library beside it.
  - Choose the passages a playlist or reading plan goes with, and once it's published, readers find it in Discover beside them, under "Playlists & reading plans".
  - They're kept in the library rather than in your own lists, and deleting the library deletes them too.
- Make the chat panel larger on desktop with the new expand button in its header; it reopens at the size you last used on that device.
- Get notifications in Seed Bible: a bell at the top of Today opens a list of friend requests and update notices, each of which can be dismissed. ([#2156](https://github.com/HelloAOLab/seed-bible/pull/2156))
  - Accept or decline a friend request straight from the list.
  - A toast says when something new arrives, including right after signing in on another device.
  - When Seed Bible is updated, a notice links to what's new in that version.
  - Turn on push notifications to get friend requests on your phone or computer even when Seed Bible is closed. On iPhone and iPad this needs Seed Bible added to the Home Screen.
- Let the MCP server create, edit, publish and delete reading plans, in your account or a Custom Branding's content library. ([#2509](https://github.com/HelloAOLab/seed-bible/pull/2509))

### 🔧 Changed

- On a wide screen, a video playing beside the passage now plays in a theater layout: it fills most of the reader's width and the Bible text moves over to the left (to the right for a right-to-left Bible) to make room. Before, it played in a narrow column the width of the Discover panel. ([#2483](https://github.com/HelloAOLab/seed-bible/pull/2483))
  - The video and the Discover panel under it scroll together, separately from the text: scroll down beside the text to move the video out of the way and see everything Discover found. Before, the Discover panel was squeezed under the video and scrolled inside itself.
- Show one or two of the ministry's own videos or links at the top of the reader on a sample's showcase page, beside a playlist short enough to finish, when an AI assistant makes it.
  - The assistant also suggests whether to make a reading plan of the ministry's current sermon series, one sermon a day, and makes it if you agree. The page can show it under the playlist or on its own.

### 🐛 Fixed

- In a narrow desktop window, a video with a long title playing above the passage no longer makes the page scroll sideways. ([#2483](https://github.com/HelloAOLab/seed-bible/pull/2483))
- Fix the book selector and other menus staying unstyled until you restart the app, when the connection dropped while it was loading. ([#2527](https://github.com/HelloAOLab/seed-bible/pull/2527))
- Open Seed Bible normally from a link with extra slashes at the start of its path, like `seedbible.org//`, instead of the site going down.

### 🗑️ Removed

## v1.25.0 — 2026-12-24

### ✨ Added

- Ask an AI agent your question straight from Discover's search box, with the new Ask AI button. ([#2507](https://github.com/HelloAOLab/seed-bible/pull/2507))
  - The agent's chat opens with your question already sent.
  - With several agents installed, you pick which one to ask.
- Open a sample Custom Branding's showcase page as a letter to the ministry, with a greeting, your note and your signature. ([#2496](https://github.com/HelloAOLab/seed-bible/pull/2496))
  - Any showcase page can also show your title and an image of your signature under the note.
  - An AI assistant can set these up through the MCP server.

### 🔧 Changed

- Install Apologist, an AI you can chat with, and Seed Bible Default Content, which adds videos and more to Discover, automatically. ([#2508](https://github.com/HelloAOLab/seed-bible/pull/2508))
  - You can uninstall either one in Settings.
  - Custom Brandings still choose their own extensions.
- Show people, places, events and references under "All" in Discover, instead of only when you pick their own filter. ([#2505](https://github.com/HelloAOLab/seed-bible/pull/2505))
  - They come last, after notes, playlists, videos and other content, and so do their filters.
- Show a card's picture beside its text, instead of above it, when the card has a row to itself in the desktop Discover popup. ([#2505](https://github.com/HelloAOLab/seed-bible/pull/2505))
- Open a sample's showcase page at a whole chapter, like Psalm 23, instead of a few verses, when an AI assistant makes it. ([#2493](https://github.com/HelloAOLab/seed-bible/pull/2493))

### 🐛 Fixed

- Fix signing in on another device removing extensions you had added to your account, or bringing back ones you had uninstalled. ([#2508](https://github.com/HelloAOLab/seed-bible/pull/2508))
- Fix a new account keeping only the extension you had just installed, instead of everything on your device. ([#2508](https://github.com/HelloAOLab/seed-bible/pull/2508))
- Fix the Bible not loading when your browser's storage is full. ([#2494](https://github.com/HelloAOLab/seed-bible/pull/2494))
- Fix opening Today or About sending the reader back to Genesis 1. ([#2461](https://github.com/HelloAOLab/seed-bible/pull/2461))
- Fix the Back button not returning to a passage in another translation when the current one doesn't have that book or chapter. ([#2461](https://github.com/HelloAOLab/seed-bible/pull/2461))
- Fix an error when a link names a book its translation doesn't have; it now opens that translation's first book. ([#2461](https://github.com/HelloAOLab/seed-bible/pull/2461))
- Fix the desktop Discover popup staying open over a video you play from it. ([#2505](https://github.com/HelloAOLab/seed-bible/pull/2505))
- Fix sections in the desktop Discover popup jumping between columns, and long verses covering the cards below, when you open a card. ([#2505](https://github.com/HelloAOLab/seed-bible/pull/2505))
- Fix an open person, place or event in Discover showing another one's details after you select a verse or change chapter. ([#2505](https://github.com/HelloAOLab/seed-bible/pull/2505))
- Fix Ask AI in the verse toolbar sometimes putting your verses in a session's group chat, instead of a private chat with the agent. ([#2507](https://github.com/HelloAOLab/seed-bible/pull/2507))
- Fix an AI agent never replying in a chat if its connection dropped while it was joining. ([#2507](https://github.com/HelloAOLab/seed-bible/pull/2507))
- Fix link previews for a Custom Branding describing it as Seed Bible, instead of by its own name. ([#2501](https://github.com/HelloAOLab/seed-bible/pull/2501))
- Fix the tutorial invitation saying "the" twice for a Custom Branding whose name starts with "The". ([#2501](https://github.com/HelloAOLab/seed-bible/pull/2501))
- Fix a page jumping back to the top if you scroll while it's still loading. ([#2485](https://github.com/HelloAOLab/seed-bible/pull/2485))
- Fix a sample Bible's showcase page shifting around as it loads. ([#2485](https://github.com/HelloAOLab/seed-bible/pull/2485))
- Fix the page not scrolling when you swipe over a "Full entry" in Theographic's people, places and events in Discover. ([#2506](https://github.com/HelloAOLab/seed-bible/pull/2506))

## v1.24.0 — 2026-12-21

### ✨ Added

- Add a Christmas theme, next to Light and Dark in Display & Theme, with twinkling lights, falling snow and a Santa hat on your profile picture. ([#2471](https://github.com/HelloAOLab/seed-bible/pull/2471), [#2479](https://github.com/HelloAOLab/seed-bible/pull/2479))
  - From December 1 to January 6, readers on another theme get a small card inviting them to try it, once a season.
  - The snow and lights hold still when "reduce motion" is on.
  - When the theme goes away after the season, you return to the theme you had before.
- Prepare a sample Custom Branding for a ministry with an AI assistant, which the ministry can claim as its own with an email address at its domain. ([#2429](https://github.com/HelloAOLab/seed-bible/pull/2429), [#2430](https://github.com/HelloAOLab/seed-bible/pull/2430), [#2436](https://github.com/HelloAOLab/seed-bible/pull/2436), [#2457](https://github.com/HelloAOLab/seed-bible/pull/2457), [#2467](https://github.com/HelloAOLab/seed-bible/pull/2467), [#2468](https://github.com/HelloAOLab/seed-bible/pull/2468), [#2478](https://github.com/HelloAOLab/seed-bible/pull/2478), [#2482](https://github.com/HelloAOLab/seed-bible/pull/2482), [#2484](https://github.com/HelloAOLab/seed-bible/pull/2484))
  - Each sample can have a showcase page to send the ministry, with a personal note and live previews of its Bible on a computer and a phone.
  - A card on the Today screen says it's a sample and has the "Make it yours" button.
  - After claiming, a welcome kit and a "Getting started" screen walk the ministry through connecting an AI assistant, inviting its team and using its own web address.
- Give a Custom Branding its own web address, like bible.yourchurch.org, from the new Domain screen in the editor. ([#2425](https://github.com/HelloAOLab/seed-bible/pull/2425))
  - Step-by-step guides cover the DNS settings for common providers, and an AI assistant can set it up through the MCP server.
  - Visitors can install it as an app with the branding's own icon.
  - Accounts there are separate from accounts on seedbible.org.
- Lay out the Today screen for a Custom Branding from a new Today screen section in the editor, where you can move or hide each section. ([#2345](https://github.com/HelloAOLab/seed-bible/pull/2345))
  - Add the church's own sections: an announcement, recent sermons and videos from the content library, and a featured reading plan.
  - The church's sections sit together under a heading that visitors can fold away, and also show under the Welcome screen.
- Feature content from a Custom Branding's library at the top of the reader on its passages, instead of in Discover. ([#2441](https://github.com/HelloAOLab/seed-bible/pull/2441))
  - Feature a link, video, playlist or reading plan from its menu.
  - Choose separately what to feature on the Today screen, in a new "Featured content" section.
- Keep playlists and reading plans in a Custom Branding's content library, as drafts until you publish them. ([#2354](https://github.com/HelloAOLab/seed-bible/pull/2354), [#2481](https://github.com/HelloAOLab/seed-bible/pull/2481))
  - Readers find published ones in Discover beside the passages you choose, or from a share link that opens in your Custom Branding.
  - They're shown "By" your Custom Branding's name instead of the person who made them.
  - Deleting the library deletes them too.
- Set a language on a Custom Branding's content library items, so Discover shows them only to readers whose app or Bible is in that language. ([#2299](https://github.com/HelloAOLab/seed-bible/pull/2299))
  - You can also show an item to everyone, or only to readers of one Bible translation.
  - Imports fill in each item's language when they can tell, and can set who sees everything they bring in.
- Set a different logo for each of a Custom Branding's themes, such as a light logo for a dark theme. ([#2417](https://github.com/HelloAOLab/seed-bible/pull/2417))
- Show a Custom Branding's logo in the header of the minimal embed, where it opens the About card. ([#2469](https://github.com/HelloAOLab/seed-bible/pull/2469))
- Show the translation a note was written in beside it, such as "BSB", in Discover, the community feed and Your content. ([#2302](https://github.com/HelloAOLab/seed-bible/pull/2302))
- Open a friend's profile card from their name or picture in Today's community feed. ([#2439](https://github.com/HelloAOLab/seed-bible/pull/2439))
- Show a play button and the video's length on video thumbnails in Discover. ([#2462](https://github.com/HelloAOLab/seed-bible/pull/2462))
  - In a content library, lengths show for videos imported from a YouTube playlist from now on.
- Let the MCP server create, edit, publish and share playlists, in your account or a Custom Branding's content library. ([#2459](https://github.com/HelloAOLab/seed-bible/pull/2459))
- Let the MCP server fill in a Custom Branding's About card and choose its extensions. ([#2428](https://github.com/HelloAOLab/seed-bible/pull/2428))
- Let the MCP server check a Custom Branding for missing pieces and hard-to-read colors before you share it. ([#2430](https://github.com/HelloAOLab/seed-bible/pull/2430), [#2460](https://github.com/HelloAOLab/seed-bible/pull/2460))

### 🔧 Changed

- Open search and Discover from one Discover button, instead of two separate ones. ([#2412](https://github.com/HelloAOLab/seed-bible/pull/2412))
  - On desktop, it opens as a popup over the reader, instead of down the side of the screen.
  - On a phone, it opens full screen, instead of also showing at the bottom of the chapter.
  - On a phone, selecting a verse always shows its notes and content in the verse sheet, with pills to filter them.
- Copy a verse from the share sheet, with a link included, instead of from a separate Copy button in the verse toolbar. ([#2432](https://github.com/HelloAOLab/seed-bible/pull/2432))
- Write notes while signed out without being asked to sign in each time; the note editor now says the note is only on this device and offers a Log in button. ([#2261](https://github.com/HelloAOLab/seed-bible/pull/2261))
- Open notes from Your content and friends' profiles in Discover, scrolled to and highlighting that exact note, instead of only jumping to the verse. ([#2286](https://github.com/HelloAOLab/seed-bible/pull/2286))
- Switch to a tab already open on a chapter when you open it from the Today screen, instead of always opening a new tab. ([#2421](https://github.com/HelloAOLab/seed-bible/pull/2421))
- Return to Today's community feed where you left it when you press Back, instead of reloading it from the top. ([#2439](https://github.com/HelloAOLab/seed-bible/pull/2439))
- Open footnotes in a bottom sheet on phones, and make footnote markers smaller so they break up the text less. ([#2420](https://github.com/HelloAOLab/seed-bible/pull/2420))
- Draw empty bookmark and save icons with a dashed outline, and give bookmarks a larger, textured ribbon, so the two are easy to tell apart. ([#2325](https://github.com/HelloAOLab/seed-bible/pull/2325))
- Welcome new readers to a Custom Branding's Bible by name when offering the tutorial, instead of to Seed Bible. ([#2480](https://github.com/HelloAOLab/seed-bible/pull/2480))
- Pick readable shades for a Custom Branding's other colors when you change its primary color, and warn about more hard-to-read color pairs. ([#2460](https://github.com/HelloAOLab/seed-bible/pull/2460))
- Keep a Custom Branding's content imports and feeds running after the person who started them is signed out, instead of pausing them. ([#2351](https://github.com/HelloAOLab/seed-bible/pull/2351))
  - An admin's first import adds a "Seed Bible importer" member to the team for this.
  - If you remove that member, its imports and feeds pause until a Manager adds it back.
- Find Bible passages in the descriptions of videos imported from a YouTube playlist, instead of only in their titles. ([#2458](https://github.com/HelloAOLab/seed-bible/pull/2458))
- Tell AI assistants connected to the MCP server without signing in how to connect with an account, for tasks that need one. ([#2456](https://github.com/HelloAOLab/seed-bible/pull/2456))

### 🐛 Fixed

- Fix friends' notes never showing in Today's community feed. ([#2434](https://github.com/HelloAOLab/seed-bible/pull/2434))
- Fix notes and highlights losing a change that couldn't be saved to your account, and say when a highlight couldn't be saved. ([#2319](https://github.com/HelloAOLab/seed-bible/pull/2319))
- Fix saved highlights sometimes not showing after a page refresh. ([#2426](https://github.com/HelloAOLab/seed-bible/pull/2426))
- Fix the note editor changing size with the length of the verse preview, and long notes spilling out of the text box. ([#2418](https://github.com/HelloAOLab/seed-bible/pull/2418))
- Fix the app endlessly retrying its live connection when your sign-in is no longer valid; it now asks you to sign in again. ([#2444](https://github.com/HelloAOLab/seed-bible/pull/2444))
- Fix an empty gap where the bottom tab bar should be when you open a note from Your content on a phone. ([#2443](https://github.com/HelloAOLab/seed-bible/pull/2443))
- Fix the Extensions page shifting sideways when you switch between All and Installed. ([#2452](https://github.com/HelloAOLab/seed-bible/pull/2452))

## v1.23.0 — 2026-12-14

### ✨ Added

- Follow an RSS or Atom feed (a podcast, blog or video channel) from a Custom Branding's content library; new entries are added by themselves about every hour. ([#2311](https://github.com/HelloAOLab/seed-bible/pull/2311))
  - Each feed can publish new entries straight away when they name a Bible passage, and leave the rest for your review; or leave everything for review.
  - The library lists its feeds and whether each needs attention. You can change a feed's settings, check it now, or stop following it.
  - A feed pauses if the person who added it doesn't open Seed Bible for about two weeks.
- Add office hours and service times (like "Sunday worship, Sundays, 10:30 AM") to a Custom Branding's About card, in the General section of the editor. Readers see them under Hours when they tap the logo and on the About page. ([#2416](https://github.com/HelloAOLab/seed-bible/pull/2416))
- Open anyone's full profile from their profile card, with a friend's notes, highlights and playlists in one place. ([#2356](https://github.com/HelloAOLab/seed-bible/pull/2356))
  - A ⋮ menu on a profile shares it as a link or QR code, copies the user ID, or removes a friend.
  - A friend's notes and highlights from before this version appear once that friend opens Seed Bible again.
- Open someone's profile card from their name or picture in chat, or from the chat's list of participants. ([#2361](https://github.com/HelloAOLab/seed-bible/pull/2361))
- Follow another person's place in a shared session with the Follow button in the participant list, so your reader scrolls along with theirs. ([#2158](https://github.com/HelloAOLab/seed-bible/pull/2158))
  - Scroll away to pause; Resume and Stop sit in the bar above the reader toolbar.
- Let extensions add their own results to search, shown under headings beside books and verses in the reader's search and on the Today screen. ([#2334](https://github.com/HelloAOLab/seed-bible/pull/2334))
  - On desktop, people, places, videos and other content show three to a row.
- Show the app's build number in the Settings version label in the iOS and Android apps, like "v1.22.0 · build 42 · abc1234". ([#2329](https://github.com/HelloAOLab/seed-bible/pull/2329))

### 🔧 Changed

- Open the extension documentation from the Extensions page's Docs button, instead of the main Seed Bible docs. ([#2408](https://github.com/HelloAOLab/seed-bible/pull/2408))
- Widen the Extensions page search box to fill the row up to the action buttons. ([#2409](https://github.com/HelloAOLab/seed-bible/pull/2409))
- Use a Custom Branding's fonts and shadow color in the playlist editor, instead of the editor's own fixed ones. ([#2343](https://github.com/HelloAOLab/seed-bible/pull/2343))
- Quote Seed Bible's default translation for the reader's language from the MCP server's text tools, instead of always the BSB. ([#2353](https://github.com/HelloAOLab/seed-bible/pull/2353))
- Make Seed Bible links from the MCP server open the exact verses and leave the translation to the reader, with settings for language, theme, text size, shared sessions, extensions and embedding. ([#2358](https://github.com/HelloAOLab/seed-bible/pull/2358))
- Let the MCP server change many content library items in one call, and still publish or remove the ones that succeeded when others in the batch fail. ([#2342](https://github.com/HelloAOLab/seed-bible/pull/2342))

### 🐛 Fixed

- Fix sandboxed extensions' web workers and `public/` files failing to load, by building them into the extension's single module. ([#2223](https://github.com/HelloAOLab/seed-bible/pull/2223))
- Add space between a note's outline and the verse number it marks, so it no longer touches the text. ([#2253](https://github.com/HelloAOLab/seed-bible/pull/2253))
- Ask signed-out readers to sign in when they start a shared reading plan, instead of nothing happening. ([#2221](https://github.com/HelloAOLab/seed-bible/pull/2221))
- Stop the desktop reader jumping left as the sidebar collapses while the page loads. ([#2331](https://github.com/HelloAOLab/seed-bible/pull/2331))
- Fix stray braces and unfilled placeholders, like "{ 30 12 }", in counters and messages in 28 languages. ([#2328](https://github.com/HelloAOLab/seed-bible/pull/2328))
- Fix pages sometimes taking several seconds to load while the server refreshed its cache. ([#2320](https://github.com/HelloAOLab/seed-bible/pull/2320))
- Stop reading history piling up while a tab is offline, which could crash the server when the tab reconnected. ([#2423](https://github.com/HelloAOLab/seed-bible/pull/2423))
- Fix the MCP server misreading or refusing common references, such as "Hebrews 11:1", "Ps 23" and "Romans 8:38-9:2". ([#2344](https://github.com/HelloAOLab/seed-bible/pull/2344))

## v1.22.0 — 2026-12-07

### ✨ Added

- Reply to your own and your friends' notes; replies appear under the note in Discover and in Your content. ([#2169](https://github.com/HelloAOLab/seed-bible/pull/2169))
  - Replying to a reply quotes that reply, and in the thread it says "Replied to {name}" with a link back to it.
  - Deleting a note keeps its replies, each saying the note it answered was removed.
- Play videos found in Discover right beside the passage (above it on an upright phone) instead of in a pop-up. ([#2194](https://github.com/HelloAOLab/seed-bible/pull/2194), [#2293](https://github.com/HelloAOLab/seed-bible/pull/2293))
  - This works the same for Seed Bible's picks, Bible Project, a Custom Branding's content library and extensions' videos; other links still open in a pop-up.
- Save playlists into your Saves folders with the star on a playlist's page or beside its steps while it plays; saved playlists are listed in Saves and in Your content. ([#2282](https://github.com/HelloAOLab/seed-bible/pull/2282))
  - Share while a playlist plays links to the step you're on instead of the chapter.
  - Opening a playlist from your history goes to its page, where Continue Reading picks up where you left off.
- Compare more than two passages side by side in a playlist's compare step. ([#2274](https://github.com/HelloAOLab/seed-bible/pull/2274))
- Read the Bible with the keyboard: the chapter is one Tab stop, the Up and Down arrows move between verses, and Enter or Space selects a verse and opens its toolbar. ([#2249](https://github.com/HelloAOLab/seed-bible/pull/2249))
  - Shift+Up and Shift+Down select several verses at once.
  - Escape closes the verse toolbar and returns the keyboard to that verse, so the arrow keys carry on from there.
- Add a Word Study extension: select a verse to see the Hebrew or Greek words behind it, with Strong's numbers, grammar and a short gloss, and tap a word for its lexicon entry. ([#2171](https://github.com/HelloAOLab/seed-bible/pull/2171))
- Ask for a display name the first time you sign in; people without one are named after their avatar, like "Red Tree (Anonymous)", instead of "User 2a3f34d6". ([#2192](https://github.com/HelloAOLab/seed-bible/pull/2192))
  - Your Friends screen shows your user ID, with a button to copy it.
- Show an animated Seed Bible logo above the Today welcome message for guests, or the Custom Branding's logo when it has one. ([#2301](https://github.com/HelloAOLab/seed-bible/pull/2301))
- Import a YouTube playlist into a Custom Branding's content library, with each video matched to the passage its title names. ([#2287](https://github.com/HelloAOLab/seed-bible/pull/2287))
  - A chapter-by-chapter series like "Gospel of Mark - Chapter 1", "… Chapter 2" lands one video on each chapter.
  - You see every video's match before importing; videos with no match are imported for you to add a passage or ask the AI.
- Sort, search and filter a Custom Branding's content library, now shown as a table, and change several items at once. ([#2309](https://github.com/HelloAOLab/seed-bible/pull/2309))
- Add extensions to a Custom Branding from a link, then make each one Available or Auto-installed for everyone using it. ([#2295](https://github.com/HelloAOLab/seed-bible/pull/2295))
  - An auto-installed extension from a link still asks each person to approve its permissions before it runs.
  - Choosing "Not now" stops it asking again until you next visit; installing it from Settings › Extensions asks again.
  - Removing the link removes its extensions from the Custom Branding.
- Add your website to a Custom Branding under General, and its logo in the sidebar links there. ([#2313](https://github.com/HelloAOLab/seed-bible/pull/2313))
- Give a Custom Branding an About card under General, with a short description, up to six links, and an email, phone number and address. ([#2313](https://github.com/HelloAOLab/seed-bible/pull/2313))
  - Tapping its logo in the sidebar, above the welcome message, or at the top of the Today screen on a phone opens the card.
  - The card also tops the About page, which Settings then lists as just "About".
  - Each link gets an icon from its address, such as the site's own logo for social media, video and podcast sites.
- See how many people visit your Custom Branding under Analytics in its editor: page views, unique users and average session length over the last 7, 30 or 90 days. ([#2300](https://github.com/HelloAOLab/seed-bible/pull/2300))
  - Everyone who can edit the Custom Branding can see them.
- See the extensions you've published to your account under Extensions in Your content, where you can share a link that offers to install one, or unpublish it. ([#2306](https://github.com/HelloAOLab/seed-bible/pull/2306))
  - Unpublishing stops its link working, so anyone who installed it loses it the next time they open Seed Bible.
- Extensions can add their own results to search. A Discover provider can now answer what the reader types as well as the chapter they're reading, with anything it could show in Discover (content, people, videos, websites, cross references, study notes) plus verses and books. Results from every source appear together in the reader's search and on the Today screen, grouped under headings, with books and verses first.

### 🔧 Changed

- Use bookmarks while signed out instead of being asked to sign in; they're kept on the device, and signing in offers to add them to your account. ([#2312](https://github.com/HelloAOLab/seed-bible/pull/2312))
- Show a small star after a sidebar tab's translation when its chapter is saved, instead of a save button; on desktop, a tab's options button shows only when it's selected or under the pointer. ([#2220](https://github.com/HelloAOLab/seed-bible/pull/2220))
- Name the tool the AI used in a chat, and open a list of them from "used {N} tools", instead of only counting them. ([#2225](https://github.com/HelloAOLab/seed-bible/pull/2225))
- Filter Your content from a dropdown instead of a row of chips. ([#2273](https://github.com/HelloAOLab/seed-bible/pull/2273))
- Give the highlight on a verse's notes in Discover some room around them, and hold it a moment before it fades. ([#2285](https://github.com/HelloAOLab/seed-bible/pull/2285))
- Open the Custom Branding editor as a full-screen page with a list of sections, instead of a side pane. ([#2297](https://github.com/HelloAOLab/seed-bible/pull/2297))
- Share a new Custom Branding by adding people from its People screen, without choosing "Share with others" first. ([#2308](https://github.com/HelloAOLab/seed-bible/pull/2308))
  - Its content library belongs to the group too, so every Manager and Editor can change it.
- Start a new Custom Branding with the Audio Reader auto-installed and the example extension hidden. ([#2298](https://github.com/HelloAOLab/seed-bible/pull/2298))

### 🐛 Fixed

- Add people to a Custom Branding by their user ID, which they can copy from their Friends screen, instead of their email, which could reach a different account with the same address. ([#2316](https://github.com/HelloAOLab/seed-bible/pull/2316))
- Fix a note you were writing being lost without warning when clicking an annotated verse number switched Discover to its notes; you're now asked whether to discard it. ([#2177](https://github.com/HelloAOLab/seed-bible/pull/2177))
- Fix Tab stopping on reader controls hidden behind the Welcome screen and inside the closed book picker. ([#2252](https://github.com/HelloAOLab/seed-bible/pull/2252))
- Fix Tab going through all seven formatting buttons in the note editor before reaching the text. ([#2248](https://github.com/HelloAOLab/seed-bible/pull/2248))
- Fix a Custom Branding's logo in the sidebar showing only its top-left corner. ([#2307](https://github.com/HelloAOLab/seed-bible/pull/2307))

## v1.21.0 — 2026-11-30

### ✨ Added

- Play the Audio Reader for everyone in a shared session, in step on every device. ([#2114](https://github.com/HelloAOLab/seed-bible/pull/2114))
  - The first time a host presses Listen, they choose whether to play for everyone or only on their own device.
  - Others get a "Listen along" banner, and the host sees who has joined.
  - Pausing or scrubbing your own player takes you off on your own until you press Rejoin.
- Create, move, rename and delete bookmarks while offline; changes are saved to your account when you reconnect. ([#2262](https://github.com/HelloAOLab/seed-bible/pull/2262))
  - Bookmarks changed on another device in the meantime are combined with yours, not overwritten.
- Let third-party extensions suggest people, places, events and other details, videos and websites for a chapter in the Discover panel, shown in their own sections. ([#2128](https://github.com/HelloAOLab/seed-bible/pull/2128))
  - Theographic's people, places and events share these sections, so each appears once even with several providers installed.
- Share a Custom Branding so other people can edit it with you. Open its People screen and choose "Share with others", then add people by the email they sign in with. ([#2205](https://github.com/HelloAOLab/seed-bible/pull/2205))
  - A shared Custom Branding belongs to the group, not to one person's account, so it keeps working if its creator steps away.
  - Editors can change everything about it; Managers can also add and remove people.
  - If someone else saves while you're editing, Seed Bible asks whether to keep their version or replace it with yours.

### 🔧 Changed

- Group saves by folder on the Your content screen, instead of listing them all together. ([#2270](https://github.com/HelloAOLab/seed-bible/pull/2270))
  - A save in several folders shows under each one, and its menu offers "Remove from folder" instead of Delete, as in the sidebar.
  - Save cards no longer show how many folders a save is in.
- Show a "Joining session…" screen while a session link loads, instead of showing your own tabs first and then jumping to the session. ([#2121](https://github.com/HelloAOLab/seed-bible/pull/2121))
- Hide the compact Discover panel on playlist note, question, video and link steps, where it listed content for a chapter that wasn't on screen. ([#2228](https://github.com/HelloAOLab/seed-bible/pull/2228))
  - On compare steps it stays, always below the two passages.
- Start the cursor at the beginning of a note when you edit it, instead of the end, so you see it from the top. ([#2275](https://github.com/HelloAOLab/seed-bible/pull/2275))
- Slide bottom sheets down off the screen when they close, instead of having them vanish at once. ([#2237](https://github.com/HelloAOLab/seed-bible/pull/2237))

### 🐛 Fixed

- Fix long notes spilling out past the note editor's border; the editor now grows up to half the screen, then scrolls. ([#2275](https://github.com/HelloAOLab/seed-bible/pull/2275))
- Fix the verse actions sheet on phones dipping down before rising when you expand or tap it. ([#2236](https://github.com/HelloAOLab/seed-bible/pull/2236))
- Fix someone who read a different chapter in a session where only hosts can navigate being pulled back each time the host moved, instead of staying put until they press Rejoin. ([#2256](https://github.com/HelloAOLab/seed-bible/pull/2256))

### 🗑️ Removed

- Remove "Add extensions from a link" from the iPhone and Android apps, which also ignore install links and extensions installed from a link on the website, since app store rules don't allow running code that wasn't reviewed with the app. ([#2271](https://github.com/HelloAOLab/seed-bible/pull/2271))
  - Built-in extensions work as before, and the website is unchanged.

## v1.20.0 — 2026-11-25

### ✨ Added

- Add a hidden Developer page in Settings, unlocked by tapping the version number seven times, with a "Show shared components" tool that outlines Seed Bible's shared controls on screen. ([#2258](https://github.com/HelloAOLab/seed-bible/pull/2258))
  - Not available in the iPhone and Android apps.

### 🔧 Changed

- Show Today bookmarks in two columns on phones instead of one sideways-scrolling row; a phone turned sideways wraps them onto rows like desktop. ([#2246](https://github.com/HelloAOLab/seed-bible/pull/2246))
- Start new shared sessions with "Only host can navigate" turned on, so participants follow the host until the host turns it off in session settings. ([#2250](https://github.com/HelloAOLab/seed-bible/pull/2250))

### 🐛 Fixed

- Fix playlist video steps shrinking to a narrow player, or sitting off to the left, in the desktop reader. ([#2251](https://github.com/HelloAOLab/seed-bible/pull/2251))
- Fix the top of an untitled playlist video step hiding under the header on phones. ([#2251](https://github.com/HelloAOLab/seed-bible/pull/2251))

## v1.19.0 — 2026-11-23

### ✨ Added

- Add a content library to Custom Branding: add links to your videos and articles with the passages they cover, and everyone using your Custom Branding finds them in Discover on those chapters. ([#2088](https://github.com/HelloAOLab/seed-bible/pull/2088), [#2243](https://github.com/HelloAOLab/seed-bible/pull/2243))
  - Import many links at once from a pasted list or a CSV, or a whole website from the Common Crawl web archive, and the passages each one covers are found automatically.
  - Each library has its own categories, which become Discover's filters and sections.
  - See which chapters your library covers, book by book, to find the gaps.
- Show a Verified mark on reviewed extensions' cards and pages, and say so in their install dialog instead of warning that they haven't been reviewed. ([#2075](https://github.com/HelloAOLab/seed-bible/pull/2075))
  - Hover the mark to see when the extension was verified and the reviewer's notes.
  - Extensions built into Seed Bible are always verified.
- Share Find the Verse games with a link that anyone can open and play, with Copy link and Stop sharing in the game's menu. ([#2214](https://github.com/HelloAOLab/seed-bible/pull/2214))
- Add black, gray and white bookmark colors, and give every bookmark a thin outline and a subtle gradient so light and dark ones stay visible. ([#2160](https://github.com/HelloAOLab/seed-bible/pull/2160))
- Let Custom Branding set one default variant for Light and another for Dark. ([#2135](https://github.com/HelloAOLab/seed-bible/pull/2135))
- Explain in Discover why discovered content is hidden in shared sessions, with a Turn on button and a "Show in shared sessions" setting. ([#2095](https://github.com/HelloAOLab/seed-bible/pull/2095))
- Add Reading Plan to the Create menu on Your content, which opens a new plan in the editor. ([#2087](https://github.com/HelloAOLab/seed-bible/pull/2087))
- Show a styled tooltip on icon buttons on hover, keyboard focus or press and hold on a phone, instead of the browser's plain hover text. ([#2230](https://github.com/HelloAOLab/seed-bible/pull/2230), [#2239](https://github.com/HelloAOLab/seed-bible/pull/2239))
  - Collapsed sidebar tabs show the full book name and chapter, such as "Genesis 1".
- Show an extension's icon and a gallery of its screenshots on its About tab. ([#2176](https://github.com/HelloAOLab/seed-bible/pull/2176))
- Let extensions use more of Seed Bible's own controls: dialogs, popovers, tooltips, switches, checkboxes, text fields, dropdowns, filter pills, and empty and loading states. ([#2200](https://github.com/HelloAOLab/seed-bible/pull/2200), [#2224](https://github.com/HelloAOLab/seed-bible/pull/2224), [#2226](https://github.com/HelloAOLab/seed-bible/pull/2226), [#2230](https://github.com/HelloAOLab/seed-bible/pull/2230), [#2231](https://github.com/HelloAOLab/seed-bible/pull/2231), [#2232](https://github.com/HelloAOLab/seed-bible/pull/2232), [#2233](https://github.com/HelloAOLab/seed-bible/pull/2233), [#2242](https://github.com/HelloAOLab/seed-bible/pull/2242), [#2175](https://github.com/HelloAOLab/seed-bible/pull/2175), [#2193](https://github.com/HelloAOLab/seed-bible/pull/2193))
  - Extensions installed from a link now get these controls' real styles and the app's translations, and can bring their own CSS.
- Added link to Seed Bible extensions documentation to extension page and About page.

### 🔧 Changed

- Narrow what `useI18n` from `seed-bible/extensions` is typed to return to `t`, `ns`, `language` and `isRtl`, leaving out the app's own language prompts, which extensions can't use. ([#2217](https://github.com/HelloAOLab/seed-bible/pull/2217))
- Open the share sheet when sharing a playlist or reading plan, instead of only copying its link. ([#2125](https://github.com/HelloAOLab/seed-bible/pull/2125))
  - A playlist's share sheet can also start a live session playing it and copy the invite link.
- Close windows with Escape and keep keyboard focus inside them while they're open, and show phone windows as bottom sheets you can swipe down to close. ([#2200](https://github.com/HelloAOLab/seed-bible/pull/2200), [#2203](https://github.com/HelloAOLab/seed-bible/pull/2203), [#2207](https://github.com/HelloAOLab/seed-bible/pull/2207), [#2208](https://github.com/HelloAOLab/seed-bible/pull/2208), [#2209](https://github.com/HelloAOLab/seed-bible/pull/2209), [#2210](https://github.com/HelloAOLab/seed-bible/pull/2210), [#2211](https://github.com/HelloAOLab/seed-bible/pull/2211), [#2212](https://github.com/HelloAOLab/seed-bible/pull/2212), [#2232](https://github.com/HelloAOLab/seed-bible/pull/2232))
  - Screen readers now announce them as dialogs.
  - Tapping outside Find the Verse's "You found it!" card closes it instead of reaching the reader behind.
- Give switches, checkboxes, text boxes and dropdowns one look across the app and its extensions, and give every text box a name for screen readers. ([#2224](https://github.com/HelloAOLab/seed-bible/pull/2224), [#2226](https://github.com/HelloAOLab/seed-bible/pull/2226))
- Show a spinner with loading messages, and give "nothing here yet" notes one look across the app. ([#2231](https://github.com/HelloAOLab/seed-bible/pull/2231), [#2233](https://github.com/HelloAOLab/seed-bible/pull/2233))
- Add scroll arrows and arrow-key navigation to the filter pills on Your content and Today, and show Discover's selected pill in solid orange to match. ([#2242](https://github.com/HelloAOLab/seed-bible/pull/2242))
- Name playlist compare and question steps more clearly. ([#2218](https://github.com/HelloAOLab/seed-bible/pull/2218), [#2219](https://github.com/HelloAOLab/seed-bible/pull/2219))
  - A titled compare step shows its title once, as the step's name.
  - An untitled compare step is named by its passages in the editor.
  - An untitled question step is headed "Question" in the reader.
- Let the Apologist agent use its own AI model unless one is set, instead of defaulting to GPT-5 mini. ([#2227](https://github.com/HelloAOLab/seed-bible/pull/2227))

### 🐛 Fixed

- Let extension authors import every type the extension SDK uses in its own functions and components. ([#2217](https://github.com/HelloAOLab/seed-bible/pull/2217))
- Fix Audio Reader playing over a playlist with no way to stop it; starting a playlist now offers to pause it, and its controls come back when the playlist ends. ([#2112](https://github.com/HelloAOLab/seed-bible/pull/2112))
- Fix a phone turned sideways switching to the desktop layout. ([#2213](https://github.com/HelloAOLab/seed-bible/pull/2213))
- Fix long book names such as Song of Solomon being cut off in the phone toolbar. ([#2155](https://github.com/HelloAOLab/seed-bible/pull/2155))
- Fix the note editor keeping the previous note's text when you switch to editing another note. ([#2222](https://github.com/HelloAOLab/seed-bible/pull/2222))
- Fix the playlist editor closing when you switch tabs or the reader moves behind it. ([#2216](https://github.com/HelloAOLab/seed-bible/pull/2216))
- Fix the save window closing as if it worked when your saves hadn't loaded; it now says the save failed so you can try again. ([#2196](https://github.com/HelloAOLab/seed-bible/pull/2196))
- Fix offline Bibles, reading history, References and Theographic data sometimes failing to load after the browser closes its connection to them, such as when a tab sits in the background. ([#2199](https://github.com/HelloAOLab/seed-bible/pull/2199))
- Fix tapping a passage link restarting the iOS app. ([#2195](https://github.com/HelloAOLab/seed-bible/pull/2195))
- Fix the white strip around the installed Android app's bottom navigation bar; it's now dark in every theme. ([#2164](https://github.com/HelloAOLab/seed-bible/pull/2164))
- Fix the Custom Branding font dropdown showing "Default" when you pick the font that is also that field's default. ([#2215](https://github.com/HelloAOLab/seed-bible/pull/2215))
- Fix the session tab's title and arrow shifting when its participants list opens. ([#2167](https://github.com/HelloAOLab/seed-bible/pull/2167))
- Fix the Apocrypha info button showing the word "info" instead of its icon. ([#2204](https://github.com/HelloAOLab/seed-bible/pull/2204))

## v1.18.0 — 2026-11-16

### ✨ Added

- Add native iOS and Android apps, built with Capacitor from the same code as the website. ([#2092](https://github.com/HelloAOLab/seed-bible/pull/2092), [#2166](https://github.com/HelloAOLab/seed-bible/pull/2166))
  - Links shared from the apps point at seedbible.org, and seedbible.org links open in the app when it's installed.
  - Both apps use the Seed Bible icon, and Android's splash screen plays the seed-growing intro.
- Show where the group is above the toolbar, with a Rejoin button, when you read a different chapter in a session where only hosts can navigate. ([#2130](https://github.com/HelloAOLab/seed-bible/pull/2130))
- Show who in a shared session is reading elsewhere and which passage they're on, in the participants list and on their faded avatar on the session's tab. ([#2130](https://github.com/HelloAOLab/seed-bible/pull/2130))
  - On desktop, open the participant list right inside the session's tab.
  - Hosts can ask someone reading elsewhere to come back, and that person can choose Not now or Rejoin group.
- Add a Viewing areas setting to shared sessions, so hosts can show where everyone is reading or only where the hosts are. ([#2113](https://github.com/HelloAOLab/seed-bible/pull/2113))
  - It starts on Automatic: everyone with fewer than 4 people, only hosts with 4 or more.
  - Each person can also hide everyone else's bars on their own screen from Settings.
- Add Question and Compare steps to playlists. ([#2132](https://github.com/HelloAOLab/seed-bible/pull/2132))
  - A question step can have a hint and an answer, and people in a shared session can write and share their answers.
  - A compare step shows two passages side by side, with a note below.
- Let Custom Branding replace the Books, Search, Today, Share, Chat and Discover icons with its own SVGs, drawn in the theme's icon color. ([#2084](https://github.com/HelloAOLab/seed-bible/pull/2084))
- Add a "Take a tour" button to the Custom Branding editor that replays its tour. ([#2165](https://github.com/HelloAOLab/seed-bible/pull/2165))
- Let extensions use Seed Bible's own buttons, close buttons and phone bottom sheet, so their screens look and behave like the app's. ([#2165](https://github.com/HelloAOLab/seed-bible/pull/2165), [#2162](https://github.com/HelloAOLab/seed-bible/pull/2162), [#2133](https://github.com/HelloAOLab/seed-bible/pull/2133))

### 🔧 Changed

- Edit playlists right in the reader instead of in a form in the Discover pane. ([#2132](https://github.com/HelloAOLab/seed-bible/pull/2132))
  - The steps sit in a panel beside the reader, or a sheet on phones, and picking verses in the reader re-points a scripture step.
  - Unsaved edits survive a refresh, and leaving offers Discard Changes, Save Draft or Save & Publish.
- Open a playlist's introduction page when you press play, and open shared playlist links on that full-screen page instead of a pop-up. ([#2132](https://github.com/HelloAOLab/seed-bible/pull/2132))
  - The page has Share, and Edit and Delete for the playlist's owner.
  - A playing playlist's text and link steps show in the reader instead of a pop-up.
- Manage a friendship from someone's profile card, which shows where you stand and lets you send, accept, decline, cancel or remove right there. ([#2098](https://github.com/HelloAOLab/seed-bible/pull/2098))
- Give buttons and close buttons the same look across the app and its extensions, with the theme's new danger red only for deleting, ending and signing out. ([#2165](https://github.com/HelloAOLab/seed-bible/pull/2165), [#2162](https://github.com/HelloAOLab/seed-bible/pull/2162))
  - Buttons that wait for something, like Login, Save and Install, show a spinner.
  - Custom Branding can change the danger color.
  - Screen readers now say whether toggle buttons such as Settings and Bookmarks are on.

### 🐛 Fixed

- Fix all of an account's playlists failing to load when one of them was damaged; the rest now load. ([#2132](https://github.com/HelloAOLab/seed-bible/pull/2132))
- Fix your profile picture sometimes showing square instead of round until a reload. ([#2157](https://github.com/HelloAOLab/seed-bible/pull/2157))
- Fix the AI Transcript extension restyling text boxes across the app, such as the language picker's search. ([#2161](https://github.com/HelloAOLab/seed-bible/pull/2161))
- Fix language options scrolling through a gap above the language picker's search. ([#2161](https://github.com/HelloAOLab/seed-bible/pull/2161))
- Fix "Shared with you" cards covering the close buttons of dialogs on phones. ([#2161](https://github.com/HelloAOLab/seed-bible/pull/2161))

## v1.17.0 — 2026-11-09

### ✨ Added

- In a shared session, see where people reading ahead of or behind you are: their picture stays at the top or bottom edge of the screen with an arrow pointing their way. ([#2078](https://github.com/HelloAOLab/seed-bible/pull/2078))
- Let extensions read much more of the Free Use Bible API through `sb.bible`: list translations and their books, search for verses, and read commentaries and datasets such as cross-references. ([#2076](https://github.com/HelloAOLab/seed-bible/pull/2076))
  - A chapter now comes with its headings, paragraph breaks, footnotes, and the chapters before and after it, as well as its plain-text verses.
  - Translations the user has downloaded keep working with no connection, and the translation list marks which ones are downloaded.
- Open reading plans for everyone, from Profile and Your content, beside the reader. ([#2079](https://github.com/HelloAOLab/seed-bible/pull/2079))
  - The toolbar's Plans button is gone; Profile and Your content are the way in.
- List your bookmarks in Your content, before Saves, with Edit and Delete. ([#2134](https://github.com/HelloAOLab/seed-bible/pull/2134))
- Add Find the Verse, an extension game where players find a secret verse by narrowing down its book, chapter and verse. ([#2066](https://github.com/HelloAOLab/seed-bible/pull/2066))
  - Whoever creates a game picks the verse and writes at least 3 hints; saved games stay on their account.
- Show the person's name and picture when a friend link is previewed in a chat app or on social media, instead of a generic Seed Bible preview. ([#2050](https://github.com/HelloAOLab/seed-bible/pull/2050), [#2153](https://github.com/HelloAOLab/seed-bible/pull/2153))
- Ask people to acknowledge AI's limits before their first chat with an AI agent. ([#2073](https://github.com/HelloAOLab/seed-bible/pull/2073))

### 🔧 Changed

- Maps of Bible places now open in about a second instead of 5–10, drawn on an OpenStreetMap street map. ([#2089](https://github.com/HelloAOLab/seed-bible/pull/2089), [#2127](https://github.com/HelloAOLab/seed-bible/pull/2127))
  - Applies to Theographic Data's place maps: in the card, the floating window and the phone sheet.
  - Islands, lakes and provinces show one clean outline that fills the view; regions without a fixed border show as soft shading.
  - On a phone, a card's map is a still preview: tap it to open the full map in a sheet.
- Open Today at its own address, such as `/en/today`, instead of over the reader, so Back and Forward move between Today and the reader. ([#2111](https://github.com/HelloAOLab/seed-bible/pull/2111))
- Give the full Discover panel the same design as the compact one. ([#2071](https://github.com/HelloAOLab/seed-bible/pull/2071))
- Use near-white and gray accents in the dark theme instead of orange. ([#2123](https://github.com/HelloAOLab/seed-bible/pull/2123))
- Return to where you were after signing in from the profile page, instead of staying on your profile. ([#2065](https://github.com/HelloAOLab/seed-bible/pull/2065))
- Show the Tabs menu's bookmarks button as an outline while its panel is closed and in the primary color while open, like the saves star. ([#2115](https://github.com/HelloAOLab/seed-bible/pull/2115))
  - Deleting a bookmark from that panel now asks first, and shows a spinner while it deletes.
- Edit a sidebar bookmark in the Edit bookmark window instead of in the row itself. ([#2134](https://github.com/HelloAOLab/seed-bible/pull/2134))

### 🐛 Fixed

- Fix visiting with a language, such as `?lang=es`, opening the default translation instead of one in that language. ([#2070](https://github.com/HelloAOLab/seed-bible/pull/2070))
- Fix AI Transcript coming back after you uninstall it, and AI Transcript core never finishing its install. ([#2069](https://github.com/HelloAOLab/seed-bible/pull/2069))
- Show the main button in friend link prompts and unsaved-changes dialogs in the normal style instead of the red one meant for deleting. ([#2080](https://github.com/HelloAOLab/seed-bible/pull/2080))
- Put the bookmark list back when saving a bookmark change fails, instead of showing a change that wasn't saved. ([#2115](https://github.com/HelloAOLab/seed-bible/pull/2115))
- Show each image's upload date in Your content's Images, instead of the last time it was used as a cover. ([#2109](https://github.com/HelloAOLab/seed-bible/pull/2109))
- Fix the profile picture on the phone's You button looking color-inverted in the dark theme. ([#2110](https://github.com/HelloAOLab/seed-bible/pull/2110))
- Fix Scripture width values of 100 or more being cut off in Settings. ([#2137](https://github.com/HelloAOLab/seed-bible/pull/2137))

### 🗑️ Removed

- Remove the Locations extension; Theographic Data shows each chapter's places in every language, where Locations only worked in English. ([#2127](https://github.com/HelloAOLab/seed-bible/pull/2127))

## v1.16.0 — 2026-11-03

### ✨ Added

- Download your uploaded images from Your content, and see their details in the image preview. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Delete branding from Your content. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Let extensions use the same search bar as the rest of the app. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Show a verse of the day on the Today screen for signed-in users, in the translation you're reading. ([#2094](https://github.com/HelloAOLab/seed-bible/pull/2094))

### 🔧 Changed

- Ask before deleting highlights, notes, saves, folders, branding and themes on Your content, naming what will be deleted. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Close Today, Search, Plans and the Bible Stack window when their button is pressed again, instead of opening them again. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Give every search box the same look, with a round clear button instead of the browser's blue ×. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Animate menus, modals, the sidebar and docked side panes as they open and close. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Give sidebar, pane header and reader header buttons one hover style. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Show a tab, bookmark or save row's ⋯ button on desktop only on hover or for the selected tab, and make the whole tab row clickable. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
  - Note cards' ⋮ button also appears on hover, and stays in view while scrolling long cards.
- Outline modals, menus and panels with the theme's divider color instead of its secondary color. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Lay out saves on Your content as an even grid in Bible order, with each save's translation and folder count. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
  - Highlights and saves show short translation codes, like `VDV`.
  - Saves in the sidebar are also listed in Bible order.
- Replace the Today screen's header with a close button beside the greeting. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Open Share, session settings, the photo pickers and image previews as bottom sheets on phones. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Keep Settings open on desktop when opening Account or About, as it already did for Extensions. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Fade the edges of scrolling tab lists and filter pills, and let the mouse wheel scroll the pills sideways. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Show a fourth tool in the desktop toolbar instead of the More button when there are only four. ([#2085](https://github.com/HelloAOLab/seed-bible/pull/2085))
- Make the selected verse's flare last longer, with a soft background that fades out early if you deselect the verse. ([#2082](https://github.com/HelloAOLab/seed-bible/pull/2082), [#2083](https://github.com/HelloAOLab/seed-bible/pull/2083))
- Show the chapter sooner on first load, with less text jumping around as fonts and saved reading settings load. ([#2106](https://github.com/HelloAOLab/seed-bible/pull/2106), [#2105](https://github.com/HelloAOLab/seed-bible/pull/2105))

### 🐛 Fixed

- Fix the desktop sidebar's collapse button getting stuck after widening the window with the phone drawer open. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Fix pages briefly showing a different chapter on load before redrawing the right one. ([#2102](https://github.com/HelloAOLab/seed-bible/pull/2102), [#2104](https://github.com/HelloAOLab/seed-bible/pull/2104))
- Fix the book selector sometimes opening empty; it now shows a loading or failed message instead. ([#2091](https://github.com/HelloAOLab/seed-bible/pull/2091))
- Fix "Open in new panel" showing in the tab menu on phones. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))
- Fix the app briefly showing the light theme while loading when your theme or device is set to dark. ([#2107](https://github.com/HelloAOLab/seed-bible/pull/2107))
  - The first screen now uses your saved theme, including the one saved to your account when you're signed in.
  - With nothing saved yet, it follows your device's light or dark setting until your account loads.

### 🗑️ Removed

- Remove the Today button from the sidebar's Tabs header; Today is still in the toolbar. ([#2090](https://github.com/HelloAOLab/seed-bible/pull/2090))

## v1.15.0 — 2026-10-26

### ✨ Added

- Add third-party extensions from a link; they run sandboxed and can only use the permissions you approve when installing. ([#2035](https://github.com/HelloAOLab/seed-bible/pull/2035))
  - The install dialog groups what the extension can do into cards and names who uploaded it.
  - Extensions can ask for extra permissions later, only when they need them.
- Add tools for building, testing and publishing your own Seed Bible extensions, installable from npm. ([#2035](https://github.com/HelloAOLab/seed-bible/pull/2035), [#2057](https://github.com/HelloAOLab/seed-bible/pull/2057), [#2064](https://github.com/HelloAOLab/seed-bible/pull/2064))
- Show other people in a shared session when you select a verse, with a brief effect in your color. ([#2015](https://github.com/HelloAOLab/seed-bible/pull/2015))
  - Hosts choose who sees it: hosts only, everyone, or no one.
  - You can turn the effect off for yourself; it follows your reduced-motion setting by default.
- Animate the Books button's Seed Bible icon growing from a seed, once each time the app loads. ([#2052](https://github.com/HelloAOLab/seed-bible/pull/2052))

### 🔧 Changed

- The desktop toolbar now matches the mobile one: Today, Books and Search, plus a More menu for everything else. ([#2059](https://github.com/HelloAOLab/seed-bible/pull/2059))
  - Discover, Chat, Plans and buttons added by extensions are in More, so installing extensions no longer makes the toolbar wider.
  - More only appears when it has something in it, and shows Chat's unread count while Chat is inside it.
- Closing a text or link item during a playlist keeps going the way you were moving, instead of always moving on. ([#1953](https://github.com/HelloAOLab/seed-bible/pull/1953))
  - Closing the first item moves on, including when you pressed Play on your own playlist.
  - It stays put if you opened a later item directly, and it no longer ends the playlist.
  - Tap the item you're already on in the queue to open it again.
- List extensions in Installed and Available sections with search, and give each one its own page with About, Permissions and Settings. ([#2035](https://github.com/HelloAOLab/seed-bible/pull/2035), [#2053](https://github.com/HelloAOLab/seed-bible/pull/2053), [#2055](https://github.com/HelloAOLab/seed-bible/pull/2055))
  - On desktop, Extensions opens as a full-screen page instead of a list in the sidebar.
  - Extensions can show their own icon instead of their initials.
- Open the Profile screen from Settings > Account instead of an account form in the sidebar. ([#2056](https://github.com/HelloAOLab/seed-bible/pull/2056))
- Show your name and description above your email and location on the profile card. ([#2043](https://github.com/HelloAOLab/seed-bible/pull/2043))
- Find your customizations under Branding in Your content instead of on their own Settings page, and create one from Create > Custom Branding. ([#2063](https://github.com/HelloAOLab/seed-bible/pull/2063))
- The sidebar now looks more streamlined and is less distracting when collapsed. ([#2061](https://github.com/HelloAOLab/seed-bible/pull/2061))

### 🐛 Fixed

- Fix the compact Discover panel's filters being cut off on desktop. ([#1950](https://github.com/HelloAOLab/seed-bible/pull/1950))
- Fix being signed out unexpectedly when the app refreshed your session, especially with several tabs open. ([#2036](https://github.com/HelloAOLab/seed-bible/pull/2036))
- Fix the reader toolbar covering the Log out button on the Profile screen. ([#2043](https://github.com/HelloAOLab/seed-bible/pull/2043))

### 🗑️ Removed

- Remove the Toolbar settings page for hiding and reordering toolbar buttons. ([#2062](https://github.com/HelloAOLab/seed-bible/pull/2062))
- Remove the Download and Upload Extensions buttons from Settings > Extensions. ([#2035](https://github.com/HelloAOLab/seed-bible/pull/2035))

## v1.14.0 — 2026-10-19

### ✨ Added

- Add notes to scripture items in playlists and reading plans, shown beside the passage while it plays. ([#1988](https://github.com/HelloAOLab/seed-bible/pull/1988))
  - A note can have an optional title, which also shows in the playlist queue.
  - The passage stays highlighted while its note is open.
  - A scripture reference in a note opens without leaving the playlist, and "Back to playlist" returns to the step, for everyone in a shared session.
- Edit a reading that's already in a reading plan, instead of only adding or removing readings. ([#1988](https://github.com/HelloAOLab/seed-bible/pull/1988))
- Show a notice at the top or bottom of the reader when someone else highlights a verse you can't see; tap it to scroll there. ([#1974](https://github.com/HelloAOLab/seed-bible/pull/1974))
  - The notice shows who highlighted which verse, then shrinks to a small indicator in the corner.
- Add an Embed option to the Share window, with a theme choice, a preview and code to copy into your own website. ([#1948](https://github.com/HelloAOLab/seed-bible/pull/1948))
- Add a "Show discovered content" switch under Settings → Display & Theme to hide the compact Discover panel and its toolbar button. ([#1935](https://github.com/HelloAOLab/seed-bible/pull/1935))
  - With it off, a verse's note button opens the Discover side panel instead.
- Add Previous and Next buttons to a playlist item's window while the playlist plays, so you can move through it without closing the window. ([#1985](https://github.com/HelloAOLab/seed-bible/pull/1985))
  - Closing the window now moves on to the next item, the same as Next.
- Add a back button to reading plans opened from Profile or "Your content", instead of only an X that drops you on the reader. ([#1949](https://github.com/HelloAOLab/seed-bible/pull/1949))
- Add a Create button to the "Your content" screen for starting a new playlist. ([#1938](https://github.com/HelloAOLab/seed-bible/pull/1938))
- Let a customization choose whether extensions it doesn't list are available or hidden, including ones added later. ([#2019](https://github.com/HelloAOLab/seed-bible/pull/2019))
- Keep the theme editor's live preview in view on desktop by floating it beside the pane once you scroll past it. ([#2012](https://github.com/HelloAOLab/seed-bible/pull/2012))
  - The preview shows the highlight color you're editing.
- Let extensions open fullscreen and side panes without a header bar. ([#1927](https://github.com/HelloAOLab/seed-bible/pull/1927))

### 🔧 Changed

- Turn Today's Community section into a feed of notes, replies and reading, with All, Notes and Reading filters. ([#1946](https://github.com/HelloAOLab/seed-bible/pull/1946))
  - People who read the same chapter around the same time are grouped, such as "Ana and Ben both read John 2".
  - It opens on recent activity with "See more" for older entries, and a History button opens the activity grid, instead of a time-frame menu.
- Manage reading plans from a ⋮ menu with Share, Edit and Delete, and confirm deletes in a window instead of an in-place "Delete for good?" button. ([#1949](https://github.com/HelloAOLab/seed-bible/pull/1949))
- Color the book selector and verse toolbar with the theme's reader toolbar colors, instead of colors of their own. ([#2018](https://github.com/HelloAOLab/seed-bible/pull/2018))
- Show the Apologist agent's own icon in chats, including to others in a shared chat, instead of an animal placeholder. ([#2010](https://github.com/HelloAOLab/seed-bible/pull/2010))

### 🐛 Fixed

- Open a session link's chapter inside the session, instead of in a separate tab beside it. ([#2022](https://github.com/HelloAOLab/seed-bible/pull/2022))
  - If the session can't be joined, a message says so and the chapter opens in a normal tab.
- Show messages that pop up close together one after another, instead of the newer one replacing the older. ([#1944](https://github.com/HelloAOLab/seed-bible/pull/1944))
- Fix several problems with extensions while viewing a shared customization. ([#2014](https://github.com/HelloAOLab/seed-bible/pull/2014))
  - Signed-out visitors can install extensions, and their picks are kept when they sign in.
  - The customization's auto-installed extensions now install on your first visit.
  - Removing an extension now uninstalls it, including ones the customization installed for you.
- Show a "Couldn't save" message when a customization fails to save, instead of acting as if it saved. ([#2019](https://github.com/HelloAOLab/seed-bible/pull/2019))
- Return the Discover panel to what it showed before you wrote a note, such as a playing playlist, instead of always to its main view on desktop. ([#1990](https://github.com/HelloAOLab/seed-bible/pull/1990))
- Fix starting a playlist not scrolling to its first passage when you're already reading that chapter. ([#1988](https://github.com/HelloAOLab/seed-bible/pull/1988))
- Ask before saving a playlist while an item has unsaved changes, instead of silently dropping them. ([#1988](https://github.com/HelloAOLab/seed-bible/pull/1988))
- Fix words of Jesus inside a highlight ignoring the red-letter color the theme sets for that highlight. ([#2011](https://github.com/HelloAOLab/seed-bible/pull/2011))

## v1.13.0 — 2026-10-12

### ✨ Added

- Show an Apologist team's articles, videos and other content in the Discover pane for the chapter you're reading. ([#1936](https://github.com/HelloAOLab/seed-bible/pull/1936), [#1970](https://github.com/HelloAOLab/seed-bible/pull/1970))
  - Turn it on with the Apologist extension's new Discover content switch, or open a link that includes the team's ID.
  - Signed-in users can save their Apologist team ID, API key and agent details in the extension's settings.
- Bring back bookmarks as named, colored markers that you move from chapter to chapter as you read. ([#1984](https://github.com/HelloAOLab/seed-bible/pull/1984))
  - Tap the bookmark button above a chapter to move a bookmark there. You can have up to 5.
  - Your bookmarks show on tabs, on the Today screen and in a new Bookmarks panel, where you can rename, recolor or delete them.
- Show a progress bar while a chapter is read aloud, and drag it to skip ahead or go back. ([#1959](https://github.com/HelloAOLab/seed-bible/pull/1959))
  - The reader scrolls along with the verse being read, so you can follow without touching the screen.
  - Listening carries on when you switch tabs.
  - Works for recorded narration and for chapters read aloud by your device's voice.
- Add a References extension that shows each verse's cross-references in the Discover pane. ([#1794](https://github.com/HelloAOLab/seed-bible/pull/1794))
  - It offers to download every cross-reference so they still open offline.
- Offer ways to keep reading when a chapter fails to load: switch to a translation saved on your device, or download this one once you're back online. ([#1928](https://github.com/HelloAOLab/seed-bible/pull/1928))
  - If trying again works, a small prompt offers to download the translation for offline reading.
- Have AI chat quote from the Bible translation you're reading, falling back to BSB when Apologist doesn't support it. ([#1792](https://github.com/HelloAOLab/seed-bible/pull/1792))
  - When you ask for a different translation, the chat offers to switch your open tab to it.
- Share a session with a QR code that others can scan to join it, from the session's Share window. ([#1884](https://github.com/HelloAOLab/seed-bible/pull/1884))
- Show the reading plans you've created on the "Your content" screen, with a Reading plans chip to see just those. ([#1860](https://github.com/HelloAOLab/seed-bible/pull/1860))
- Add an "Images" section to the "Your content" screen where you can view or delete the images you've uploaded. ([#1861](https://github.com/HelloAOLab/seed-bible/pull/1861))
- Preview a scripture item while editing a playlist or reading plan: tap it to read the passage right beneath it. ([#1889](https://github.com/HelloAOLab/seed-bible/pull/1889))
- Let extensions keep settings such as API keys secret, so their values never come back to the browser. ([#1926](https://github.com/HelloAOLab/seed-bible/pull/1926), [#1958](https://github.com/HelloAOLab/seed-bible/pull/1958))
  - A Customization can provide these values for everyone who uses it.
- Add an optional MCP extension that lets AI chat agents use tools from MCP servers you add. ([#1670](https://github.com/HelloAOLab/seed-bible/pull/1670))

### 🔧 Changed

- Close the verse toolbar after you use Copy, Save, Share or Compare, instead of leaving it open over the pane the action opened. ([#1899](https://github.com/HelloAOLab/seed-bible/pull/1899))
  - The toolbar also hides while you write a new note.
- Skip the Install App and Download Translation prompts when you choose "No thanks" on the introduction tour or leave it partway through. ([#1955](https://github.com/HelloAOLab/seed-bible/pull/1955))
- Keep Highlight, Save, Note and Copy on the first row of the mobile verse sheet, instead of letting extension tools such as Ask AI push them into the drawer. ([#1968](https://github.com/HelloAOLab/seed-bible/pull/1968))
- Redesign the customization screens in Settings, with theme previews and a live preview while you edit a theme. ([#1983](https://github.com/HelloAOLab/seed-bible/pull/1983))
- Redesign the About page with cards for features such as Playlists, Sessions and Shared Reading, plus Release Notes and tour buttons. ([#1979](https://github.com/HelloAOLab/seed-bible/pull/1979))
- Have AI chat reply in the language you write in. ([#1792](https://github.com/HelloAOLab/seed-bible/pull/1792))
- Move Playlist history from the Discover pane to your profile. ([#1919](https://github.com/HelloAOLab/seed-bible/pull/1919))
- Remember the Scripture map's zoom level between visits, and open it at 75% instead of 60% the first time. ([#1911](https://github.com/HelloAOLab/seed-bible/pull/1911))
- Close every other pane when you open a customization to edit, so the editor is the only pane on screen. ([#1925](https://github.com/HelloAOLab/seed-bible/pull/1925))
- Show long extension descriptions as two lines with a "Read more" link in Settings → Extensions. ([#1924](https://github.com/HelloAOLab/seed-bible/pull/1924))

### 🐛 Fixed

- Fix a new note staying on the chapter you started it on when you move to another chapter. ([#1899](https://github.com/HelloAOLab/seed-bible/pull/1899))
- Fix footnote markers sometimes landing on their own line instead of next to the verse text. ([#1969](https://github.com/HelloAOLab/seed-bible/pull/1969))
- Fix modals closing when you drag to select text inside them and let go over the dimmed background. ([#1971](https://github.com/HelloAOLab/seed-bible/pull/1971))
- Show an error in AI chat when Apologist can't finish an answer, instead of the chat going silent. ([#1792](https://github.com/HelloAOLab/seed-bible/pull/1792))
- Fix submenus opened from the second row of the mobile verse sheet being hidden behind the first row. ([#1940](https://github.com/HelloAOLab/seed-bible/pull/1940))
- Fix a verse toolbar menu, such as Locations, still being open the next time you select verses. ([#1922](https://github.com/HelloAOLab/seed-bible/pull/1922))
- Fix the compact Discover panel's toggle being hidden when the chapter only has your reading plans. ([#1914](https://github.com/HelloAOLab/seed-bible/pull/1914))
- Fix installed extensions missing from Settings → Extensions when the active customization hides them. ([#1972](https://github.com/HelloAOLab/seed-bible/pull/1972))
- Hide the AI button in the playlist editor when no installed AI agent can edit playlists, instead of opening an empty chat. ([#1954](https://github.com/HelloAOLab/seed-bible/pull/1954))
- Fix the chat's send arrow pointing the wrong way in right-to-left languages such as Arabic. ([#1947](https://github.com/HelloAOLab/seed-bible/pull/1947))
- Fix theme cards in Display & Theme showing blank or partial colors while a customization is active. ([#1983](https://github.com/HelloAOLab/seed-bible/pull/1983))

### 🗑️ Removed

- Remove the Show All button from the compact Discover panel. ([#1989](https://github.com/HelloAOLab/seed-bible/pull/1989))

## v1.12.0 — 2026-10-06

### ✨ Added

- Show a "Playlist finished" message when you press next on a playlist's last item, instead of the next button greying out. ([#1932](https://github.com/HelloAOLab/seed-bible/pull/1932))
  - Close stops the playlist, and Share opens your device's share sheet or copies the playlist's link.
  - Dismissing it with the X keeps the playlist playing, and pressing next again goes on to the next chapter.
  - Reading plan days don't show it.
- Offer to switch to a downloaded translation in the same language when a chapter fails to load, if it has that chapter. ([#1844](https://github.com/HelloAOLab/seed-bible/pull/1844))
  - When more than one matches, you pick from the same searchable menu Settings uses for language.
- Link someone straight into a tutorial with `?tutorial=<id>`, optionally at a given step with `&tutorialStep=<n>`. ([#1885](https://github.com/HelloAOLab/seed-bible/pull/1885))
  - The main tour's ID is `introduction`; all IDs are listed in `docs/tutorial-links.md`.
  - The address tracks the current step, so refreshing mid-tutorial picks up where you left off.
- Give each shared playlist its own page at `/{lang}/playlist/{id}/{title}`, instead of the link opening straight onto a chapter. ([#1909](https://github.com/HelloAOLab/seed-bible/pull/1909))
  - The page shows the playlist's cover, author and description, with "Start Playlist" and "Close" buttons; link previews show the same.
  - While it plays, the player shows who made it, and the address includes the step so reloading or sharing opens that step.
  - A deleted playlist shows "Playlist not found", and one that fails to load offers "Try again".
  - Old `?playlist=` links redirect to the new page.
- Give each shared reading plan its own page at `/{lang}/reading-plan/{id}/{title}`, instead of the link opening straight onto a chapter. ([#1910](https://github.com/HelloAOLab/seed-bible/pull/1910))
  - The page shows the plan's cover, author, description, number of sessions and roughly how long each takes to read.
  - "Start Reading Plan" opens the plan's setup screen; if you've already started, you can "Resume" or "Start from beginning".
  - Link previews, deleted or failed plans, and old `?readingPlan=` links work the same as for shared playlists.
  - Playing a day of the plan shows who made it in the player.
- Show a preview for links in a playlist or reading plan, with the page's image, title and description above the "Open" button. ([#1933](https://github.com/HelloAOLab/seed-bible/pull/1933))
  - A link you didn't give a title is listed by the page's title instead of its raw URL.
  - Links saved earlier get a preview the next time you edit and save the playlist or plan.
- Fall back to a plain text box for annotations when the rich text editor can't load, instead of the form breaking. ([#1930](https://github.com/HelloAOLab/seed-bible/pull/1930))
  - A banner explains why, and the rich editor is tried again the next time you open the form while online.
- Show a minimal layout when Seed Bible is embedded in another site with `?embed=minimal` (or `?embed=true`). ([#1843](https://github.com/HelloAOLab/seed-bible/pull/1843))
  - The header has just the translation picker, quick settings and an "Open in New Tab" button.
  - The toolbar has play audio, previous and next chapter, and the book and chapter name.
- Tap the book and chapter title in the mobile reader to open the book selector, instead of it being a plain label. ([#1906](https://github.com/HelloAOLab/seed-bible/pull/1906))
- Open the matching book and chapter when you click a piece in the Bible Stack pattern. ([#1890](https://github.com/HelloAOLab/seed-bible/pull/1890))
  - Pieces also show which ones other participants in a shared session are viewing.
- Let extensions set limits on their settings, such as a number's minimum and maximum or a text's length. ([#1873](https://github.com/HelloAOLab/seed-bible/pull/1873))
  - A setting with a fixed set of choices shows as a dropdown instead of a free-text field.
- Show a first-time guided tour when you create a customization, covering its name and logo and then the theme editor. ([#1779](https://github.com/HelloAOLab/seed-bible/pull/1779))
- Add friends, so you and the people you read with can see each other's notes, playlists and reading plans. ([#1939](https://github.com/HelloAOLab/seed-bible/pull/1939))
  - Send, accept and manage friend requests from the new Friends screen on Profile, by user ID, by sharing your friend link, or with the Add friend button beside each participant in a shared session.
  - Friends' notes show in Discover and the phone verse sheet, their playlists and reading plans get their own sections, and their reading shows in Today's Community section.
  - Live sessions your friends host show up as invitations you can join.

### 🔧 Changed

- Hide a theographic discover item's notes section when it has no notes, instead of showing it empty. ([#1896](https://github.com/HelloAOLab/seed-bible/pull/1896))
- Limit a theographic discover item's quoted verses to a couple of lines, scrollable for the rest, instead of showing the whole range. ([#1901](https://github.com/HelloAOLab/seed-bible/pull/1901))
- Drop the quotation marks around verses quoted in theographic discover panels, since the verse already sits in its own box. ([#1905](https://github.com/HelloAOLab/seed-bible/pull/1905))
- Stop installing the Theographic Data extension automatically.

### 🐛 Fixed

- Fix the Discover panel being empty on the first chapter you open, instead of only appearing after you navigate to another chapter. ([#1858](https://github.com/HelloAOLab/seed-bible/pull/1858))
- Hide the compact discover panel while the full discover pane is open, instead of it overlapping the pane. ([#1907](https://github.com/HelloAOLab/seed-bible/pull/1907))
- Add more spacing between the scripture and the compact discover panel on mobile. ([#1897](https://github.com/HelloAOLab/seed-bible/pull/1897))
- Let a long annotation scroll in the mobile verse toolbar, instead of running off the top of the screen. ([#1856](https://github.com/HelloAOLab/seed-bible/pull/1856))
- Close the discover panel and return to where you were reading after saving a note on mobile, instead of leaving the discover panel open. ([#1918](https://github.com/HelloAOLab/seed-bible/pull/1918))
- Fix the mobile toolbar's "More" menu rendering option titles off-screen in right-to-left languages, showing only their icons. ([#1916](https://github.com/HelloAOLab/seed-bible/pull/1916))
- Make the Seed Bible logo on the login screen respond to the theme, instead of staying dark and nearly invisible in dark theme. ([#1913](https://github.com/HelloAOLab/seed-bible/pull/1913))
- Fix the book selector's "All books" filter getting stuck on the Apocrypha list on desktop, and fix the layout of the Apocrypha info popup on desktop. ([#1891](https://github.com/HelloAOLab/seed-bible/pull/1891))
- Hide the hero image placeholder on a playlist or reading plan that has none set, instead of showing an empty placeholder box. ([#1893](https://github.com/HelloAOLab/seed-bible/pull/1893), [#1894](https://github.com/HelloAOLab/seed-bible/pull/1894))
- Let the side discover panel scroll to its last items instead of running past the bottom of the visible pane. ([#1883](https://github.com/HelloAOLab/seed-bible/pull/1883))
- Fix the Playlists list showing at most ten of your playlists. ([#1939](https://github.com/HelloAOLab/seed-bible/pull/1939))
- Make dropdown options in Settings and in the playlist item type picker readable in dark theme, instead of dark text on a white menu. ([#1937](https://github.com/HelloAOLab/seed-bible/pull/1937))

### 🗑️ Removed

- Hide the "About Seed Bible" entry from Settings on whitelabeled deployments. ([#1871](https://github.com/HelloAOLab/seed-bible/pull/1871))

## v1.11.0 — 2026-09-28

### ✨ Added

- Show a note icon beside each verse that has a note when reading on a phone. ([#1776](https://github.com/HelloAOLab/seed-bible/pull/1776))
  - Tap the icon to select the verse and open its note.
  - Before, the only sign of a note was a box around the verse number.
- Show where everyone else is reading in a shared session. ([#1775](https://github.com/HelloAOLab/seed-bible/pull/1775))
  - Each participant gets a coloured bar beside the verses on their screen, topped with their avatar.
  - People on the same verses appear side by side, and a crowd collapses into an avatar stack.
  - A person's bar is hidden while they're in another tab.
- Let a Customization set its own default Bible translation, overriding Seed Bible's normal per-language default for anyone reading with that Customization active. ([#1778](https://github.com/HelloAOLab/seed-bible/pull/1778))
- Show the people, places and events a chapter names, from the Theographic Bible Metadata dataset. ([#1744](https://github.com/HelloAOLab/seed-bible/issues/1744))
  - New People, Places and Events filters in the Discover panel, each listing what the chapter mentions and the verses it appears in. Tap a verse to jump to it.
  - Open an entry and pick one of the chapter's verses that mention it to read it, quoted in your translation with the name marked.
  - Each entry also shows its facts — a person's family, a place's other names and what it's called today, an event's date and participants — and its full dictionary entry. Places appear on a map right in the entry, which can be moved into its own window.
  - Select a verse and the lists narrow to what that verse mentions.
  - These are left out of the "All" view until you pick one of the three filters, so a chapter with dozens of names doesn't bury your own notes.
  - Comes as the "People, Places & Events" extension, installed automatically. Uninstall it from Settings ▸ Extensions if you don't want it.
- Let extensions add their own kinds of content to Discover. Each kind gets its own filter in the Discover panel and its own section in the Discover pane, and can be kept out of the "All" view until it's picked.
- Show a compact reader when Seed Bible is embedded on another site with `?embed=minimal` or `?embed=true`: translation, open in a new tab, quick settings, and chapter navigation, without the Today screen or the bottom tab bar. ([#1843](https://github.com/HelloAOLab/seed-bible/pull/1843))
  - Quick settings keep scripture and UI size, but hide "Go to all settings".
- Show the people, places and events a chapter mentions in the Discover panel, from the Theographic Bible Metadata dataset. ([#1839](https://github.com/HelloAOLab/seed-bible/pull/1839))
  - Pick the new People, Places or Events filter to list them with the verses they appear in; select a verse to narrow the list.
  - Open an entry to see its facts, its dictionary entry and the verses that mention it. Places also show a map.
  - They stay out of the "All" view until you pick one of these filters.
  - Installed automatically as the "People, Places & Events" extension, which you can uninstall from Settings ▸ Extensions.
- Let extensions add their own kinds of content to Discover. ([#1839](https://github.com/HelloAOLab/seed-bible/pull/1839))
  - Each kind gets its own filter in the Discover panel and its own section in the Discover pane.
  - An extension can keep its content out of the "All" view until its filter is picked.
- Add a System theme in Settings ▸ Display & Theme that follows your device's light or dark mode, and use it by default. ([#1805](https://github.com/HelloAOLab/seed-bible/pull/1805))
  - A Customization with both a light and a dark variant also offers System.
  - Theme cards wrap into a two-column grid instead of scrolling sideways.
- Let a deployment supply its own theme presets and a sidebar logo that links to its website. ([#1834](https://github.com/HelloAOLab/seed-bible/pull/1834), [#1837](https://github.com/HelloAOLab/seed-bible/pull/1837))
  - A Customization's own logo still takes precedence over the deployment's.

### 🔧 Changed

- Move the playlists section from the discover panel to the "Your Content" screen. ([#1838](https://github.com/HelloAOLab/seed-bible/pull/1838))
- Simplify the Welcome screen that new and signed-out visitors see. ([#1855](https://github.com/HelloAOLab/seed-bible/pull/1855))
  - Shows today's date above the greeting and adds a "Take a tour" button.
  - The tour no longer offers itself on top of Welcome; it waits until you close it.
  - On desktop the sidebar starts collapsed for new visitors, and it remembers whether you left it open or collapsed.
- Limit the reading plans list to a readable width on large screens instead of stretching it across the whole window. ([#1895](https://github.com/HelloAOLab/seed-bible/pull/1895))

### 🐛 Fixed

- Open a shared playlist and reading plan on its first scripture chapter instead of the chapter the sharer was reading, so the reader does not load one chapter and then jump to another. ([#1840](https://github.com/HelloAOLab/seed-bible/pull/1840)) ([#1841](https://github.com/HelloAOLab/seed-bible/pull/1841))
- Show an extension's Discover content as soon as the extension is installed, and remove it as soon as it's uninstalled, instead of waiting until you move to another chapter. ([#1839](https://github.com/HelloAOLab/seed-bible/pull/1839))
- Stop counting reading time for a chapter hidden behind Today or another full-screen pane, so a new account no longer gets reading history for a chapter it never read. ([#1855](https://github.com/HelloAOLab/seed-bible/pull/1855))
- Fix gaps above and below the chat on phones; it now fills the screen above the tab bar. ([#1857](https://github.com/HelloAOLab/seed-bible/pull/1857))
- Fix the bottom toolbar staying hidden when Ask AI opens the chat after you've scrolled down on a phone. ([#1857](https://github.com/HelloAOLab/seed-bible/pull/1857))
- Fix the book and chapter picker on phones showing desktop rounded corners and a border and sliding up slowly, instead of opening flat and full-screen instantly. ([#1898](https://github.com/HelloAOLab/seed-bible/pull/1898))

## v1.10.0 — 2026-09-21

### ✨ Added

- Focus the annotation editor when it opens so you can start typing right away, whether you are writing a new note or editing an existing one. ([#1826](https://github.com/HelloAOLab/seed-bible/pull/1826))
- Listen to translations that have no narrated audio; the Listen button now reads the chapter aloud with your device's built-in voice when it has one for that language. ([#1803](https://github.com/HelloAOLab/seed-bible/pull/1803))
  - The rest of the chapter dims so the verse being read stands out.
- Show House of the Lord's 3D exhibits in Discover for chapters that mention them, with a button to explore the exhibit and a shortcut to each piece the chapter mentions. ([#1791](https://github.com/HelloAOLab/seed-bible/pull/1791))
  - An Explore menu inside the exhibit lists its pieces and the verses that mention each one; picking a verse opens it in the reader.
  - The exhibit follows the reader's light or dark theme.
- Add a Seed Bible Default Content extension, installed from Settings → Extensions, that shows Bible Project and other hand-picked videos in Discover for the chapter you're reading. ([#1717](https://github.com/HelloAOLab/seed-bible/pull/1717))
  - Videos are grouped by creator, show a preview image, and play in a window when you tap them.
- Let extensions offer their own settings, which you change with Configure in Settings → Extensions. ([#1747](https://github.com/HelloAOLab/seed-bible/pull/1747))
  - Customization authors can set defaults for everyone using their customization with "Configure default overrides".
  - Changing extension settings requires signing in.
- Use a customization's logo as the tab icon, home screen icon and link preview image when opening its share link. ([#1759](https://github.com/HelloAOLab/seed-bible/pull/1759))

### 🔧 Changed

- Show "The host disconnected from the session" and "The host reconnected to the session" when the host of a shared session you've joined drops out and comes back, instead of "Reconnecting to the session…" and "Reconnected to the session". ([#1727](https://github.com/HelloAOLab/seed-bible/pull/1727))
  - You now also see "You lost connection to the session" and "You rejoined the session" when your own connection drops and returns.
- Update a downloaded translation automatically when a newer version is available, instead of waiting for you to tap it in the translation list. ([#1752](https://github.com/HelloAOLab/seed-bible/pull/1752))
  - With data saver turned on, you're asked first.
- Ask whether to turn off all tutorials or skip just this one when you press Skip, instead of showing a "Don't show tutorials" button on every tutorial step. ([#1832](https://github.com/HelloAOLab/seed-bible/pull/1832))
  - Back and Next now stay in the same corners on every step.
- Reuse an open House of the Lord exhibit when you pick another piece from a verse's tools, instead of opening a new pane each time. ([#1791](https://github.com/HelloAOLab/seed-bible/pull/1791))

### 🐛 Fixed

- Fix the reader sitting partly offscreen after swiping between chapters on mobile and then rotating to a larger layout. ([#1828](https://github.com/HelloAOLab/seed-bible/pull/1828))
- Lift the mobile Search verses field off the scripture with a box shadow so it no longer blends into the verse text. ([#1827](https://github.com/HelloAOLab/seed-bible/pull/1827))
- Restore your place in a chapter when you go back to it with the browser's back or forward button, instead of always landing at the top. Going back means "take me to where I was", so it now returns you to the spot you were reading. Opening a chapter any other way — Next/Previous, the Bible Selector, or switching translation — still starts you at the chapter heading, so you can see which chapter you have landed on. ([#1825](https://github.com/HelloAOLab/seed-bible/pull/1825))
- Fix the installed Android app's status bar staying white; it now matches the app's background in light, dark and custom themes. ([#1817](https://github.com/HelloAOLab/seed-bible/pull/1817))
- Fix House of the Lord pieces inside the tent, such as the menorah and the ark, being impossible to select while the walls or curtains were showing. ([#1791](https://github.com/HelloAOLab/seed-bible/pull/1791))
- Fix the House of the Lord camera cutting off large pieces when you select them; each piece is now framed to fit its size. ([#1791](https://github.com/HelloAOLab/seed-bible/pull/1791))

### 🗑️ Removed

- Remove the About button from the desktop sidebar; About Seed Bible is still in the settings menu. ([#1833](https://github.com/HelloAOLab/seed-bible/pull/1833))

## v1.9.0 — 2026-09-14

### ✨ Added

- Add a profile screen for managing your content, opened from the new "You" tab on mobile or the avatar at the bottom of the sidebar on desktop. ([#1721](https://github.com/HelloAOLab/seed-bible/pull/1721))
  - Shows your picture, email, location and description, which you can change from an Edit profile screen.
  - "Your content" lists your notes, highlights, saves and playlists, searchable by reference or by highlighted verse text.
  - Clear a highlight, or edit and remove a save, right from Your content.
- Save a note with Cmd+Enter on Mac or Ctrl+Enter on Windows and Linux, while Enter still starts a new line. ([#1789](https://github.com/HelloAOLab/seed-bible/pull/1789))
- Ask before adding highlights and notes made while signed out to the account you sign in to, so a shared device doesn't hand one person's content to the next. ([#1735](https://github.com/HelloAOLab/seed-bible/pull/1735))
- Accept period-separated references like "Gen 1.1", "Gen.1.1" and "Gen. 1:1" when adding entries to a playlist or reading plan. ([#1773](https://github.com/HelloAOLab/seed-bible/pull/1773))
- Let extensions choose a pane's starting size when opening it, instead of always opening at 480x320. ([#1804](https://github.com/HelloAOLab/seed-bible/pull/1804))

### 🔧 Changed

- Allow highlighting while signed out or offline instead of asking you to sign in first; highlights sync to your account once you're signed in and online. ([#1735](https://github.com/HelloAOLab/seed-bible/pull/1735))
- Rename bookmarks to saves, including the default folder, which becomes "My Saves" instead of "My Bookmarks". Existing bookmarks carry over with their folders intact. ([#1763](https://github.com/HelloAOLab/seed-bible/pull/1763))
- Show a star on save buttons, outlined until a passage is saved and filled once it is, instead of a bookmark icon. ([#1763](https://github.com/HelloAOLab/seed-bible/pull/1763))
- Open a saved passage's folders for editing when you press its save button again, instead of removing the save. ([#1763](https://github.com/HelloAOLab/seed-bible/pull/1763))
- Show "You" in the mobile bottom bar instead of Bookmarks, so the tabs read Today, You, Bible, Search, More. ([#1721](https://github.com/HelloAOLab/seed-bible/pull/1721))
  - Saves and Chat now live in the More menu, including with `?chatFirst=true`.
- Replace the browser's built-in color picker with an in-app one for highlight, theme and customization colors, which only applies a color once you confirm it. ([#1756](https://github.com/HelloAOLab/seed-bible/pull/1756))
  - Theme and customization colors preview live while you adjust them.
- Title the profile picture editor "Change profile picture" instead of "Update picture". ([#1721](https://github.com/HelloAOLab/seed-bible/pull/1721))
- Combine the profile picture editor's "Choose from gallery" and "Upload a file" into one "Upload from device" option, and only offer "Take a photo" where the device can open a camera. ([#1721](https://github.com/HelloAOLab/seed-bible/pull/1721))

### 🐛 Fixed

- Close the Today screen when another screen opens over it. Opening Discover or Reading plans while Today was up left them behind it, with nothing on screen to say they had opened — Today fills the reader area, and only a pane that fills it too would displace one. Today now steps aside for anything else that opens. ([#1552](https://github.com/HelloAOLab/seed-bible/issues/1552))
- Stop linking an ambiguous chapter-to-verse range in prose. "John 1-2:3" mixes a whole-chapter start with a verse end, and used to link as John 1–2 with the ":3" silently dropped; it now links nothing rather than a reference the reader did not write. ([#1773](https://github.com/HelloAOLab/seed-bible/pull/1773))
- Fix "Read more" appearing on a playlist's description in the Discover panel however short the description is, for some fonts. Whether it fitted on one line was worked out from a guessed line height (1.2 times the font size) rather than a real one, and whether that guess came out too small depended on the font in use — with the default font it behaved correctly, but with a taller one, such as the fallbacks used for Chinese and Thai text, even a three-word description got a "Read more" that expanded to nothing. It now compares the line's real width against the space it has, which does not depend on the font. ([#1552](https://github.com/HelloAOLab/seed-bible/issues/1552))
- Fix the last chapters of a reading session going missing from reading history when the tab closed, the page reloaded, or the phone froze the app. ([#1762](https://github.com/HelloAOLab/seed-bible/pull/1762))
  - Reading is now recorded on the device first and synced to the server once a connection is available.
  - Today's reading shows up right away, even with no connection.
- Fix one failed reading-history sync breaking every later reading-history load and save until the page reloaded. ([#1762](https://github.com/HelloAOLab/seed-bible/pull/1762))
- Fix Discover and Reading plans opening hidden behind the Today screen; Today now closes when another screen opens over it. ([#1721](https://github.com/HelloAOLab/seed-bible/pull/1721))
- Fix "Read more" appearing on short playlist descriptions in the Discover panel with some fonts, such as those used for Chinese and Thai text. ([#1721](https://github.com/HelloAOLab/seed-bible/pull/1721))
- Fix chapter references in notes, like "Jonah 2", linking to the note's own verse number instead of the whole chapter. ([#1772](https://github.com/HelloAOLab/seed-bible/pull/1772))
- Stop linking an ambiguous range like "John 1-2:3" as John 1-2 with the ":3" silently dropped. ([#1773](https://github.com/HelloAOLab/seed-bible/pull/1773))
- Fix a customization's share link including the page you were reading; it now links to just the customization. ([#1764](https://github.com/HelloAOLab/seed-bible/pull/1764))
- Fix long toolbar menus running off the screen; they now scroll, and open downward when there isn't room above. ([#1801](https://github.com/HelloAOLab/seed-bible/pull/1801))
- Fix floating panes appearing behind the toolbar. ([#1801](https://github.com/HelloAOLab/seed-bible/pull/1801))
- Fix a reading plan's hero image crowding out its reading list on short mobile screens; it now scrolls away with the content. ([#1795](https://github.com/HelloAOLab/seed-bible/pull/1795))
- Fix a save made while saves were still loading being lost. ([#1763](https://github.com/HelloAOLab/seed-bible/pull/1763))
- Fix the reader's save and share buttons appearing in a different order on desktop than on mobile. ([#1763](https://github.com/HelloAOLab/seed-bible/pull/1763))
- Fix the mobile tab drawer's "Add new tab" button being cut off by the bottom toolbar. ([#1763](https://github.com/HelloAOLab/seed-bible/pull/1763))

### 🗑️ Removed

- Remove the bookmarks section from the Today screen. ([#1763](https://github.com/HelloAOLab/seed-bible/pull/1763))

## v1.8.0 — 2026-09-08

### ✨ Added

- Make the previous/next chapter controls real links instead of buttons only wired to JavaScript, so search engine crawlers can follow them from chapter to chapter instead of relying solely on the sitemap; clicking still navigates in-app, and middle-click or ctrl-click opens the target chapter in a new tab. ([#1618](https://github.com/HelloAOLab/seed-bible/pull/1618))
- Add an About page (`/{lang}/about`), reachable from a new icon in the sidebar and a Settings entry, with its own SEO meta tags and sitemap entries. It opens as a fullscreen pane alongside the sidebar and toolbar instead of replacing the whole app shell, and closes automatically when you select another tab. ([#1654](https://github.com/HelloAOLab/seed-bible/pull/1654))
- Add a Customization Center for building your own color-theme presets (colors, fonts, highlight colors) from Settings, with a live preview, autosave, and a share link so others can view your theme. ([#1686](https://github.com/HelloAOLab/seed-bible/pull/1686))
- Add a cover image picker for playlists and reading plans: upload and crop your own photo, or choose one from a gallery of your previously uploaded images. ([#1720](https://github.com/HelloAOLab/seed-bible/pull/1720))
- Highlight the verse currently being read in the Audio Reader, timed to the audio's own playback position so the highlight pauses and resumes along with the audio. ([#1751](https://github.com/HelloAOLab/seed-bible/pull/1751))

### 🔧 Changed

- Change the playlist cover image's remove button from a trash-can icon labeled "Delete" to an X icon labeled "Remove cover image". ([#1771](https://github.com/HelloAOLab/seed-bible/pull/1771))
- Hide the "Customize" entry in Settings when signed out, instead of showing a link to a feature that requires an account. ([#1761](https://github.com/HelloAOLab/seed-bible/pull/1761))
- Show the desktop reader header's translation name as a real, keyboard-reachable pill button matching mobile, instead of plain text after the chapter title, and open the translation picker directly instead of the book list. ([#1741](https://github.com/HelloAOLab/seed-bible/pull/1741))
- Set the server-rendered page's `<html lang>` attribute to the detected page language, instead of relying only on a `content-language` meta tag that browsers, search engines, and screen readers no longer honor. ([#1746](https://github.com/HelloAOLab/seed-bible/pull/1746))

### 🐛 Fixed

- Stop reading time from accruing while the app is in the background. A phone locked in a pocket with the reader open could rack up half an hour of reading nobody did; reading now pauses when the app backgrounds and resumes as a new sitting when it comes back. ([#1738](https://github.com/HelloAOLab/seed-bible/pull/1738))
- Count Audio Reader listening time even when the phone is locked. Listening was tracked with a timer that stops once the screen turns off, so an hour of narration during chores could log as a few seconds; it's now tracked by audio playback position instead. ([#1738](https://github.com/HelloAOLab/seed-bible/pull/1738))
- Fix a short book's chapter list in the Bible Selector always aligning to the left regardless of which grid column its book falls in; it now aligns to match that column (left in the first column, right in the last, centered in a middle column). ([#1595](https://github.com/HelloAOLab/seed-bible/pull/1595))
- Fix picking a theme variant on someone else's customization doing nothing while signed out, and persist that choice across a refresh, carrying it into your profile if you sign up afterward, instead of losing it. ([#1760](https://github.com/HelloAOLab/seed-bible/pull/1760))
- Fix the collapsed sidebar's tab list overflowing instead of scrolling once there are more tabs than fit. ([#1758](https://github.com/HelloAOLab/seed-bible/pull/1758))
- Fix chapter verse counts (used to find a chapter's last verse) being AI-estimated numbers that could be wrong for chapters that skip verse numbers; they're now generated from the actual Bible API data. ([#1753](https://github.com/HelloAOLab/seed-bible/pull/1753))
- Fix dismissing the sign-in prompt throwing an error out of whatever action opened it instead of letting that action handle the cancellation, which kept the annotation editor from opening, left the bookmark modal stuck open, and crashed the transcript view. ([#1736](https://github.com/HelloAOLab/seed-bible/pull/1736))
- Fix a shared `?customization=` link's colors only appearing after the page loaded and briefly flashing the default theme; the server now waits for the customization to load before rendering the page. ([#1739](https://github.com/HelloAOLab/seed-bible/pull/1739))
- Fix a chapter's dimmed verses re-brightening early when a second dim effect started before the first one's fixed-length animation finished, instead of holding dimmed for as long as any dim effect is active. ([#1755](https://github.com/HelloAOLab/seed-bible/pull/1755))

## v1.7.1 — 2026-09-02

### ✨ Added

- Add an Ask AI action to the verse toolbar: select verses, pick an agent when more than one is available, and open (or reuse) a chat with those verses already in the input.
- Add `?chatFirst=true` so mobile shows Chat as the fourth toolbar tab instead of Bookmarks (Bookmarks moves into More), and desktop/laptop keeps Chat visible and prominent in the labeled toolbar. ([#1694](https://github.com/HelloAOLab/seed-bible/pull/1694))

### 🔧 Changed

- Add selected verses to a playlist as one item per contiguous range (for example Exodus 26:1-11) instead of one item per verse. ([#1728](https://github.com/HelloAOLab/seed-bible/pull/1728))
- Ask AI from the verse toolbar now always starts a new chat instead of reusing an existing chat with the same AI agent. ([#1673](https://github.com/HelloAOLab/seed-bible/pull/1673))
- Grow the chat compose field to fit up to 8 lines before it scrolls, instead of 5, including when text is inserted programmatically (such as an Ask AI verse quote) and not just while typing. ([#1673](https://github.com/HelloAOLab/seed-bible/pull/1673))
- Cache one shared app shell for every page instead of a separate cache entry per URL, so a repeat visit loads instantly from the service worker cache and refreshes in the background; the new service worker only takes over once that shared shell is confirmed to match the new build, instead of risking an offline app right after a deploy. ([#1732](https://github.com/HelloAOLab/seed-bible/pull/1732))
- Point the Today screen's welcome call-to-action at John 1 instead of Genesis 1, falling back to whichever book a translation lists first when neither is available. ([#1714](https://github.com/HelloAOLab/seed-bible/pull/1714))
- Always show the discover panel (compact by default) beside the chapter instead of only on demand, folding the "this reading belongs to a plan" card into it, and wrap it below the reader instead of squeezing it beside it when there isn't enough width. ([#1693](https://github.com/HelloAOLab/seed-bible/pull/1693))
- Rename the "Scripture Margins" setting to "Scripture Width", which sets the reading column's max width directly in characters (default 68ch) instead of a percentage margin that could make lines too long or too short depending on screen width. ([#1693](https://github.com/HelloAOLab/seed-bible/pull/1693))
- Show the compact discover panel instead of the full discover panel, and stop selecting the verse, when clicking a verse-number marker that has a note on desktop. ([#1693](https://github.com/HelloAOLab/seed-bible/pull/1693))
- Show the full session URL instead of just the session ID in session settings. ([#1712](https://github.com/HelloAOLab/seed-bible/pull/1712))

### 🐛 Fixed

- Fix the back button and back gesture after opening a bookmark on mobile. Tapping a bookmark used to leave the reader on the bookmarks screen and record two browser history entries for the same chapter — so going back appeared to do nothing. Tapping a bookmark now closes the bookmarks screen and lands on the chapter, and going back returns to the bookmarks list, then to the chapter you were reading before. ([#1338](https://github.com/HelloAOLab/seed-bible/issues/1338), [#1665](https://github.com/HelloAOLab/seed-bible/pull/1665))
- Keep the verses a playlist item points at at full brightness when you tap it, instead of dimming the whole chapter including those verses. ([#1729](https://github.com/HelloAOLab/seed-bible/pull/1729))
- Keep your unsent chat text after clicking a verse closes the floating chat panel, instead of losing it, and merge a new Ask AI verse quote into what you've already typed instead of overwriting it. ([#1673](https://github.com/HelloAOLab/seed-bible/pull/1673))
- Fix opening the app with `?today=open` corrupting the page instead of correctly opening Today after the page loads, caused by the client and server disagreeing about whether Today should start open. ([#1733](https://github.com/HelloAOLab/seed-bible/pull/1733))
- Fix the welcome screen's book heading, quote, and read-chapter button flashing a guessed placeholder before the translation's real book data arrived; they now stay hidden until resolved, then reveal with a fade and grow instead of popping in. ([#1714](https://github.com/HelloAOLab/seed-bible/pull/1714))
- Fix hydrating onto the wrong page when a branch's SSR output actually came from a different branch's build (for branches outside the allow-list); the app now detects the mismatch and re-renders cleanly instead of hydrating onto markup produced by different component code. ([#1731](https://github.com/HelloAOLab/seed-bible/pull/1731))
- Fix Bible reference auto-linking (in chat and notes) rejecting valid verses in translations that don't follow Protestant versification, while still catching genuinely out-of-range references like a nonexistent chapter number. ([#1695](https://github.com/HelloAOLab/seed-bible/pull/1695))
- Fix several Today screen elements (the resume card, section headers, search box, and timespan filter) using the wrong theme tokens, so they didn't correctly follow the light/dark color scheme. ([#1710](https://github.com/HelloAOLab/seed-bible/pull/1710))
- Pin the session settings modal's action buttons to the bottom instead of letting them scroll out of view. ([#1712](https://github.com/HelloAOLab/seed-bible/pull/1712))

## v1.7.0 — 2026-08-31

### ✨ Added

- Add support for the `annotationRecordKey` query parameter, so a deployment can save all annotations to a specific record instead of each user's own, letting translations published from Codex be annotated and viewed there directly. ([#1662](https://github.com/HelloAOLab/seed-bible/pull/1662))
- Automatically prompt to download the current translation for offline reading, after the welcome screen on first load and again after dismissing the Today screen if you have no downloaded translations. ([#1663](https://github.com/HelloAOLab/seed-bible/pull/1663))
- Prompt to switch your UI language when you choose a translation written in a different language. ([#1677](https://github.com/HelloAOLab/seed-bible/pull/1677))
- Add the ability to edit a playlist's description from the playlist editor. ([#1679](https://github.com/HelloAOLab/seed-bible/pull/1679))
- Add a branding option to set which translation new readers start with. ([#1682](https://github.com/HelloAOLab/seed-bible/pull/1682))

### 🔧 Changed

- Applying or clearing a highlight now clears the verse selection and closes the verse toolbar automatically, instead of leaving the selection and toolbar open after every highlight action. ([#1725](https://github.com/HelloAOLab/seed-bible/pull/1725))
- Split the Extensions settings list into separate Installed and Available sections, each with its own empty-state message, instead of one flat list. ([#1667](https://github.com/HelloAOLab/seed-bible/pull/1667))
- Show a generic profile icon instead of a randomly generated avatar and color when you're signed out or have no profile picture and aren't in a shared session. ([#1672](https://github.com/HelloAOLab/seed-bible/pull/1672))
- Give the dark theme the same orange accent colors as the light theme for its primary and secondary colors, instead of a mismatched dark theme accent. ([#1690](https://github.com/HelloAOLab/seed-bible/pull/1690))
- Rename anonymous, signed-out readers from "Guest" to "Anonymous" throughout the app (Today's reader list, the sidebar avatar tooltip, and Scripture Map), including in locales where "Guest" had always shown in English regardless of the selected language. ([#1697](https://github.com/HelloAOLab/seed-bible/pull/1697))
- Stop naming anonymous readers in the Today greeting, showing "Good morning!" instead of "Good morning, Guest!". ([#1697](https://github.com/HelloAOLab/seed-bible/pull/1697))
- Show the branded app name in onboarding, settings, and the tutorial prompt, instead of only in a few places. ([#1701](https://github.com/HelloAOLab/seed-bible/pull/1701))
- Configure branding (app name, logo, icon, website, hidden toolbar tools, and default translation) with a `seed-bible.branding.json` file at build time, instead of injecting the config directly into the code. ([#1718](https://github.com/HelloAOLab/seed-bible/pull/1718))
- Give the mobile verse toolbar's Clear (highlight) button the app's error color instead of the default font color, and keep its hover feedback and icon consistent across screen sizes. ([#1724](https://github.com/HelloAOLab/seed-bible/pull/1724))

### 🐛 Fixed

- Fix the tabs, quick toolbar, below-reader toolbar, and mobile layout briefly showing unstyled before the page's full CSS finished loading, by keeping them hidden until it does.
- Fix the Bible Stack extension, which had stopped working after an earlier core-app refactor. ([#1635](https://github.com/HelloAOLab/seed-bible/pull/1635))
- Fix the Tabernacle extension (renamed House of the Lord), which had stopped working after an earlier core-app refactor. ([#1661](https://github.com/HelloAOLab/seed-bible/pull/1661))
- Fix the Settings close button being hidden on the mobile Account page, and make the "Settings" heading render the same plain style there as on every other settings page. ([#1675](https://github.com/HelloAOLab/seed-bible/pull/1675))
- Fix the Today screen crashing for some readers when their community reading-history entry hadn't finished loading yet. ([#1676](https://github.com/HelloAOLab/seed-bible/pull/1676))
- Fix the reading-history timeline's column widths stretching under wide month labels in some locales (notably Arabic and Bengali), which also affected Scripture Map. ([#1676](https://github.com/HelloAOLab/seed-bible/pull/1676))
- Tapping the Bible icon on mobile now opens the book selector when the Bible text is already shown, instead of doing nothing. ([#1678](https://github.com/HelloAOLab/seed-bible/pull/1678))
- Fix the mobile highlight color picker's layout shifting down when the "swipe to see more" hint disappears after you touch it. ([#1684](https://github.com/HelloAOLab/seed-bible/pull/1684))
- Fix the verse toolbar staying open when tapping empty space within the chapter (padding, gaps between verses, section headings), instead of only closing on taps entirely outside the chapter. ([#1723](https://github.com/HelloAOLab/seed-bible/pull/1723))
- Fix the Today screen appearing and then immediately closing when the app opens without a link to a specific chapter and restores your saved reading position or saved translation. ([#1726](https://github.com/HelloAOLab/seed-bible/pull/1726))

## v1.6.0 — 2026-08-24

### ✨ Added

- Analytics for common playlist actions like creating and finishing playlists. ([#1643](https://github.com/HelloAOLab/seed-bible/pull/1643))
- Write, edit and delete your notes with no internet connection. Notes used to go straight to the server, so with no connection saving failed and whatever you had typed was lost — and opening a chapter offline reported "You have no annotations" and kept saying so even after the connection came back. Now notes are kept on your device first and sent to the server when you are back online, with a count of what is still waiting. Notes written before you sign in are kept too, and become part of your account the first time you do.
- Ask which version to keep when a note changed in two places at once — edited on your phone while your laptop was offline, say. Previously whichever change was saved last silently replaced the other. Now the two versions are shown side by side with when each was written, and you choose: keep yours, keep the other one, or keep both (yours is saved as a second note, so nothing you wrote is thrown away). Nothing is overwritten until you decide.
- Add a bookmark to more than one category at once, create a new category while doing so, and remove a bookmark from a single category or from all of them in one step. ([#1612](https://github.com/HelloAOLab/seed-bible/pull/1612))
- Add support for two-way messaging between the app and embedded pattern portals, so a pattern can send messages to the app and receive replies back instead of only sending one way. ([#1644](https://github.com/HelloAOLab/seed-bible/pull/1644))
- Add support for multi-line chat messages. On desktop, Shift+Enter now inserts a line break while Enter still sends; on mobile, Enter inserts a line break and the send button submits. The compose box grows with your message, up to five lines, before it scrolls. ([#1639](https://github.com/HelloAOLab/seed-bible/pull/1639))

### 🔧 Changed

- Show Share in the chapter header instead of the reader toolbar, so it is always visible without opening a menu.
- Open the share sheet for the current tab from the tabs screen instead of immediately starting a shared session.
- Dragging the expanded mobile verse toolbar down now closes it directly, instead of needing to drag it closed halfway, release, and drag again. ([#1671](https://github.com/HelloAOLab/seed-bible/pull/1671))
- Turn on reading history and presence (seeing who else is viewing) by default instead of leaving them off. ([#1638](https://github.com/HelloAOLab/seed-bible/pull/1638))
- Tapping a verse reference in chat on mobile now closes the chat panel before jumping to that verse, instead of leaving the chat open over it. ([#1640](https://github.com/HelloAOLab/seed-bible/pull/1640))
- Reuse the Bible content the server already fetched to render the page instead of the client re-fetching those same translations, book catalogs, and chapters, for a faster initial load. ([#1617](https://github.com/HelloAOLab/seed-bible/pull/1617))
- Automatically open the login screen after a forced sign-out, such as an invalidated session, instead of leaving you signed out with no prompt to sign back in. ([#1641](https://github.com/HelloAOLab/seed-bible/pull/1641))

### 🗑️ Removed

- Fix a bookmark's first tap sometimes not registering on mobile, requiring a second tap. ([#1664](https://github.com/HelloAOLab/seed-bible/pull/1664))
- Fix tapping a toolbar button on Android sometimes only stopping the page's scroll instead of registering as a tap, requiring a second tap to activate it. ([#1642](https://github.com/HelloAOLab/seed-bible/pull/1642))
- Fix toast notifications appearing behind other UI elements. ([#1641](https://github.com/HelloAOLab/seed-bible/pull/1641))
- Fix guest reading presence not staying in sync with the guest's actual reading position. ([#1638](https://github.com/HelloAOLab/seed-bible/pull/1638))
- Fix a visible scrollbar in the mobile chat panel. ([#1639](https://github.com/HelloAOLab/seed-bible/pull/1639))
- Fix layout and mirroring issues for right-to-left languages such as Arabic across Settings, Tabs, the Tutorial, the Share modal, and session participants. ([#1615](https://github.com/HelloAOLab/seed-bible/pull/1615))
- Fix Safari/WebKit-specific behavior being detected incorrectly on the initial server-rendered page, since the check ran on the server where it could never correctly identify WebKit. ([#1617](https://github.com/HelloAOLab/seed-bible/pull/1617))

## v1.5.0 — 2026-08-17

### ✨ Added

- Add the ability to write notes on one or more verses. A noted verse gets a border around its verse number so you can spot it while reading, and tapping that number opens the note. A button in the chapter header shows how many notes the current chapter has and opens the Discover pane to browse them, grouped by verse with each note's author, avatar, and last-updated time. ([#1593](https://github.com/HelloAOLab/seed-bible/pull/1593))
- Verse references typed inside a note (like "see John 3:16") automatically turn into clickable links to that verse. ([#1593](https://github.com/HelloAOLab/seed-bible/pull/1593))
- On mobile, add, edit, and delete notes directly from the verse selection toolbar, with the verses the note covers shown alongside it as you write. ([#1593](https://github.com/HelloAOLab/seed-bible/pull/1593))
- Ask the AI in chat to build a Bible reading playlist; it opens the playlist editor pre-filled with a title, description, and items for you to review, instead of saving or playing the playlist on its own. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- Add an AI button to the playlist editor that opens a chat scoped to that playlist, where the AI can insert, reorder, update, or delete items and edit the title and description as you ask. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- The AI in chat can now jump you to a specific book, chapter, or verse, briefly highlighting the verse it took you to. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- The AI in chat can now search the Bible for verses matching what you ask, and use the results to answer or build a playlist. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- Add an icon with a count badge to the chat header showing which AI contexts are currently active and how many tools each one gives the AI. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- Show AI actions like searching, navigating, or editing a playlist as a visible entry in the chat timeline instead of happening silently. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- Add a branding option that lets a deployment hide specific tools from the reader toolbar. ([#1610](https://github.com/HelloAOLab/seed-bible/pull/1610))
- Reading Plans can now be deleted from both the plan list and the plan detail view, clearing that plan's progress. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))

### 🔧 Changed

- AI chat replies now stream in as they're generated instead of appearing all at once when complete. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- Only show the AI context icon and AI-assisted buttons when a connected AI provider actually supports tool calling, instead of always showing them. ([#1562](https://github.com/HelloAOLab/seed-bible/pull/1562))
- Verse references typed in chat (e.g. "John 3:16") are now matched against the book names of whichever translation is currently open, including localized names, falling back to English/USFM names when there's no match, instead of only recognizing English names regardless of translation. ([#1606](https://github.com/HelloAOLab/seed-bible/pull/1606))
- Reading Plan progress is now tracked per chapter instead of per whole reading, so finishing part of a multi-chapter reading credits just those chapters and shows partial progress. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Tapping a reading now opens it at the first unfinished chapter, and a whole day's readings can be played straight through with next/previous stepping between them. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Creating and editing a Reading Plan now uses one combined screen for its name, readings, and pace instead of a 3-step wizard, and that same screen is reused to edit an existing plan. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Rework the Today screen's Bookmarks section on mobile: bookmarks now scroll horizontally in their own row, and a "View More" button in the section header opens the full bookmarks list, appearing only when there are more bookmarks than fit on screen. ([#1502](https://github.com/HelloAOLab/seed-bible/pull/1502))
- Chapter page descriptions and social-share link previews now quote an excerpt of the actual chapter text instead of a generic templated sentence, and pages with no chapter loaded show a real descriptive sentence instead of just "Seed Bible"; also adds Twitter card tags and fixes the Open Graph locale/site-name tags to use the correct attribute. ([#1620](https://github.com/HelloAOLab/seed-bible/pull/1620))

### 🐛 Fixed

- Fix an issue where switching apps on a mobile device would always kick you out of a shared session upon returning. ([#1468](https://github.com/HelloAOLab/seed-bible/pull/1468))
- Fix removing a Reading Plan session before the selected one shifting the selection to the wrong session. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Fix a Reading Plan that fails to load leaving the user on a blank "Untitled plan" screen; it now shows an error on the list instead. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Fix opening an already-cached Reading Plan always re-fetching it; it now opens instantly with visible tap feedback. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Reading Plan reading-time estimates are now based on the actual verse count per book instead of a flat 3 minutes per chapter. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Fix a wording bug on the reading plan's "self-paced" cadence option, and align each reading's checkbox consistently on the left of its card. ([#1518](https://github.com/HelloAOLab/seed-bible/pull/1518))
- Fix a rendering issue with the mobile sidebar. ([#1502](https://github.com/HelloAOLab/seed-bible/pull/1502))
- Fix mobile swipe-to-change-chapter getting stuck off-center when the browser takes over the gesture mid-swipe, such as an edge-swipe-back conflict or a second finger touching down. ([#1605](https://github.com/HelloAOLab/seed-bible/pull/1605))
- Swipe navigation between chapters now goes through the same path as the chevron buttons, so the browser Back button behaves the same after a swipe as after tapping a chevron. ([#1605](https://github.com/HelloAOLab/seed-bible/pull/1605))
- Fix the Install App prompt and Settings entry never reappearing after uninstalling the PWA, since install status was saved permanently instead of tracked only for the current session. ([#1614](https://github.com/HelloAOLab/seed-bible/pull/1614))
- Fix the social preview image (used by Facebook, Twitter, etc. when sharing a link) pointing to a URL that didn't exist in production, showing a broken image instead of the Seed Bible logo. ([#1619](https://github.com/HelloAOLab/seed-bible/pull/1619))

## v1.4.0 — 2026-08-10

### ✨ Added

- Remember your open tabs, which one you were reading, and your pane layout across a refresh or a later visit, instead of reopening at Genesis 1 with a single tab. Opening a link to a specific passage still takes you there — it reuses a matching tab when you have one rather than piling up duplicates. A split layout is kept even if you open the app somewhere panes are turned off, so it comes back when they are on again.
- Add support for client-specific branding, so a white-labeled deployment can show its own app name, icon, and onboarding and tutorial text instead of Seed Bible's own. ([#1563](https://github.com/HelloAOLab/seed-bible/pull/1563))
- Add six more highlight colors (cyan, red, magenta, cream, gray, and tan) for twelve total, with a swipeable color picker and a hint indicating there are more to scroll to. ([#1597](https://github.com/HelloAOLab/seed-bible/pull/1597))

### 🔧 Changed

- Scripture Map packs books in a masonry layout by height, keeping left-to-right book order while removing empty gaps under shorter books. ([#1392](https://github.com/HelloAOLab/seed-bible/issues/1392))
- Serve HTML and proxied assets gzip-compressed when the browser supports it, and stop the reader's initial font requests from blocking rendering by loading them without the render-blocking stylesheet, both PageSpeed wins. ([#1570](https://github.com/HelloAOLab/seed-bible/pull/1570))
- Use paths instead of query parameters for better SEO. ([#1547](https://github.com/HelloAOLab/seed-bible/pull/1547))
- Scroll the current chapter to the center of the Bible Selector instead of to the top or bottom edge, so the surrounding chapters stay visible. ([#1598](https://github.com/HelloAOLab/seed-bible/pull/1598))
- Stop automatically opening the keyboard when opening chat on mobile; the input shows a blinking cursor hint and opens the keyboard only once tapped. ([#1596](https://github.com/HelloAOLab/seed-bible/pull/1596))
- Cut the initial JavaScript download roughly in half by deferring search, shared documents, and the avatar editor until they're used instead of bundling them upfront, and load extension names and descriptions for the active language only instead of all 77 languages at once. ([#1560](https://github.com/HelloAOLab/seed-bible/pull/1560), [#1561](https://github.com/HelloAOLab/seed-bible/pull/1561))
- Serve auth, image, and search requests from seedbible.org domains instead of ao.bot ones, so the app keeps working on networks that block ao.bot. ([#1569](https://github.com/HelloAOLab/seed-bible/pull/1569))

### 🐛 Fixed

- Fix starting a shared session dropping you back at Genesis 1 instead of opening at the chapter you were already reading, in your translation. ([#1601](https://github.com/HelloAOLab/seed-bible/pull/1601))
- Put a space between verses when verse numbers are turned off, so one verse no longer runs straight into the end of the previous one ("...had your fill.Do not work..." now reads "...had your fill. Do not work..."). ([#1538](https://github.com/HelloAOLab/seed-bible/pull/1538))
- Fix highlights from a previous account staying visible on already-visited chapters after signing out and into a different one, instead of updating to the signed-in account immediately. ([#1587](https://github.com/HelloAOLab/seed-bible/pull/1587))
- Fix a highlight added as your session was ending being saved to whichever account signed in next, overwriting that account's highlights for the chapter. ([#1587](https://github.com/HelloAOLab/seed-bible/pull/1587))
- Fix the chapter-audio play button not appearing anywhere on mobile, even when the extension is installed and the chapter has audio available. ([#1608](https://github.com/HelloAOLab/seed-bible/pull/1608))
- Fix highlighting during a shared session: it created a decoration that only imitated a highlight instead of a real one, so clearing often did nothing and other participants saw no color. A broadcast highlight now renders as an outline over your own highlight color, in each viewer's own theme. ([#1594](https://github.com/HelloAOLab/seed-bible/pull/1594))
- Fix a session participant who isn't permitted to broadcast being unable to highlight at all, and stop the sign-in prompt from interrupting a signed-out participant's broadcast highlight. ([#1594](https://github.com/HelloAOLab/seed-bible/pull/1594))
- Fix Twitch chat highlights using the same broken styling as shared-session highlights, and fall back to a transparent highlight instead of a solid black bar for a color id the app doesn't recognize. ([#1594](https://github.com/HelloAOLab/seed-bible/pull/1594))
- Fix the Today screen auto-opening over a direct link to a chapter or verse, since it was still checking for the old query-parameter links that path-based links (added in [#1547](https://github.com/HelloAOLab/seed-bible/pull/1547)) never use. ([#1603](https://github.com/HelloAOLab/seed-bible/pull/1603))
- Fix a fullscreen pane not closing when navigating to a new chapter, broken by the same outdated query-parameter check. ([#1603](https://github.com/HelloAOLab/seed-bible/pull/1603))
- Fix the last verse in a chapter being hidden behind the verse toolbar on mobile, so it can be fully read and interacted with. ([#1576](https://github.com/HelloAOLab/seed-bible/pull/1576))
- Fix the mobile toolbar inconsistently disappearing when a fullscreen pane, like the Locations map, is open. ([#1576](https://github.com/HelloAOLab/seed-bible/pull/1576))
- Fix the Terms of Service, Privacy Policy, and Code of Conduct modals rendering with an empty body instead of their policy text, caused by a broken import path. ([#1588](https://github.com/HelloAOLab/seed-bible/pull/1588))
- Fix `parseVerseReferences()` not recognizing references to 1 or 2 Corinthians. ([#1577](https://github.com/HelloAOLab/seed-bible/pull/1577))
- Fix switching your UI language also resetting your reading position to Genesis 1 when it auto-switches your Bible translation, instead of keeping your book, chapter, and verse. ([#1578](https://github.com/HelloAOLab/seed-bible/pull/1578))
- Fix the verse toolbar running off the screen in laptop-sized windows. ([#1597](https://github.com/HelloAOLab/seed-bible/pull/1597))
- Fix the cursor on the translation selector's X button showing a text-input cursor instead of a pointer. ([#1573](https://github.com/HelloAOLab/seed-bible/pull/1573))

### 🗑️ Removed

- Removed the Satoshi and DM Sans typefaces in favor of the system font, reducing the number of font files the reader has to download. ([#1570](https://github.com/HelloAOLab/seed-bible/pull/1570))

## v1.3.0 — 2026-07-31

### ✨ Added

- The Seed Bible now opens with no internet connection. The reader and the files it needs to start are stored on your device the first time you visit, so a later visit offline still opens the app instead of the browser's "no connection" page. Extra languages and extensions are kept as you use them, so they are there offline too. On a connection that is present but not working, the app waits three seconds for the network before falling back to its stored copy rather than hanging. ([#1534](https://github.com/HelloAOLab/seed-bible/pull/1534))
- Download a whole translation to your device from the Bible selector and read it with no connection, with live progress, a cancel option, a size readout, and a prompt to re-download when a newer version is published. ([#1533](https://github.com/HelloAOLab/seed-bible/pull/1533))
- Show a loading placeholder in place of the verses while the chapter you moved to is still downloading, after briefly dimming the chapter you left, instead of leaving the previous chapter's text under the new chapter's title. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- The Seed Bible now remembers the last translation you selected and loads it by default. ([#1445](https://github.com/HelloAOLab/seed-bible/pull/1511))
- The Seed Bible is now able to save your settings even if you are not logged in. ([#1471](https://github.com/HelloAOLab/seed-bible/pull/1471))
- Turn Bible references inside footnotes into clickable links that jump to that verse. ([#1517](https://github.com/HelloAOLab/seed-bible/pull/1517))
- Sign the user out automatically when their stored session is no longer valid. ([#1546](https://github.com/HelloAOLab/seed-bible/pull/1546))
- Add an XML sitemap for search engines. ([#1469](https://github.com/HelloAOLab/seed-bible/pull/1469))
- Add a close button to the floating chat panel header. ([#1529](https://github.com/HelloAOLab/seed-bible/pull/1529))
- Add dedicated theme colors for links and visited links. ([#1529](https://github.com/HelloAOLab/seed-bible/pull/1529))

### 🔧 Changed

- Cancel the requests for chapters you skim past so the chapter you land on gets the bandwidth, instead of queueing behind downloads you no longer need. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Collapse a fast skim into a single browser history entry, so one Back press returns you to where the skim started instead of stepping back through every chapter you passed. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Resolve the reader's book and chapter labels from the book catalog instead of the loaded chapter, so the titles, the tab strip and the mobile navigation pill update the moment you move. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Work out the next and previous chapter from the book catalog instead of following links on the loaded chapter, which includes apocryphal books wherever a translation lists them. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- When a chapter fails to load, the reader now shows a "Chapter unavailable" message with an offline icon and a **Reload** button that retries the load, instead of a raw red error message like "Failed to fetch". ([#1531](https://github.com/HelloAOLab/seed-bible/pull/1531))
- Improved how verse text is copied. ([#1532](https://github.com/HelloAOLab/seed-bible/pull/1532))
- Only save your translation choice when picked from the selector, not from other paths. ([#1511](https://github.com/HelloAOLab/seed-bible/pull/1511))

### 🐛 Fixed

- Fix the page jerking sideways when you swipe again right after changing chapter. ([#1565](https://github.com/HelloAOLab/seed-bible/pull/1565))
- Fix the reader jumping around after swiping to another chapter from partway down the page. ([#1565](https://github.com/HelloAOLab/seed-bible/pull/1565))
- Fix swiping between chapters on mobile briefly flashing the chapter you just left. ([#1565](https://github.com/HelloAOLab/seed-bible/pull/1565))
- Changing chapter or book no longer waits on an in-flight text request. The position updates the moment you press, and repeated presses advance a chapter each, instead of the chevrons and arrow keys switching off until the download finished. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Fix shared sessions freezing and eventually crashing the tab with an out-of-memory error when another participant moved through chapters quickly. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Fix an out-of-range chapter in the address, such as `?chapter=99999`, leaving the address pointing at a chapter you are not on, so pressing Back returned you to it and bounced straight forward again. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Fix a fractional chapter in the address, such as `?chapter=0.5&verse=3`, losing the highlight that points out the linked verse. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Fix picking the chapter you are already reading costing a browser history entry, so Back still returns you to where you came from instead of leaving you where you are. ([#1551](https://github.com/HelloAOLab/seed-bible/pull/1551))
- Hide the verse toolbar while a pane covers the reader (e.g. the Locations map) instead of letting it sit on top and hide most of the pane. The verse selection is kept, so the toolbar comes back unchanged when the pane is closed. ([#1535](https://github.com/HelloAOLab/seed-bible/pull/1535))
- Stop selecting or clearing a verse from closing an open fullscreen pane. Selecting a verse is mirrored into the `?verse` URL parameter, which was being read as a navigation. ([#1535](https://github.com/HelloAOLab/seed-bible/pull/1535))
- Reserve the mobile bottom bar's height on a fullscreen pane, so the bottom of the pane's own content is no longer hidden behind the bar. ([#1535](https://github.com/HelloAOLab/seed-bible/pull/1535))
- Fix anonymous edits reverting when the URL carries a matching app parameter. ([#1471](https://github.com/HelloAOLab/seed-bible/pull/1471))
- Clear cached profile data on sign-out, and guard against corrupt or oversized local settings being adopted into an account. ([#1471](https://github.com/HelloAOLab/seed-bible/pull/1471))
- Fix the restored translation being overwritten by the tab's initial load or a later navigation, with a graceful fallback when the saved translation lacks the current book. ([#1511](https://github.com/HelloAOLab/seed-bible/pull/1511))
- Close the mobile More menu when tapping outside it, pressing Escape, or opening another overlapping panel. ([#1536](https://github.com/HelloAOLab/seed-bible/pull/1536))
- Fix the translation license notice being cut off at the bottom of the mobile reader. ([#1540](https://github.com/HelloAOLab/seed-bible/pull/1540))
- Recover from a corrupted stored session key instead of crashing. ([#1546](https://github.com/HelloAOLab/seed-bible/pull/1546))
- Fix chat links changing color once visited, and using the toolbar's orange instead of the theme's own link color. ([#1529](https://github.com/HelloAOLab/seed-bible/pull/1529))
- Fix the floating chat window not toggling from the toolbar button, overflowing the top of the screen on short viewports, and being too small to use comfortably. ([#1529](https://github.com/HelloAOLab/seed-bible/pull/1529))

## v1.2.1 — 2026-07-23

### ✨ Added

- Add a unified share sheet: copy a link, share via the device share sheet, or start and share a live session. Reachable from the verse toolbar, the tab options menu, the mobile session participants drawer, and the reader toolbar. ([#1499](https://github.com/HelloAOLab/seed-bible/pull/1499))

### 🔧 Changed

- Opening the Bible selector now expands to your current book, scrolls to it, and highlights your current chapter, instead of always opening fully collapsed. ([#1498](https://github.com/HelloAOLab/seed-bible/pull/1498))

### 🐛 Fixed

- Include the chapter in shared verse links so they open to the right chapter instead of sometimes landing on the wrong one. ([#1499](https://github.com/HelloAOLab/seed-bible/pull/1499))
- Fix the mobile settings sheet's header scrolling away with the rest of its content instead of staying pinned in place. ([#1499](https://github.com/HelloAOLab/seed-bible/pull/1499))
- Show the host in the session settings participant list, sorted first with a "Host" badge, instead of filtering them out. ([#1500](https://github.com/HelloAOLab/seed-bible/pull/1500))
- Removed 1 pixel border line from the top of the screen on mobile.
- Scope the Bible selector's testament column styles to its own book list instead of a bare selector that could collide with Scripture Map's styles.

## v1.2.0 — 2026-07-22

This release rebuilds the verse highlighting system on an SVG layer, smooths the first-run and onboarding experience, expands playlists, and fixes a wide range of chat, pane, context-menu, and mobile issues.

### ✨ Added

- Render highlights as a separate SVG layer behind the text, drawing contiguous same-color highlights as one continuous ribbon with rounded corners. ([#1409](https://github.com/HelloAOLab/seed-bible/pull/1409))
- Fade highlight ribbons in and out when they genuinely appear or are removed. ([#1409](https://github.com/HelloAOLab/seed-bible/pull/1409))
- Dim undecorated verses so decorated ones stand out. ([#1452](https://github.com/HelloAOLab/seed-bible/pull/1452))
- Add drag-and-drop reordering for playlist items and the queue. ([#1452](https://github.com/HelloAOLab/seed-bible/pull/1452))
- Add playlist icons, a save indicator, a large embed modal, full-height rows, and an unsaved-item warning. ([#1452](https://github.com/HelloAOLab/seed-bible/pull/1452))
- Add unread and typing indicators for chat in the mobile More menu. ([#1460](https://github.com/HelloAOLab/seed-bible/pull/1460))
- Add loading skeletons and a saving indicator for account settings. ([#1480](https://github.com/HelloAOLab/seed-bible/pull/1480))
- Add a shared skeleton placeholder for the Today resume card. ([#1492](https://github.com/HelloAOLab/seed-bible/pull/1492))
- Show the build version and commit hash in the Settings page footer. ([#1495](https://github.com/HelloAOLab/seed-bible/pull/1495))
- Add a "Move to folder" option to move an existing bookmark into a different category. ([#1484](https://github.com/HelloAOLab/seed-bible/pull/1484))

### 🔧 Changed

- Change verse selection to a dotted text-decoration underline instead of a dashed border to prevent layout shift. ([#1409](https://github.com/HelloAOLab/seed-bible/pull/1409))
- Tweak the dark theme's yellow highlight to be less gold and orange tinted. ([#1409](https://github.com/HelloAOLab/seed-bible/pull/1409))
- Defer the tutorial until the reader is visible and move the install prompt after it. ([#1494](https://github.com/HelloAOLab/seed-bible/pull/1494))
- Only show the audio reader in the toolbar when on desktop. Mobile has its own dedicated place for it on the navigation bar. ([#1493](https://github.com/HelloAOLab/seed-bible/pull/1493))
- Port the Twitch apps to the system floating window and refine the pane component header. ([#1451](https://github.com/HelloAOLab/seed-bible/pull/1451))
- Replace the Seed Bible icon with an SVG so it matches theme colors automatically. ([#1453](https://github.com/HelloAOLab/seed-bible/pull/1453))
- Bookmarking a chapter now opens the folder picker to choose or create a category, instead of saving straight to the default folder. ([#1484](https://github.com/HelloAOLab/seed-bible/pull/1484))

### 🐛 Fixed

- Gate the Today screen on reading-history status rather than the last-reading value. ([#1492](https://github.com/HelloAOLab/seed-bible/pull/1492))
- Rejoin the active shared session after a page refresh by persisting its ID in the URL, instead of silently dropping the user. ([#1472](https://github.com/HelloAOLab/seed-bible/pull/1472))
- Fix a double-click-to-open issue in the AI transcript.
- Fire pane `onClose` on every close path with a close reason. ([#1451](https://github.com/HelloAOLab/seed-bible/pull/1451))
- Can now scroll long list of tabs in the sidebar. ([#1459](https://github.com/HelloAOLab/seed-bible/pull/1459))
- Adjust sidebar settings padding and scrollbar styles for mobile. ([#1457](https://github.com/HelloAOLab/seed-bible/pull/1457))
- Make empty-pane and mobile-tab toolbar icons follow the active theme.
- Fixed login button not working after logging out until a refresh occured. ([#1470](https://github.com/HelloAOLab/seed-bible/pull/1470))
- Fix the Twitch WebSocket reconnecting in a loop after closing and exhausting the connection limit, and purge unused connections. ([#1451](https://github.com/HelloAOLab/seed-bible/pull/1451))
- Fix extensions being reinstalled after being uninstalled on another device. ([#1454](https://github.com/HelloAOLab/seed-bible/pull/1454))
- Make playlist content embeds fill the largest available size. ([#1452](https://github.com/HelloAOLab/seed-bible/pull/1452))
- Fixed numerous dark theme issues. ([#1483](https://github.com/HelloAOLab/seed-bible/pull/1483))
- Fix copying verses with line breaks (e.g. poetry) running words together without a space. ([#1496](https://github.com/HelloAOLab/seed-bible/pull/1496))
- Always copy the new shared session link to the clipboard with a confirmation toast, regardless of which menu started it, and show the link directly if the clipboard write fails. ([#1497](https://github.com/HelloAOLab/seed-bible/pull/1497))

### 🗑️ Removed

- Remove the redundant welcome onboarding modal. ([#1494](https://github.com/HelloAOLab/seed-bible/pull/1494))
- Twitch extension cleanup of dead code. ([#1451](https://github.com/HelloAOLab/seed-bible/pull/1451))
