import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  ChatList,
  FloatingChatPanel,
  FloatingReaderPanels,
} from "@packages/seed-bible/seed-bible/components/FloatingReaderPanels/FloatingReaderPanels";
import type {
  AIChatParticipant,
  ChatProvider,
  ChatSession,
  IdentifiedLocalChatContext,
  TextChatMessage,
  TranslationSuggestion,
  UserChatParticipant,
} from "@packages/seed-bible/seed-bible/managers/ChatsManager";
import type { AIProviderFunctionTool } from "@packages/seed-bible/seed-bible/managers/AIManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import {
  restoreViewport,
  SIDEWAYS_PHONE,
  SIDEWAYS_TABLET,
  stubViewport,
  type StubbedDevice,
} from "../testUtils/stubViewport";
import type { Mock } from "vitest";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

vi.mock(
  "@packages/seed-bible/seed-bible/components/ChatView/ChatView",
  async () => {
    const actual = await vi.importActual(
      "@packages/seed-bible/seed-bible/components/ChatView/ChatView"
    );
    return {
      ...actual,
      ChatView: ({ chat }: { chat: { id: string } }) => (
        <div className="sb-chat-view-stub" data-chat-id={chat.id} />
      ),
    };
  }
);

vi.mock(
  "@packages/seed-bible/seed-bible/components/ContextMenu/ContextMenu",
  () => ({
    closeContextMenus: vi.fn(),
    ContextMenuItem: ({
      children,
      onClick,
      className,
    }: {
      children: ComponentChildren;
      onClick?: () => void;
      className?: string;
    }) => (
      <button className={className} onClick={onClick} role="menuitem">
        {children}
      </button>
    ),
    ContextMenuWithButton: ({
      children,
      buttonClassName,
      anchorClassName,
      onClick,
      icon,
      label,
      trigger,
    }: {
      children: ComponentChildren;
      buttonClassName?: string;
      anchorClassName?: string;
      onClick?: () => void;
      icon?: string;
      label?: string;
      // A menu that draws its own button gets the props it would spread.
      trigger?: (menu: Record<string, unknown>) => ComponentChildren;
    }) => (
      <div className={anchorClassName}>
        {trigger ? (
          trigger({
            className: buttonClassName,
            "aria-haspopup": "menu",
            "aria-expanded": false,
            onClick: () => onClick?.(),
            onKeyDown: () => {},
          })
        ) : (
          <button
            className={buttonClassName}
            aria-label={label}
            title={label}
            onClick={onClick}
          >
            {icon}
          </button>
        )}
        <div>{children}</div>
      </div>
    ),
  })
);

describe("FloatingReaderPanels", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.useRealTimers();
  });

  it("creates a local chat from a provider and selects it", async () => {
    const state = await createTestSeedBibleState();
    state.chats.createLocalSession();
    state.chats.registerProvider({
      id: "provider-1",
      name: "Helper AI",
      supportsSharedChats: true,
      generateResponse: vi.fn(),
    });
    state.chats.isOpen.value = true;

    act(() => {
      render(<FloatingReaderPanels state={state} />, container);
    });

    const createButton = container.querySelector(
      ".sb-floating-chat-list-create-button"
    ) as HTMLButtonElement | null;
    expect(createButton).not.toBeNull();

    const providerOption = container.querySelector(
      ".sb-floating-chat-list-create-item"
    ) as HTMLButtonElement | null;
    expect(providerOption).not.toBeNull();
    expect(providerOption?.textContent).toBe("Helper AI");

    await act(async () => {
      providerOption?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(state.chats.chats.value).toHaveLength(2);
    expect(state.chats.chats.value[1]?.participants.value).toContainEqual(
      expect.objectContaining({
        id: "provider-1",
      })
    );
    expect(state.chats.selectedChat.value).not.toBeNull();
    expect(state.chats.selectedChat.value?.participants.value).toContainEqual(
      expect.objectContaining({
        id: "provider-1",
      })
    );
  });

  it("shows the create button when providers are available", async () => {
    const state = await createTestSeedBibleState();
    state.chats.createLocalSession();
    state.chats.registerProvider({
      id: "provider-1",
      name: "Helper AI",
      supportsSharedChats: true,
      generateResponse: vi.fn(),
    });
    state.chats.isOpen.value = true;

    await act(async () => {
      render(<FloatingReaderPanels state={state} />, container);
      await Promise.resolve();
    });

    expect(
      container.querySelector(".sb-floating-chat-list-create-anchor")
    ).not.toBeNull();
    expect(
      container.querySelector(".sb-floating-chat-list-create-button")
    ).not.toBeNull();
  });

  it("hides the create button when no providers are available", async () => {
    const state = await createTestSeedBibleState();
    state.chats.createLocalSession();
    state.chats.isOpen.value = true;

    await act(async () => {
      render(<FloatingReaderPanels state={state} />, container);
      await Promise.resolve();
    });

    expect(
      container.querySelector(".sb-floating-chat-list-create-button")
    ).toBeNull();
  });
});

function createMockParticipant(
  overrides: Partial<UserChatParticipant> = {}
): UserChatParticipant {
  return {
    id: "participant-1",
    name: "Test User",
    isSelf: false,
    isAI: false,
    isRemote: false,
    isActive: true,
    joinTimeMs: 0,
    userId: null,
    connectionId: null,
    profile: null,
    visual: { defaultIcon: "person", color: "#aaa", colorName: "gray" },
    ...overrides,
  };
}

function createMockMessage(
  overrides: Partial<TextChatMessage> = {}
): TextChatMessage {
  return {
    id: "msg-1",
    authors: ["participant-1"],
    timeMs: 1_000_000,
    targets: [],
    type: "text",
    text: "Hello world",
    ...overrides,
  };
}

function createMockChatSession(
  overrides: Partial<ChatSession> = {}
): ChatSession {
  return {
    id: "chat-1",
    messages: signal([]),
    parsedMessages: signal([]),
    unreadMessages: signal([]),
    lastMessageRead: signal(null),
    wasMentioned: signal(false),
    markAsRead: vi.fn(),
    sendMessage: vi.fn().mockResolvedValue(undefined),
    appendMessage: vi.fn(),
    translationSuggestion: signal<TranslationSuggestion | null>(null),
    setTypingStatus: vi.fn(),
    participants: signal([]),
    totalParticipants: signal([]),
    inactiveParticipants: signal([]),
    availableParticipants: signal([]),
    typingParticipants: signal([]),
    addParticipant: vi.fn(),
    removeParticipant: vi.fn(),
    getMessageAuthors: vi.fn().mockReturnValue([]),
    context: signal({}),
    unsentDraft: signal(""),
    ...overrides,
  };
}

function createMockChatListState(
  overrides: {
    providers?: SeedBibleState["chats"]["providers"]["value"];
    selectChat?: Mock;
  } = {}
): SeedBibleState {
  return {
    chats: {
      providers: signal(overrides.providers ?? []),
      selectChat: overrides.selectChat ?? vi.fn(),
      composerDraft: signal(""),
    },
  } as unknown as SeedBibleState;
}

// The search panel is a sheet above the bottom bar in the mobile layout and in
// narrow desktop windows, and a floating panel otherwise. The sheet's own
// rules are also what let taps reach its search box and results, since the
// sheet itself passes taps through to the reader.
describe("FloatingReaderPanels search panel", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    restoreViewport();
    vi.unstubAllGlobals();
  });

  async function openSearchOn(device: StubbedDevice): Promise<HTMLElement> {
    stubViewport(device);
    const state = await createTestSeedBibleState();
    state.app.applyViewport();
    state.sidebar.openSearchPanel();
    act(() => {
      render(<FloatingReaderPanels state={state} />, container);
    });
    const panel = container.querySelector<HTMLElement>(
      ".sb-floating-search-panel"
    );
    if (!panel) throw new Error("the search panel didn't open");
    return panel;
  }

  it("is a sheet on a phone held sideways, wider than any narrow window", async () => {
    const panel = await openSearchOn(SIDEWAYS_PHONE);

    expect(panel.classList).toContain("sb-floating-search-panel-sheet");
  });

  it("is a sheet in a narrow desktop window", async () => {
    const panel = await openSearchOn({
      width: 700,
      height: 800,
      screen: { width: 1920, height: 1080 },
    });

    expect(panel.classList).toContain("sb-floating-search-panel-sheet");
  });

  it("floats in a wide desktop window and on a sideways tablet", async () => {
    expect(
      (
        await openSearchOn({
          width: 1280,
          height: 800,
          screen: { width: 1920, height: 1080 },
        })
      ).classList
    ).not.toContain("sb-floating-search-panel-sheet");

    restoreViewport();
    expect((await openSearchOn(SIDEWAYS_TABLET)).classList).not.toContain(
      "sb-floating-search-panel-sheet"
    );
  });
});

// On desktop the chat panel can be switched to a larger size, remembered on
// the device; the mobile layout already fills the screen and never changes.
describe("FloatingChatPanel size", () => {
  const DESKTOP: StubbedDevice = {
    width: 1600,
    height: 900,
    screen: { width: 1920, height: 1080 },
  };
  let container: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    restoreViewport();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  async function openChatOn(device: StubbedDevice): Promise<SeedBibleState> {
    stubViewport(device);
    const state = await createTestSeedBibleState();
    state.app.applyViewport();
    state.sidebar.openChatPanel();
    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });
    return state;
  }

  function getPanel(): HTMLElement {
    const panel = container.querySelector<HTMLElement>(
      ".sb-floating-chat-panel"
    );
    if (!panel) throw new Error("the chat panel isn't open");
    return panel;
  }

  function getSizeButton(): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>(
      ".sb-floating-chat-header-size"
    );
  }

  function clickSizeButton() {
    act(() => {
      getSizeButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
  }

  it("expands with the expand button and restores with the collapse button", async () => {
    await openChatOn(DESKTOP);

    expect(getPanel().classList).not.toContain(
      "sb-floating-chat-panel-expanded"
    );
    expect(getSizeButton()?.getAttribute("aria-label")).toBe("Expand chat");

    clickSizeButton();

    expect(getPanel().classList).toContain("sb-floating-chat-panel-expanded");
    expect(getSizeButton()?.getAttribute("aria-label")).toBe("Collapse chat");

    clickSizeButton();

    expect(getPanel().classList).not.toContain(
      "sb-floating-chat-panel-expanded"
    );
    expect(getSizeButton()?.getAttribute("aria-label")).toBe("Expand chat");
  });

  it("reopens at the larger size after being closed while expanded", async () => {
    const state = await openChatOn(DESKTOP);
    clickSizeButton();

    act(() => {
      state.sidebar.closeChatPanel();
    });
    expect(container.querySelector(".sb-floating-chat-panel")).toBeNull();

    act(() => {
      state.sidebar.openChatPanel();
    });
    expect(getPanel().classList).toContain("sb-floating-chat-panel-expanded");
  });

  it("opens at the larger size on a later visit to the same device", async () => {
    await openChatOn(DESKTOP);
    clickSizeButton();
    render(null, container);
    restoreViewport();

    await openChatOn(DESKTOP);

    expect(getPanel().classList).toContain("sb-floating-chat-panel-expanded");
  });

  it("has no size button and keeps its size in the mobile layout, even with a saved larger size", async () => {
    window.localStorage.setItem("sb-chat-panel-expanded", "true");

    await openChatOn(SIDEWAYS_PHONE);

    expect(getSizeButton()).toBeNull();
    expect(getPanel().classList).not.toContain(
      "sb-floating-chat-panel-expanded"
    );
  });

  it("still expands for this visit when the device can't save the choice", async () => {
    await openChatOn(DESKTOP);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is full", "QuotaExceededError");
    });
    const uncaught: unknown[] = [];
    const recordUncaught = (event: ErrorEvent) => {
      uncaught.push(event.error);
      event.preventDefault();
    };
    window.addEventListener("error", recordUncaught);

    try {
      clickSizeButton();
    } finally {
      window.removeEventListener("error", recordUncaught);
    }

    expect(uncaught).toEqual([]);
    expect(getPanel().classList).toContain("sb-floating-chat-panel-expanded");
  });
});

describe("FloatingReaderPanels search results", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // jsdom has no layout, so no scrollIntoView for the highlighted result.
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  /** Ticks real timers inside act() until `check` passes (or gives up). */
  async function waitFor(check: () => boolean, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (!check()) {
      if (Date.now() > deadline) throw new Error("condition never became true");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  /**
   * Opens search with only the given providers registered, so the test
   * doesn't depend on the built-in ones reaching the verse index.
   */
  async function openSearch(
    providers: Parameters<
      SeedBibleState["discover"]["registerDiscoverProvider"]
    >[0][]
  ) {
    const state = await createTestSeedBibleState();
    for (const provider of state.discover.providers.peek()) {
      state.discover.registerDiscoverProvider(provider)();
    }
    for (const provider of providers) {
      state.discover.registerDiscoverProvider(provider);
    }
    state.sidebar.openSearchPanel();
    act(() => {
      render(<FloatingReaderPanels state={state} />, container);
    });
    return state;
  }

  function type(text: string) {
    const input = container.querySelector<HTMLInputElement>(
      ".sb-floating-search-panel input"
    )!;
    input.value = text;
    act(() => {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return input;
  }

  const titles = () =>
    Array.from(
      container.querySelectorAll(".sb-floating-search-result-ref")
    ).map((el) => el.textContent);

  it("lists every provider's results under headings, books and verses first", async () => {
    await openSearch([
      {
        id: "books",
        title: "Books",
        description: "",
        discover: () => [],
        search: ({ translationId }) => [
          {
            type: "book",
            translationId,
            book: "JHN",
            name: "John",
            chapter: 3,
          },
        ],
      },
      {
        id: "verses",
        title: "Verses",
        description: "",
        discover: () => [],
        search: ({ translationId }) => [
          {
            type: "verse",
            translationId,
            reference: { book: "JHN", chapter: 3, verse: 16 },
            label: "John 3:16",
            text: "For God so loved the world",
          },
        ],
      },
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "A sermon on John 3",
            reference: { book: "JHN", chapter: 3 },
          },
        ],
      },
    ]);

    type("john 3");
    await waitFor(() => titles().length === 3);

    expect(
      Array.from(
        container.querySelectorAll(".sb-floating-search-section-title")
      ).map((el) => el.textContent)
    ).toEqual(["Books", "Verses", "Sermons"]);
    expect(titles()).toEqual(["John 3", "John 3:16", "Born again"]);
  });

  const mixedProviders = () => [
    {
      id: "verses",
      title: "Verses",
      description: "",
      discover: () => [],
      search: ({ translationId }: { translationId: string }) => [
        {
          type: "verse" as const,
          translationId,
          reference: { book: "JHN", chapter: 3, verse: 16 },
          label: "John 3:16",
          text: "For God so loved the world",
        },
      ],
    },
    {
      id: "videos",
      title: "Videos",
      description: "",
      discover: () => [],
      search: () =>
        ["One", "Two", "Three"].map((title) => ({
          type: "content" as const,
          title,
          description: "",
          reference: { book: "JHN", chapter: 3 },
        })),
    },
  ];

  /** Section heading -> whether its results are laid out as a grid. */
  const sectionLayouts = () =>
    Object.fromEntries(
      Array.from(container.querySelectorAll(".sb-floating-search-section")).map(
        (section) => [
          section.querySelector(".sb-floating-search-section-title")!
            .textContent,
          section.querySelector(".sb-floating-search-results-grid") !== null,
        ]
      )
    );

  it("sets non-scripture results side by side on desktop, leaving verses as a list", async () => {
    stubViewport({
      width: 1280,
      height: 800,
      screen: { width: 1920, height: 1080 },
    });
    const state = await openSearch(mixedProviders());
    act(() => state.app.applyViewport());

    type("john");
    await waitFor(() => titles().length === 4);

    expect(sectionLayouts()).toEqual({ Verses: false, Videos: true });
    restoreViewport();
  });

  it("keeps every result in one column in the sheet on a phone", async () => {
    stubViewport(SIDEWAYS_PHONE);
    const state = await openSearch(mixedProviders());
    act(() => state.app.applyViewport());

    type("john");
    await waitFor(() => titles().length === 4);

    expect(sectionLayouts()).toEqual({ Verses: false, Videos: false });
    restoreViewport();
  });

  it("runs a result's own action when it's chosen with the keyboard, and closes search", async () => {
    const onClick = vi.fn();
    const state = await openSearch([
      {
        id: "verses",
        title: "Verses",
        description: "",
        discover: () => [],
        search: ({ translationId }) => [
          {
            type: "verse",
            translationId,
            reference: { book: "JHN", chapter: 3, verse: 16 },
            label: "John 3:16",
            text: "For God so loved the world",
          },
        ],
      },
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "",
            reference: { book: "JHN", chapter: 3 },
            onClick,
          },
        ],
      },
    ]);

    const input = type("john");
    await waitFor(() => titles().length === 2);
    // Down twice crosses from the verses section into the sermons one.
    for (const key of ["ArrowDown", "ArrowDown", "Enter"]) {
      act(() => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true })
        );
      });
    }

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
  });

  const press = (input: HTMLInputElement, key: string) =>
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });

  it("lets a button inside a result's card do its own job without opening the result", async () => {
    const onClick = vi.fn();
    const onSave = vi.fn();
    const state = await openSearch([
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "",
            reference: { book: "JHN", chapter: 3 },
            layout: "custom",
            content: (
              <div>
                <span className="card-title">Born again</span>
                <button type="button" onClick={onSave}>
                  <span className="save-label">Save</span>
                </button>
              </div>
            ),
            onClick,
          },
        ],
      },
    ]);

    type("john");
    await waitFor(() => container.querySelector(".save-label") !== null);
    act(() => {
      container.querySelector<HTMLElement>(".save-label")!.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    expect(state.sidebar.isSearchPanelOpen.value).toBe(true);

    // Anywhere else on the card still opens it.
    act(() => {
      container.querySelector<HTMLElement>(".card-title")!.click();
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the highlight on the chosen result when another provider's answer lands above it", async () => {
    const onClick = vi.fn();
    let answerVerses!: () => void;
    await openSearch([
      {
        id: "verses",
        title: "Verses",
        description: "",
        discover: () => [],
        search: ({ translationId }) =>
          new Promise((resolve) => {
            answerVerses = () =>
              resolve([
                {
                  type: "verse",
                  translationId,
                  reference: { book: "JHN", chapter: 3, verse: 16 },
                  label: "John 3:16",
                  text: "For God so loved the world",
                },
              ]);
          }),
      },
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "",
            reference: { book: "JHN", chapter: 3 },
            onClick,
          },
        ],
      },
    ]);

    const input = type("john");
    await waitFor(() => titles().length === 1);
    press(input, "ArrowDown");

    answerVerses();
    await waitFor(() => titles().length === 2);
    expect(titles()).toEqual(["John 3:16", "Born again"]);
    expect(
      container.querySelector(".sb-floating-search-result-highlighted")
        ?.textContent
    ).toContain("Born again");

    press(input, "Enter");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("drops a highlight made on the previous search's results once the new results replace them", async () => {
    const opened: string[] = [];
    let answerSecond!: () => void;
    await openSearch([
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: ({ query }) => {
          const result = (title: string) => ({
            type: "content" as const,
            title,
            description: "",
            reference: { book: "JHN", chapter: 3 },
            onClick: () => opened.push(title),
          });
          if (query === "john") return [result("Old")];
          return new Promise((resolve) => {
            answerSecond = () => resolve([result("New")]);
          });
        },
      },
    ]);

    const input = type("john");
    await waitFor(() => titles().length === 1);
    type("born");
    // The previous search's result is still on screen; highlight it.
    press(input, "ArrowDown");
    expect(titles()).toEqual(["Old"]);
    await waitFor(() => answerSecond !== undefined);

    answerSecond();
    await waitFor(() => titles()[0] === "New");
    press(input, "Enter");

    expect(opened).toEqual([]);
  });
});

describe("ChatList", () => {
  let container: HTMLDivElement;
  let originalDateTime: unknown;

  beforeEach(() => {
    vi.useFakeTimers();
    originalDateTime = (globalThis as Record<string, unknown>).DateTime;
    (globalThis as Record<string, unknown>).DateTime = {
      fromMillis: () => ({
        setLocale: () => ({ toRelative: () => "just now" }),
      }),
    };
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    (globalThis as Record<string, unknown>).DateTime = originalDateTime;
    vi.useRealTimers();
  });

  it("shows NoProvidersAvailable when there are no chats and no providers", () => {
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[]} state={state} />, container);
    });

    const empty = container.querySelector(".sb-floating-chat-empty");
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain("No chat providers are available");
  });

  it("shows NoChatsAvailable when there are no chats but providers exist", () => {
    const state = createMockChatListState({
      providers: [
        {
          id: "provider-1",
          name: "Helper AI",
          supportsSharedChats: false,
          generateResponse: vi.fn(),
        },
      ],
    });

    act(() => {
      render(<ChatList chats={[]} state={state} />, container);
    });

    const empty = container.querySelector(".sb-floating-chat-empty");
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain("You have no chats");
  });

  it("renders one list item per chat", () => {
    const state = createMockChatListState();
    const chats = [
      createMockChatSession({ id: "chat-1" }),
      createMockChatSession({ id: "chat-2" }),
    ];

    act(() => {
      render(<ChatList chats={chats} state={state} />, container);
    });

    expect(
      container.querySelectorAll(".sb-floating-chat-list-item")
    ).toHaveLength(2);
  });

  it("shows a generic account icon for your own avatar when you are the only person in the chat", () => {
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
    });
    const chat = createMockChatSession({
      participants: signal([self]),
      totalParticipants: signal([self]),
    });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const cluster = container.querySelector(".sb-chat-list-avatar-cluster");
    expect(cluster?.querySelector(".sb-tab-user-icon-generic")).not.toBeNull();
    expect(cluster?.textContent).toContain("account_circle");
    expect(cluster?.querySelector(".sb-tab-user-icon-animal")).toBeNull();
  });

  it("shows the animal fallback for your own avatar when the other person is inactive", () => {
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
    });
    const other = createMockParticipant({
      id: "other",
      name: "Alice",
      isSelf: false,
      isRemote: true,
      isActive: false,
    });
    const chat = createMockChatSession({
      participants: signal([self]),
      totalParticipants: signal([self, other]),
    });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const cluster = container.querySelector(".sb-chat-list-avatar-cluster");
    expect(cluster?.querySelector(".sb-tab-user-icon-animal")).not.toBeNull();
    expect(cluster?.querySelector(".sb-tab-user-icon-generic")).toBeNull();
  });

  it("shows the chat title derived from the participant's name", () => {
    const participant = createMockParticipant({ name: "Alice" });
    const chat = createMockChatSession({
      participants: signal([participant]),
    });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const title = container.querySelector(".sb-floating-chat-list-item-title");
    expect(title?.textContent).toBe("Alice");
  });

  it("shows the message preview with author and text", () => {
    const participant = createMockParticipant({ name: "Alice" });
    const message = createMockMessage({ text: "Hello world" });
    const chat = createMockChatSession({
      messages: signal([message]),
      participants: signal([participant]),
      getMessageAuthors: vi.fn().mockReturnValue([participant]),
    });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const preview = container.querySelector(
      ".sb-floating-chat-list-item-preview"
    );
    expect(preview?.textContent).toBe("Alice: Hello world");
  });

  it("shows 'No messages yet' preview for a chat with no messages", () => {
    const chat = createMockChatSession({ messages: signal([]) });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const preview = container.querySelector(
      ".sb-floating-chat-list-item-preview"
    );
    expect(preview?.textContent).toBe("No messages yet");
  });

  it("shows a timestamp when the chat has messages", () => {
    const message = createMockMessage();
    const chat = createMockChatSession({ messages: signal([message]) });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-list-item-time")
    ).not.toBeNull();
  });

  it("hides the timestamp when the chat has no messages", () => {
    const chat = createMockChatSession({ messages: signal([]) });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-list-item-time")
    ).toBeNull();
  });

  it("hides the unread badge when unread count is 0", () => {
    const chat = createMockChatSession({ unreadMessages: signal([]) });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-list-item-unread")
    ).toBeNull();
  });

  it("shows the unread count when there are unread messages", () => {
    const message = createMockMessage();
    const chat = createMockChatSession({
      unreadMessages: signal([message]),
    });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const badge = container.querySelector(".sb-floating-chat-list-item-unread");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("1");
  });

  it("shows '99+' when unread count exceeds 99", () => {
    const messages = Array.from({ length: 100 }, (_, i) =>
      createMockMessage({ id: `msg-${i}` })
    );
    const chat = createMockChatSession({ unreadMessages: signal(messages) });
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const badge = container.querySelector(".sb-floating-chat-list-item-unread");
    expect(badge?.textContent).toBe("99+");
  });

  it("calls selectChat with the chat id when a chat item is clicked", () => {
    const selectChat = vi.fn();
    const chat = createMockChatSession({ id: "chat-abc" });
    const state = createMockChatListState({ selectChat });

    act(() => {
      render(<ChatList chats={[chat]} state={state} />, container);
    });

    const item = container.querySelector(
      ".sb-floating-chat-list-item"
    ) as HTMLButtonElement | null;
    act(() => {
      item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(selectChat).toHaveBeenCalledWith("chat-abc");
  });

  it("updates the list when a new chat is added via signal", () => {
    const chatsSignal = signal([createMockChatSession({ id: "chat-1" })]);
    const state = createMockChatListState();

    act(() => {
      render(<ChatList chats={chatsSignal.value} state={state} />, container);
    });

    expect(
      container.querySelectorAll(".sb-floating-chat-list-item")
    ).toHaveLength(1);

    act(() => {
      chatsSignal.value = [
        ...chatsSignal.value,
        createMockChatSession({ id: "chat-2" }),
      ];
      render(<ChatList chats={chatsSignal.value} state={state} />, container);
    });

    expect(
      container.querySelectorAll(".sb-floating-chat-list-item")
    ).toHaveLength(2);
  });
});

interface MockFloatingChatPanelResult {
  state: SeedBibleState;
  closeChatPanel: Mock;
  selectChat: Mock;
}

function createMockFloatingChatPanelState(
  opts: {
    isChatPanelOpen?: boolean;
    selectedChat?: ChatSession | null;
    chats?: ChatSession[];
    activeContexts?: IdentifiedLocalChatContext[];
    providers?: ChatProvider[];
  } = {}
): MockFloatingChatPanelResult {
  const closeChatPanel = vi.fn();
  const selectChat = vi.fn();
  const state = {
    app: {
      isMobile: signal(false),
    },
    sidebar: {
      isChatPanelOpen: signal(opts.isChatPanelOpen ?? true),
      closeChatPanel,
      isChatPanelExpanded: signal(false),
      toggleChatPanelExpanded: vi.fn(),
    },
    chats: {
      selectedChat: signal(opts.selectedChat ?? null),
      chats: signal(opts.chats ?? []),
      selectChat,
      providers: signal(opts.providers ?? []),
      activeContexts: signal(opts.activeContexts ?? []),
      composerDraft: signal(""),
    },
  } as unknown as SeedBibleState;
  return { state, closeChatPanel, selectChat };
}

function createMockAIParticipant(
  overrides: Partial<AIChatParticipant> = {}
): AIChatParticipant {
  return {
    id: "ai-participant-1",
    name: "AI",
    isSelf: false,
    isAI: true,
    isRemote: false,
    isActive: true,
    joinTimeMs: 0,
    userId: null,
    connectionId: null,
    ownerParticipantId: "participant-1",
    providerId: "provider-1",
    ...overrides,
  };
}

function makeTool(name: string): AIProviderFunctionTool {
  return {
    name,
    type: "function",
    description: `${name} tool`,
    parameters: {} as AIProviderFunctionTool["parameters"],
    function: async () => "ok",
  };
}

describe("FloatingChatPanel", () => {
  let container: HTMLDivElement;
  let originalDateTime: unknown;

  beforeEach(() => {
    vi.useFakeTimers();
    originalDateTime = (globalThis as Record<string, unknown>).DateTime;
    (globalThis as Record<string, unknown>).DateTime = {
      fromMillis: () => ({
        setLocale: () => ({ toRelative: () => "just now" }),
      }),
    };
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    (globalThis as Record<string, unknown>).DateTime = originalDateTime;
    vi.useRealTimers();
  });

  it("renders nothing when the panel is closed", () => {
    const { state } = createMockFloatingChatPanelState({
      isChatPanelOpen: false,
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(container.querySelector(".sb-floating-chat-panel")).toBeNull();
  });

  it("renders the panel when open", () => {
    const { state } = createMockFloatingChatPanelState();

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(container.querySelector(".sb-floating-chat-panel")).not.toBeNull();
  });

  it("shows ChatList when no chat is selected", () => {
    const { state } = createMockFloatingChatPanelState({ selectedChat: null });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-list-shell")
    ).not.toBeNull();
    expect(container.querySelector(".sb-chat-view-stub")).toBeNull();
  });

  it("shows ChatView when a chat is selected", () => {
    const chat = createMockChatSession();
    const { state } = createMockFloatingChatPanelState({ selectedChat: chat });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(container.querySelector(".sb-chat-view-stub")).not.toBeNull();
    expect(container.querySelector(".sb-floating-chat-list-shell")).toBeNull();
  });

  it("shows the generic 'Chat' title and no back button when no chat is selected", () => {
    const { state } = createMockFloatingChatPanelState({ selectedChat: null });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(container.querySelector(".sb-floating-chat-header-back")).toBeNull();
    expect(
      container.querySelector(".sb-floating-chat-header-title")?.textContent
    ).toBe("Chat");
  });

  it("shows the back button and chat title when a chat is selected", () => {
    const participant = createMockParticipant({ name: "Alice" });
    const chat = createMockChatSession({
      participants: signal([participant]),
    });
    const { state } = createMockFloatingChatPanelState({ selectedChat: chat });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-header-back")
    ).not.toBeNull();
    expect(
      container.querySelector(".sb-floating-chat-header-title")?.textContent
    ).toBe("Alice");
  });

  it("clicking the back button calls selectChat with null", () => {
    const chat = createMockChatSession();
    const { state, selectChat } = createMockFloatingChatPanelState({
      selectedChat: chat,
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    const backBtn = container.querySelector(
      ".sb-floating-chat-header-back"
    ) as HTMLButtonElement;
    act(() => {
      backBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(selectChat).toHaveBeenCalledWith(null);
  });

  it("a pointerdown outside the panel calls closeChatPanel", () => {
    const { state, closeChatPanel } = createMockFloatingChatPanelState();

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    act(() => {
      vi.runAllTimers();
    });

    const outsideEl = document.createElement("div");
    document.body.appendChild(outsideEl);
    act(() => {
      outsideEl.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    outsideEl.remove();

    expect(closeChatPanel).toHaveBeenCalled();
  });

  it("ignores a pointerdown on the verse toolbar so Ask AI can open without immediately closing", () => {
    const { state, closeChatPanel } = createMockFloatingChatPanelState();

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    act(() => {
      vi.runAllTimers();
    });

    const verseToolbar = document.createElement("div");
    verseToolbar.className = "sb-verse-toolbar";
    const askAiButton = document.createElement("button");
    verseToolbar.appendChild(askAiButton);
    document.body.appendChild(verseToolbar);

    act(() => {
      askAiButton.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true })
      );
    });
    verseToolbar.remove();

    expect(closeChatPanel).not.toHaveBeenCalled();
  });

  it("ignores a pointerdown on a dialog's backdrop so dialog clicks do not close chat", () => {
    const { state, closeChatPanel } = createMockFloatingChatPanelState();

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    act(() => {
      vi.runAllTimers();
    });

    const overlay = document.createElement("div");
    overlay.className = "sb-dialog-backdrop";
    const modalButton = document.createElement("button");
    overlay.appendChild(modalButton);
    document.body.appendChild(overlay);

    act(() => {
      modalButton.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true })
      );
    });
    overlay.remove();

    expect(closeChatPanel).not.toHaveBeenCalled();
  });

  it("does not close on an outside pointerdown that arrives before the dismiss listener attaches", () => {
    const { state, closeChatPanel } = createMockFloatingChatPanelState();

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    const outsideEl = document.createElement("div");
    document.body.appendChild(outsideEl);
    act(() => {
      outsideEl.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    outsideEl.remove();

    expect(closeChatPanel).not.toHaveBeenCalled();

    act(() => {
      vi.runAllTimers();
    });
  });

  it("pressing Escape calls closeChatPanel", () => {
    const { state, closeChatPanel } = createMockFloatingChatPanelState();

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(closeChatPanel).toHaveBeenCalled();
  });

  it("shows the members button when a chat is selected", () => {
    const participant = createMockParticipant();
    const chat = createMockChatSession({
      participants: signal([participant]),
    });
    const { state } = createMockFloatingChatPanelState({ selectedChat: chat });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-header-members-button")
    ).not.toBeNull();
  });

  it("shows no AI context button when there are no active contexts", () => {
    const { state } = createMockFloatingChatPanelState({ activeContexts: [] });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-header-ai-context-button")
    ).toBeNull();
  });

  it("shows the AI context button with no count badge for a single active context", () => {
    const { state } = createMockFloatingChatPanelState({
      activeContexts: [
        {
          id: "playlist",
          label: { key: "playlist-editor", defaultValue: "Playlist Editor" },
          tools: [makeTool("editPlaylist")],
        },
      ],
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    const button = container.querySelector(
      ".sb-floating-chat-header-ai-context-button"
    );
    expect(button).not.toBeNull();
    expect(button?.textContent).not.toMatch(/\d/);
  });

  it("shows a count badge on the AI context button when more than one context is active", () => {
    const { state } = createMockFloatingChatPanelState({
      activeContexts: [
        {
          id: "playlist",
          label: { key: "playlist-editor", defaultValue: "Playlist Editor" },
          tools: [makeTool("editPlaylist")],
        },
        {
          id: "other",
          label: "Other Context",
          tools: [],
        },
      ],
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    const button = container.querySelector(
      ".sb-floating-chat-header-ai-context-button"
    );
    expect(button?.textContent).toContain("2");
  });

  it("lists each active context's label and tool count in the AI context menu", () => {
    const { state } = createMockFloatingChatPanelState({
      activeContexts: [
        {
          id: "playlist",
          label: { key: "playlist-editor", defaultValue: "Playlist Editor" },
          tools: [makeTool("editPlaylist"), makeTool("insertPlaylistItem")],
        },
      ],
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    const item = container.querySelector(".sb-floating-chat-ai-context-item");
    expect(item?.textContent).toContain("Playlist Editor");
    expect(item?.textContent).toContain("2 tools");
  });

  it("invokes a context's settingsAction on click instead of the default inert behavior", () => {
    const onClick = vi.fn();
    const { state } = createMockFloatingChatPanelState({
      activeContexts: [
        {
          id: "mcp-servers",
          label: {
            key: "mcp-servers-chat-context",
            defaultValue: "MCP servers",
          },
          tools: [],
          settingsAction: {
            label: {
              key: "ai-chat-settings-menu-item",
              defaultValue: "AI Chat Settings",
            },
            onClick,
          },
        },
      ],
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    const item = container.querySelector(
      ".sb-floating-chat-ai-context-item"
    ) as HTMLElement | null;
    expect(item).not.toBeNull();
    act(() => {
      item?.click();
    });

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not invoke anything on click for a context with no settingsAction", () => {
    const { state } = createMockFloatingChatPanelState({
      activeContexts: [
        {
          id: "playlist",
          label: { key: "playlist-editor", defaultValue: "Playlist Editor" },
          tools: [makeTool("editPlaylist")],
        },
      ],
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    const item = container.querySelector(
      ".sb-floating-chat-ai-context-item"
    ) as HTMLElement | null;
    expect(item).not.toBeNull();

    // A context with no settingsAction should call `event.preventDefault()`
    // (the mocked ContextMenuItem passes the native click event straight
    // through to the row's onClick), not invoke anything else.
    let capturedEvent: MouseEvent | undefined;
    item?.addEventListener("click", (event) => {
      capturedEvent = event as MouseEvent;
    });
    act(() => {
      item?.click();
    });

    expect(capturedEvent?.defaultPrevented).toBe(true);
  });

  it("hides the AI context button when the selected chat's only AI participant doesn't support tool calling", () => {
    const chat = createMockChatSession({
      participants: signal([
        createMockAIParticipant({ providerId: "provider-1" }),
      ]),
    });
    const { state } = createMockFloatingChatPanelState({
      selectedChat: chat,
      providers: [
        {
          id: "provider-1",
          name: "No Tools",
          supportsSharedChats: false,
          supportsToolCalling: false,
        } as ChatProvider,
      ],
      activeContexts: [
        {
          id: "playlist",
          label: { key: "playlist-editor", defaultValue: "Playlist Editor" },
          tools: [makeTool("editPlaylist")],
        },
      ],
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-header-ai-context-button")
    ).toBeNull();
  });

  it("shows the AI context button when the selected chat has a tool-calling AI participant", () => {
    const chat = createMockChatSession({
      participants: signal([
        createMockAIParticipant({ providerId: "provider-1" }),
      ]),
    });
    const { state } = createMockFloatingChatPanelState({
      selectedChat: chat,
      providers: [
        {
          id: "provider-1",
          name: "Tool User",
          supportsSharedChats: false,
          supportsToolCalling: true,
        } as ChatProvider,
      ],
      activeContexts: [
        {
          id: "playlist",
          label: { key: "playlist-editor", defaultValue: "Playlist Editor" },
          tools: [makeTool("editPlaylist")],
        },
      ],
    });

    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });

    expect(
      container.querySelector(".sb-floating-chat-header-ai-context-button")
    ).not.toBeNull();
  });
});
