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
  /** A section on the Today screen, by the name screen readers hear. */
  const section = (name: string) =>
    Array.from(
      canvas().querySelectorAll<HTMLElement>(".sb-today-editor-pickable")
    ).find((element) => element.getAttribute("aria-label") === name)!;
  const bar = () =>
    container.querySelector<HTMLElement>(".sb-today-editor-bar");
  const barText = () =>
    [".sb-today-editor-bar-name", ".sb-today-editor-bar-detail"]
      .map((selector) => bar()?.querySelector(selector)?.textContent)
      .join(" | ");
  // Sheets are drawn into <body>, outside the editor.
  const sheet = () =>
    document.body.querySelector<HTMLElement>(".sb-today-editor-sheet");
  const sheetTitle = () =>
    sheet()?.querySelector(".sb-bottom-sheet-title")?.textContent;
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
      sheet()!.querySelectorAll<HTMLButtonElement>(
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
    const label = Array.from(sheet()!.querySelectorAll("label")).find((l) =>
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

  /** Picks a section and opens its settings from the bar. */
  function edit(name: string) {
    press(section(name));
    press(button(bar()!, "Edit"));
  }

  it("picks a section with a click anywhere on it, and says what it is along the bottom", () => {
    renderEditor();

    // No labels drawn over the sections: each one is the button itself.
    expect(
      Array.from(
        canvas().querySelectorAll(".sb-today-editor-pickable[aria-label]")
      ).map((element) => element.getAttribute("aria-label"))
    ).toEqual([
      "Keep reading",
      "Church group: From Cedar Hill",
      "Verse of the day",
      "Bookmarks",
      "Search",
      "Friends",
    ]);
    expect(bar()).toBe(null);

    // A click on what the section shows, not on a header.
    press(canvas().querySelector('[data-testid="section-search"]')!);

    expect(section("Search").getAttribute("aria-pressed")).toBe("true");
    expect(barText()).toBe("Search | Seed Bible · 4 of 5");
    // Nobody has bookmarks in the editor, so a placeholder holds its place.
    expect(canvas().textContent).toContain(
      "Each person's bookmarks show here, once they have some."
    );
  });

  it("puts the bar away with Done", () => {
    renderEditor();
    press(section("Search"));

    press(button(bar()!, "Done"));

    expect(bar()).toBe(null);
    expect(section("Search").getAttribute("aria-pressed")).toBe("false");
  });

  it("adds a section from the sheet a + opens, where that + was", () => {
    renderEditor();

    // The + inside the church group, right under its heading.
    const groupInsert = canvas()
      .querySelector(".sb-today-editor-group")!
      .querySelector<HTMLButtonElement>(".sb-today-editor-insert button")!;
    press(groupInsert);
    expect(sheetTitle()).toBe("Add a section");
    expect(sheet()!.textContent).toContain(
      "Added at the start of “From Cedar Hill”"
    );
    press(galleryItem("Announcement"));

    expect(order()).toBe(
      "resume [ announcement ] verseOfTheDay bookmarks search friends"
    );
    // The new section is picked, and its settings open to fill it in.
    expect(barText()).toBe("Announcement | Yours · 2 of 6");
    expect(sheetTitle()).toBe("Announcement");

    act(() => {
      button(sheet()!, "Close").click();
    });
    // The first +, above everything, puts one outside the group at the top.
    press(insertButtons()[0]!);
    expect(sheet()!.textContent).toContain(
      "Added at the top of the Today screen"
    );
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

    edit("Announcement");
    expect(sheetTitle()).toBe("Announcement");
    type(fieldByLabel("Title"), "Baptism Sunday");
    type(fieldByLabel<HTMLTextAreaElement>("Message"), "Sign up by Friday.");

    expect(canvas().textContent).toContain("Baptism Sunday");
    expect(canvas().textContent).toContain("Sign up by Friday.");
    // The bar names an announcement by its title.
    expect(barText()).toBe("Baptism Sunday | Yours · 2 of 6");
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
    edit("Announcement");
    const link = fieldByLabel("Button link");

    type(link, "not a link");
    expect(sheet()!.textContent).toContain(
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
    expect(sheet()!.textContent).not.toContain("Enter a web address");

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
    const announcements = () =>
      Array.from(
        canvas().querySelectorAll<HTMLElement>(
          '.sb-today-editor-pickable[aria-label="Announcement"]'
        )
      );

    press(announcements()[0]!);
    press(button(bar()!, "Edit"));
    type(fieldByLabel("Button link"), "half typed");
    press(announcements()[1]!);

    expect(fieldByLabel("Title").value).toBe("Retreat");
    expect(fieldByLabel("Button link").value).toBe("");
  });

  it("moves, hides and shows a built-in section from the bar", () => {
    renderEditor();

    press(section("Verse of the day"));
    // Seed Bible's own sections have nothing to set up, so no Edit.
    expect(button(bar()!, "Edit")).toBeUndefined();
    // Built-in sections can't go in the church group, so they jump over it.
    press(button(bar()!, "Move up"));
    expect(order()).toBe("resume verseOfTheDay [ ] bookmarks search friends");
    expect(barText()).toBe("Verse of the day | Seed Bible · 2 of 5");

    press(button(bar()!, "Hide"));
    expect(
      draftLayout().find((entry) => entry.type === "verseOfTheDay")
    ).toMatchObject({ hidden: true });
    expect(canvas().textContent).toContain("Verse of the day (hidden)");
    expect(
      canvas().querySelector('[data-testid="section-verse-of-the-day"]')
    ).toBe(null);

    press(button(bar()!, "Show"));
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

    press(section("Search"));
    expect(button(bar()!, "Remove")).toBeUndefined();

    press(section("Recent content"));
    press(button(bar()!, "Remove"));
    expect(order()).toBe("[ ] resume verseOfTheDay bookmarks search friends");
    expect(bar()).toBe(null);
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
    edit("Featured reading plan");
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

  it("picks the church group by its heading and edits it", () => {
    renderEditor([
      {
        type: "churchGroup",
        collapsible: true,
        sections: [{ id: "a1", type: "announcement", title: "Picnic" }],
      },
    ]);

    press(section("Church group: From Cedar Hill"));
    expect(barText()).toBe("From Cedar Hill | Church group · 1 sections");
    // A section inside the group picks only itself.
    press(section("Announcement"));
    expect(barText()).toBe("Picnic | Yours · 1 of 6");

    press(section("Church group: From Cedar Hill"));
    press(button(bar()!, "Edit"));
    type(fieldByLabel("Heading"), "From the pastor");
    expect(
      draftLayout().find((entry) => entry.type === "churchGroup")
    ).toMatchObject({ heading: "From the pastor" });
    expect(canvas().textContent).toContain("From the pastor");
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
    press(section("Announcement"));

    press(tab("Preview"));

    expect(canvas().querySelector(".sb-today-editor-pickable")).toBe(null);
    expect(canvas().querySelector(".sb-today-editor-insert")).toBe(null);
    expect(bar()).toBe(null);
    expect(canvas().querySelector('[data-testid="section-resume"]')).toBe(null);
    expect(canvas().textContent).toContain("From Cedar Hill");
    expect(canvas().textContent).toContain("Picnic");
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
  });
});
