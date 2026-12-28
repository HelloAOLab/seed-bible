// @vitest-environment jsdom
import { createInMemoryTranslationStore } from "@packages/seed-bible/seed-bible/managers/OfflineTranslationStore";
import { SUGGESTION_DELAY_MS } from "@packages/seed-bible/seed-bible/managers/PromptsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "./testUtils/mockBibleApiData";

/**
 * Each visit (each new state here) suggests one thing at most. Whatever comes
 * of the first-run tour, it doesn't lead to the install dialog, and answering
 * that doesn't lead to the offline download dialog: each waits for a visit of
 * its own.
 */

const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";
const TUTORIAL_SEEN_KEY = "sb-tutorial-seen";
const INSTALL_DISMISSED_KEY = "sb-install-dismissed";
const PROMPT_SHOWN_KEY = "sb-offline-prompt-shown";

function responsesWithAChapter() {
  return {
    [makeUrl("/api/available_translations.json", PRIVATE_API_ENDPOINT)]:
      createResponse(translations),
    [makeUrl("/api/AAB/books.json", PRIVATE_API_ENDPOINT)]:
      createResponse(aabBooks),
    [makeUrl("/api/AAB/GEN/1.json", PRIVATE_API_ENDPOINT)]: createResponse(
      makeChapter(aabBooks, "GEN", 1)
    ),
  };
}

async function createState() {
  const state = await createTestSeedBibleState({
    responses: responsesWithAChapter(),
    offlineStore: createInMemoryTranslationStore(),
  });
  await waitFor(
    () =>
      state.app.currentReadingState.value?.tab.readingState.chapterData.value !=
      null,
    2000
  );
  return state;
}

async function offerCard(state: SeedBibleState) {
  await waitFor(
    () => state.tutorial.promptVisible.value,
    SUGGESTION_DELAY_MS + 1500
  );
}

function finishTour(state: SeedBibleState) {
  let guard = 0;
  while (state.tutorial.running.value && guard < 30) {
    state.tutorial.next();
    guard += 1;
  }
  expect(state.tutorial.running.value).toBe(false);
}

function expectNoSuggestion(state: SeedBibleState) {
  expect(state.tutorial.promptVisible.value).toBe(false);
  expect(state.onboarding.step.value).toBe("done");
  expect(state.bibleData.offline.downloadPrompt.value).toBeNull();
  expect(state.christmasThemeOffer.visible.value).toBe(false);
}

/** Expects nothing now, nor once any wait that had begun is over. */
async function expectNothingFollows(state: SeedBibleState) {
  expectNoSuggestion(state);
  await vi.advanceTimersByTimeAsync(SUGGESTION_DELAY_MS * 2);
  expectNoSuggestion(state);
}

/** Lets `expectNothingFollows` skip the wait instead of sitting through it. */
function holdClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

describe("suggestions from one visit to the next", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("suggests the tour, installing, and downloading on a visit each", async () => {
    const first = await createState();
    await offerCard(first);
    // Only one is up, and the others aren't recorded as having been shown.
    expect(first.onboarding.step.value).toBe("done");
    expect(first.bibleData.offline.downloadPrompt.value).toBeNull();
    holdClock();
    first.tutorial.dismissPrompt();
    await expectNothingFollows(first);
    expect(window.localStorage.getItem(TUTORIAL_SEEN_KEY)).toBe("true");
    expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBeNull();
    expect(window.localStorage.getItem(PROMPT_SHOWN_KEY)).toBeNull();
    vi.useRealTimers();

    const second = await createState();
    await waitFor(
      () => second.onboarding.step.value === "install",
      SUGGESTION_DELAY_MS + 1500
    );
    expect(second.bibleData.offline.downloadPrompt.value).toBeNull();
    holdClock();
    second.onboarding.dismissInstall();
    await expectNothingFollows(second);
    expect(window.localStorage.getItem(PROMPT_SHOWN_KEY)).toBeNull();
    vi.useRealTimers();

    const third = await createState();
    await waitFor(
      () => third.bibleData.offline.downloadPrompt.value !== null,
      SUGGESTION_DELAY_MS + 1500
    );
    expect(third.onboarding.step.value).toBe("done");
  }, 20_000);

  it("suggests nothing more after the tour, finished or skipped", async () => {
    for (const leave of [
      finishTour,
      (state: SeedBibleState) => {
        state.tutorial.skip();
        expect(state.tutorial.skipPromptVisible.value).toBe(true);
        state.tutorial.keepTutorials();
      },
    ]) {
      window.localStorage.clear();
      const state = await createState();
      await offerCard(state);
      holdClock();
      state.tutorial.acceptPrompt();
      expect(state.tutorial.running.value).toBe(true);

      leave(state);

      await expectNothingFollows(state);
      expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBeNull();
      expect(window.localStorage.getItem(PROMPT_SHOWN_KEY)).toBeNull();
      vi.useRealTimers();
    }
  }, 20_000);

  it("takes the offer down for a tip, and makes it again another visit", async () => {
    const state = await createState();
    await offerCard(state);
    holdClock();

    state.tutorial.startContextual("search");

    expect(state.tutorial.running.value).toBe(true);
    expect(state.tutorial.promptVisible.value).toBe(false);
    finishTour(state);
    await expectNothingFollows(state);
    vi.useRealTimers();

    await offerCard(await createState());
  }, 20_000);

  it("suggests nothing after a dialog that a friend link opened", async () => {
    window.localStorage.setItem(TUTORIAL_SEEN_KEY, "true");
    window.history.replaceState(null, "", "/?addFriend=someone");
    holdClock();
    const state = await createTestSeedBibleState({
      responses: responsesWithAChapter(),
      offlineStore: createInMemoryTranslationStore(),
    });
    for (const modal of [...state.modals.modals.value]) {
      state.modals.closeModal(modal.id);
    }

    await expectNothingFollows(state);
  });
});
