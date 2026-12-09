## Purpose

Preserve a usable, accessible Bible reading experience and its existing integration contracts while shared chapter handling is adopted.

## ADDED Requirements

### Requirement: Chapter presentation preserves source content and settings

The reader SHALL display the selected translation and chapter with its verse numbers, headings, poetry, footnotes and words of Jesus according to the existing scripture-element settings, retaining source order and text direction.

#### Scenario: A chapter contains poetry and footnotes

- **WHEN** a reader opens a chapter containing prose, poetry and footnotes
- **THEN** its verse text, ordering, line structure and footnote actions remain available and follow the reader's settings

#### Scenario: A right-to-left translation is opened

- **WHEN** a reader opens a right-to-left translation
- **THEN** the chapter uses its translation's direction and remains readable

### Requirement: Verse interactions and accessibility remain compatible

The reader SHALL preserve verse selection, keyboard navigation, annotations, verse actions, and pointer behavior, including the distinction between touch and mouse interaction with poetry.

#### Scenario: Keyboard user selects a verse

- **WHEN** a keyboard user navigates the chapter and activates a verse or annotation
- **THEN** focus, selection and the corresponding action behave as in the existing reader

#### Scenario: A poetry line is clicked outside its text

- **WHEN** a mouse click lands in the blank margin of a poetry line
- **THEN** it does not select the verse, while touch interaction retains its existing forgiving target

### Requirement: Existing highlights and decorations retain their targets

The reader SHALL preserve saved highlights, notes, and extension or session decorations, including their verse and character-range targets, overlapping styles, and visual ribbon presentation.

#### Scenario: Existing decoration crosses a footnote boundary

- **WHEN** an existing character-range decoration is rendered on a verse containing a footnote
- **THEN** it highlights the same intended characters as before the migration

#### Scenario: Overlapping decorations and shared highlights

- **WHEN** multiple decorations overlap or a shared-session highlight is present
- **THEN** the reader preserves existing precedence, colors, selection behavior and ribbon presentation

### Requirement: Existing reading contexts continue working

The reader SHALL preserve chapter loading, translation-specific navigation, unavailable and offline states, parallel reading, playlist passages and shared-session views, including extension-provided chapter navigation.

#### Scenario: Translation has a partial book list

- **WHEN** a reader navigates a translation with missing books or a first chapter other than one
- **THEN** navigation follows that translation's available books and chapter ranges

#### Scenario: A saved chapter is opened offline

- **WHEN** a reader opens a previously downloaded chapter while offline
- **THEN** the chapter remains readable and unavailable chapters retain their existing recovery behavior

#### Scenario: A passage is displayed in parallel or a playlist

- **WHEN** a reader opens a parallel translation or playlist passage
- **THEN** the displayed chapter or passage and its existing reader interactions remain correct

### Requirement: Existing reference and extension interfaces remain compatible

The system SHALL preserve existing public reading and extension interfaces and continue recognizing supported human-readable, localized, and cross-chapter references.

#### Scenario: An extension decorates a verse

- **WHEN** an extension uses the existing reading interface to decorate a verse
- **THEN** the decoration appears at the same location with the same presentation

#### Scenario: A localized reference is entered

- **WHEN** a user enters a supported localized book name and reference
- **THEN** the reader resolves it using the existing translation-aware behavior

### Requirement: Unsupported chapter data does not silently lose scripture

The reader SHALL preserve an available chapter's content when the shared chapter converter cannot represent its data, and SHALL present the existing unavailable or error state if it cannot render the chapter.

#### Scenario: A chapter contains an unsupported source element

- **WHEN** a chapter cannot be converted without losing content
- **THEN** the reader uses a content-preserving supported path or reports the failure rather than showing a silently truncated chapter
