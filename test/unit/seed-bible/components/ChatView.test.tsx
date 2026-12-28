import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { ChatView } from "@packages/seed-bible/seed-bible/components/ChatView/ChatView";
import type {
  AIChatParticipant,
  ChatMessage,
  ChatParticipant,
  ChatSession,
  ParsedChatTextMessage,
  TranslationSuggestion,
  UserChatParticipant,
} from "@packages/seed-bible/seed-bible/managers/ChatsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { BookId } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import type {
  LoginManager,
  UserProfile,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  AI_LIMITS_ACKNOWLEDGMENT_VERSION,
  PROFILE_AI_LIMITS_ACKNOWLEDGMENT,
} from "@packages/seed-bible/seed-bible/managers/AiLimitsAcknowledgment";
import type { Mock } from "vitest";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function createMockParticipant(
  overrides: Partial<UserChatParticipant> = {}
): UserChatParticipant {
  return {
    id: "participant-1",
    name: null,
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
  overrides: Partial<ParsedChatTextMessage> = {}
): ParsedChatTextMessage {
  return {
    id: "msg-1",
    authors: ["participant-1"],
    timeMs: 0,
    targets: [],
    type: "text",
    text: "Hello world",
    parts: ["Hello world"],
    ...overrides,
  };
}

function createMockToolCallMessage(
  overrides: Partial<ChatMessage & { type: "tool_call" }> = {}
): ChatMessage {
  return {
    id: "tool-msg-1",
    authors: ["participant-1"],
    timeMs: 0,
    targets: [],
    type: "tool_call",
    name: "search",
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

function createMockState(
  options: {
    isMobile?: boolean;
    login?: LoginManager;
    outgoingMessage?: { chatId: string; text: string };
  } = {}
): SeedBibleState {
  return {
    app: {
      openVerseReference: vi.fn().mockResolvedValue(undefined),
      isMobile: signal(options.isMobile ?? false),
    },
    chats: {
      composerDraft: signal(""),
      outgoingMessage: signal(options.outgoingMessage ?? null),
    },
    login: options.login,
  } as unknown as SeedBibleState;
}

function createMockLogin(initial?: {
  userId?: string | null;
  profile?: UserProfile | null;
  localConfig?: Record<string, unknown>;
}): LoginManager {
  const userId = signal<string | null>(initial?.userId ?? null);
  const profile = signal<UserProfile | null>(initial?.profile ?? null);
  const localConfig = signal<Record<string, unknown>>(
    initial?.localConfig ?? {}
  );
  const updateProfile = (newData: Partial<UserProfile>) => {
    if (!userId.value || !profile.value) {
      return;
    }
    profile.value = { ...profile.value, ...newData };
  };
  return {
    userId,
    profile,
    localConfig,
    profilePromise: null,
    updateProfile,
  } as unknown as LoginManager;
}

function createAiParticipant(
  overrides: Partial<AIChatParticipant> = {}
): AIChatParticipant {
  return {
    id: "ai-1",
    name: "Helper",
    isSelf: false,
    isAI: true,
    isRemote: false,
    isActive: true,
    joinTimeMs: 0,
    userId: null,
    connectionId: null,
    ownerParticipantId: "self",
    providerId: "provider-1",
    ...overrides,
  };
}

function signedInLogin(
  config: Record<string, unknown> = {},
  localConfig: Record<string, unknown> = {}
): LoginManager {
  return createMockLogin({
    userId: "user-1",
    profile: { name: "Me", config },
    localConfig,
  });
}

function confirmAiLimitsAcknowledgment(root: ParentNode) {
  const button = root.querySelector<HTMLButtonElement>("#sb-ai-limits-confirm");
  if (!button) {
    throw new Error("AI limits confirm button was not rendered");
  }
  act(() => {
    button.focus();
    button.click();
  });
}

function typeIntoInput(input: HTMLTextAreaElement, text: string) {
  act(() => {
    input.value = text;
    input.selectionStart = text.length;
    input.selectionEnd = text.length;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
}

function mockTextareaScrollHeightByLineCount(lineHeightPx = 21) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollHeight"
  );
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get() {
      if (this instanceof HTMLTextAreaElement) {
        const lines = Math.max(1, this.value.split("\n").length);
        return lines * lineHeightPx;
      }
      return descriptor?.get?.call(this) ?? 0;
    },
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", descriptor);
    } else {
      delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
    }
  };
}

function pressKey(
  input: HTMLTextAreaElement,
  key: string,
  options: { shiftKey?: boolean } = {}
) {
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        shiftKey: options.shiftKey ?? false,
      })
    );
  });
}

function submitForm(container: HTMLDivElement) {
  const form = container.querySelector<HTMLFormElement>(
    ".sb-chat-view-compose"
  )!;
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

/**
 * Moves focus into or out of `element` the way a browser does: `focus` and
 * `focusin` (or `blur` and `focusout`). Preact listens for one or the other
 * depending on whether `preact/compat` is loaded, which depends on which
 * components the test file pulls in.
 */
function fireFocusChange(element: Element, kind: "focus" | "blur") {
  const bubbling = kind === "focus" ? "focusin" : "focusout";
  element.dispatchEvent(new FocusEvent(kind));
  element.dispatchEvent(new FocusEvent(bubbling, { bubbles: true }));
}

describe("ChatView", () => {
  let container: HTMLDivElement;
  let originalScrollIntoView: typeof HTMLElement.prototype.scrollIntoView;
  let scrollIntoViewMock: Mock;
  let latestIntersectionCallback: IntersectionObserverCallback | null;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    scrollIntoViewMock = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;
    latestIntersectionCallback = null;
    (globalThis as any).IntersectionObserver = class {
      constructor(callback: IntersectionObserverCallback) {
        latestIntersectionCallback = callback;
      }
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    };
    // DateTime is a CasualOS global from Luxon
    (globalThis as any).DateTime = {
      fromMillis: () => ({
        setLocale: () => ({
          toRelative: () => "just now",
        }),
      }),
    };
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    delete (globalThis as any).IntersectionObserver;
    vi.useRealTimers();
    delete (globalThis as any).DateTime;
  });

  it("renders chat messages with avatar, author, and content", () => {
    const participant = createMockParticipant({
      id: "participant-1",
      name: "Alice",
    });
    const message = createMockMessage({
      id: "msg-1",
      authors: ["participant-1"],
      text: "Hello world",
      parts: ["Hello world"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([participant]),
      getMessageAuthors: vi.fn().mockReturnValue([participant]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const messageEl = container.querySelector(".sb-chat-view-message");
    expect(messageEl).not.toBeNull();

    const avatarEl = container.querySelector(".sb-tab-user-icon");
    expect(avatarEl).not.toBeNull();

    const authorEl = container.querySelector(".sb-chat-view-message-author");
    expect(authorEl?.textContent).toBe("Alice");

    const bodyEl = container.querySelector(".sb-chat-view-message-body");
    expect(bodyEl?.textContent).toContain("Hello world");
  });

  it("shows a generic account icon for your own messages when no other people are in the chat", () => {
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
    });
    const message = createMockMessage({
      id: "msg-self",
      authors: ["self"],
      text: "Just me",
      parts: ["Just me"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self]),
      totalParticipants: signal([self]),
      getMessageAuthors: vi.fn().mockReturnValue([self]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-tab-user-icon-generic")).not.toBeNull();
    expect(
      container.querySelector(".sb-tab-user-icon-generic")?.textContent
    ).toContain("account_circle");
    expect(container.querySelector(".sb-tab-user-icon-animal")).toBeNull();
  });

  it("shows the animal fallback for your own messages when other people are in the chat", () => {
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
    });
    const message = createMockMessage({
      id: "msg-self",
      authors: ["self"],
      text: "Hello Alice",
      parts: ["Hello Alice"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self, other]),
      totalParticipants: signal([self, other]),
      getMessageAuthors: vi.fn().mockReturnValue([self]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-tab-user-icon-animal")).not.toBeNull();
    expect(container.querySelector(".sb-tab-user-icon-generic")).toBeNull();
  });

  it("shows a generic account icon for your own messages in an AI-only chat", () => {
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
    });
    const ai: AIChatParticipant = {
      id: "ai-1",
      name: "Helper",
      isSelf: false,
      isAI: true,
      isRemote: false,
      isActive: true,
      joinTimeMs: 0,
      userId: null,
      connectionId: null,
      ownerParticipantId: "self",
      providerId: "provider-1",
      iconUrl: "https://example.com/ai.png",
    };
    const message = createMockMessage({
      id: "msg-self",
      authors: ["self"],
      text: "Hi bot",
      parts: ["Hi bot"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self, ai]),
      totalParticipants: signal([self, ai]),
      getMessageAuthors: vi.fn().mockReturnValue([self]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-tab-user-icon-generic")).not.toBeNull();
    expect(container.querySelector(".sb-tab-user-icon-animal")).toBeNull();
  });

  it("shows the animal fallback for your own messages when the other person is inactive", () => {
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
    const message = createMockMessage({
      id: "msg-self",
      authors: ["self"],
      text: "Hello Alice",
      parts: ["Hello Alice"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self]),
      totalParticipants: signal([self, other]),
      getMessageAuthors: vi.fn().mockReturnValue([self]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-tab-user-icon-animal")).not.toBeNull();
    expect(container.querySelector(".sb-tab-user-icon-generic")).toBeNull();
  });

  it("shows your profile picture on your own messages even when no other people are in the chat", () => {
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
      profile: { name: "Me", pictureUrl: "https://example.com/me.png" },
    });
    const message = createMockMessage({
      id: "msg-self",
      authors: ["self"],
      text: "Just me",
      parts: ["Just me"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self]),
      totalParticipants: signal([self]),
      getMessageAuthors: vi.fn().mockReturnValue([self]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const image = container.querySelector(
      ".sb-tab-user-icon-has-image img"
    ) as HTMLImageElement | null;
    expect(image?.getAttribute("src")).toBe("https://example.com/me.png");
    expect(container.querySelector(".sb-tab-user-icon-generic")).toBeNull();
    expect(container.querySelector(".sb-tab-user-icon-animal")).toBeNull();
  });

  it("shows an AI participant's icon when it is an inline SVG data URL", () => {
    // The shape Vite gives small imported SVGs, like the default Apologist icon.
    const svgIconUrl =
      "data:image/svg+xml,%3csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2010%2010'%3e%3crect%20width='10'%20height='10'/%3e%3c/svg%3e";
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
    });
    const ai: AIChatParticipant = {
      id: "ai-1",
      name: "Helper",
      isSelf: false,
      isAI: true,
      isRemote: false,
      isActive: true,
      joinTimeMs: 0,
      userId: null,
      connectionId: null,
      ownerParticipantId: "self",
      providerId: "provider-1",
      iconUrl: svgIconUrl,
    };
    const message = createMockMessage({
      id: "msg-ai",
      authors: ["ai-1"],
      text: "Hello",
      parts: ["Hello"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self, ai]),
      totalParticipants: signal([self, ai]),
      getMessageAuthors: vi.fn().mockReturnValue([ai]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const image = container.querySelector(
      ".sb-tab-user-icon-has-image img"
    ) as HTMLImageElement | null;
    expect(image?.getAttribute("src")).toBe(svgIconUrl);
  });

  it("falls back to the animal icon when an AI participant's icon fails to load", () => {
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
    });
    const ai: AIChatParticipant = {
      id: "ai-1",
      name: "Helper",
      isSelf: false,
      isAI: true,
      isRemote: false,
      isActive: true,
      joinTimeMs: 0,
      userId: null,
      connectionId: null,
      ownerParticipantId: "self",
      providerId: "provider-1",
      iconUrl: "https://example.com/missing.png",
    };
    const message = createMockMessage({
      id: "msg-ai",
      authors: ["ai-1"],
      text: "Hello",
      parts: ["Hello"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self, ai]),
      totalParticipants: signal([self, ai]),
      getMessageAuthors: vi.fn().mockReturnValue([ai]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    act(() => {
      container
        .querySelectorAll(".sb-tab-user-icon-has-image img")
        .forEach((img) => img.dispatchEvent(new Event("error")));
    });

    expect(container.querySelector(".sb-tab-user-icon-has-image")).toBeNull();
    expect(container.querySelector(".sb-tab-user-icon-animal")).not.toBeNull();
  });

  it("shows the animal fallback for another person's messages even when you have no profile picture", () => {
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
    });
    const message = createMockMessage({
      id: "msg-other",
      authors: ["other"],
      text: "Hello",
      parts: ["Hello"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([self, other]),
      totalParticipants: signal([self, other]),
      getMessageAuthors: vi.fn().mockReturnValue([other]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-tab-user-icon-animal")).not.toBeNull();
    expect(container.querySelector(".sb-tab-user-icon-generic")).toBeNull();
  });

  it("shows the animal fallback for a message with no author", () => {
    const message = createMockMessage({
      id: "msg-anon",
      authors: [],
      text: "Hello",
      parts: ["Hello"],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      participants: signal([]),
      getMessageAuthors: vi.fn().mockReturnValue([]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-tab-user-icon-animal")).not.toBeNull();
    expect(container.querySelector(".sb-tab-user-icon-generic")).toBeNull();
  });

  it("renders typing indicators", () => {
    const typingParticipant = createMockParticipant({
      id: "participant-2",
      name: "Bob",
      isSelf: false,
    });
    const chat = createMockChatSession({
      typingParticipants: signal([typingParticipant]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const indicator = container.querySelector(".sb-chat-view-typing-indicator");
    expect(indicator).not.toBeNull();
    expect(indicator?.textContent).toContain("Bob is typing...");
  });

  it("renders a multiline compose textarea", () => {
    const chat = createMockChatSession();
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    );
    expect(input).not.toBeNull();
    expect(input?.tagName.toLowerCase()).toBe("textarea");
    expect(input?.rows).toBe(1);
  });

  it("shows a mobile type-hint caret whenever the empty input is blurred", () => {
    const chat = createMockChatSession();
    const state = createMockState({ isMobile: true });

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const wrap = container.querySelector(".sb-chat-view-input-wrap");
    expect(wrap?.classList.contains("sb-chat-view-input-wrap--hint")).toBe(
      true
    );
    // Opening chat must not focus the field — focus would open the soft keyboard.
    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    expect(document.activeElement).not.toBe(input);

    act(() => {
      fireFocusChange(input, "focus");
    });
    expect(wrap?.classList.contains("sb-chat-view-input-wrap--hint")).toBe(
      false
    );

    // Blurring an empty field brings the hint back…
    act(() => {
      fireFocusChange(input, "blur");
    });
    expect(wrap?.classList.contains("sb-chat-view-input-wrap--hint")).toBe(
      true
    );

    // …but not if the field has text — the fake caret would sit on top of it.
    act(() => {
      fireFocusChange(input, "focus");
      input.value = "Hi";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      fireFocusChange(input, "blur");
    });
    expect(wrap?.classList.contains("sb-chat-view-input-wrap--hint")).toBe(
      false
    );
  });

  it("does not show a mobile type-hint caret on desktop", () => {
    const chat = createMockChatSession();
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const wrap = container.querySelector(".sb-chat-view-input-wrap");
    expect(wrap?.classList.contains("sb-chat-view-input-wrap--hint")).toBe(
      false
    );
  });

  it("autofocuses the compose input on desktop but not on mobile", () => {
    const chat = createMockChatSession();

    const mobileState = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(true),
      },
      chats: {
        composerDraft: signal(""),
      },
    } as unknown as SeedBibleState;

    act(() => {
      render(<ChatView chat={chat} state={mobileState} />, container);
    });

    const mobileInput = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    );
    expect(document.activeElement).not.toBe(mobileInput);

    act(() => {
      render(null, container);
    });

    const desktopState = createMockState();
    act(() => {
      render(<ChatView chat={chat} state={desktopState} />, container);
    });

    const desktopInput = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    );
    expect(document.activeElement).toBe(desktopInput);
  });

  it("renders chat messages with mentions and verse references", () => {
    const mentionedParticipant = createMockParticipant({
      id: "participant-alice",
      name: "Alice",
    });
    const message = createMockMessage({
      parts: [
        "Hey ",
        {
          type: "mention" as const,
          text: "@Alice",
          participant: mentionedParticipant,
        },
        ", read ",
        {
          type: "verse_reference" as const,
          text: "John 3:16",
          ref: { book: "JHN" as BookId, chapter: 3, verse: 16 },
        },
        "!",
      ],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      getMessageAuthors: vi.fn().mockReturnValue([]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const mentionEl = container.querySelector(".sb-chat-mention");
    expect(mentionEl).not.toBeNull();
    expect(mentionEl?.textContent).toBe("@Alice");

    const verseRefEl = container.querySelector(".sb-verse-reference-link");
    expect(verseRefEl).not.toBeNull();
    expect(verseRefEl?.textContent).toBe("John 3:16");
  });

  it("does not render typing indicators for the current user", () => {
    const selfParticipant = createMockParticipant({
      id: "self",
      isSelf: true,
    });
    const chat = createMockChatSession({
      typingParticipants: signal([selfParticipant]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const indicator = container.querySelector(".sb-chat-view-typing-indicator");
    expect(indicator).toBeNull();
  });

  it("marks messages as read as they come into view", () => {
    const msg1 = createMockMessage({ id: "msg-1" });
    const msg2 = createMockMessage({ id: "msg-2" });
    const markAsRead = vi.fn();
    const chat = createMockChatSession({
      parsedMessages: signal([msg1, msg2]),
      markAsRead,
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const msg1El = container.querySelector(
      '[data-message-id="msg-1"]'
    ) as HTMLElement;
    expect(msg1El).not.toBeNull();
    expect(latestIntersectionCallback).not.toBeNull();

    markAsRead.mockClear();
    act(() => {
      latestIntersectionCallback!(
        [
          {
            target: msg1El,
            isIntersecting: true,
          } as unknown as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver
      );
    });

    // msg-1 is not the last message so markAsRead is called with its id
    expect(markAsRead).toHaveBeenCalledWith("msg-1");
  });

  it("scrolls to new messages when the user is at the bottom of the chat", () => {
    const msg1 = createMockMessage({ id: "msg-1" });
    const parsedMessages = signal([msg1]);
    const chat = createMockChatSession({
      parsedMessages,
      lastMessageRead: signal("msg-1"),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    scrollIntoViewMock.mockClear();

    const msg2 = createMockMessage({ id: "msg-2" });
    act(() => {
      parsedMessages.value = [msg1, msg2];
    });

    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("does not scroll when new messages arrive and the user has scrolled up", () => {
    const msg1 = createMockMessage({ id: "msg-1" });
    const parsedMessages = signal([msg1]);
    const chat = createMockChatSession({
      parsedMessages,
      lastMessageRead: signal("msg-1"),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    // Simulate the user having scrolled away from the bottom
    const msg1El = container.querySelector(
      '[data-message-id="msg-1"]'
    ) as HTMLElement;
    act(() => {
      latestIntersectionCallback!(
        [
          {
            target: msg1El,
            isIntersecting: false,
          } as unknown as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver
      );
    });

    scrollIntoViewMock.mockClear();

    const msg2 = createMockMessage({ id: "msg-2" });
    act(() => {
      parsedMessages.value = [msg1, msg2];
    });

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  // ─── Empty state ────────────────────────────────────────────────────────────

  it("renders the empty state when there are no messages", () => {
    const chat = createMockChatSession({ parsedMessages: signal([]) });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const emptyEl = container.querySelector(".sb-empty-state");
    expect(emptyEl).not.toBeNull();
    expect(emptyEl?.textContent).toContain("Start a conversation");
  });

  it("leaves no empty hint under the title when nobody else is there", () => {
    const chat = createMockChatSession({ parsedMessages: signal([]) });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-empty-state-title")).not.toBeNull();
    expect(container.querySelector(".sb-empty-state-hint")).toBeNull();
  });

  it("shows a presence prompt in the empty state when other users are present", () => {
    const alice = createMockParticipant({
      id: "p-alice",
      name: "Alice",
      isSelf: false,
    });
    const chat = createMockChatSession({
      parsedMessages: signal([]),
      participants: signal([alice]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-chat-view-presence")).not.toBeNull();
  });

  // ─── Typing indicator label variants ────────────────────────────────────────

  it("shows both names when two participants are typing", () => {
    const alice = createMockParticipant({ id: "p1", name: "Alice" });
    const bob = createMockParticipant({ id: "p2", name: "Bob" });
    const chat = createMockChatSession({
      typingParticipants: signal([alice, bob]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const indicator = container.querySelector(".sb-chat-view-typing-indicator");
    expect(indicator?.textContent).toContain("Alice and Bob are typing...");
  });

  it("shows first name and overflow count when three or more participants are typing", () => {
    const participants = [
      createMockParticipant({ id: "p1", name: "Alice" }),
      createMockParticipant({ id: "p2", name: "Bob" }),
      createMockParticipant({ id: "p3", name: "Carol" }),
    ];
    const chat = createMockChatSession({
      typingParticipants: signal(participants),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const indicator = container.querySelector(".sb-chat-view-typing-indicator");
    expect(indicator?.textContent).toContain(
      "Alice and 2 others are typing..."
    );
  });

  // ─── Verse reference click ───────────────────────────────────────────────────

  it("calls openVerseReference when a verse reference link is clicked", () => {
    const verseRef = { book: "JHN" as BookId, chapter: 3, verse: 16 };
    const message = createMockMessage({
      parts: [
        { type: "verse_reference" as const, text: "John 3:16", ref: verseRef },
      ],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      getMessageAuthors: vi.fn().mockReturnValue([]),
    });
    const openVerseReference = vi.fn().mockResolvedValue(undefined);
    const closeChatPanel = vi.fn();
    const state = {
      app: {
        openVerseReference,
        isMobile: signal(false),
      },
      sidebar: {
        closeChatPanel,
      },
      chats: {
        composerDraft: signal(""),
      },
    } as unknown as SeedBibleState;

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const link = container.querySelector(
      ".sb-verse-reference-link"
    ) as HTMLAnchorElement;
    expect(link).not.toBeNull();

    act(() => {
      link.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });

    expect(openVerseReference).toHaveBeenCalledWith(verseRef);
    expect(closeChatPanel).not.toHaveBeenCalled();
  });

  it("closes the chat panel on mobile when a verse reference link is clicked", () => {
    const verseRef = { book: "JHN" as BookId, chapter: 3, verse: 16 };
    const message = createMockMessage({
      parts: [
        { type: "verse_reference" as const, text: "John 3:16", ref: verseRef },
      ],
    });
    const chat = createMockChatSession({
      parsedMessages: signal([message]),
      getMessageAuthors: vi.fn().mockReturnValue([]),
    });
    const openVerseReference = vi.fn().mockResolvedValue(undefined);
    const closeChatPanel = vi.fn();
    const state = {
      app: {
        openVerseReference,
        isMobile: signal(true),
      },
      sidebar: {
        closeChatPanel,
      },
      chats: {
        composerDraft: signal(""),
      },
    } as unknown as SeedBibleState;

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const link = container.querySelector(
      ".sb-verse-reference-link"
    ) as HTMLAnchorElement;

    act(() => {
      link.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });

    expect(closeChatPanel).toHaveBeenCalledTimes(1);
    expect(openVerseReference).toHaveBeenCalledWith(verseRef);
  });

  // ─── Message submission ──────────────────────────────────────────────────────

  it("sends the typed message and clears the draft", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "Hello");

    await act(async () => {
      submitForm(container);
      await Promise.resolve();
    });

    expect(sendMessage).toHaveBeenCalledWith({ type: "text", text: "Hello" });
    expect(input.value).toBe("");
  });

  // jsdom does not insert a native textarea newline on synthetic Shift+Enter,
  // so this only asserts we don't submit on Shift+Enter (and do on Enter).
  it("submits on Enter and does not submit on Shift+Enter on desktop", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "Hello");

    pressKey(input, "Enter", { shiftKey: true });
    expect(sendMessage).not.toHaveBeenCalled();

    await act(async () => {
      pressKey(input, "Enter");
      await Promise.resolve();
    });

    expect(sendMessage).toHaveBeenCalledWith({ type: "text", text: "Hello" });
    expect(input.value).toBe("");
  });

  it("does not submit on Enter while an IME is composing", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "こんにちは");

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
          isComposing: true,
        })
      );
      await Promise.resolve();
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(input.value).toBe("こんにちは");
  });

  it("does not submit on Enter on mobile", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const chat = createMockChatSession({ sendMessage });
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(true),
      },
      chats: {
        composerDraft: signal(""),
      },
    } as unknown as SeedBibleState;

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "Hello");

    await act(async () => {
      pressKey(input, "Enter");
      await Promise.resolve();
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(input.value).toBe("Hello");
  });

  it("marks the send icon so right-to-left layouts mirror it", () => {
    const chat = createMockChatSession();
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const icon = container.querySelector(".sb-chat-view-send .rtl-mirror");
    expect(icon?.textContent?.trim()).toBe("send");
  });

  it("does not call sendMessage when the draft is empty", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    await act(async () => {
      submitForm(container);
      await Promise.resolve();
    });

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("disables the send button while a message is being sent", async () => {
    const sendMessage = vi.fn().mockReturnValue(new Promise<void>(() => {}));
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    const sendButton =
      container.querySelector<HTMLButtonElement>(".sb-chat-view-send")!;

    typeIntoInput(input, "Hello");
    expect(sendButton.disabled).toBe(false);

    await act(async () => {
      submitForm(container);
      await Promise.resolve();
    });

    expect(sendButton.disabled).toBe(true);
  });

  it("shows an error message when sending fails", async () => {
    const sendMessage = vi.fn().mockRejectedValue(new Error("Network error"));
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    typeIntoInput(
      container.querySelector<HTMLTextAreaElement>(".sb-chat-view-input")!,
      "Hello"
    );

    await act(async () => {
      submitForm(container);
      await Promise.resolve();
    });

    const errorEl = container.querySelector(
      '.sb-chat-view-error[role="alert"]'
    );
    expect(errorEl).not.toBeNull();
    expect(errorEl?.textContent).toBe("Network error");
  });

  it("clears the error message after a subsequent successful send", async () => {
    const sendMessage = vi
      .fn()
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce(undefined);
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;

    typeIntoInput(input, "Hello");
    await act(async () => {
      submitForm(container);
      await Promise.resolve();
    });
    expect(container.querySelector(".sb-chat-view-error")).not.toBeNull();

    typeIntoInput(input, "Hello again");
    await act(async () => {
      submitForm(container);
      await Promise.resolve();
    });
    expect(container.querySelector(".sb-chat-view-error")).toBeNull();
  });

  // ─── Mention picker ──────────────────────────────────────────────────────────

  it("opens the mention picker when @ is typed", () => {
    const alice = createMockParticipant({ id: "p-alice", name: "Alice" });
    const chat = createMockChatSession({ participants: signal([alice]) });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    typeIntoInput(
      container.querySelector<HTMLTextAreaElement>(".sb-chat-view-input")!,
      "@"
    );

    expect(
      container.querySelector('.sb-chat-view-mention-picker[role="listbox"]')
    ).not.toBeNull();
  });

  it("does not open the mention picker when @ appears mid-word", () => {
    const alice = createMockParticipant({ id: "p-alice", name: "Alice" });
    const chat = createMockChatSession({ participants: signal([alice]) });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    typeIntoInput(
      container.querySelector<HTMLTextAreaElement>(".sb-chat-view-input")!,
      "foo@"
    );

    expect(container.querySelector(".sb-chat-view-mention-picker")).toBeNull();
  });

  it("filters mention suggestions by the typed query", () => {
    const alice = createMockParticipant({ id: "p-alice", name: "Alice" });
    const bob = createMockParticipant({ id: "p-bob", name: "Bob" });
    const chat = createMockChatSession({
      participants: signal([alice, bob]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    typeIntoInput(
      container.querySelector<HTMLTextAreaElement>(".sb-chat-view-input")!,
      "@ali"
    );

    const itemNames = Array.from(
      container.querySelectorAll(".sb-chat-view-mention-picker-name")
    ).map((el) => el.textContent);

    expect(itemNames).toContain("Alice");
    expect(itemNames).not.toContain("Bob");
  });

  it("inserts the mention text when a suggestion is clicked", () => {
    const alice = createMockParticipant({ id: "p-alice", name: "Alice" });
    const chat = createMockChatSession({
      participants: signal([alice]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "@");

    const aliceButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".sb-chat-view-mention-picker-item"
      )
    ).find(
      (btn) =>
        btn.querySelector(".sb-chat-view-mention-picker-name")?.textContent ===
        "Alice"
    )!;

    act(() => {
      aliceButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(input.value).toBe("@Alice ");
  });

  it("cycles through mention suggestions with ArrowDown and ArrowUp", () => {
    const alice = createMockParticipant({ id: "p-alice", name: "Alice" });
    const bob = createMockParticipant({ id: "p-bob", name: "Bob" });
    const chat = createMockChatSession({
      participants: signal([alice, bob]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "@");

    // Initially @everyone (index 0) is selected
    let items = container.querySelectorAll(".sb-chat-view-mention-picker-item");
    expect(items[0]?.getAttribute("aria-selected")).toBe("true");

    // ArrowDown → Alice (index 1)
    pressKey(input, "ArrowDown");
    items = container.querySelectorAll(".sb-chat-view-mention-picker-item");
    expect(items[1]?.getAttribute("aria-selected")).toBe("true");

    // ArrowUp → back to @everyone (index 0)
    pressKey(input, "ArrowUp");
    items = container.querySelectorAll(".sb-chat-view-mention-picker-item");
    expect(items[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("selects the active suggestion when Enter is pressed", () => {
    const alice = createMockParticipant({ id: "p-alice", name: "Alice" });
    const chat = createMockChatSession({
      participants: signal([alice]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "@");

    // Move past @everyone to Alice
    pressKey(input, "ArrowDown");
    pressKey(input, "Enter");

    expect(input.value).toBe("@Alice ");
  });

  it("closes the mention picker when Escape is pressed", () => {
    const alice = createMockParticipant({ id: "p-alice", name: "Alice" });
    const chat = createMockChatSession({ participants: signal([alice]) });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "@");
    expect(
      container.querySelector(".sb-chat-view-mention-picker")
    ).not.toBeNull();

    pressKey(input, "Escape");
    expect(container.querySelector(".sb-chat-view-mention-picker")).toBeNull();
  });

  // ─── Component lifecycle ─────────────────────────────────────────────────────

  it("clears the typing status when the component unmounts", () => {
    const setTypingStatus = vi.fn();
    const chat = createMockChatSession({ setTypingStatus });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    setTypingStatus.mockClear();

    act(() => {
      render(null, container);
    });

    expect(setTypingStatus).toHaveBeenCalledWith(false);
  });

  // ─── Join events ─────────────────────────────────────────────────────────────

  it("renders a join notification between two messages", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const joiner = createMockParticipant({
      id: "joiner",
      name: "Alice",
      joinTimeMs: 2_000,
    });
    const msg1 = createMockMessage({
      id: "msg-1",
      authors: ["author"],
      timeMs: 1_000,
    });
    const msg2 = createMockMessage({
      id: "msg-2",
      authors: ["author"],
      timeMs: 3_000,
    });
    const chat = createMockChatSession({
      parsedMessages: signal([msg1, msg2]),
      totalParticipants: signal([author, joiner]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const event = container.querySelector(".sb-chat-view-event");
    expect(event).not.toBeNull();
    expect(event?.textContent).toContain("Alice joined");
  });

  it("collapses consecutive joins into a single notification", () => {
    const alice = createMockParticipant({
      id: "alice",
      name: "Alice",
      joinTimeMs: 2_000,
    });
    const bob = createMockParticipant({
      id: "bob",
      name: "Bob",
      joinTimeMs: 2_500,
    });
    const msg1 = createMockMessage({ id: "msg-1", timeMs: 1_000 });
    const msg2 = createMockMessage({ id: "msg-2", timeMs: 3_000 });
    const chat = createMockChatSession({
      parsedMessages: signal([msg1, msg2]),
      totalParticipants: signal([alice, bob]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const events = container.querySelectorAll(".sb-chat-view-event");
    expect(events).toHaveLength(1);
    expect(events[0]?.textContent).toContain("Alice and Bob joined");
  });

  it("breaks an author message group when a join happens between messages", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const joiner = createMockParticipant({
      id: "joiner",
      name: "Alice",
      joinTimeMs: 2_000,
    });
    const msg1 = createMockMessage({
      id: "msg-1",
      authors: ["author"],
      timeMs: 1_000,
    });
    const msg2 = createMockMessage({
      id: "msg-2",
      authors: ["author"],
      timeMs: 3_000,
    });
    const chat = createMockChatSession({
      parsedMessages: signal([msg1, msg2]),
      totalParticipants: signal([author, joiner]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const groups = container.querySelectorAll(".sb-chat-view-message-group");
    expect(groups).toHaveLength(2);
  });

  it("does not render join events for self, unknown join times, or pre-conversation joins", () => {
    const self = createMockParticipant({
      id: "self",
      name: "Me",
      isSelf: true,
      joinTimeMs: 2_000,
    });
    const unknown = createMockParticipant({
      id: "unknown",
      name: "Unknown",
      joinTimeMs: 0,
    });
    const early = createMockParticipant({
      id: "early",
      name: "Early",
      joinTimeMs: 500,
    });
    const msg1 = createMockMessage({ id: "msg-1", timeMs: 1_000 });
    const msg2 = createMockMessage({ id: "msg-2", timeMs: 3_000 });
    const chat = createMockChatSession({
      parsedMessages: signal([msg1, msg2]),
      totalParticipants: signal([self, unknown, early]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-chat-view-event")).toBeNull();
  });

  // ─── Tool-call events ────────────────────────────────────────────────────────

  it("names the tool in the notification for a single tool call, with nothing to expand", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const toolCall = createMockToolCallMessage({
      id: "tool-1",
      authors: ["author"],
      timeMs: 1_000,
      name: "get_cultural_context",
    });
    const chat = createMockChatSession({
      messages: signal([toolCall]),
      getMessageAuthors: vi.fn().mockReturnValue([author]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const event = container.querySelector(".sb-chat-view-event");
    expect(event?.textContent).toContain("Author used get_cultural_context");
    expect(event?.querySelector("code")?.textContent).toBe(
      "get_cultural_context"
    );
    expect(event?.querySelector("button")).toBeNull();
  });

  it("collapses consecutive tool calls from the same author into one notification", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const toolCall1 = createMockToolCallMessage({
      id: "tool-1",
      authors: ["author"],
      timeMs: 1_000,
    });
    const toolCall2 = createMockToolCallMessage({
      id: "tool-2",
      authors: ["author"],
      timeMs: 2_000,
    });
    const toolCall3 = createMockToolCallMessage({
      id: "tool-3",
      authors: ["author"],
      timeMs: 3_000,
    });
    const chat = createMockChatSession({
      messages: signal([toolCall1, toolCall2, toolCall3]),
      getMessageAuthors: vi.fn().mockReturnValue([author]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const events = container.querySelectorAll(".sb-chat-view-event");
    expect(events).toHaveLength(1);
    expect(events[0]?.textContent).toContain("Author used 3 tools");
  });

  it("starts a new tool-use notification when the author changes", () => {
    const alice = createMockParticipant({ id: "alice", name: "Alice" });
    const bob = createMockParticipant({ id: "bob", name: "Bob" });
    const toolCall1 = createMockToolCallMessage({
      id: "tool-1",
      authors: ["alice"],
      timeMs: 1_000,
    });
    const toolCall2 = createMockToolCallMessage({
      id: "tool-2",
      authors: ["bob"],
      timeMs: 2_000,
    });
    const getMessageAuthors = vi.fn((message: ChatMessage) =>
      message.authors.includes("alice") ? [alice] : [bob]
    );
    const chat = createMockChatSession({
      messages: signal([toolCall1, toolCall2]),
      getMessageAuthors,
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const events = container.querySelectorAll(".sb-chat-view-event");
    expect(events).toHaveLength(2);
    expect(events[0]?.textContent).toContain("Alice used search");
    expect(events[1]?.textContent).toContain("Bob used search");
  });

  it("lists every tool of a group in the order they were used once expanded", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const names = [
      "get_cultural_context",
      "word_study",
      "get_cultural_context",
    ];
    const toolCalls = names.map((name, index) =>
      createMockToolCallMessage({
        id: `tool-${index}`,
        authors: ["author"],
        timeMs: 1_000 * (index + 1),
        name,
      })
    );
    const chat = createMockChatSession({
      messages: signal(toolCalls),
      getMessageAuthors: vi.fn().mockReturnValue([author]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const toggle = container.querySelector(".sb-chat-view-event button");
    expect(toggle).toBeInstanceOf(HTMLButtonElement);
    expect(toggle?.textContent).toContain("Author used 3 tools");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".sb-chat-view-event ol")).toBeNull();

    act(() => {
      (toggle as HTMLButtonElement).click();
    });

    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    const listed = Array.from(
      container.querySelectorAll(".sb-chat-view-event ol li")
    ).map((item) => item.textContent?.trim());
    expect(listed).toEqual(names);
  });

  it("hides the tool list again when an expanded group is pressed a second time", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const chat = createMockChatSession({
      messages: signal([
        createMockToolCallMessage({ id: "tool-1", authors: ["author"] }),
        createMockToolCallMessage({ id: "tool-2", authors: ["author"] }),
      ]),
      getMessageAuthors: vi.fn().mockReturnValue([author]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const toggle = container.querySelector(
      ".sb-chat-view-event button"
    ) as HTMLButtonElement;
    act(() => {
      toggle.click();
    });
    act(() => {
      toggle.click();
    });

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".sb-chat-view-event ol")).toBeNull();
  });

  it("keeps the expand arrow's icon name out of what screen readers announce for the toggle", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const chat = createMockChatSession({
      messages: signal([
        createMockToolCallMessage({ id: "tool-1", authors: ["author"] }),
        createMockToolCallMessage({ id: "tool-2", authors: ["author"] }),
      ]),
      getMessageAuthors: vi.fn().mockReturnValue([author]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const toggle = container.querySelector(".sb-chat-view-event button")!;
    const announced = Array.from(toggle.childNodes)
      .filter(
        (node) =>
          !(node instanceof Element) ||
          node.getAttribute("aria-hidden") !== "true"
      )
      .map((node) => node.textContent)
      .join("")
      .trim();
    expect(announced).toBe("Author used 2 tools");
  });

  it("breaks an author message group when a tool call happens between messages", () => {
    const author = createMockParticipant({ id: "author", name: "Author" });
    const msg1 = createMockMessage({
      id: "msg-1",
      authors: ["author"],
      timeMs: 1_000,
    });
    const msg2 = createMockMessage({
      id: "msg-2",
      authors: ["author"],
      timeMs: 3_000,
    });
    const toolCall = createMockToolCallMessage({
      id: "tool-1",
      authors: ["author"],
      timeMs: 2_000,
    });
    const chat = createMockChatSession({
      parsedMessages: signal([msg1, msg2]),
      messages: signal([msg1, toolCall, msg2]),
      getMessageAuthors: vi.fn().mockReturnValue([author]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    const groups = container.querySelectorAll(".sb-chat-view-message-group");
    expect(groups).toHaveLength(2);
    expect(container.querySelectorAll(".sb-chat-view-event")).toHaveLength(1);
  });

  it("renders the empty state when there are no messages or tool calls", () => {
    const chat = createMockChatSession({
      parsedMessages: signal([]),
      messages: signal([]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-empty-state")).not.toBeNull();
  });

  it("does not render the empty state when there are only tool calls", () => {
    const toolCall = createMockToolCallMessage({ id: "tool-1", timeMs: 1_000 });
    const chat = createMockChatSession({
      parsedMessages: signal([]),
      messages: signal([toolCall]),
      getMessageAuthors: vi.fn().mockReturnValue([]),
    });
    const state = createMockState();

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    expect(container.querySelector(".sb-empty-state")).toBeNull();
    expect(container.querySelector(".sb-chat-view-event")).not.toBeNull();
  });

  it("prefills the compose field from composerDraft, places the caret at the end, and consumes the signal", async () => {
    const prefill = "For God so loved the world. (John 3:16 NIV)\n\n";
    const composerDraft = signal(prefill);
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    expect(input.value).toBe(prefill);
    expect(composerDraft.value).toBe("");
    expect(input.selectionStart).toBe(prefill.length);
    expect(input.selectionEnd).toBe(prefill.length);
    expect(document.activeElement).toBe(input);
  });

  it("grows the compose field to fit a prefilled verse instead of staying one line tall", async () => {
    const prefill =
      "In the beginning God created the heavens and the earth. (Genesis 1:1 NIV)\n\nNow the earth was formless and empty. (Genesis 1:2 NIV)\n\n";
    const composerDraft = signal(prefill);
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;
    const restoreScrollHeight = mockTextareaScrollHeightByLineCount();

    try {
      await act(async () => {
        render(<ChatView chat={chat} state={state} />, container);
        await Promise.resolve();
      });

      const input = container.querySelector<HTMLTextAreaElement>(
        ".sb-chat-view-input"
      )!;
      const height = parseFloat(input.style.height);
      expect(height).toBeGreaterThan(21);
    } finally {
      restoreScrollHeight();
    }
  });

  it("does not change the empty compose field, and restores it after sending a prefilled Ask AI message", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const composerDraft = signal("");
    const chat = createMockChatSession({ sendMessage });
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;
    const restoreScrollHeight = mockTextareaScrollHeightByLineCount();

    try {
      await act(async () => {
        render(<ChatView chat={chat} state={state} />, container);
        await Promise.resolve();
      });

      const input = container.querySelector<HTMLTextAreaElement>(
        ".sb-chat-view-input"
      )!;
      const sendButton =
        container.querySelector<HTMLButtonElement>(".sb-chat-view-send")!;

      // Existing empty-chat flow: one-line field, send stays disabled.
      expect(input.value).toBe("");
      expect(input.rows).toBe(1);
      expect(input.style.height).toBe("");
      expect(sendButton.disabled).toBe(true);

      const prefill =
        "In the beginning God created the heavens and the earth. (Genesis 1:1 NIV)\n\n";
      await act(async () => {
        composerDraft.value = prefill;
        await Promise.resolve();
      });

      expect(input.value).toBe(prefill);
      expect(parseFloat(input.style.height)).toBeGreaterThan(21);
      expect(sendButton.disabled).toBe(false);

      typeIntoInput(input, `${prefill}What does this mean?`);
      expect(input.value).toBe(`${prefill}What does this mean?`);

      await act(async () => {
        submitForm(container);
        await Promise.resolve();
      });

      expect(sendMessage).toHaveBeenCalledWith({
        type: "text",
        text: "In the beginning God created the heavens and the earth. (Genesis 1:1 NIV)\n\nWhat does this mean?",
      });
      expect(input.value).toBe("");
      expect(input.style.height).toBe("");
      expect(sendButton.disabled).toBe(true);
    } finally {
      restoreScrollHeight();
    }
  });

  it("still lets a user type and send without Ask AI, without leaving the field stuck tall", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const chat = createMockChatSession({ sendMessage });
    const state = createMockState();
    const restoreScrollHeight = mockTextareaScrollHeightByLineCount();

    try {
      await act(async () => {
        render(<ChatView chat={chat} state={state} />, container);
        await Promise.resolve();
      });

      const input = container.querySelector<HTMLTextAreaElement>(
        ".sb-chat-view-input"
      )!;
      expect(input.style.height).toBe("");

      typeIntoInput(input, "Hello");
      await act(async () => {
        submitForm(container);
        await Promise.resolve();
      });

      expect(sendMessage).toHaveBeenCalledWith({ type: "text", text: "Hello" });
      expect(input.value).toBe("");
      expect(input.style.height).toBe("");
    } finally {
      restoreScrollHeight();
    }
  });

  it("does not steal focus on mobile when applying a composerDraft prefill", async () => {
    const prefill = "In the beginning. (Genesis 1:1 NIV)\n\n";
    const composerDraft = signal(prefill);
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(true),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    expect(input.value).toBe(prefill);
    expect(document.activeElement).not.toBe(input);
    expect(
      container
        .querySelector(".sb-chat-view-input-wrap")
        ?.classList.contains("sb-chat-view-input-wrap--hint")
    ).toBe(false);
  });

  it("applies a composerDraft that arrives after ChatView is already mounted", async () => {
    const composerDraft = signal("");
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    expect(input.value).toBe("");

    const prefill = "The LORD is my shepherd. (Psalms 23:1 NIV)\n\n";
    await act(async () => {
      composerDraft.value = prefill;
      await Promise.resolve();
    });

    expect(input.value).toBe(prefill);
    expect(composerDraft.value).toBe("");
    expect(input.selectionStart).toBe(prefill.length);
  });

  it("ignores an empty composerDraft so typed text is not wiped", async () => {
    const composerDraft = signal("");
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "My question");

    await act(async () => {
      composerDraft.value = "";
      await Promise.resolve();
    });

    expect(input.value).toBe("My question");
  });

  it("merges a later composerDraft with typed text instead of replacing it", async () => {
    const firstPrefill = "For God so loved the world. (John 3:16 NIV)\n\n";
    const composerDraft = signal(firstPrefill);
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    expect(input.value).toBe(firstPrefill);

    const typedQuestion = "how does this connect to";
    typeIntoInput(input, `${firstPrefill}${typedQuestion}`);

    const secondPrefill = "The LORD is my shepherd. (Psalms 23:1 NIV)\n\n";
    await act(async () => {
      composerDraft.value = secondPrefill;
      await Promise.resolve();
    });

    expect(input.value).toContain(typedQuestion);
    expect(input.value).toBe(
      `${firstPrefill}${typedQuestion}\n\n${secondPrefill}`
    );
    expect(composerDraft.value).toBe("");
  });

  it("keeps typed text after ChatView unmounts and remounts", async () => {
    const chat = createMockChatSession();
    const state = createMockState();

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, "how does this connect to");

    await act(async () => {
      render(null, container);
    });

    expect(chat.unsentDraft.value).toBe("how does this connect to");

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const remountedInput = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    expect(remountedInput.value).toBe("how does this connect to");
  });

  it("appends Ask AI verse text after typed text when the chat was closed", async () => {
    const composerDraft = signal("");
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    const typedQuestion = "how does this connect to";
    typeIntoInput(input, typedQuestion);

    await act(async () => {
      render(null, container);
    });

    const versePrefill =
      'God called the firmament "sky." (Genesis 1:8 AAB)\n\n';
    await act(async () => {
      composerDraft.value = versePrefill;
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const remountedInput = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    expect(remountedInput.value).toContain(typedQuestion);
    expect(remountedInput.value).toBe(`${typedQuestion}\n\n${versePrefill}`);
    expect(composerDraft.value).toBe("");
  });

  it("sends a prefilled verse plus the user's question on submit", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const prefill = "Jesus wept. (John 11:35 NIV)\n\n";
    const composerDraft = signal(prefill);
    const chat = createMockChatSession({ sendMessage });
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
      chats: { composerDraft },
    } as unknown as SeedBibleState;

    await act(async () => {
      render(<ChatView chat={chat} state={state} />, container);
      await Promise.resolve();
    });

    const input = container.querySelector<HTMLTextAreaElement>(
      ".sb-chat-view-input"
    )!;
    typeIntoInput(input, `${prefill}What does this mean?`);

    await act(async () => {
      submitForm(container);
      await Promise.resolve();
    });

    expect(sendMessage).toHaveBeenCalledWith({
      type: "text",
      text: "Jesus wept. (John 11:35 NIV)\n\nWhat does this mean?",
    });
    expect(input.value).toBe("");
  });

  it("still renders when chats.composerDraft is missing from the mock", () => {
    const chat = createMockChatSession();
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
      },
    } as unknown as SeedBibleState;

    expect(() => {
      act(() => {
        render(<ChatView chat={chat} state={state} />, container);
      });
    }).not.toThrow();

    expect(
      container.querySelector<HTMLTextAreaElement>(".sb-chat-view-input")?.value
    ).toBe("");
  });

  function renderSuggestionBanner(
    books: { id: string }[],
    options: {
      hasTab?: boolean;
      booksError?: boolean;
      selectError?: boolean;
      unavailable?: string | null;
    } = {}
  ) {
    const translationId = signal("eng_bsb");
    const selectTranslationAndChapter = vi.fn(async () => {
      if (options.selectError) {
        throw new Error("offline");
      }
      translationId.value = "fra_lsg";
    });
    const selectTranslation = vi.fn(async () => {
      translationId.value = "fra_lsg";
    });
    const appendMessage = vi.fn();
    const suggestion = signal<TranslationSuggestion | null>({
      id: "fra_lsg",
      label: "Louis Segond (LSG)",
      shortName: "LSG",
      unavailable: options.unavailable ?? null,
    });
    const chat = createMockChatSession({
      appendMessage,
      translationSuggestion: suggestion,
      participants: signal([createMockParticipant({ id: "me", isSelf: true })]),
    });
    const readingState = {
      translationId,
      bookId: signal("JHN"),
      chapterNumber: signal(3),
      selectTranslation,
      selectTranslationAndChapter,
    };
    const state = {
      app: {
        openVerseReference: vi.fn().mockResolvedValue(undefined),
        isMobile: signal(false),
        selectedTab: signal(options.hasTab === false ? null : { readingState }),
      },
      bibleData: {
        getTranslationBooks: options.booksError
          ? vi.fn().mockRejectedValue(new Error("offline"))
          : vi.fn().mockResolvedValue({ books }),
      },
      chats: {
        composerDraft: signal(""),
      },
    } as unknown as SeedBibleState;

    act(() => {
      render(<ChatView chat={chat} state={state} />, container);
    });

    return {
      selectTranslation,
      selectTranslationAndChapter,
      appendMessage,
      suggestion,
      chat,
    };
  }

  function clickBannerButton(label: string) {
    const button = [
      ...container.querySelectorAll<HTMLButtonElement>(
        ".sb-chat-view-translation-banner button"
      ),
    ].find((entry) => entry.textContent === label);
    if (!button) {
      throw new Error(`No banner button labeled ${label}`);
    }
    button.click();
  }

  it("shows one switch question above the chat", () => {
    renderSuggestionBanner([{ id: "JHN" }]);

    expect(
      container.querySelector(".sb-chat-view-translation-banner-text")
        ?.textContent
    ).toBe("Switch to Louis Segond (LSG)?");
    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(
        ".sb-chat-view-translation-banner button"
      ),
    ].map((button) => button.textContent);
    expect(buttons).toEqual(["Switch", "Dismiss"]);
    expect(container.querySelector(".sb-chat-view-choices")).toBeNull();
  });

  it("says when the request is only a closest match", () => {
    renderSuggestionBanner([{ id: "JHN" }], { unavailable: "NIV" });

    expect(
      container.querySelector(".sb-chat-view-translation-banner-text")
        ?.textContent
    ).toBe("NIV isn't available. Closest match: LSG.");
  });

  it("asks to switch when the missing name is only a brace", () => {
    renderSuggestionBanner([{ id: "JHN" }], { unavailable: "}" });

    expect(
      container.querySelector(".sb-chat-view-translation-banner-text")
        ?.textContent
    ).toBe("Switch to Louis Segond (LSG)?");
  });

  it("switches the open tab and records that in the chat", async () => {
    const {
      selectTranslationAndChapter,
      selectTranslation,
      appendMessage,
      suggestion,
    } = renderSuggestionBanner([{ id: "JHN" }]);

    await act(async () => {
      clickBannerButton("Switch");
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(selectTranslationAndChapter).toHaveBeenCalledWith(
      "fra_lsg",
      "JHN",
      3
    );
    expect(selectTranslation).not.toHaveBeenCalled();
    expect(suggestion.value).toBeNull();
    expect(appendMessage).toHaveBeenCalledWith(
      { type: "text", text: "User switched to LSG" },
      ["me"]
    );
    expect(
      container.querySelector(".sb-chat-view-translation-banner")
    ).toBeNull();
  });

  it("opens the translation's first book when the current chapter is not in it", async () => {
    const { selectTranslation, selectTranslationAndChapter, appendMessage } =
      renderSuggestionBanner([{ id: "MAT" }]);

    await act(async () => {
      clickBannerButton("Switch");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(selectTranslation).toHaveBeenCalledWith("fra_lsg");
    expect(selectTranslationAndChapter).not.toHaveBeenCalled();
    expect(appendMessage).toHaveBeenCalledWith(
      { type: "text", text: "User switched to LSG" },
      ["me"]
    );
  });

  it("leaves the banner up and does not record a switch when there is no open tab", async () => {
    const {
      selectTranslation,
      selectTranslationAndChapter,
      appendMessage,
      suggestion,
    } = renderSuggestionBanner([{ id: "JHN" }], { hasTab: false });

    await act(async () => {
      clickBannerButton("Switch");
    });

    expect(selectTranslation).not.toHaveBeenCalled();
    expect(selectTranslationAndChapter).not.toHaveBeenCalled();
    expect(appendMessage).not.toHaveBeenCalled();
    expect(suggestion.value?.id).toBe("fra_lsg");
    expect(container.querySelector(".sb-chat-view-error")?.textContent).toBe(
      "Couldn't switch translation."
    );
  });

  it("shows an error when switching the translation fails", async () => {
    const { appendMessage, suggestion } = renderSuggestionBanner(
      [{ id: "JHN" }],
      { booksError: true }
    );

    await act(async () => {
      clickBannerButton("Switch");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector(".sb-chat-view-error")?.textContent).toBe(
      "Couldn't switch translation."
    );
    expect(appendMessage).not.toHaveBeenCalled();
    expect(suggestion.value?.id).toBe("fra_lsg");
  });

  it("shows an error when the reader throws while switching", async () => {
    const { appendMessage } = renderSuggestionBanner([{ id: "JHN" }], {
      selectError: true,
    });

    await act(async () => {
      clickBannerButton("Switch");
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector(".sb-chat-view-error")?.textContent).toBe(
      "Couldn't switch translation."
    );
    expect(appendMessage).not.toHaveBeenCalled();
  });

  it("dismisses the banner without changing the reader and records that", async () => {
    const {
      selectTranslation,
      selectTranslationAndChapter,
      appendMessage,
      suggestion,
    } = renderSuggestionBanner([{ id: "JHN" }]);

    await act(async () => {
      clickBannerButton("Dismiss");
    });

    expect(selectTranslation).not.toHaveBeenCalled();
    expect(selectTranslationAndChapter).not.toHaveBeenCalled();
    expect(suggestion.value).toBeNull();
    expect(appendMessage).toHaveBeenCalledWith(
      { type: "text", text: "User dismissed the suggestion" },
      ["me"]
    );
    expect(
      container.querySelector(".sb-chat-view-translation-banner")
    ).toBeNull();
  });

  describe("AI limits acknowledgment", () => {
    function renderChat(chat: ChatSession, login?: LoginManager) {
      act(() => {
        render(
          <ChatView chat={chat} state={createMockState({ login })} />,
          container
        );
      });
    }

    function aiChat(
      options: {
        messages?: ParsedChatTextMessage[];
        id?: string;
      } = {}
    ) {
      const self = createMockParticipant({
        id: "self",
        name: "Me",
        isSelf: true,
      });
      const ai = createAiParticipant();
      const participants = [self, ai];
      return createMockChatSession({
        id: options.id ?? "chat-1",
        parsedMessages: signal(options.messages ?? []),
        participants: signal(participants),
        totalParticipants: signal(participants),
        sendMessage: vi.fn().mockResolvedValue(undefined),
      });
    }

    function composeInput() {
      return container.querySelector<HTMLTextAreaElement>(
        ".sb-chat-view-input"
      )!;
    }

    it("replaces the empty state in a first AI chat and disables the message box", () => {
      const login = signedInLogin();
      renderChat(aiChat(), login);

      const notice = container.querySelector(".sb-chat-ai-limits");
      expect(notice).not.toBeNull();
      expect(
        container.querySelector(".sb-chat-view-messages")?.contains(notice)
      ).toBe(true);
      expect(
        container.querySelector(
          ".sb-chat-view-compose-shell .sb-chat-ai-limits"
        )
      ).toBeNull();
      expect(container.querySelector(".sb-empty-state")).toBeNull();
      expect(container.textContent).not.toContain("Start a conversation");
      expect(notice?.textContent).toContain("Before you chat with AI");
      expect(notice?.querySelectorAll("li")).toHaveLength(4);
      expect(composeInput().disabled).toBe(true);
      expect(
        container.querySelector<HTMLButtonElement>(".sb-chat-view-send")!
          .disabled
      ).toBe(true);
    });

    it("shows the confirmation as a labelled button in the tab order", () => {
      const login = signedInLogin();
      renderChat(aiChat(), login);

      const button = container.querySelector<HTMLButtonElement>(
        "#sb-ai-limits-confirm"
      )!;
      expect(button.tagName).toBe("BUTTON");
      expect(button.type).toBe("button");
      expect(button.disabled).toBe(false);
      expect(button.textContent).toBe(
        "I understand that AI can make mistakes and isn't a substitute for studying the Bible myself."
      );
      act(() => {
        button.focus();
      });
      expect(document.activeElement).toBe(button);
    });

    it("hides the acknowledgment and enables the message box once the button is pressed", async () => {
      const login = signedInLogin({ fontSize: "L" });
      const chat = aiChat();
      renderChat(chat, login);

      confirmAiLimitsAcknowledgment(container);

      expect(container.querySelector(".sb-chat-ai-limits")).toBeNull();
      expect(container.textContent).toContain("Start a conversation");
      expect(composeInput().disabled).toBe(false);
      expect(login.profile.value?.config).toEqual({
        fontSize: "L",
        [PROFILE_AI_LIMITS_ACKNOWLEDGMENT]: {
          version: AI_LIMITS_ACKNOWLEDGMENT_VERSION,
        },
      });

      typeIntoInput(composeInput(), "What does this verse mean?");
      await act(async () => {
        submitForm(container);
        await Promise.resolve();
      });
      expect(chat.sendMessage).toHaveBeenCalledWith({
        type: "text",
        text: "What does this verse mean?",
      });
    });

    it("does not send while the acknowledgment is still unconfirmed", async () => {
      const login = signedInLogin();
      const chat = aiChat();
      renderChat(chat, login);

      typeIntoInput(composeInput(), "Hello");
      pressKey(composeInput(), "Enter");
      await act(async () => {
        submitForm(container);
        await Promise.resolve();
      });

      expect(chat.sendMessage).not.toHaveBeenCalled();
    });

    describe("with a message on its way from Ask AI", () => {
      const question = { type: "text", text: "why did Jesus weep" };

      const flush = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });

      async function openWithQuestion(chat: ChatSession, login?: LoginManager) {
        const state = createMockState({
          login,
          outgoingMessage: { chatId: "chat-1", text: question.text },
        });
        await act(async () => {
          render(<ChatView chat={chat} state={state} />, container);
        });
        await flush();
        return state;
      }

      function acceptedLogin() {
        return signedInLogin({
          [PROFILE_AI_LIMITS_ACKNOWLEDGMENT]: {
            version: AI_LIMITS_ACKNOWLEDGMENT_VERSION,
          },
        });
      }

      it("sends it once, leaving what was already typed in the box", async () => {
        const chat = aiChat();
        chat.unsentDraft.value = "half a thought";
        const state = await openWithQuestion(chat, acceptedLogin());

        expect(chat.sendMessage).toHaveBeenCalledTimes(1);
        expect(chat.sendMessage).toHaveBeenCalledWith(question);
        expect(composeInput().value).toBe("half a thought");

        await act(async () => render(null, container));
        await act(async () => {
          render(<ChatView chat={chat} state={state} />, container);
        });
        expect(chat.sendMessage).toHaveBeenCalledTimes(1);
      });

      it("holds it in the message box until the acknowledgment is accepted, then sends it", async () => {
        const chat = aiChat();
        await openWithQuestion(chat, signedInLogin());
        expect(chat.sendMessage).not.toHaveBeenCalled();
        expect(composeInput().value).toBe(question.text);

        confirmAiLimitsAcknowledgment(container);
        await flush();

        expect(chat.sendMessage).toHaveBeenCalledTimes(1);
        expect(chat.sendMessage).toHaveBeenCalledWith(question);
        expect(composeInput().value).toBe("");
      });

      it("sends only the question, keeping text that was already in the box or arrives meanwhile", async () => {
        const chat = aiChat();
        chat.unsentDraft.value = "John 11:35";
        const state = await openWithQuestion(chat, signedInLogin());
        expect(composeInput().value).toBe(`John 11:35\n\n${question.text}`);

        act(() => {
          state.chats.composerDraft.value = "John 11:36";
        });
        await flush();
        confirmAiLimitsAcknowledgment(container);
        await flush();

        expect(chat.sendMessage).toHaveBeenCalledTimes(1);
        expect(chat.sendMessage).toHaveBeenCalledWith(question);
        expect(composeInput().value).toBe("John 11:35\n\nJohn 11:36");
      });

      it("keeps the earlier text and the question when the chat is closed without accepting", async () => {
        const chat = aiChat();
        chat.unsentDraft.value = "John 11:35";
        await openWithQuestion(chat, signedInLogin());

        await act(async () => render(null, container));

        expect(chat.sendMessage).not.toHaveBeenCalled();
        expect(chat.unsentDraft.value).toBe(`John 11:35\n\n${question.text}`);
      });

      it.each([
        { isMobile: false, focused: true },
        { isMobile: true, focused: false },
      ])(
        "moves focus to the message box of a chat that's already open, except on phones (phone: $isMobile)",
        async ({ isMobile, focused }) => {
          const chat = aiChat();
          const state = createMockState({ login: acceptedLogin(), isMobile });
          await act(async () => {
            render(<ChatView chat={chat} state={state} />, container);
          });
          composeInput().blur();

          act(() => {
            state.chats.outgoingMessage.value = {
              chatId: "chat-1",
              text: question.text,
            };
          });
          await flush();

          expect(chat.sendMessage).toHaveBeenCalledWith(question);
          expect(document.activeElement === composeInput()).toBe(focused);
        }
      );

      it("doesn't send it later if the chat was closed without accepting", async () => {
        const chat = aiChat();
        const login = signedInLogin();
        const state = await openWithQuestion(chat, login);
        await act(async () => render(null, container));
        await act(async () => {
          render(<ChatView chat={chat} state={state} />, container);
        });

        confirmAiLimitsAcknowledgment(container);
        await flush();

        expect(chat.sendMessage).not.toHaveBeenCalled();
        expect(composeInput().value).toBe(question.text);
      });

      it("puts it in the message box with the error when it can't be sent", async () => {
        const chat = aiChat();
        vi.mocked(chat.sendMessage).mockRejectedValue(new Error("offline"));
        await openWithQuestion(chat, acceptedLogin());

        expect(composeInput().value).toBe(question.text);
        expect(container.textContent).toContain("offline");
      });

      it("leaves it for the chat it's meant for", async () => {
        const chat = aiChat({ id: "chat-2" });
        const state = await openWithQuestion(chat, acceptedLogin());

        expect(chat.sendMessage).not.toHaveBeenCalled();
        expect(state.chats.outgoingMessage.value?.chatId).toBe("chat-1");
      });
    });

    it("does not show the acknowledgment again for another agent on the same account", () => {
      const login = signedInLogin();
      renderChat(aiChat({ id: "chat-1" }), login);
      confirmAiLimitsAcknowledgment(container);

      act(() => {
        render(null, container);
      });

      const self = createMockParticipant({
        id: "self",
        name: "Me",
        isSelf: true,
      });
      const otherAgent = createAiParticipant({
        id: "ai-2",
        name: "Scholar",
        providerId: "provider-2",
      });
      renderChat(
        createMockChatSession({
          id: "chat-2",
          parsedMessages: signal([]),
          participants: signal([self, otherAgent]),
          totalParticipants: signal([self, otherAgent]),
        }),
        login
      );

      expect(container.querySelector(".sb-chat-ai-limits")).toBeNull();
      expect(composeInput().disabled).toBe(false);
      expect(container.textContent).toContain("Start a conversation");
    });

    it("remembers a signed-out acknowledgment on this device", () => {
      const login = createMockLogin();
      renderChat(aiChat(), login);
      confirmAiLimitsAcknowledgment(container);

      expect(login.profile.value).toBeNull();
      expect(login.localConfig.value[PROFILE_AI_LIMITS_ACKNOWLEDGMENT]).toEqual(
        {
          version: AI_LIMITS_ACKNOWLEDGMENT_VERSION,
        }
      );

      act(() => {
        render(null, container);
      });
      renderChat(aiChat({ id: "chat-2" }), login);

      expect(container.querySelector(".sb-chat-ai-limits")).toBeNull();
      expect(composeInput().disabled).toBe(false);
    });

    it("does not treat a device-local acknowledgment as acceptance for a signed-in account", () => {
      const login = signedInLogin(
        {},
        {
          [PROFILE_AI_LIMITS_ACKNOWLEDGMENT]: {
            version: AI_LIMITS_ACKNOWLEDGMENT_VERSION,
          },
        }
      );
      renderChat(aiChat(), login);

      expect(container.querySelector(".sb-chat-ai-limits")).not.toBeNull();
      expect(composeInput().disabled).toBe(true);
    });

    it("never shows the acknowledgment in a chat with only people", () => {
      const login = signedInLogin();
      const self = createMockParticipant({
        id: "self",
        name: "Me",
        isSelf: true,
      });
      const alice = createMockParticipant({
        id: "alice",
        name: "Alice",
        isSelf: false,
      });
      renderChat(
        createMockChatSession({
          parsedMessages: signal([]),
          participants: signal([self, alice]),
          totalParticipants: signal([self, alice]),
        }),
        login
      );

      expect(container.querySelector(".sb-chat-ai-limits")).toBeNull();
      expect(container.textContent).toContain("Start a conversation");
      expect(composeInput().disabled).toBe(false);
    });

    it("shows the acknowledgment above the message box when the chat already has messages", () => {
      const login = signedInLogin();
      const message = createMockMessage({
        text: "Hello from earlier",
        parts: ["Hello from earlier"],
      });
      renderChat(aiChat({ messages: [message] }), login);

      const notice = container.querySelector(".sb-chat-ai-limits");
      const compose = container.querySelector(".sb-chat-view-compose")!;
      expect(notice).not.toBeNull();
      expect(
        container.querySelector(".sb-chat-view-messages")?.contains(notice)
      ).toBe(false);
      expect(
        container.querySelector(".sb-chat-view-compose-shell")?.contains(notice)
      ).toBe(true);
      expect(
        notice!.compareDocumentPosition(compose) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).not.toBe(0);
      expect(container.textContent).toContain("Hello from earlier");
      expect(container.querySelector(".sb-empty-state")).toBeNull();
      expect(composeInput().disabled).toBe(true);
    });

    it("shows the acknowledgment above the message box when an AI joins an existing conversation", () => {
      const login = signedInLogin();
      const self = createMockParticipant({
        id: "self",
        name: "Me",
        isSelf: true,
      });
      const alice = createMockParticipant({
        id: "alice",
        name: "Alice",
        isSelf: false,
      });
      const message = createMockMessage({
        authors: ["alice"],
        text: "Hello everyone",
        parts: ["Hello everyone"],
      });
      const totalParticipants = signal<ChatParticipant[]>([self, alice]);
      const chat = createMockChatSession({
        parsedMessages: signal([message]),
        participants: signal([self, alice]),
        totalParticipants,
        getMessageAuthors: vi.fn().mockReturnValue([alice]),
      });
      renderChat(chat, login);

      expect(container.querySelector(".sb-chat-ai-limits")).toBeNull();
      expect(composeInput().disabled).toBe(false);

      act(() => {
        totalParticipants.value = [
          self,
          alice,
          createAiParticipant({ isActive: false }),
        ];
      });

      const notice = container.querySelector(".sb-chat-ai-limits");
      expect(notice).not.toBeNull();
      expect(
        container.querySelector(".sb-chat-view-messages")?.contains(notice)
      ).toBe(false);
      expect(container.textContent).toContain("Hello everyone");
      expect(composeInput().disabled).toBe(true);
    });

    it("stays hidden when this account already accepted the current version", () => {
      const login = signedInLogin({
        [PROFILE_AI_LIMITS_ACKNOWLEDGMENT]: {
          version: AI_LIMITS_ACKNOWLEDGMENT_VERSION,
        },
      });
      renderChat(aiChat(), login);

      expect(container.querySelector(".sb-chat-ai-limits")).toBeNull();
      expect(container.textContent).toContain("Start a conversation");
      expect(composeInput().disabled).toBe(false);
    });

    it("shows the acknowledgment again when the saved version is older than the current one", () => {
      const login = signedInLogin({
        [PROFILE_AI_LIMITS_ACKNOWLEDGMENT]: {
          version: AI_LIMITS_ACKNOWLEDGMENT_VERSION - 1,
        },
      });
      renderChat(aiChat(), login);

      expect(container.querySelector(".sb-chat-ai-limits")).not.toBeNull();
      expect(composeInput().disabled).toBe(true);
    });

    it("keeps the message box disabled until the profile has loaded for a signed-in account", () => {
      const login = createMockLogin({ userId: "user-1", profile: null });
      renderChat(aiChat(), login);

      expect(container.querySelector(".sb-chat-ai-limits")).not.toBeNull();
      expect(composeInput().disabled).toBe(true);
    });
  });
});
