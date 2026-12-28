import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { QuietMode } from "@packages/seed-bible/seed-bible/components/QuietMode/QuietMode";
import { wakeQuiet } from "@packages/seed-bible/seed-bible/components/QuietMode/quietModeState";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

function createState(options: { isMobile?: boolean; todayOpen?: boolean }) {
  const isSidebarCollapsed = signal(true);
  const session = {
    incomingComeBackRequest: signal<unknown>(null),
    audioOffer: signal<unknown>(null),
  };
  return {
    session,
    settings: {
      settings: signal({ quietMode: true, quietModeHidesTranslation: true }),
    },
    today: { isOpen: signal(options.todayOpen ?? false) },
    tutorial: { running: signal(false), promptVisible: signal(false) },
    selector: { isOpen: signal(false) },
    modals: { modals: signal<unknown[]>([]) },
    app: {
      isMobile: signal(options.isMobile ?? false),
      effectivePanes: signal<unknown[]>([]),
    },
    panes: { panes: signal<unknown[]>([]) },
    playlists: { view: signal(null), editingPlaylist: signal(null) },
    tabs: {
      tabs: signal([{ id: "tab-1", sharedSession: session }]),
      selectedTabId: signal("tab-1"),
    },
    sidebar: {
      isSidebarCollapsed,
      isSettingsOpen: signal(false),
      isMobileOpen: signal(false),
      isChatPanelOpen: signal(false),
      minimizeIdleSidebar: () => {
        isSidebarCollapsed.value = true;
      },
    },
  };
}

type TestState = ReturnType<typeof createState>;

describe("QuietMode", () => {
  let root: HTMLDivElement;
  let page: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    wakeQuiet();
    root = document.createElement("div");
    page = document.createElement("div");
    page.innerHTML = `
      <nav class="sb-tabs-sidebar"><ul class="tab-list"></ul></nav>
      <main class="scroller">
        <div class="sb-chapter-content"><span class="sb-verse">Verse</span></div>
        <button class="elsewhere">Elsewhere</button>
      </main>
      <div class="sb-reader-toolbar"><button>Books</button></div>`;
    document.body.append(page, root);
  });

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    page.remove();
    document.documentElement.removeAttribute("data-sb-started");
    vi.useRealTimers();
  });

  const setup = (options: { isMobile?: boolean; todayOpen?: boolean } = {}) => {
    const state = createState(options);
    act(() =>
      render(<QuietMode state={state as unknown as SeedBibleState} />, root)
    );
    return state;
  };
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const stage = () => document.documentElement.getAttribute("data-sb-quiet");
  const hasStarted = () =>
    document.documentElement.hasAttribute("data-sb-started");
  const find = <T extends Element = HTMLElement>(selector: string) =>
    page.querySelector<T>(selector)!;
  const press = (target: Element, pointerType: string) =>
    act(() => {
      const down = new MouseEvent("pointerdown", { bubbles: true });
      Object.defineProperty(down, "pointerType", { value: pointerType });
      target.dispatchEvent(down);
      target.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });

  /** A phone page 1,000 px long on a 400 px screen. */
  const scrollTo = (top: number, selector = ".scroller") =>
    act(() => {
      const scroller = find(selector);
      Object.defineProperty(scroller, "scrollHeight", {
        value: 1000,
        configurable: true,
      });
      Object.defineProperty(scroller, "clientHeight", {
        value: 400,
        configurable: true,
      });
      scroller.scrollTop = top;
      scroller.dispatchEvent(new Event("scroll"));
    });

  it("dims, then hides, the interface while nobody uses it", () => {
    setup();
    expect(stage()).toBe("awake");
    wait(5_500);
    expect(stage()).toBe("dim");
    wait(5_000);
    expect(stage()).toBe("hidden");
  });

  it("stays awake with the setting off, and wakes when it's turned off", () => {
    const state = setup();
    wait(11_000);
    act(() => {
      state.settings.settings.value = {
        ...state.settings.settings.value,
        quietMode: false,
      };
    });
    expect(stage()).toBe("awake");
    wait(20_000);
    expect(stage()).toBe("awake");
  });

  it("minimizes an unused open sidebar before the count starts", () => {
    const state = setup();
    act(() => {
      state.sidebar.isSidebarCollapsed.value = false;
    });
    wait(14_000);
    expect(state.sidebar.isSidebarCollapsed.value).toBe(false);
    wait(1_500);
    expect(state.sidebar.isSidebarCollapsed.value).toBe(true);
    expect(stage()).toBe("awake");
    wait(10_500);
    expect(stage()).toBe("hidden");
  });

  it.each<[string, (state: TestState) => void]>([
    ["the tour is offered", (s) => (s.tutorial.promptVisible.value = true)],
    ["the tour runs", (s) => (s.tutorial.running.value = true)],
    ["Settings is open", (s) => (s.sidebar.isSettingsOpen.value = true)],
    ["a dialog is open", (s) => (s.modals.modals.value = [{}])],
    [
      "a host asks this reader to come back",
      (s) => (s.session.incomingComeBackRequest.value = {}),
    ],
    ["a host offers audio", (s) => (s.session.audioOffer.value = {})],
    [
      "a verse is selected",
      () => find(".sb-verse").classList.add("sb-verse-selected"),
    ],
    [
      "a note is open on the chapter bar",
      () =>
        find(".sb-reader-toolbar").insertAdjacentHTML(
          "beforeend",
          '<div class="sb-scripture-note-sheet-bar"></div><div>Note</div>'
        ),
    ],
  ])("keeps the interface on screen while %s", (_, begin) => {
    const state = setup();
    wait(11_000);
    act(() => begin(state));
    wait(20_000);
    expect(stage()).toBe("awake");
  });

  it("keeps a phone's bars while the chat covers the reader", () => {
    const state = setup({ isMobile: true });
    act(() => {
      state.sidebar.isChatPanelOpen.value = true;
    });
    wait(20_000);
    expect(stage()).toBe("awake");
  });

  it("keeps the bottom bar for someone new on the welcome page", () => {
    find(".scroller").innerHTML = '<div class="sb-today-welcome-screen"></div>';
    setup({ todayOpen: true });
    wait(20_000);
    expect(stage()).toBe("awake");
  });

  it("wakes on keyboard focus reaching the interface", () => {
    setup();
    wait(11_000);
    act(() => find(".sb-reader-toolbar button").focus());
    expect(stage()).toBe("awake");
  });

  describe("taps", () => {
    it("only wakes the interface when the first tap lands on the Bible text", () => {
      setup({ isMobile: true });
      const onVerse = vi.fn();
      find(".sb-verse").addEventListener("click", onVerse);
      wait(6_000);
      expect(stage()).toBe("hidden");

      press(find(".sb-verse"), "touch");
      expect(stage()).toBe("awake");
      expect(onVerse).not.toHaveBeenCalled();

      press(find(".sb-verse"), "touch");
      expect(onVerse).toHaveBeenCalledTimes(1);
    });

    it("lets a tap on a button outside the text through as it wakes", () => {
      setup({ isMobile: true });
      const onButton = vi.fn();
      find(".elsewhere").addEventListener("click", onButton);
      wait(6_000);

      press(find(".elsewhere"), "touch");
      expect(stage()).toBe("awake");
      expect(onButton).toHaveBeenCalledTimes(1);
    });

    it("leaves a mouse click on the text alone", () => {
      setup();
      const onVerse = vi.fn();
      find(".sb-verse").addEventListener("click", onVerse);
      wait(11_000);

      press(find(".sb-verse"), "mouse");
      expect(stage()).toBe("hidden");
      expect(onVerse).toHaveBeenCalledTimes(1);
    });
  });

  describe("scrolling", () => {
    it("stays hidden on the way down a phone's chapter, and wakes on the way up", () => {
      setup({ isMobile: true });
      scrollTo(100);
      wait(6_000);
      scrollTo(300);
      expect(stage()).toBe("hidden");
      scrollTo(250);
      expect(stage()).toBe("awake");
    });

    it("wakes at the end of a phone's chapter, for the way to the next one", () => {
      setup({ isMobile: true });
      scrollTo(100);
      wait(6_000);
      scrollTo(600);
      expect(stage()).toBe("awake");
    });

    it("counts scrolling the sidebar by touch as using it", () => {
      const state = setup();
      act(() => {
        state.sidebar.isSidebarCollapsed.value = false;
      });
      wait(10_000);
      scrollTo(50, ".tab-list");
      wait(10_000);
      expect(state.sidebar.isSidebarCollapsed.value).toBe(false);
    });
  });

  describe("a first visit's sidebar", () => {
    it("stays away until the reader leaves the welcome page", () => {
      const state = setup({ todayOpen: true });
      expect(hasStarted()).toBe(false);
      act(() => {
        state.today.isOpen.value = false;
      });
      expect(hasStarted()).toBe(true);
    });

    it("arrives when the bottom bar is used", () => {
      setup({ todayOpen: true });
      press(find(".sb-reader-toolbar button"), "mouse");
      expect(hasStarted()).toBe(true);
    });

    it("is there when a link opens Settings, which it holds", () => {
      const state = createState({ todayOpen: true });
      state.sidebar.isSettingsOpen.value = true;
      act(() =>
        render(<QuietMode state={state as unknown as SeedBibleState} />, root)
      );
      expect(hasStarted()).toBe(true);
    });
  });
});
