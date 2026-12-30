# Sermon series builder

A sandboxed extension for planning a sermon series and saving it as a Seed
Bible playlist, using `sb.playlists`.

Open it from its toolbar button ("Sermon series"). For each week you give a
passage, and optionally a theme, a big idea, discussion questions and a link
to the sermon video or notes. Saving turns each week into playlist steps:

1. the passage, headed "Week 1: Theme", with the big idea as its note;
2. a "Discuss" step with the questions, numbered;
3. a link step for the sermon.

You can start a new series or add the weeks to one of your own playlists, so
a series can grow week by week. When it's saved, "Copy share link" copies the
playlist's link to send to the congregation. The draft is kept in the
extension's storage while you work, so closing the pane loses nothing.

## Permissions

- `playlists:read` (required): to list your playlists under "Save to".
- `playlists:write` (optional): asked for the first time you save, from the
  "Allow saving to playlists" button. Seed Bible also shows you every link
  before it's saved into a playlist.
- `clipboard:write` (required): for "Copy share link".

## Developing

It's set up like a project made with `create-seed-bible-extension`, except
that it depends on this repository's own packages. It isn't bundled into the
app: `script/lib/vite-plugin-extensions.ts` skips sandboxed extensions, which
only ever run loaded from a URL.

- `pnpm dev`: runs this checkout's Seed Bible and offers to install the
  extension, rebuilding it as you save. Build the packages it uses first
  (`pnpm build:seed-bible-package` and `pnpm build:extension-tools` from the
  repository root).
- `pnpm check` / `pnpm build` / `pnpm publish`: as for any extension.

The pure parts (validation, and turning weeks into steps) are in
`src/series.ts`. Tests live with the repository's, in
`test/unit/sermon-series-extension/`, and use `createTestHost` from
`seed-bible/extensions/testing`.
