import { createInMemoryDatasetStore } from "@packages/seed-bible/seed-bible/managers/OfflineDatasetStore";
import {
  G0388_OCCURRENCES,
  G3056,
  G3056_OCCURRENCES,
  GEN_1,
  H0430,
  INTERLINEAR_BOOKS,
  JHN_1,
} from "./fixtures";
import {
  createProvider,
  goOffline as goOfflineWith,
  serve as serveWith,
  useFetchMock,
} from "./harness";

const getFetchMock = useFetchMock();

const serve = (files: Record<string, unknown>) =>
  serveWith(getFetchMock(), files);
const goOffline = () => goOfflineWith(getFetchMock());

function requestedPaths(): string[] {
  return getFetchMock().mock.calls.map(
    (call) => new URL(String(call[0])).pathname
  );
}

describe("createWordStudyProvider", () => {
  describe("getVerseWords", () => {
    it("answers every verse of a chapter from one download", async () => {
      serve({ "api/d/bsb-interlinear/JHN/1.json": JHN_1 });
      const provider = createProvider(createInMemoryDatasetStore());

      const first = await provider.getVerseWords("JHN", 1, 1);
      const second = await provider.getVerseWords("JHN", 1, 2);

      expect(first.status === "ok" && first.words[4]?.text).toBe("Λόγος");
      expect(second.status === "ok" && second.words[0]?.text).toBe("Οὗτος");
      expect(requestedPaths()).toEqual(["/api/d/bsb-interlinear/JHN/1.json"]);
    });

    it("answers a later visit from the device without asking the network", async () => {
      serve({ "api/d/bsb-interlinear/JHN/1.json": JHN_1 });
      const store = createInMemoryDatasetStore();
      await createProvider(store).getVerseWords("JHN", 1, 1);
      getFetchMock().mockClear();

      const result = await createProvider(store).getVerseWords("JHN", 1, 1);

      expect(result.status).toBe("ok");
      expect(getFetchMock()).not.toHaveBeenCalled();
    });

    it("reports an error when offline with nothing stored", async () => {
      goOffline();

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getVerseWords("JHN", 1, 1);

      expect(result.status).toBe("error");
    });

    it("works with no device store at all", async () => {
      serve({ "api/d/bsb-interlinear/GEN/1.json": GEN_1 });

      const result = await createProvider(null).getVerseWords("GEN", 1, 1);

      expect(result.status === "ok" && result.words[0]?.strongs).toBe("H7225");
    });

    it("says a book the interlinear doesn't cover isn't available", async () => {
      serve({ "api/d/bsb-interlinear/books.json": INTERLINEAR_BOOKS });

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getVerseWords("TOB", 1, 1);

      expect(result).toEqual({ status: "book-unavailable" });
    });

    it("says a verse the interlinear numbers differently isn't available", async () => {
      serve({
        "api/d/bsb-interlinear/books.json": INTERLINEAR_BOOKS,
        "api/d/bsb-interlinear/GEN/1.json": GEN_1,
      });
      const provider = createProvider(createInMemoryDatasetStore());

      // A verse missing from a chapter the interlinear has...
      expect(await provider.getVerseWords("GEN", 1, 40)).toEqual({
        status: "verse-unavailable",
      });
      // ...and a chapter missing from a book it has.
      expect(await provider.getVerseWords("GEN", 51, 1)).toEqual({
        status: "verse-unavailable",
      });
    });

    it("tells a missing book on a later visit without asking again", async () => {
      serve({ "api/d/bsb-interlinear/books.json": INTERLINEAR_BOOKS });
      const store = createInMemoryDatasetStore();
      await createProvider(store).getVerseWords("TOB", 1, 1);
      getFetchMock().mockClear();

      expect(await createProvider(store).getVerseWords("TOB", 1, 1)).toEqual({
        status: "book-unavailable",
      });
      expect(getFetchMock()).not.toHaveBeenCalled();
    });
  });

  describe("getChapterWords", () => {
    it("returns every verse of the chapter from the download verses use", async () => {
      serve({ "api/d/bsb-interlinear/JHN/1.json": JHN_1 });
      const provider = createProvider(createInMemoryDatasetStore());

      const chapter = await provider.getChapterWords("JHN", 1);
      await provider.getVerseWords("JHN", 1, 2);

      expect(
        chapter.status === "ok" && chapter.verses.map((verse) => verse.verse)
      ).toEqual([1, 2]);
      expect(requestedPaths()).toEqual(["/api/d/bsb-interlinear/JHN/1.json"]);
    });

    it("tells a book it doesn't cover from a chapter it doesn't have", async () => {
      serve({ "api/d/bsb-interlinear/books.json": INTERLINEAR_BOOKS });
      const provider = createProvider(createInMemoryDatasetStore());

      expect(await provider.getChapterWords("TOB", 1)).toEqual({
        status: "book-unavailable",
      });
      expect(await provider.getChapterWords("GEN", 51)).toEqual({
        status: "chapter-unavailable",
      });
    });

    it("reports an error when offline with nothing stored", async () => {
      goOffline();

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getChapterWords("JHN", 1);

      expect(result.status).toBe("error");
    });
  });

  describe("getLexiconEntry", () => {
    it("reads one entry, never the whole lexicon index", async () => {
      serve({ "api/d/stepbible-lexicon/lexicon/G3056.json": G3056 });

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getLexiconEntry("G3056");

      expect(result.status === "ok" && result.entry.senses[0]?.gloss).toBe(
        "word"
      );
      expect(requestedPaths()).toEqual([
        "/api/d/stepbible-lexicon/lexicon/G3056.json",
      ]);
    });

    it("reads an extended id from the entry it belongs to", async () => {
      serve({ "api/d/stepbible-lexicon/lexicon/H0430.json": H0430 });

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getLexiconEntry("H0430G");

      expect(result.status === "ok" && result.entry.id).toBe("H0430");
      expect(requestedPaths()).toEqual([
        "/api/d/stepbible-lexicon/lexicon/H0430.json",
      ]);
    });

    it("remembers an entry that doesn't exist", async () => {
      serve({});
      const store = createInMemoryDatasetStore();

      expect(await createProvider(store).getLexiconEntry("H9999")).toEqual({
        status: "not-found",
      });
      getFetchMock().mockClear();

      expect(await createProvider(store).getLexiconEntry("H9999")).toEqual({
        status: "not-found",
      });
      expect(getFetchMock()).not.toHaveBeenCalled();
    });

    it("reports an error, not a missing entry, when offline", async () => {
      goOffline();

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getLexiconEntry("G3056");

      expect(result.status).toBe("error");
    });

    it("treats an id that isn't a Strong's number as missing, without a request", async () => {
      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getLexiconEntry("not-an-id");

      expect(result).toEqual({ status: "not-found" });
      expect(getFetchMock()).not.toHaveBeenCalled();
    });
  });

  describe("getOccurrences", () => {
    const G3056_PATH = "api/d/bsb-interlinear/strongs/G3056.json";

    it("lists each verse once, with how the word is translated there", async () => {
      serve({ [G3056_PATH]: G3056_OCCURRENCES });

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getOccurrences("G3056");

      if (result.status !== "ok") {
        throw new Error(`Expected a list, got ${result.status}`);
      }
      const { concordance } = result;
      expect(concordance.count).toBe(46);
      expect(concordance.verses).toHaveLength(42);
      expect(concordance.verses[0]).toEqual({
        book: "JHN",
        chapter: 1,
        verse: 1,
        glosses: ["Word", "Word", "Word"],
      });
      // John 4:39's use has no gloss: the verse is listed, without one.
      expect(
        concordance.verses.find(
          (verse) => verse.chapter === 4 && verse.verse === 39
        )?.glosses
      ).toEqual([]);
      expect(concordance.glosses.slice(0, 3)).toEqual([
        { gloss: "word", count: 29 },
        { gloss: "message", count: 5 },
        { gloss: "words", count: 3 },
      ]);
    });

    it("handles a word used only once", async () => {
      serve({
        "api/d/bsb-interlinear/strongs/G0388.json": G0388_OCCURRENCES,
      });

      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getOccurrences("G388");

      expect(result.status === "ok" && result.concordance).toEqual({
        strongsId: "G0388",
        count: 1,
        verses: [
          {
            book: "HEB",
            chapter: 6,
            verse: 6,
            glosses: ["are crucifying"],
          },
        ],
        glosses: [{ gloss: "are crucifying", count: 1 }],
      });
    });

    it("reads an extended id's plain number", async () => {
      serve({});

      await createProvider(createInMemoryDatasetStore()).getOccurrences(
        "H0430G"
      );

      expect(requestedPaths()).toEqual([
        "/api/d/bsb-interlinear/strongs/H0430.json",
      ]);
    });

    it("reads a word's list once, however often it's asked for", async () => {
      serve({ [G3056_PATH]: G3056_OCCURRENCES });
      const provider = createProvider(createInMemoryDatasetStore());

      const [first, second] = await Promise.all([
        provider.getOccurrences("G3056"),
        provider.getOccurrences("G3056"),
      ]);
      const third = await provider.getOccurrences("G3056");

      expect(second).toBe(first);
      expect(third).toBe(first);
      expect(requestedPaths()).toEqual([`/${G3056_PATH}`]);
    });

    it("answers a later visit from the device without asking the network", async () => {
      serve({ [G3056_PATH]: G3056_OCCURRENCES });
      const store = createInMemoryDatasetStore();
      await createProvider(store).getOccurrences("G3056");
      getFetchMock().mockClear();

      const result = await createProvider(store).getOccurrences("G3056");

      expect(result.status).toBe("ok");
      expect(getFetchMock()).not.toHaveBeenCalled();
    });

    it("says the list is unavailable when the API has none (404), and remembers that", async () => {
      serve({});
      const store = createInMemoryDatasetStore();

      expect(await createProvider(store).getOccurrences("G3056")).toEqual({
        status: "unavailable",
      });
      getFetchMock().mockClear();

      expect(await createProvider(store).getOccurrences("G3056")).toEqual({
        status: "unavailable",
      });
      expect(getFetchMock()).not.toHaveBeenCalled();
    });

    it("reports an error when offline with nothing stored, and asks again on a retry", async () => {
      goOffline();
      const provider = createProvider(createInMemoryDatasetStore());

      expect((await provider.getOccurrences("G3056")).status).toBe("error");

      serve({ [G3056_PATH]: G3056_OCCURRENCES });
      expect((await provider.getOccurrences("G3056")).status).toBe("ok");
    });

    it("treats an id that isn't a Strong's number as unavailable, without a request", async () => {
      const result = await createProvider(
        createInMemoryDatasetStore()
      ).getOccurrences("not-an-id");

      expect(result).toEqual({ status: "unavailable" });
      expect(getFetchMock()).not.toHaveBeenCalled();
    });
  });
});
