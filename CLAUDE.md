# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Communication Style

Write explanations to be understood on the first read. The reader may not have the code in front of them.

- **Plain language over jargon.** When a technical term is unavoidable, explain it in everyday words right after.
- **Lead with the short answer**, then the detail. Don't make the reader assemble the conclusion from scattered pieces.
- **Use concrete before/after.** To explain a change in behavior, describe what happened _before_ and what happens _now_, with a real example ("books used to enter one by one; now they enter all at once").
- **Explain the _why_, not just the _what_.** If something couldn't be done, say plainly what blocked it.
- **Avoid over-compression.** A few clear sentences beat one dense sentence packed with terms. Don't sacrifice clarity to be brief.
- **Don't bury trade-offs.** When presenting options, make the consequence of each one obvious.

This applies to all prose responses — summaries, explanations, and trade-off discussions — not to code itself.

## Project Overview

**Seed Bible** is a collaborative, web-based Bible study and visualization platform built on top of [CasualOS](https://github.com/casual-simulation/casualos) — a distributed runtime that manages bots, state, and real-time collaboration.

## Package Manager

This project requires **pnpm v10+**. Do not use npm or yarn.

## Common Commands

```bash
pnpm lint              # ESLint (includes i18n translation key validation) + stylelint (duplicate selectors/declarations, fixed colors paired with theme colors, raw values that have a design token)
pnpm check:ts          # TypeScript type check — client + patterns (non-emit)
pnpm pattern pack <name>  # Package a patterns/<name> portal into .aux
pnpm build:native      # Static web build for the Capacitor iOS/Android apps (mobile/)
```

## Architecture

This is a **monorepo** (pnpm workspaces) containing a Preact-based Bible reader. The reader is a **standalone SSR Preact PWA** that uses **CasualOS as a backend** (auth, records, file storage, Yjs real-time multiplayer) via its SDK (`@casual-simulation/*`) — it does not run as bot scripts. Only the embeddable portals in `patterns/` (e.g. `geo-importer`) ship as CasualOS `.aux` patterns, loaded in cross-origin `ao.bot` iframes.

### Core App: `packages/seed-bible/seed-bible/`

**Managers** (`managers/`) contain all business logic. Each owns one domain:

- `OsManager` — CasualOS gateway; wraps the SDK records/auth/inst clients (data, files, shared docs). Every CasualOS-touching manager receives this `os`.

**Components** (`components/`) are Preact functional components. State is managed with `@preact/signals`, not useState/useReducer.

**App entry** (`app/`) — initialization hooks, PostHog bootstrap, and the entry point that wires managers together.

**i18n** (`i18n/`) — i18next with one JSON file per locale. Translation keys are validated at lint time by a custom ESLint rule in `script/eslint/`.

### Extensions (`packages/*-extension/`)

Separate packages that `export default` a function which, when called, calls `registerExtension({ id, init })`; the `init(context)` generator receives the `SeedBibleState` and yields cleanup functions. `ExtensionManager` invokes the default export on every install attempt (not just once at module load), which is what allows an extension to be uninstalled and reinstalled within the same session. `seed-bible-refresh-example-extension` is the reference template.

Built-in extensions never depend on each other: no `dependencies` in `extension.json` or `registerExtension`, and no imports from another extension's package. Code two extensions share goes in a shared package — a `packages/<name>/` with no `extension.json` (e.g. `bible-locations`, `transcription`, `seed-bible-utils`) — and the bundler splits it into a chunk loaded with whichever extension needs it first. `test/unit/script/extensionBoundaries.test.ts` enforces this; see `docs/developer-guide.md` §8.2.4.

### Tests (`test/`)

Unit tests in `test/unit/` mirror the package structure; integration tests live in `test/integration/`. Test real-world behavior, not implementation details:

- Assert on observable behavior (rendered output, returned data, persisted state, emitted events), not internals like whether a helper was called.
- Mock only at the real boundary — `OsManager`/CasualOS SDK calls — not sibling managers or internal helpers; mocking deeper just verifies your mocks agree with each other.
- Don't test the framework — that a signal updates or a component re-renders is Preact's job; test what your code does with that state.
- Cover error paths and edge cases, not just the happy path — a failed record call, an empty result, a signed-out user are where the real bugs hide.
- A `.test.tsx` file runs in a jsdom browser; a `.test.ts` file runs in plain Node, which starts much faster. A `.test.ts` file that needs `window`, `document` or `localStorage` puts `// @vitest-environment jsdom` on its first line (see `test.projects` in `vite.config.ts`).
- Test files that get a browser (every `.test.tsx`, and each `.test.ts` with the jsdom comment) run in sandboxes that share workers, and in a sandbox the global object is the real jsdom window. A test there can't do what a real window forbids, such as replacing `window.location` or `document`; change the address with `jsdom.reconfigure({ url })` instead. A Node global that jsdom has no version of is added in `test/setup/sandbox.ts`. A file that can't run in a sandbox goes on `UNSANDBOXED_DOM_TESTS` in `vite.config.ts` with the reason, but keep that list short: first look for a way to write the test that a real window allows. Plain Node test files keep a process each, so they are the place for a test that changes `process.env`, starts a server or runs a build tool.
- Keep tests independent: no shared mutable fixtures, no dependence on run order.
- Avoid fixed-duration sleeps for async work (a debounce, a fetch) — poll a condition with a timeout instead, as the `waitForCondition` helpers in several manager tests already do. A zero-delay flush of the microtask queue is fine; a hardcoded "wait 250ms and hope" is not.
- Regression tests must fail on the pre-fix code — revert the fix locally, confirm red, then restore it. A regression test that passes either way isn't testing anything.

### Native apps (`mobile/`)

The iOS and Android apps are a Capacitor wrapper in `mobile/` (its own pnpm workspace package). They ship a static copy of the web app built by `vite build --mode native`, which has no SSR, no service worker, and `index.html`'s server placeholders filled at build time by `script/lib/nativeShell.ts`. Inside the apps the page's origin is `https://localhost` / `capacitor://localhost`, so any link meant for someone else (share links, invites, links saved into notes) must go through `toShareableUrl` (`app/publicLinks.ts`), which swaps in `https://seedbible.org`. See `mobile/README.md`.

### Build System

The app deploys as a **web app, not a pattern**: `pnpm build` makes client + SSR + server bundles, which CI (`.github/workflows/cd.yml`) syncs to S3 for the long-running host (`server/index.ts` / `Dockerfile`). Separately, the `.aux` patterns under `patterns/` are packaged by the Vite `patternPlugin` during `pnpm build` (via `casualos pack-aux` + `minify-aux`) and uploaded to the records server when `PATTERN_SESSION_KEY` + `PATTERN_RECORD_KEY` are set.

## Key Conventions

**JSX**: Uses Preact, not React. `jsxImportSource` is `"preact"`. Import from `"preact"`.

**State**: Use `@preact/signals` (`signal()`, `computed()`, `effect()`) for reactive state in both components and managers.

**Imports**: One path alias in `tsconfig.json` — `@packages/*` → `./packages/*`. Otherwise use relative paths.

**CasualOS access**: All CasualOS access goes through the `CasualOSManager` factory (`managers/OsManager.tsx`) — the SDK clients, not injected runtime globals (`os`/`thisBot`/`configBot` exist only inside `ao.bot` portal iframes).

**Local storage**: Never use `localStorage` directly (lint blocks it in `packages/`, `standalone/` and `patterns/`); use `safeLocalStorage` from `app/localStorage.ts`, which never throws. Every key, or key prefix, must be listed in that file: when storage is full, any key not listed there is deleted to make room. `index.html`'s inline scripts can't import it, so they may only read listed keys; `indexHtmlStorage.test.ts` checks that.

**Translations**: When adding or updating any translation key, **only update en.json** in `packages/seed-bible/seed-bible/i18n/`, don't update other translation files, leave those for the professionals.

**TypeScript**: Strict mode is on (`strict`, `noImplicitAny`, `strictNullChecks`). No `any` unless unavoidable.

**Comments**: Only add comments when the _why_ or _how_ isn't obvious from the code itself (a non-obvious constraint, a workaround, a subtle invariant). Don't restate what the code already shows, and don't narrate the change or task that produced it (that belongs in the commit message or PR description, not the file).

**Duplication**: Before writing new logic, do a quick grep for an existing helper in the same manager/component or obvious nearby domain — reuse or extend a close match rather than writing a parallel version. Keep the check light (a grep or two, not an audit); if nothing turns up, write the new code. Once the same logic lands in a third file, extract a shared helper — copies drift, and fixes reach some but not others. But only extract real shared concepts: code that's merely similar is better left duplicated than forced into one abstraction.

**Formatting**: Prettier with 2-space indent, double quotes, trailing commas (es5). Enforced by a Husky + pretty-quick pre-commit hook.

**Theming**: `managers/ThemeManager.tsx` (`LIGHT_THEME`/`DARK_THEME`) duplicates many of the same `--sb-*` CSS variables as `app/styles/base.inline.css`'s `:root` block, and `ThemeManager`'s values silently win (it's injected `body`-scoped, which beats an inherited `:root` value). When editing a `--sb-*` value in `base.inline.css`, grep `ThemeManager.tsx` for it and update both, or the CSS change won't render.

**Design tokens**: Shared scales (corners, stacking layers, animation speeds, font sizes, shadows, and any added later) are `--sb-*` tokens defined in `app/styles/base.inline.css`; the comment beside each family says what its steps are for. Use a token instead of a raw value, picking the nearest step rather than inventing one, and add a step or a family there when nothing fits. Some values stay raw on purpose (icon sizes, reader text, hairlines, em values, z-indexes that only order things inside one component); give those a `stylelint-disable-next-line` comment with the reason, since stylelint's `seed-bible/use-design-tokens` warns on a raw value that equals a token. Every token also goes in `app/styles/sharedTokens.ts`, because sandboxed extension frames only get that copy; a unit test checks the two match. A new family needs a line in `script/stylelint/useDesignTokensRule.mjs` too, saying which properties it covers, before the lint can flag raw values for it. A token built on a theme variable (like the shadows on `--sb-shadow-color`) must be declared on `body`, where ThemeManager sets the theme, not `:root`, or it locks in the light value.

**Automated pop-ups**: Anything the app shows without being asked to (an offer, a tip, a question after signing in) goes through `state.prompts` (`managers/PromptsManager.ts`), never opened directly, so that pop-ups don't stack or follow one another. Add it to `PROMPT_RULES`, and see `docs/automated-prompts.md`, which lists every one.

**Shared components**: Reusable controls are built once in `components/` and are meant for extensions as well as the app, so an extension's interface looks and behaves like Seed Bible's own. Before hand-building a control, check `components/index.tsx` for one that already does the job. A new shared component is exported from `components/index.tsx`, the public `seed-bible/components` entry extensions import from; is styled only with `--sb-*` tokens and theme variables; and takes a `className` for placement. A surface that needs it to look different sets the custom properties the component exposes where it has them, rather than overriding its rules. Shared components are bundled into sandboxed extensions, so they import `useI18n` from `i18n/I18nContext` rather than `I18nManager`, which brings every locale; `extensionBundleImports.test.ts` checks what they reach. Each one imports its own CSS file next to it (not `base.inline.css`): the package build keeps that import, and the extension build tool carries the CSS into the sandboxed frame. For the same reason a shared component doesn't use the app's global utility classes (`flex-between` and the rest of `utilities.inline.css`), which a sandboxed frame never gets; it gives its own class the rule instead. To hide something on screen but keep it for screen readers, anywhere in the app, use `.sb-visually-hidden` and import `components/visuallyHidden.inline.css` in that file.
