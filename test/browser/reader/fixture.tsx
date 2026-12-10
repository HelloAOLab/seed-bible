import { render } from "preact";
import { signal } from "@preact/signals";
import { BibleReader } from "../../../packages/seed-bible/seed-bible/components/BibleReader/BibleReader";
import { readerPassage } from "../../../packages/seed-bible/seed-bible/components/BibleReader/readerPassage";
import type {
  BibleReadingState,
  BibleSelectedVerse,
  VerseDecoration,
} from "../../../packages/seed-bible/seed-bible/managers/BibleReadingManager";
import type { BibleSelectorState } from "../../../packages/seed-bible/seed-bible/managers/BibleSelectorManager";
import type { TranslationBookChapter } from "../../../packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { BibleReadingSession } from "../../../packages/seed-bible/seed-bible/managers/SessionsManager";
import "../../../packages/seed-bible/seed-bible/app/styles/base.inline.css";

const chapter = {
  translation: {
    id: "test",
    name: "Reader fixture",
    shortName: "TEST",
    language: "eng",
    website: "",
    textDirection: "ltr",
  },
  book: {
    id: "PSA",
    name: "Psalms",
    commonName: "Psalms",
    numberOfChapters: 150,
  },
  chapter: {
    number: 1,
    content: [
      { type: "heading", content: ["A browser compatibility fixture"] },
      {
        type: "verse",
        number: 1,
        content: [
          "A long line that wraps across the narrow reading column so the highlight ribbon follows actual browser text geometry. ",
          { text: "Words of light", wordsOfJesus: true },
          { noteId: 1 },
          " and more words after the note.",
        ],
      },
      {
        type: "verse",
        number: 2,
        content: [
          { text: "First poetry line", poem: 1 },
          { lineBreak: true },
          { text: "Second poetry line", poem: 2 },
        ],
      },
      {
        type: "verse",
        number: 3,
        content: ["Unicode café 😀 and another plain verse."],
      },
    ],
    footnotes: [{ noteId: 1, caller: "+", text: "Browser fixture note" }],
  },
  numberOfVerses: 3,
} as unknown as TranslationBookChapter;
const selectedVerses = signal<BibleSelectedVerse[]>([]);
const decorations = signal<VerseDecoration[]>([
  {
    id: "browser-ribbon",
    translationId: null,
    bookId: "PSA",
    chapterNumber: 1,
    verses: [1],
    highlight: { colorId: "yellow" },
  },
  {
    id: "browser-range",
    translationId: null,
    bookId: "PSA",
    chapterNumber: 1,
    verses: [1],
    startIndex: 4,
    endIndex: 125,
    style: { textDecoration: "underline" },
  },
]);
const footnote = signal(null);
const selected = (verse: BibleSelectedVerse) => {
  selectedVerses.value = selectedVerses.value.some(
    (entry) => entry.verse.number === verse.verse.number
  )
    ? selectedVerses.value.filter(
        (entry) => entry.verse.number !== verse.verse.number
      )
    : [...selectedVerses.value, verse];
  document.querySelector("output")!.textContent = selectedVerses.value
    .map((entry) => entry.verse.number)
    .join(",");
};
const readingState = {
  translationId: signal("test"),
  translation: signal(chapter.translation),
  bookId: signal("PSA"),
  chapterNumber: signal(1),
  availableTranslations: signal({ translations: [chapter.translation] }),
  translationBooks: signal({
    books: [chapter.book],
    translation: chapter.translation,
  }),
  chapterData: signal(chapter),
  selectedVerses,
  selectedFootnote: footnote,
  decorations,
  highlights: signal({ highlights: [] }),
  loading: signal(false),
  isChapterContentStale: signal(false),
  error: signal(null),
  failedTranslationId: signal(null),
  initialChapterLoadSettled: signal(true),
  chapterDataPromise: Promise.resolve(),
  selectVerse: selected,
  selectFootnote: (id: number | null) => {
    document.querySelector("output")!.dataset.footnote = String(id);
  },
  visibleVerseRange: signal(null),
  visibleAreas: signal(new Map()),
  selectedVerseEl: signal(null),
  scrollPosition: signal(0),
  scrollToVerse: signal(null),
  readAlongVerse: signal(null),
  discoveredContent: signal([]),
  discoveredCrossReferences: signal([]),
  discoveredStudyNotes: signal([]),
  isDiscovering: signal(false),
  showDiscoveryLoader: signal(false),
  discoverContentPanelInline: signal(false),
  isShared: signal(false),
  showDiscoveredContent: signal(false),
  userDismissedHiddenContentWarning: signal(false),
  hasHiddenDiscoveredContent: signal(false),
  showSharedSessionHint: signal(false),
  enabledExtensions: signal([]),
  selectionAnnotations: signal([]),
  pendingAnnotationScrollVerse: signal(null),
  hasNext: signal(false),
  hasPrevious: signal(false),
  nextChapterPosition: signal(null),
  previousChapterPosition: signal(null),
  onNavigate: () => () => {},
} as unknown as BibleReadingState;
const selectorState = {
  selectingTranslation: signal(false),
  setOpen: async () => {},
} as unknown as BibleSelectorState;
const peer = {
  connectionId: "reader-peer",
  userId: "peer",
  isSelf: false,
  profile: { name: "Reader peer" },
  visual: { defaultIcon: "pets", color: "#168050", colorName: "green" },
};
const sharedSession = {
  options: signal({
    viewingAreaVisibility: "everyone",
    verseSelectionEffectVisibility: "none",
  }),
  connectedUsers: signal([peer]),
  allUsers: signal([peer]),
  currentUser: signal(null),
  participantPositions: signal(
    new Map([
      [
        "reader-peer",
        { bookId: "PSA", chapterNumber: 1, firstVerse: 2, lastVerse: 2 },
      ],
    ])
  ),
  readingState,
  decorationOwner: () => null,
  getDecorationOwner: () => null,
} as unknown as BibleReadingSession;

document.querySelector("output")!.dataset.conversion =
  readerPassage(chapter).kind;
render(
  <BibleReader
    currentSlot={{ id: "browser", tab: null }}
    readingState={readingState}
    selectorState={selectorState}
    sharedSession={sharedSession}
  />,
  document.getElementById("reader")!
);
