// @vitest-environment jsdom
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
import { TUTORIAL_OFFER_DELAY_MS } from "@packages/seed-bible/seed-bible/managers/TutorialManager";
import { COMPARE_PANE_ID } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

/** The app defaults to the private API endpoint, so responses key on it. */
const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";

function responses() {
  return {
    [makeUrl("/api/available_translations.json", PRIVATE_API_ENDPOINT)]:
      createResponse(translations),
    [makeUrl("/api/AAB/books.json", PRIVATE_API_ENDPOINT)]:
      createResponse(aabBooks),
    [makeUrl("/api/AAB/GEN/1.json", PRIVATE_API_ENDPOINT)]: createResponse(
      makeChapter(aabBooks, "GEN", 1)
    ),
    [makeUrl("/api/AAB/EXO/2.json", PRIVATE_API_ENDPOINT)]: createResponse(
      makeChapter(aabBooks, "EXO", 2)
    ),
  };
}

/** Anything a first visit puts in front of the page. */
const firstVisitPrompts = (state: SeedBibleState) => ({
  tutorial: state.tutorial.promptVisible.value,
  modals: state.modals.modals.value.map((modal) => modal.id),
});

/**
 * Someone opening a shared comparison came to read it, so nothing a first
 * visit offers (welcome, install, tutorial) goes over it. Those all wait for
 * the reader to be on screen, which the Compare page covers.
 */
describe("a Compare page link, opened on a first visit", () => {
  async function openComparePage() {
    window.history.replaceState(null, "", "/en/compare/AAB/GEN.1+EXO.2");
    const state = await createTestSeedBibleState({
      responses: responses(),
      todayOpen: "fromUrl",
    });
    await waitFor(
      () =>
        state.app.currentReadingState.value?.tab.readingState.chapterData
          .value != null,
      2000
    );
    return state;
  }

  it("puts no welcome, install offer or tutorial in front of the comparison", async () => {
    const state = await openComparePage();

    // Checks that something doesn't appear, so there's no condition to poll:
    // wait past the point the tutorial is offered on any other first visit.
    await new Promise((resolve) =>
      setTimeout(resolve, TUTORIAL_OFFER_DELAY_MS + 500)
    );

    expect(state.app.comparePage.value).not.toBeNull();
    expect(firstVisitPrompts(state)).toEqual({ tutorial: false, modals: [] });
  });

  it("offers the tutorial once the comparison is closed", async () => {
    const state = await openComparePage();

    state.panes.closePane(COMPARE_PANE_ID);

    await waitFor(
      () => state.tutorial.promptVisible.value,
      TUTORIAL_OFFER_DELAY_MS + 1500
    );
    expect(state.app.comparePage.value).toBeNull();
  });
});
