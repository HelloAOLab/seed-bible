# 📖 Seed Bible

Seed Bible is a Bible reading and study app made for reading together. You can read alongside friends, join live shared reading sessions, and see content from churches and ministries right beside the chapter you're reading.

This repository holds its source code.

- **Read it now:** [seedbible.org](https://seedbible.org)
- **Learn more:** [Seed Bible at AO Lab](https://www.helloao.org/seed-bible.html)
- **See what's changed:** the [changelog](./CHANGELOG.md) lists what's new in each release

## Roadmap

Curious what's coming next? The [Seed Bible roadmap](https://www.helloao.org/seed-bible-roadmap.html) shows what we've just finished, what we're building now, and where we're headed next.

## Building an extension

You can add your own features to Seed Bible with an extension, built in your own project and shared with a link, with no need to change this repository. The [developer guide](./docs/developer-guide.md) starts with a quick start that has one running in a few minutes, and the [extension API reference](./docs/extension-api.md) covers everything an extension can do.

To link to Seed Bible from another site, embed it, or have an AI assistant hand out reading links, see the [integration reference](./docs/integration-reference.md).

To give Custom Brandings their own web addresses (such as `bible.gracechurch.org`), see [Custom domains for Custom Brandings](./docs/custom-domains.md): what a deployment needs once, and the steps a branding's Managers follow.

## Developing

Follow the given steps to get started developing the Seed Bible:

1. First, make sure you have the following programs installed:
   - [Git](https://git-scm.com/downloads)
   - [Node.js](https://nodejs.org)
     - Install [nvm](https://github.com/nvm-sh/nvm) if you are on MacOS/Linux/WSL.
     - Install [nvm-windows](https://github.com/coreybutler/nvm-windows) if you are on Windows.
     - Next, install Node 24:
       - `nvm install 24`
       - `nvm use 24`
     - `pnpm` commands always run on the exact Node version pinned in the lockfile, which `pnpm install` downloads. Running `node` directly uses the version you installed here.
     - `npm run` and `npx` stop with an `EBADDEVENGINES` error in this repo unless the version you installed is 24.15 or a later 24.x. Use `pnpm run`, `pnpm exec` or `pnpm dlx` instead.
   - The [`casualos` CLI](https://www.npmjs.com/package/casualos)
     - `npm install -g casualos`
   - [PNPM](https://pnpm.io/)
     - v10.x is required
     - You can install PNPM by using corepack:
       - `corepack use pnpm@latest-10`
2. Clone the repository:
   - `git clone git@github.com:HelloAOLab/seed-bible.git`
3. Install dependencies
   - `pnpm install`
   - `pnpm puppeteer browsers install chrome` - (Optional) Install Chrome for developing directly from the repo.
4. Open the repository with your favorite editor
5. Run the Seed bible package in Chrome
   - `pnpm dev`
   - Each run gives you a clean inst static to work in with the local seed bible.

### Scripts

There are several utility scripts:

- `pnpm dev` - Runs the SeedBible in development mode.
  - It will open Chrome in a clean inst from the state in the repository.
  - It also opens a REPL that has a couple helper scripts:
    - `.reload` - Reloads and resets the page to match what is in the local file system. Useful if you've made changes in VSCode and want to quickly update chrome to them.
    - `.system` - Opens the system portal.
    - `.chat [message]` - Sends the given message via the `@onChat` shout, just like the chat bar.
    - `.download` - Sends the `.download` chat message to download the AUX file.
  - The REPL also has a couple helper functions:
    - `run(script)` - Executes the given AUX Script.
    - `shout(name, arg?)` - Runs the given shout with the given argument.
- `pnpm check:ts` - Runs the TypeScript checker.
- `pnpm lint` - Runs linting.
- `pnpm test` - Runs tests.
- `pnpm test:watch` - Runs tests in watch mode.
- `pnpm package` - Builds all of the packages and extensions into `.aux` files in the `dist` folder.

#### How to start the dev server

- `pnpm dev`

#### How to download the core app to the repository

1. Use the `pattern` CLI:
   - `pnpm pattern unpack SeedBible`

## Releasing

Production is deployed by merging `develop` into `main`: `cd.yml` builds and ships the merged commit to [seedbible.org](https://seedbible.org). Releasing adds a git tag, a GitHub Release, and a dated CHANGELOG entry on top of that deploy.

Before cutting a release, bring the `## TBD` section at the top of [CHANGELOG.md](./CHANGELOG.md) up to date **on `develop`**: ask Claude Code to run the `changelog-update` skill, or write the notes by hand. If the section is empty, the release is skipped.

When you're ready to cut a release, run the prepare step **on `develop`**:

```bash
pnpm release:prepare minor    # or: patch | major | an explicit version like 1.4.0
```

This does three things in one commit's worth of edits:

- bumps the `version` in `packages/seed-bible/package.json` (the version baked into the build), and sets `packages/seed-bible-extension-scripts` and `packages/create-seed-bible-extension` to the same version so the npm packages release together,
- rewrites the CHANGELOG's `## TBD` heading to `## v<version> — <YYYY-MM-DD>`, and
- inserts a fresh, empty `## TBD` above it so `develop` is ready for the next cycle.

Review the diff, commit on `develop`, and open a PR. Then merge `develop` → `main` as usual. That push runs `cd.yml`, which deploys the merged commit to [seedbible.org](https://seedbible.org). Only once that deploy **succeeds** does [`release.yml`](./.github/workflows/release.yml) run — it's triggered by `cd.yml` finishing, not by the push itself, specifically so a release is never tagged or announced before it's actually live. It reads the version, tags the deployed commit `v<version>`, and publishes a GitHub Release whose notes are that version's CHANGELOG section. It is idempotent — a deploy that didn't bump the version (e.g. a hotfix) still ships but creates no release. If the version has no matching stamped CHANGELOG section (e.g. `release:prepare` was skipped before merging), the workflow logs a warning and skips the release instead of failing — the deploy still goes through cleanly.

The same workflow reposts the release notes to the Discord #announcements channel with a link to [seedbible.org](https://seedbible.org). This requires a repo secret `DISCORD_ANNOUNCE_WEBHOOK` (a Discord channel webhook URL: Channel → Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL). If the secret is unset the announcement step simply no-ops, and a Discord failure never fails the release. Pre-releases (e.g. `1.2.0-rc.1`) are not announced.

## About Us

[AO Lab](https://helloao.org/) is a non-profit company dedicated to loving and living out the Word of God. The goal of this project is to make the Bible (and related resources) freely available to anyone who should need it in a format that is optimized for use by applications.

## License

All the source code in this repository is publicly available under the [AGPL License](./LICENSE).

### Commercial Use

If you would like to use this project without complying with AGPL requirements (e.g., without disclosing your source code), you can purchase a commercial license.

Contact us at [hello@helloao.org](mailto:hello@helloao.org) for more information.
