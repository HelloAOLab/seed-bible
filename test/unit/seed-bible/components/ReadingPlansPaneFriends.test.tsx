import { render } from "preact";
import { act } from "preact/test-utils";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { computed, signal, type Signal } from "@preact/signals";
import { ReadingPlansPane } from "@packages/seed-bible/seed-bible/components/ReadingPlansPane/ReadingPlansPane";
import {
  createReadingPlan,
  createReadingPlansManager,
  ReadingPlanProgressSchema,
} from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import type {
  Friend,
  FriendsManager,
} from "@packages/seed-bible/seed-bible/managers/FriendsManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

type ManagerArgs = Parameters<typeof createReadingPlansManager>;

const FIRST_START_MS = Date.UTC(2026, 0, 5, 12);
const RESTART_MS = Date.UTC(2026, 2, 9, 12);

const startedLabel = (ms: number) =>
  `started ${new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })}`;

const progress = (id: string, startedAtMs: number) =>
  ReadingPlanProgressSchema.parse({
    id,
    planId: "rp_author-1_plan-1",
    recordName: "ada",
    userId: "ada",
    startedAtMs,
    sessions: [],
    createdAtMs: startedAtMs,
    updatedAtMs: startedAtMs,
  });

describe("ReadingPlansPane — reading plans from your friends", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  /**
   * A real plans manager whose only records are Ada's progress and the plan.
   * With `failOpening`, the plan reads once, for the card, then can't be read
   * again to open it.
   */
  function plansManagerWithAdasProgress(
    progresses: ReturnType<typeof progress>[],
    { failOpening = false } = {}
  ) {
    let planReads = 0;
    const os = CasualOSManager();
    vi.spyOn(os, "listAllDataByMarker").mockImplementation(
      async (recordName: string, marker: string) => ({
        success: true,
        items:
          recordName === "ada" && marker === "publicRead:readingPlanProgress"
            ? progresses.map((p) => ({ address: p.id, data: p }))
            : [],
      })
    );
    vi.spyOn(os, "getData").mockImplementation((async (
      recordName: string,
      address: string
    ) =>
      recordName === "author-1" &&
      address === "plan-1" &&
      !(failOpening && planReads++ > 0)
        ? {
            success: true,
            data: createReadingPlan(
              "author-1",
              "author-1",
              "plan-1",
              FIRST_START_MS,
              { title: "Gospel of John", status: "complete" }
            ),
          }
        : { success: false, errorCode: "data_not_found" }) as never);

    const login = { userId: signal("me") } as unknown as ManagerArgs[1];
    const tabs = {
      tabs: signal([
        { id: "tab-1", readingState: { translationId: signal("BSB") } },
      ]),
      selectedTabId: signal("tab-1"),
    } as unknown as ManagerArgs[2];
    const url = new URL("http://localhost:3000/en/BSB/genesis/1");
    return createReadingPlansManager(os, login, tabs, {
      currentUrl: signal(url),
      initialUrl: url,
      basePath: "",
    });
  }

  function friendsWithAda(): FriendsManager {
    const friends = signal<Friend[]>([
      { userId: "ada", name: "Ada", pictureUrl: null },
    ]);
    return {
      friends,
      friendIds: computed(() => friends.value.map((f) => f.userId)),
    } as unknown as FriendsManager;
  }

  const friendCards = () =>
    container.querySelectorAll(".sb-rp-friend-group .sb-rp-card");

  it("shows a friend's plan once, from where they restarted it", async () => {
    const readingPlans = plansManagerWithAdasProgress([
      progress("first-time", FIRST_START_MS),
      progress("restart", RESTART_MS),
    ]);

    act(() => {
      render(
        <ReadingPlansPane
          readingPlans={readingPlans}
          friends={friendsWithAda()}
          books={[]}
          modals={createModalManager()}
        />,
        container
      );
    });

    await vi.waitFor(() => expect(friendCards()).toHaveLength(1));
    const card = friendCards()[0]!;
    expect(card.textContent).toContain("Gospel of John");
    expect(card.textContent).toContain(startedLabel(RESTART_MS));
    expect(card.textContent).not.toContain(startedLabel(FIRST_START_MS));
  });

  const renderPane = (
    readingPlans: ReturnType<typeof createReadingPlansManager>
  ) =>
    act(() => {
      render(
        <ReadingPlansPane
          readingPlans={readingPlans}
          friends={friendsWithAda()}
          books={[]}
          modals={createModalManager()}
        />,
        container
      );
    });

  // Opening shows the plan with the user's own progress, not Ada's.
  it("says a friend's plan card opens the plan", async () => {
    renderPane(
      plansManagerWithAdasProgress([progress("first-time", FIRST_START_MS)])
    );

    await vi.waitFor(() => expect(friendCards()).toHaveLength(1));
    expect(friendCards()[0]!.textContent).toContain("View plan");
  });

  it("says so when a friend's plan can't be opened", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderPane(
      plansManagerWithAdasProgress([progress("first-time", FIRST_START_MS)], {
        failOpening: true,
      })
    );
    await vi.waitFor(() => expect(friendCards()).toHaveLength(1));

    await act(async () => {
      (friendCards()[0] as HTMLButtonElement).click();
    });

    await vi.waitFor(() =>
      expect(
        container.querySelector(".sb-rp-friend-group [role='alert']")
          ?.textContent
      ).toBe("Couldn't load this plan. Please try again.")
    );
  });

  it("drops a friend's plan once they're no longer a friend", async () => {
    const readingPlans = plansManagerWithAdasProgress([
      progress("first-time", FIRST_START_MS),
    ]);
    const friends = friendsWithAda();

    act(() => {
      render(
        <ReadingPlansPane
          readingPlans={readingPlans}
          friends={friends}
          books={[]}
          modals={createModalManager()}
        />,
        container
      );
    });
    await vi.waitFor(() => expect(friendCards()).toHaveLength(1));

    act(() => {
      (friends.friends as Signal<Friend[]>).value = [];
    });

    expect(friendCards()).toHaveLength(0);
  });

  describe("keyboard", () => {
    const focusVisible = (value: boolean) => {
      const matches = Element.prototype.matches;
      vi.spyOn(Element.prototype, "matches").mockImplementation(function (
        this: Element,
        selector: string
      ) {
        return selector === ":focus-visible"
          ? value
          : matches.call(this, selector);
      });
    };
    const arrowRight = (target: HTMLElement) => {
      const event = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event;
    };

    it("takes the arrow keys while a button has keyboard focus", async () => {
      focusVisible(true);
      renderPane(
        plansManagerWithAdasProgress([progress("first-time", FIRST_START_MS)])
      );
      await vi.waitFor(() => expect(friendCards()).toHaveLength(1));
      const card = friendCards()[0]!.querySelector<HTMLElement>("button")!;
      card.focus();
      expect(arrowRight(card).defaultPrevented).toBe(true);
    });

    it("leaves the arrow keys to the reader after a mouse click", async () => {
      renderPane(
        plansManagerWithAdasProgress([progress("first-time", FIRST_START_MS)])
      );
      await vi.waitFor(() => expect(friendCards()).toHaveLength(1));
      const card = friendCards()[0]!.querySelector<HTMLElement>("button")!;
      focusVisible(false);
      card.focus();
      // Chrome reports keyboard focus once any key is down.
      vi.restoreAllMocks();
      focusVisible(true);
      expect(arrowRight(card).defaultPrevented).toBe(false);
    });

    it("hands focus into the pane when it opens with the keyboard and focus is lost", async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
      expect(document.activeElement).toBe(document.body);
      renderPane(
        plansManagerWithAdasProgress([progress("first-time", FIRST_START_MS)])
      );
      await vi.waitFor(() =>
        expect(container.contains(document.activeElement)).toBe(true)
      );
    });
  });
});
