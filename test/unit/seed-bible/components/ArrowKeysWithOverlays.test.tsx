import { render } from "preact";
import { act } from "preact/test-utils";
import { TabsLayout } from "@packages/seed-bible/seed-bible/components/TabsLayout";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "../managers/testUtils/mockBibleApiData";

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
  };
}

describe("the arrow keys while something is open", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let originalWidth: number;
  let loadNext: ReturnType<typeof vi.spyOn>;
  let loadPrevious: ReturnType<typeof vi.spyOn>;
  let openSearch: ReturnType<typeof vi.spyOn>;
  const added: HTMLElement[] = [];

  const press = (key: string, target: EventTarget = document.body) => {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      target.dispatchEvent(event);
    });
    return event;
  };

  const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];

  const expectNothingBehindChanged = () => {
    expect(loadNext).not.toHaveBeenCalled();
    expect(loadPrevious).not.toHaveBeenCalled();
    expect(openSearch).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    originalWidth = window.innerWidth;
    window.innerWidth = 1200;
    window.innerHeight = 900;
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState({ responses: responses() });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    loadNext = vi
      .spyOn(readingState, "loadNextChapter")
      .mockResolvedValue(undefined as never);
    loadPrevious = vi
      .spyOn(readingState, "loadPreviousChapter")
      .mockResolvedValue(undefined as never);
    openSearch = vi.spyOn(state.sidebar, "openSearch");
    await act(async () => {
      render(
        <TestHost state={state}>
          <TabsLayout state={state} />
        </TestHost>,
        container
      );
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    added.splice(0).forEach((element) => element.remove());
    window.innerWidth = originalWidth;
    vi.restoreAllMocks();
  });

  it("still changes the chapter and opens search when nothing is open", () => {
    press("ArrowRight");
    expect(loadNext).toHaveBeenCalledTimes(1);

    press("ArrowUp");
    expect(openSearch).toHaveBeenCalledTimes(1);
  });

  describe.each([
    [
      "the Bible selector",
      () => {
        state.selector.isOpen.value = true;
      },
    ],
    [
      "Settings",
      () => {
        state.sidebar.openSettings();
      },
    ],
    [
      "a dialog",
      () => {
        state.modals.openModal({
          id: "some-dialog",
          title: "Some dialog",
          content: () => <p>Hello</p>,
        });
      },
    ],
    [
      "a menu",
      () => {
        const menu = document.createElement("div");
        menu.setAttribute("role", "menu");
        document.body.appendChild(menu);
        added.push(menu);
      },
    ],
  ])("with %s open and focus left on the page", (_name, open) => {
    beforeEach(async () => {
      await act(async () => {
        open();
      });
    });

    it.each(arrows)(
      "%s neither changes the chapter nor opens search",
      (key) => {
        press(key);
        expectNothingBehindChanged();
      }
    );

    it.each(arrows)("%s doesn't scroll the page behind", (key) => {
      expect(press(key).defaultPrevented).toBe(true);
    });

    it("leaves Tab and Escape alone", () => {
      expect(press("Tab").defaultPrevented).toBe(false);
      expect(press("Escape").defaultPrevented).toBe(false);
    });

    it("also holds when focus is on the button that opened it", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      added.push(trigger);
      trigger.focus();

      press("ArrowRight", trigger);
      press("ArrowUp", trigger);

      expectNothingBehindChanged();
    });
  });
});
