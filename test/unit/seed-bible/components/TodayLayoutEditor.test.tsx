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
    plans: ReadingPlanMetadata[] = [],
    listPublishedReadingPlans?: () => Promise<ReadingPlanMetadata[]>
  ) {
    state = createCustomizationEditorState(
      {
        ...branding(todayLayout),
        ...(listPublishedReadingPlans
          ? { contentRecordName: "seedbible-content-1" }
          : {}),
      },
      { section: "today" }
    );
    // As in the app, Today shows the draft while the editor is open.
    const screen = todayScreenPropsStub({
      today: todayStub({ bookNames: signal(new Map<string, string>()) }),
      customization: computed(
        () => state.customizations.editingCustomization.value
      ),
    });
    Object.assign(state, {
      getTodayScreenProps: () => screen,
      customContent: {
        activeLibrary: signal(null),
        listPublishedReadingPlans,
      },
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
  const addButtons = () =>
    Array.from(canvas().querySelectorAll<HTMLButtonElement>("button")).filter(
      (b) => visibleText(b) === "Add a section for your church"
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

  it("adds sections from one button at the end of the church group", () => {
    renderEditor();

    // One button, inside the group, instead of a + between every section.
    expect(addButtons()).toHaveLength(1);
    expect(
      canvas()
        .querySelector(".sb-today-editor-group")!
        .contains(addButtons()[0]!)
    ).toBe(true);

    press(addButtons()[0]!);
    expect(sheetTitle()).toBe("Add a section");
    expect(sheet()!.textContent).toContain(
      "Added at the end of “From Cedar Hill”"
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
    // The next one goes after it, still at the group's end.
    press(addButtons()[0]!);
    press(galleryItem("Recent content"));
    expect(order()).toBe(
      "resume [ announcement recentContent ] verseOfTheDay bookmarks search friends"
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

  const planLayout: TodayLayout = [
    {
      type: "churchGroup",
      collapsible: true,
      sections: [{ id: "p1", type: "readingPlan", planLocator: "rec.lent" }],
    },
  ];

  it("offers the content library's published plans", async () => {
    renderEditor([...planLayout], [plan("lent", "Forty days of Lent")], () =>
      Promise.resolve([
        {
          ...plan("year", "Bible in a Year"),
          recordName: "seedbible-content-1",
        },
      ])
    );
    edit("Featured reading plan");
    await act(async () => {});
    const select = fieldByLabel<HTMLSelectElement>("Plan");
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Choose a plan",
      "Bible in a Year",
      "Forty days of Lent",
    ]);
    choose(select, "seedbible-content-1.year");
    expect(flattenTodayLayout(draftLayout())).toContainEqual(
      expect.objectContaining({
        section: expect.objectContaining({
          planLocator: "seedbible-content-1.year",
        }),
      })
    );
  });

  it("says so when the library's plans can't be loaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderEditor(
      [
        {
          type: "churchGroup",
          collapsible: true,
          sections: [{ id: "p1", type: "readingPlan" }],
        },
      ],
      [],
      () => Promise.reject(new Error("offline"))
    );
    edit("Featured reading plan");
    await act(async () => {});
    expect(document.body.textContent).toContain(
      "Your content library's reading plans couldn't be loaded."
    );
    expect(document.body.textContent).not.toContain("You haven't published");
  });

  it("sets and clears the day the church began the plan", () => {
    renderEditor([...planLayout], [plan("lent", "Forty days of Lent")]);
    edit("Featured reading plan");
    const startDate = () =>
      flattenTodayLayout(draftLayout()).flatMap((slot) =>
        slot.kind === "church" && slot.section.type === "readingPlan"
          ? [slot.section.startDate]
          : []
      );
    const type = (value: string) =>
      act(() => {
        const input = fieldByLabel<HTMLInputElement>("Start date");
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    type("2026-10-01");
    expect(startDate()).toEqual(["2026-10-01"]);
    type("");
    expect(startDate()).toEqual([undefined]);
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
    // It moves whole, past the sections around it.
    expect(button(bar()!, "Move up")!.disabled).toBe(true);
    press(button(bar()!, "Move down"));
    expect(order()).toBe(
      "resume [ announcement ] verseOfTheDay bookmarks search friends"
    );
    press(button(bar()!, "Move up"));
    expect(order()).toBe(
      "[ announcement ] resume verseOfTheDay bookmarks search friends"
    );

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
    expect(addButtons()).toHaveLength(0);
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

    expect(addButtons()).toHaveLength(0);
    expect(canvas().textContent).toContain(
      `up to ${TODAY_LAYOUT_LIMITS.churchSections} of your sections`
    );
  });

  describe("dragging a section", () => {
    const ROW = 100;
    const HEIGHT = 80;
    const PANE_HEIGHT = 600;
    /** Set by a test that needs the editor in a pane that scrolls. */
    let scrollPane: HTMLElement | null = null;

    afterEach(() => {
      scrollPane = null;
      vi.useRealTimers();
    });

    /**
     * jsdom lays nothing out, so each section (and the church group's
     * heading and add button) is given a place: stacked in page order, 80px
     * tall with 20px between, the canvas at the top of the window.
     */
    beforeEach(() => {
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        if (this === scrollPane) {
          return {
            top: 0,
            bottom: PANE_HEIGHT,
            left: 0,
            right: 400,
            width: 400,
            height: PANE_HEIGHT,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          } as DOMRect;
        }
        const placed = Array.from(
          document.querySelectorAll<HTMLElement>("[data-today-drag-id]")
        );
        if (this.classList.contains("sb-today-editor-group")) {
          // From its heading's top to its add button's bottom.
          const inside = placed.filter((element) => this.contains(element));
          const first = placed.indexOf(inside[0]!);
          const last = placed.indexOf(inside[inside.length - 1]!);
          const top = first * ROW;
          const height = (last - first) * ROW + HEIGHT;
          return {
            top,
            bottom: top + height,
            left: 0,
            right: 400,
            width: 400,
            height,
            x: 0,
            y: top,
            toJSON: () => ({}),
          } as DOMRect;
        }
        const index = placed.indexOf(this);
        const top = index < 0 ? 0 : index * ROW;
        const height = index < 0 ? 0 : HEIGHT;
        return {
          top,
          bottom: top + height,
          left: 0,
          right: 400,
          width: 400,
          height,
          x: 0,
          y: top,
          toJSON: () => ({}),
        } as DOMRect;
      });
    });

    /** The page order of the sections, with the landing spot as "_". */
    const shownOrder = () =>
      Array.from(
        canvas().querySelectorAll<HTMLElement>("[data-today-drag-id]")
      ).map((element) =>
        element.classList.contains("sb-today-editor-drop")
          ? "_"
          : element.getAttribute("data-today-drag-id")
      );

    function pointer(
      type: string,
      target: EventTarget,
      clientY: number,
      pointerType = "mouse"
    ) {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY,
      });
      Object.defineProperties(event, {
        pointerId: { value: 1 },
        pointerType: { value: pointerType },
      });
      act(() => {
        target.dispatchEvent(event);
      });
    }

    /** Grabs a section by its middle and moves the pointer to `clientY`. */
    function grab(name: string, clientY: number) {
      const element = section(name);
      const middle = element.getBoundingClientRect().top + HEIGHT / 2;
      pointer("pointerdown", element, middle);
      pointer("pointermove", window, clientY);
    }

    it("opens a landing spot where the held section is aimed, and drops it there", () => {
      renderEditor();
      expect(shownOrder()).toEqual([
        "resume",
        "churchGroup:start",
        "churchGroup:end",
        "verseOfTheDay",
        "bookmarks",
        "search",
        "friends",
      ]);

      // Search held up at the very top: the others move down to make room.
      grab("Search", 30);
      expect(shownOrder()).toEqual([
        "_",
        "resume",
        "churchGroup:start",
        "churchGroup:end",
        "verseOfTheDay",
        "bookmarks",
        "friends",
      ]);
      // A copy of it follows the pointer.
      expect(
        canvas().querySelector(
          ".sb-today-editor-floating [data-testid='section-search']"
        )
      ).not.toBe(null);
      expect(order()).toBe("resume [ ] verseOfTheDay bookmarks search friends");

      pointer("pointerup", window, 30);

      expect(order()).toBe("search resume [ ] verseOfTheDay bookmarks friends");
      expect(canvas().querySelector(".sb-today-editor-floating")).toBe(null);
      // What was dropped is picked.
      expect(barText()).toBe("Search | Seed Bible · 1 of 5");
    });

    // A wide screen draws the canvas zoomed out, so its own pixels are bigger
    // than the screen's: here the canvas is 800px wide, drawn 400px wide.
    it("keeps the held copy under the pointer when the canvas is drawn smaller", () => {
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
        function (this: HTMLElement) {
          return this.classList.contains("sb-today-editor-canvas") ? 800 : 0;
        }
      );
      renderEditor();

      // Grabbed 40px from its top on screen, then the pointer moves to 300.
      grab("Search", 320);
      pointer("pointermove", window, 300);
      const floating = canvas().querySelector<HTMLElement>(
        ".sb-today-editor-floating"
      )!;
      // 260px down the screen is 520 of the canvas's own pixels.
      expect(floating.style.top).toBe("520px");
      expect(floating.style.width).toBe("800px");
      pointer("pointerup", window, 300);
    });

    it("moves the whole church group, and the sections around it make way", () => {
      renderEditor([
        { type: "resume" },
        {
          type: "churchGroup",
          collapsible: true,
          sections: [{ id: "a1", type: "announcement", title: "Picnic" }],
        },
      ]);
      expect(order()).toBe(
        "resume [ announcement ] verseOfTheDay bookmarks search friends"
      );

      // The group spans 100–380. Grabbed 40px down its heading and held at
      // 200, its middle is at 300: past Verse of the day's and Bookmarks'
      // (140 and 240 once the group is taken out), short of Search's (340).
      const group = section("Church group: From Cedar Hill");
      pointer("pointerdown", group, 140);
      pointer("pointermove", window, 200);
      // Its place is held open, its heading and sections drawn in the copy.
      expect(shownOrder()).toEqual([
        "resume",
        "verseOfTheDay",
        "bookmarks",
        "search",
        "friends",
      ]);
      expect(
        canvas().querySelector(".sb-today-editor-floating")?.textContent
      ).toContain("Picnic");

      pointer("pointerup", window, 200);
      expect(order()).toBe(
        "resume verseOfTheDay bookmarks [ announcement ] search friends"
      );
      expect(barText()).toBe("From Cedar Hill | Church group · 1 sections");
    });

    it("moves only the section when one inside the group is grabbed", () => {
      renderEditor([
        { type: "resume" },
        {
          type: "churchGroup",
          collapsible: true,
          sections: [{ id: "a1", type: "announcement", title: "Picnic" }],
        },
      ]);

      grab("Announcement", 30);
      pointer("pointerup", window, 30);
      expect(order()).toBe(
        "announcement resume [ ] verseOfTheDay bookmarks search friends"
      );
    });

    it("carries a built-in section past the church group, never into it", () => {
      renderEditor();

      // Friends aimed just below the middle of the (empty) group.
      grab("Friends", 200);
      expect(shownOrder().slice(0, 4)).toEqual([
        "resume",
        "churchGroup:start",
        "churchGroup:end",
        "_",
      ]);
      // Just above it.
      pointer("pointermove", window, 170);
      expect(shownOrder().slice(0, 4)).toEqual([
        "resume",
        "_",
        "churchGroup:start",
        "churchGroup:end",
      ]);
      pointer("pointerup", window, 170);
      expect(order()).toBe("resume friends [ ] verseOfTheDay bookmarks search");
    });

    it("moves a church section into and out of the group", () => {
      renderEditor([
        { type: "resume" },
        { id: "a1", type: "announcement", title: "Picnic" },
        { type: "churchGroup", collapsible: true, sections: [] },
      ]);
      expect(order()).toBe(
        "resume announcement [ ] verseOfTheDay bookmarks search friends"
      );

      // Between the group's heading and its add button.
      grab("Announcement", 240);
      pointer("pointerup", window, 240);
      expect(order()).toBe(
        "resume [ announcement ] verseOfTheDay bookmarks search friends"
      );

      // And out again, below the last section.
      grab("Announcement", 900);
      pointer("pointerup", window, 900);
      expect(order()).toBe(
        "resume [ ] verseOfTheDay bookmarks search friends announcement"
      );
    });

    it("treats a press that barely moves as a click, not a drag", () => {
      renderEditor();
      const search = section("Search");

      pointer("pointerdown", search, 540);
      pointer("pointermove", window, 542);
      expect(shownOrder()).not.toContain("_");
      pointer("pointerup", window, 542);
      press(search);

      expect(order()).toBe("resume [ ] verseOfTheDay bookmarks search friends");
      expect(barText()).toBe("Search | Seed Bible · 4 of 5");
    });

    it("doesn't let the click that ends a drag pick what it landed on", () => {
      renderEditor();

      grab("Search", 30);
      pointer("pointerup", window, 30);
      // The browser's click lands on whatever is under the pointer.
      press(section("Keep reading"));

      expect(barText()).toBe("Search | Seed Bible · 1 of 5");
    });

    describe("near the top or bottom of the screen", () => {
      let frames: FrameRequestCallback[] = [];

      /** Puts the editor in a 600px pane holding 2000px, scrolled to `scrollTop`. */
      function scrollingPane(scrollTop: number): HTMLElement {
        const pane = container;
        let top = scrollTop;
        pane.style.overflowY = "auto";
        Object.defineProperties(pane, {
          scrollHeight: { configurable: true, value: 2000 },
          clientHeight: { configurable: true, value: PANE_HEIGHT },
          scrollTop: {
            configurable: true,
            get: () => top,
            set: (value: number) => {
              top = Math.max(0, Math.min(value, 2000 - PANE_HEIGHT));
            },
          },
        });
        scrollPane = pane;
        return pane;
      }

      beforeEach(() => {
        frames = [];
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
          frames.push(cb);
          return frames.length;
        });
        vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      });

      function runFrames(count: number) {
        for (let i = 0; i < count; i++) {
          const pendingFrames = frames;
          frames = [];
          act(() => {
            for (const frame of pendingFrames) {
              frame(0);
            }
          });
        }
      }

      /** Picks a section up with a finger: a press held still for a moment. */
      function holdWithFinger(name: string) {
        const element = section(name);
        const middle = element.getBoundingClientRect().top + HEIGHT / 2;
        pointer("pointerdown", element, middle, "touch");
        act(() => {
          vi.advanceTimersByTime(300);
        });
        expect(shownOrder()).toContain("_");
      }

      it("scrolls down while a finger holds a section at the bottom", () => {
        renderEditor();
        const pane = scrollingPane(0);
        holdWithFinger("Search");

        pointer("pointermove", window, PANE_HEIGHT - 10, "touch");
        runFrames(5);
        const afterFive = pane.scrollTop;
        expect(afterFive).toBeGreaterThan(0);

        // It keeps going while the finger stays put.
        runFrames(5);
        expect(pane.scrollTop).toBeGreaterThan(afterFive);

        // And stops once the finger moves back toward the middle.
        pointer("pointermove", window, PANE_HEIGHT / 2, "touch");
        runFrames(5);
        const stopped = pane.scrollTop;
        runFrames(5);
        expect(pane.scrollTop).toBe(stopped);
      });

      it("scrolls up while a finger holds a section at the top", () => {
        renderEditor();
        const pane = scrollingPane(500);
        holdWithFinger("Search");

        pointer("pointermove", window, 10, "touch");
        runFrames(5);

        expect(pane.scrollTop).toBeLessThan(500);
      });

      it("starts scrolling sooner for a finger than for a mouse", () => {
        renderEditor();
        const pane = scrollingPane(0);
        // 80px from the bottom: inside a finger's edge but not a mouse's.
        const y = PANE_HEIGHT - 80;

        grab("Search", y);
        runFrames(3);
        expect(pane.scrollTop).toBe(0);
        pointer("pointerup", window, y);

        holdWithFinger("Search");
        pointer("pointermove", window, y, "touch");
        runFrames(3);
        expect(pane.scrollTop).toBeGreaterThan(0);
      });
    });

    it("puts a section back with Escape", () => {
      renderEditor();

      grab("Search", 30);
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      });
      expect(shownOrder()).not.toContain("_");
      pointer("pointerup", window, 30);

      expect(order()).toBe("resume [ ] verseOfTheDay bookmarks search friends");
    });
  });
});
