// @vitest-environment jsdom
import { createInMemoryTranslationStore } from "@packages/seed-bible/seed-bible/managers/OfflineTranslationStore";
import {
  LAST_SUGGESTION_DAY_KEY,
  SUGGESTION_DELAY_MS,
} from "@packages/seed-bible/seed-bible/managers/PromptsManager";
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
 * One suggestion a day at most (each new state here is a visit). The exception
 * is finishing the first-run tour, which may lead to one setup offer:
 * installing the app or saving a translation. Declining or skipping the tour
 * leads to nothing.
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

/** Moves on to the day after the last suggestion. */
function nextDay() {
  window.localStorage.setItem(LAST_SUGGESTION_DAY_KEY, "2020-01-01");
}

describe("suggestions from one visit to the next", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("suggests the tour, installing, and downloading on a day each", async () => {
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
    // Opening the app again the same day brings nothing.
    await expectNothingFollows(await createState());
    vi.useRealTimers();

    nextDay();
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

    nextDay();
    const third = await createState();
    await waitFor(
      () => third.bibleData.offline.downloadPrompt.value !== null,
      SUGGESTION_DELAY_MS + 1500
    );
    expect(third.onboarding.step.value).toBe("done");
  }, 20_000);

  it("offers to install after the tour is finished, then nothing more", async () => {
    const state = await createState();
    await offerCard(state);
    holdClock();
    state.tutorial.acceptPrompt();
    finishTour(state);
    expectNoSuggestion(state);

    await vi.advanceTimersByTimeAsync(SUGGESTION_DELAY_MS);
    expect(state.onboarding.step.value).toBe("install");
    expect(state.bibleData.offline.downloadPrompt.value).toBeNull();

    state.onboarding.dismissInstall();
    await expectNothingFollows(state);
    expect(window.localStorage.getItem(PROMPT_SHOWN_KEY)).toBeNull();
  }, 20_000);

  it("offers the download after the tour when there is nothing to install", async () => {
    window.localStorage.setItem(INSTALL_DISMISSED_KEY, "true");
    const state = await createState();
    await offerCard(state);
    holdClock();
    state.tutorial.acceptPrompt();
    finishTour(state);

    await vi.advanceTimersByTimeAsync(SUGGESTION_DELAY_MS);
    expect(state.bibleData.offline.downloadPrompt.value).not.toBeNull();
  }, 20_000);

  it("offers nothing after the tour is skipped, or taken again", async () => {
    const state = await createState();
    await offerCard(state);
    holdClock();
    state.tutorial.acceptPrompt();
    state.tutorial.skip();
    expect(state.tutorial.skipPromptVisible.value).toBe(true);
    state.tutorial.keepTutorials();
    await expectNothingFollows(state);

    state.tutorial.start();
    finishTour(state);
    await expectNothingFollows(state);
    expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBeNull();
    expect(window.localStorage.getItem(PROMPT_SHOWN_KEY)).toBeNull();
  }, 20_000);

  it("takes the offer down for a tip, and makes it again another day", async () => {
    const state = await createState();
    await offerCard(state);
    holdClock();

    state.tutorial.startContextual("search");

    expect(state.tutorial.running.value).toBe(true);
    expect(state.tutorial.promptVisible.value).toBe(false);
    finishTour(state);
    await expectNothingFollows(state);
    vi.useRealTimers();

    nextDay();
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
