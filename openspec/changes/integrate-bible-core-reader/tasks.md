## 1. Establish compatibility baseline

- [x] 1.1 Capture representative chapter fixtures for prose, poetry, notes, formatting, verse continuations and RTL from existing tests or permitted sources; verify the baseline reader renders their text and settings correctly.
- [x] 1.2 Add or confirm coverage for saved and extension decorations across footnotes, overlaps, Unicode and multiple text parts; verify the tests capture existing target and style precedence.
- [ ] 1.3 Capture reader integration checks for keyboard focus, mouse/touch poetry targets, ribbon geometry, session markers, parallel and playlist views; verify those checks pass against the current reader.

## 2. Convert chapters and render shared passages

- [x] 2.1 Convert Free Use Bible chapters once per loaded chapter using the pinned adapter, retaining source data needed by existing APIs; verify conversion and source-to-passage verse mapping with chapter fixtures.
- [x] 2.2 Compare adapter note-spacing and separator options against existing range semantics, implement necessary offset mapping without changing persisted formats, and verify round trips and decorated text with note and Unicode fixtures.
- [x] 2.3 Integrate Bible Core's passage rendering with Seed Bible's Preact and styles, adapting its copy-in source or host rendering primitives as needed; verify headings, verse numbers, poetry, footnotes, words of Jesus and RTL with existing settings.
- [x] 2.4 Handle unsupported chapter structures with a content-preserving fallback or existing error state; verify representative unsupported and malformed inputs do not silently lose content and record fallback coverage.

## 3. Preserve reader integrations

- [x] 3.1 Reconnect verse selection, keyboard roving focus, annotation and footnote actions, and poetry pointer targeting to passage segments; verify reader interaction and accessibility tests.
- [ ] 3.2 Adapt highlight ribbons, overlapping decorations, extension events, shared-session indicators and visibility measurement to the new markup; verify browser geometry and existing extension and session tests.
- [x] 3.3 Integrate passage rendering in parallel chapters, playlist and static reading paths; verify chapter identity, verse targeting and existing controls in each context.
- [x] 3.4 Preserve translation-catalog navigation, localized and cross-chapter parsing, offline loading and recovery, and public reading interfaces; verify targeted manager, navigation and offline tests.
- [x] 3.5 Replace other equivalent Bible Core v0.1.0-supported reader logic where behavior matches; verify each replacement with its existing tests and keep non-equivalent logic.

## 4. Verify and report the draft PR

- [ ] 4.1 Remove only implementation made redundant by the new path, retain required fallback code, and verify representative supported translations including RTL and available offline data render without regression.
- [ ] 4.2 Run relevant reader, manager, extension, offline and browser tests, package type build, lint, and SSR/client builds; record commands and outcomes in the PR.
- [ ] 4.3 Compare maintained production lines against upstream develop, including copied renderer and compatibility/fallback code; report test and lockfile changes separately in draft PR #2327.
- [ ] 4.4 Update draft PR #2327 with final behavior, tested coverage, unsupported/fallback cases, pre-release Git installation, and the outstanding verse-count provenance review; verify the PR remains a draft.
