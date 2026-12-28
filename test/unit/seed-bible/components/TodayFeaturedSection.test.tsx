import { render } from "preact";
import { act } from "preact/test-utils";
import { TodayFeaturedSection } from "@packages/seed-bible/seed-bible/components/AdminPage/TodayFeaturedSection";
import { createTodayFeaturedManager } from "@packages/seed-bible/seed-bible/managers/TodayFeaturedManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  fakeTodayFeaturedRecords,
  GOSPELS_LINK,
  PSALMS_LINK,
} from "../testUtils/fakeTodayFeaturedRecords";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("TodayFeaturedSection", () => {
  let container: HTMLDivElement;
  let openModal: ReturnType<typeof vi.fn>;
  let records: ReturnType<typeof fakeTodayFeaturedRecords>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    records = fakeTodayFeaturedRecords();
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  async function show() {
    openModal = vi.fn();
    const state = {
      todayFeatured: createTodayFeaturedManager(records.os, { basePath: "" }),
      app: { toast: vi.fn() },
      modals: { openModal, closeModal: vi.fn() },
    } as unknown as SeedBibleState;
    act(() => render(<TodayFeaturedSection state={state} />, container));
    await settle();
  }

  async function add(link: string) {
    const input = container.querySelector("input")!;
    act(() => {
      input.value = link;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
    });
    await settle();
  }

  const titles = () =>
    Array.from(container.querySelectorAll(".sb-admin-user-name")).map(
      (title) => title.textContent
    );
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;

  it("adds from share links, then reorders and removes", async () => {
    await show();
    expect(container.textContent).toContain("Nothing is featured on Today yet");

    await add(PSALMS_LINK);
    await add(GOSPELS_LINK);
    expect(titles()).toEqual(["Psalms of hope", "The Gospels"]);
    expect(container.querySelector("input")!.value).toBe("");
    expect(button("Move Psalms of hope up").disabled).toBe(true);

    act(() => button("Move The Gospels up").click());
    await settle();
    expect(titles()).toEqual(["The Gospels", "Psalms of hope"]);

    act(() => button("Remove The Gospels").click());
    const { content } = openModal.mock.calls[0]![0] as {
      content: () => preact.JSX.Element;
    };
    const modal = document.createElement("div");
    act(() => render(content(), modal));
    const buttons = modal.querySelectorAll("button");
    act(() => buttons[buttons.length - 1]!.click());
    await settle();
    expect(titles()).toEqual(["Psalms of hope"]);
    expect(records.storedLocators()).toEqual(["ann.playlist_psalms"]);
  });

  it("explains a bad link and keeps it to correct", async () => {
    await show();
    await add("https://seedbible.org/en/today");

    expect(container.textContent).toContain(
      "That isn't a link to a playlist or reading plan."
    );
    expect(container.querySelector("input")!.value).toBe(
      "https://seedbible.org/en/today"
    );
  });

  it("offers to try again when the list can't be loaded", async () => {
    records.getData.mockRejectedValueOnce(new Error("offline"));
    await show();
    expect(container.textContent).toContain(
      "Couldn't load what's featured on Today."
    );

    act(() =>
      Array.from(container.querySelectorAll("button"))
        .find((item) => item.textContent === "Try again")!
        .click()
    );
    await settle();
    expect(container.textContent).toContain("Nothing is featured on Today yet");
  });
});
