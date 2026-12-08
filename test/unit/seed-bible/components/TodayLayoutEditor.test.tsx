import { render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { ReadingPlanMetadata } from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import {
  TODAY_LAYOUT_LIMITS,
  flattenTodayLayout,
  resolveTodayLayout,
  type TodayLayout,
} from "@packages/seed-bible/seed-bible/managers/todayLayout";
import { createCustomizationEditorState } from "../testUtils/customizationEditorState";
import { todayScreenPropsStub, todayStub } from "../testUtils/todayStubs";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

// The built-in sections have tests of their own; here they only mark where
// the layout put them.
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/ResumeReadingSection",
  () => ({ ResumeReadingSection: () => <div data-testid="section-resume" /> })
);
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/SearchSection",
  () => ({ SearchSection: () => <div data-testid="section-search" /> })
);
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/SocialSection",
  () => ({ SocialSection: () => <div data-testid="section-social" /> })
);
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/VerseOfTheDaySection",
  () => ({
    VerseOfTheDaySection: () => <div data-testid="section-verse-of-the-day" />,
  })
);

function branding(todayLayout?: TodayLayout): SeedBibleCustomization {
  return {
    id: "customization_cedar",
    name: "Cedar Hill",
    variants: [
      {
        id: "light-theme",
        name: "Daylight",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "light-theme",
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    todayLayout,
  };
}

function plan(address: string, title: string): ReadingPlanMetadata {
  return {
    address,
    recordName: "rec",
    authorUserId: "user-1",
    locale: "en",
    title,
    description: null,
    status: "complete",
  } as ReadingPlanMetadata;
}

describe("Today screen editor", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  function renderEditor(
    todayLayout?: TodayLayout,
    plans: ReadingPlanMetadata[] = []
  ) {
    state = createCustomizationEditorState(branding(todayLayout), {
      section: "today",
    });
    // As in the app, Today shows the draft while the editor is open.
    const screen = todayScreenPropsStub({
      today: todayStub({ bookNames: signal(new Map<string, string>()) }),
      customization: computed(
        () => state.customizations.editingCustomization.value
      ),
    });
    Object.assign(state, {
      getTodayScreenProps: () => screen,
      customContent: { activeLibrary: signal(null) },
      readingPlans: { userReadingPlans: signal(plans) },
    });
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
  }

  const draftLayout = () =>
    resolveTodayLayout(
      state.customizations.editingCustomization.value?.todayLayout
    );
  /** The draft's order, with the church group's sections in brackets. */
  const order = () =>
    flattenTodayLayout(draftLayout())
      .map((slot) => {
        switch (slot.kind) {
          case "groupStart":
            return "[";
          case "groupEnd":
            return "]";
          case "personal":
            return slot.section.type;
          case "church":
            return slot.section.type;
        }
      })
      .join(" ");
  const canvas = () =>
    container.querySelector<HTMLElement>(".sb-today-editor-canvas")!;
  const panel = () =>
    container.querySelector<HTMLElement>(".sb-today-editor-panel")!;
  const sectionLabel = (name: string) =>
    Array.from(
      canvas().querySelectorAll<HTMLButtonElement>(".sb-today-editor-label")
    ).find((button) => button.querySelector("span")?.textContent === name)!;
  const button = (root: HTMLElement, text: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.getAttribute("aria-label") === text || visibleText(b) === text
    )!;
  /** A button's words, without its icon's glyph name. */
  const visibleText = (element: Element) =>
    Array.from(element.childNodes)
      .filter(
        (node) =>
          !(node instanceof Element) ||
          !node.matches(".material-symbols-outlined, .sb-button-icon")
      )
      .map((node) => node.textContent)
      .join("")
      .trim();
  const galleryItem = (name: string) =>
    Array.from(
      panel().querySelectorAll<HTMLButtonElement>(
        ".sb-today-editor-gallery-item"
      )
    ).find(
      (item) =>
        item.querySelector(".sb-today-editor-gallery-name")?.textContent ===
        name
    )!;
  const tab = (text: string) =>
    Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    ).find((b) => b.textContent === text)!;
  const fieldByLabel = <T extends HTMLElement = HTMLInputElement>(
    text: string
  ) => {
    const label = Array.from(panel().querySelectorAll("label")).find((l) =>
      l.textContent?.startsWith(text)
    )!;
    return document.getElementById(label.htmlFor) as T;
  };
  const insertButtons = () =>
    Array.from(
      canvas().querySelectorAll<HTMLButtonElement>(
        '.sb-today-editor-insert button[aria-label="Add a section here"]'
      )
    );

  function press(element: Element) {
    act(() => {
      (element as HTMLElement).click();
    });
  }

  function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
    act(() => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function choose(select: HTMLSelectElement, value: string) {
    act(() => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("shows the real Today sections, each labelled with whose it is", () => {
    renderEditor();

    const labels = Array.from(
      canvas().querySelectorAll(".sb-today-editor-label")
    ).map((label) =>
      Array.from(label.querySelectorAll("span:not(.material-symbols-outlined)"))
        .map((span) => span.textContent)
        .join(" · ")
    );
    expect(labels).toEqual([
      "Keep reading · Seed Bible",
      "From Cedar Hill · Church group",
      "Verse of the day · Seed Bible",
      "Bookmarks · Seed Bible",
      "Search · Seed Bible",
      "Friends · Seed Bible",
    ]);
    expect(canvas().querySelector('[data-testid="section-resume"]')).not.toBe(
      null
    );
    // Nobody has bookmarks in the editor, so a placeholder holds its place.
    expect(canvas().textContent).toContain(
      "Each person's bookmarks show here, once they have some."
    );
  });

  it("adds a section where its + was pressed", () => {
    renderEditor();

    // The + inside the church group, right under its heading.
    const groupInsert = canvas()
      .querySelector(".sb-today-editor-group")!
      .querySelector<HTMLButtonElement>(".sb-today-editor-insert button")!;
    press(groupInsert);
    expect(tab("Add").getAttribute("aria-selected")).toBe("true");
    press(galleryItem("Announcement"));

    expect(order()).toBe(
      "resume [ announcement ] verseOfTheDay bookmarks search friends"
    );
    // The new section is picked, with its settings open.
    expect(tab("Section").getAttribute("aria-selected")).toBe("true");
    expect(panel().querySelector("h3")?.textContent).toBe("Announcement");

    // The first +, above everything, puts one outside the group at the top.
    press(insertButtons()[0]!);
    press(galleryItem("Recent content"));
    expect(order()).toBe(
      "recentContent resume [ announcement ] verseOfTheDay bookmarks search friends"
    );
  });

  it("shows typed settings on the Today screen as they're typed", () => {
    renderEditor([
      { type: "resume" },
      {
        type: "churchGroup",
        collapsible: true,
        sections: [{ id: "a1", type: "announcement", title: "" }],
      },
    ]);

    press(sectionLabel("Announcement"));
    type(fieldByLabel("Title"), "Baptism Sunday");
    type(fieldByLabel<HTMLTextAreaElement>("Message"), "Sign up by Friday.");

    expect(canvas().textContent).toContain("Baptism Sunday");
    expect(canvas().textContent).toContain("Sign up by Friday.");
    const saved = draftLayout().find((entry) => entry.type === "churchGroup");
    expect(saved).toMatchObject({
      sections: [
        { id: "a1", title: "Baptism Sunday", body: "Sign up by Friday." },
      ],
    });
  });

  it("only saves a button link that is a web address", () => {
    renderEditor([
      {
        type: "churchGroup",
        collapsible: true,
        sections: [{ id: "a1", type: "announcement", title: "Picnic" }],
      },
    ]);
    press(sectionLabel("Announcement"));
    const link = fieldByLabel("Button link");

    type(link, "not a link");
    expect(panel().textContent).toContain(
      "Enter a web address, like https://example.org"
    );
    const announcement = () => {
      const slot = flattenTodayLayout(draftLayout()).find(
        (s) => s.kind === "church"
      );
      return slot?.kind === "church" && slot.section.type === "announcement"
        ? slot.section
        : null;
    };
    expect(announcement()?.buttonUrl).toBeUndefined();

    type(link, "example.org/picnic");
    expect(announcement()?.buttonUrl).toBe("https://example.org/picnic");
    expect(panel().textContent).not.toContain("Enter a web address");

    type(link, "");
    expect(announcement()?.buttonUrl).toBeUndefined();
  });

  it("doesn't carry a half-typed link over to the next section picked", () => {
    renderEditor([
      {
        type: "churchGroup",
        collapsible: true,
        sections: [
          { id: "a1", type: "announcement", title: "Picnic" },
          { id: "a2", type: "announcement", title: "Retreat" },
        ],
      },
    ]);
    const labels = () =>
      Array.from(
        canvas().querySelectorAll<HTMLButtonElement>(".sb-today-editor-label")
      ).filter((label) => label.textContent?.startsWith("Announcement"));

    press(labels()[0]!);
    type(fieldByLabel("Button link"), "half typed");
    press(labels()[1]!);

    expect(fieldByLabel("Title").value).toBe("Retreat");
    expect(fieldByLabel("Button link").value).toBe("");
  });

  it("moves, hides and shows a built-in section in place", () => {
    renderEditor();

    press(sectionLabel("Verse of the day"));
    // Built-in sections can't go in the church group, so they jump over it.
    press(button(canvas(), "Move up"));
    expect(order()).toBe("resume verseOfTheDay [ ] bookmarks search friends");

    press(button(canvas(), "Hide"));
    expect(
      draftLayout().find((entry) => entry.type === "verseOfTheDay")
    ).toMatchObject({ hidden: true });
    expect(canvas().textContent).toContain("Verse of the day (hidden)");
    expect(
      canvas().querySelector('[data-testid="section-verse-of-the-day"]')
    ).toBe(null);

    press(button(canvas(), "Show"));
    expect(
      draftLayout().find((entry) => entry.type === "verseOfTheDay")
    ).not.toHaveProperty("hidden");
  });

  it("can remove church sections but not built-in ones", () => {
    renderEditor([
      {
        type: "churchGroup",
        collapsible: true,
        sections: [{ id: "r1", type: "recentContent", count: 3 }],
      },
    ]);

    press(sectionLabel("Search"));
    expect(button(canvas(), "Remove")).toBeUndefined();

    press(sectionLabel("Recent content"));
    press(button(canvas(), "Remove"));
    expect(order()).toBe("[ ] resume verseOfTheDay bookmarks search friends");
    expect(tab("Outline").getAttribute("aria-selected")).toBe("true");
  });

  it("features one of the owner's published reading plans", () => {
    renderEditor(
      [
        {
          type: "churchGroup",
          collapsible: true,
          sections: [{ id: "p1", type: "readingPlan" }],
        },
      ],
      [
        plan("lent", "Forty days of Lent"),
        { ...plan("wip", "Draft"), status: "draft" } as ReadingPlanMetadata,
      ]
    );
    press(sectionLabel("Featured reading plan"));
    const select = fieldByLabel<HTMLSelectElement>("Plan");

    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Choose a plan",
      "Forty days of Lent",
    ]);
    choose(select, "rec.lent");
    expect(flattenTodayLayout(draftLayout())).toContainEqual(
      expect.objectContaining({
        section: { id: "p1", type: "readingPlan", planLocator: "rec.lent" },
      })
    );
  });

  it("previews the screen as visitors see it, without the editing marks", () => {
    renderEditor([
      { type: "resume", hidden: true },
      {
        type: "churchGroup",
        collapsible: true,
        sections: [{ id: "a1", type: "announcement", title: "Picnic" }],
      },
    ]);

    press(tab("Preview"));

    expect(canvas().querySelector(".sb-today-editor-label")).toBe(null);
    expect(canvas().querySelector(".sb-today-editor-insert")).toBe(null);
    expect(canvas().querySelector('[data-testid="section-resume"]')).toBe(null);
    expect(canvas().textContent).toContain("From Cedar Hill");
    expect(canvas().textContent).toContain("Picnic");
  });

  it("outlines the layout and picks a section from it", () => {
    renderEditor([
      {
        type: "churchGroup",
        collapsible: true,
        heading: "This week",
        sections: [{ id: "a1", type: "announcement", title: "Picnic" }],
      },
    ]);

    const items = Array.from(
      panel().querySelectorAll(".sb-today-editor-outline li")
    );
    expect(items.map((item) => item.textContent)).toEqual([
      "Church group",
      "Picnic",
      "Keep reading",
      "Verse of the day",
      "Bookmarks",
      "Search",
      "Friends",
    ]);
    expect(items[1]!.className).toContain("nested");
    expect(items[2]!.className).not.toContain("nested");

    press(items[0]!.querySelector("button")!);
    type(fieldByLabel("Heading"), "From the pastor");
    expect(
      draftLayout().find((entry) => entry.type === "churchGroup")
    ).toMatchObject({ heading: "From the pastor" });
  });

  it("stops offering to add sections once the layout is full", () => {
    renderEditor([
      {
        type: "churchGroup",
        collapsible: true,
        sections: Array.from(
          { length: TODAY_LAYOUT_LIMITS.churchSections },
          (_, i) => ({
            id: `a${i}`,
            type: "announcement" as const,
            title: `${i}`,
          })
        ),
      },
    ]);

    expect(insertButtons()).toHaveLength(0);
    press(tab("Add"));
    expect(panel().textContent).toContain(
      `up to ${TODAY_LAYOUT_LIMITS.churchSections} of your sections`
    );
  });
});
