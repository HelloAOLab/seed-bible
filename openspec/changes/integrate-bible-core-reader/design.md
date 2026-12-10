## Context

See the proposal for motivation. The initial draft pinned `bible-core-v0.1.0` and used its decoration utility and chapter counts. The integration now targets `bible-core-v0.1.1`, whose adapter validation fixes preserve the public APIs while rejecting additional malformed inputs with `SourceError`. The baseline `BibleReader.tsx` parsed raw Free Use Bible chapter content and rendered verse-centric DOM used by keyboard navigation, selection, session indicators and measured highlight ribbons. `BibleReadingManager` also handles translation-specific navigation, extensions and state. The published core adapter provides passage blocks and configurable note spacing; the React renderer is copy-in source, not an import from the core Git artifact, and assumes React 19, Tailwind and shadcn.

## Goals / Non-Goals

**Goals:**

- Maximize replacement of genuinely equivalent reader logic while demonstrating a measurable net reduction in maintained production code.
- Preserve existing contracts and user behavior with chapter conversion, rendering and integrations tested together.

**Non-Goals:**

- Move Seed Bible-specific state, fetching, offline storage, sessions, extensions, or UI chrome into Bible Core.
- Modify or release Bible Core, change saved decoration formats, or replace localized human-reference parsing and translation-aware navigation with weaker equivalents.

## Decisions

1. **Use the pinned core adapter at the chapter boundary.** Convert standard chapter responses into a `Passage` once per loaded chapter and render its blocks, reusing the existing `decorate` and chapter-count integration. Retain the raw source alongside the passage where existing extension APIs, verse selection or footnote IDs require it. Do not rewrite public APIs around `Passage`. The alternative of converting each verse independently risks losing chapter structure and repeats work.
2. **Adopt the core renderer where compatible, with host-owned integration.** Evaluate the pinned React registry source and adapt it for Preact and Seed Bible styling, or use its passage rendering primitives in an equivalent Preact host renderer if its copy-in dependencies or DOM contract cannot support parity. Whichever route is chosen, account for every copied and adapted production line. A wholesale import of Tailwind/shadcn or an unmodified React 19 component is not assumed compatible.
3. **Preserve existing verse behavior at the host boundary.** Map passage segments back to source verses and existing callbacks; support keyboard roving focus, mouse/touch hit targets, selection, footnotes, annotations, shared-session flares, DOM-based visibility, and highlight ribbons, including verses split across blocks. Adapt DOM consumers rather than silently dropping them. Preserve parallel and static playlist rendering.
4. **Keep existing range semantics.** Compare raw and adapted text across notes, formatted fragments, poetry and Unicode; evaluate `noteSpacing: "literal"` against the current range model. If it is insufficient, translate offsets at the adapter boundary with reversible tests. Existing stored offsets and extension input remain in their current format. Do not assume literal note spacing also reproduces Seed Bible's DOM whitespace.
5. **Reject silent content loss.** Where conversion rejects source structures, use the current content-preserving renderer as a bounded fallback, or surface the existing chapter error state if no safe rendering is available. Track fallback coverage and include retained fallback code in net savings; do not quietly drop unsupported elements.
6. **Preserve non-equivalent functionality.** Keep navigation driven by the translation catalog (which can omit books or start after chapter one), localized and cross-chapter reference parsing, and app-owned loading/offline and extension features. Use other core utilities only where their actual contracts match existing behavior.
7. **Measure against upstream develop.** Report additions and deletions of maintained production source, with copied components and compatibility/fallback code counted; report test and generated lockfile changes separately. Include functionality replaced and limitations in the existing draft PR, rather than treating deleted table lines as equivalent to eliminated logic.

## Risks / Trade-offs

- [Offsets and source segmentation differ around notes and line breaks] → Compare rendered text and existing range targets using real and synthetic fixtures; test overlap, Unicode and saved decorations.
- [Paragraph-centric DOM breaks verse-level integrations] → Exercise selection, roving focus, visibility, session and ribbon geometry in browser tests and preserve hooks needed by the host.
- [Adapter rejects supported translations or data] → Test representative real translations, RTL, uncommon content and malformed responses; keep a bounded safe fallback and report its use.
- [Copy-in renderer or compatibility layer outweighs removed code] → Measure net source changes before claiming savings and present the trade-off in the draft PR.
- [Core verse-count provenance and pre-release Git distribution] → Record the package's data notice and installation requirements for maintainer review; do not represent the issue as resolved.

## Migration Plan

Extend the existing draft branch incrementally, keeping a working reader at each step. Capture baseline output and interaction tests, add conversion and host rendering, reconnect host integrations, then remove code demonstrably replaced. Validate browser, SSR and package builds; update PR #2327 with results and net savings. If adoption fails or must be rolled back, revert the integration commits and retain the previous reader implementation and persisted data formats.
