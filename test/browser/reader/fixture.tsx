import { render } from "preact";
import { effect } from "@preact/signals";
import i18next from "i18next";
import { ReplaySubject } from "rxjs";
import { YjsSharedDocument } from "@casual-simulation/aux-common/documents/YjsSharedDocument";
import type { RemoteClientEvent } from "@casual-simulation/aux-common/documents/SharedDocument";
import { BibleReader } from "../../../packages/seed-bible/seed-bible/components/BibleReader/BibleReader";
import { readerPassage } from "../../../packages/seed-bible/seed-bible/components/BibleReader/readerPassage";
import { createSeedBibleState } from "../../../packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { TranslationBookChapter } from "../../../packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import en from "../../../packages/seed-bible/seed-bible/i18n/en.json";
import "../../../packages/seed-bible/seed-bible/app/styles/base.inline.css";

const chapter: TranslationBookChapter = {
  translation: {
    id: "test",
    name: "Reader fixture",
    englishName: "Reader fixture",
    shortName: "TEST",
    language: "eng",
    website: "",
    licenseUrl: "",
    textDirection: "ltr",
    availableFormats: ["json"],
    listOfBooksApiLink: "/api/test/books.json",
    numberOfBooks: 1,
    totalNumberOfChapters: 1,
    totalNumberOfVerses: 3,
  },
  book: {
    id: "PSA",
    name: "Psalms",
    commonName: "Psalms",
    title: null,
    order: 1,
    numberOfChapters: 1,
    firstChapterNumber: 1,
    firstChapterApiLink: "/api/test/PSA/1.json",
    lastChapterNumber: 1,
    lastChapterApiLink: "/api/test/PSA/1.json",
    totalNumberOfVerses: 3,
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
  thisChapterLink: "/api/test/PSA/1.json",
  thisChapterAudioLinks: {},
  thisChapterAudioTimings: {},
  nextChapterApiLink: null,
  nextChapterAudioLinks: null,
  nextChapterAudioTimings: null,
  previousChapterApiLink: null,
  previousChapterAudioLinks: null,
  previousChapterAudioTimings: null,
  numberOfVerses: 3,
};

const apiResponses = new Map<string, unknown>([
  ["/api/available_translations.json", { translations: [chapter.translation] }],
  [
    "/api/test/books.json",
    { translation: chapter.translation, books: [chapter.book] },
  ],
  ["/api/test/PSA/1.json", chapter],
]);
globalThis.fetch = async (input) => {
  const url = new URL(
    input instanceof Request ? input.url : String(input),
    location.href
  );
  if (!apiResponses.has(url.pathname))
    throw new Error(`Unexpected fixture HTTP request: ${url.href}`);
  return Response.json(apiResponses.get(url.pathname));
};

await i18next.init({
  lng: "en",
  fallbackLng: "en",
  ns: ["seed-bible"],
  resources: { en: { "seed-bible": en } },
  interpolation: { escapeValue: false },
});
history.replaceState(null, "", "/test/psalms/1?today=closed");
const state = createSeedBibleState({ offlineStore: null });

const sessionDocument = new YjsSharedDocument({});
const remoteClients = new ReplaySubject<RemoteClientEvent>(2);
// The SDK boundary supplies remote events while the real session manager derives presence.
Object.defineProperty(sessionDocument, "remoteClients", {
  get: () => remoteClients,
});
sessionDocument.getMap("user_profiles").set("reader-peer", {
  userId: null,
  profile: { name: "Reader peer" },
});
sessionDocument.getMap("reading_positions").set("reader-peer", {
  bookId: "PSA",
  chapterNumber: 1,
  firstVerse: 2,
  lastVerse: 2,
});
state.os.getSharedDocument = async () => sessionDocument;
state.os.sampleServerTime = () => new Promise<never>(() => {});
remoteClients.next({
  type: "client_connected",
  isSelf: false,
  client: { connectionId: "reader-peer", sessionId: null, userId: null },
});
const sharedSession = await state.sessions.createSession({
  initialTranslationId: "test",
  initialBookId: "PSA",
  initialChapterNumber: 1,
});
sharedSession.updateOptions({
  viewingAreaVisibility: "everyone",
  verseSelectionEffectVisibility: "none",
});
const readingState = sharedSession.readingState;
await readingState.chapterDataPromise;
readingState.decorateVerses(
  "PSA",
  1,
  [1],
  { highlight: { colorId: "yellow" } },
  "browser-ribbon"
);
readingState.decorateVerses(
  "PSA",
  1,
  [1],
  {
    startIndex: 4,
    endIndex: 125,
    style: { textDecoration: "underline" },
  },
  "browser-range"
);
const tab = state.tabs.addTab(sharedSession);
const currentSlot = state.tabsLayout.slots.value.find(
  (slot) => slot.tab === tab
)!;
effect(() => {
  document.querySelector("output")!.textContent =
    readingState.selectedVerses.value
      .map((entry) => entry.verse.number)
      .join(",");
});

document.querySelector("output")!.dataset.conversion =
  readerPassage(chapter).kind;
render(
  <BibleReader
    currentSlot={currentSlot}
    readingState={readingState}
    selectorState={state.selector}
    sharedSession={sharedSession}
  />,
  document.getElementById("reader")!
);
