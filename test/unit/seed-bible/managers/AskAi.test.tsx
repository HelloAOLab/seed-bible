import { render } from "preact";
import { act } from "preact/test-utils";
import { FloatingChatPanel } from "@packages/seed-bible/seed-bible/components/FloatingReaderPanels/FloatingReaderPanels";
import {
  AI_LIMITS_ACKNOWLEDGMENT_VERSION,
  PROFILE_AI_LIMITS_ACKNOWLEDGMENT,
} from "@packages/seed-bible/seed-bible/managers/AiLimitsAcknowledgment";
import { askAi } from "@packages/seed-bible/seed-bible/managers/AskAi";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

describe("askAi", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      }
    );
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.unstubAllGlobals();
  });

  const flush = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  /** The chat panel, with two agents and the AI-limits notice accepted. */
  async function openPanel() {
    const state = await createTestSeedBibleState();
    state.login.localConfig.value = {
      [PROFILE_AI_LIMITS_ACKNOWLEDGMENT]: {
        version: AI_LIMITS_ACKNOWLEDGMENT_VERSION,
      },
    };
    for (const [id, name] of [
      ["a", "Apologist"],
      ["b", "Bonfire"],
    ] as const) {
      state.chats.registerProvider({
        id,
        name,
        supportsSharedChats: false,
        generateResponse: () => null,
      });
    }
    act(() => {
      render(<FloatingChatPanel state={state} />, container);
    });
    return state;
  }

  const ask = async (
    state: SeedBibleState,
    providerId: string,
    text: string,
    send: boolean
  ) => {
    act(() => {
      askAi({
        chats: state.chats,
        openChat: state.sidebar.openChatPanel,
        providerId,
        text,
        send,
      });
    });
    await flush();
  };
  const messageBox = () =>
    container.querySelector<HTMLTextAreaElement>(".sb-chat-view-input")!;
  const sent = (chat: { messages: { value: unknown[] } }) =>
    chat.messages.value.map((message) => (message as { text: string }).text);
  const showing = (state: SeedBibleState) => state.chats.selectedChat.value!;

  it("prefills the chosen agent's chat, not one that's already open", async () => {
    const state = await openPanel();
    await ask(state, "a", "first verse", false);
    const apologistChat = showing(state);
    expect(messageBox().value).toBe("first verse");

    await ask(state, "b", "second verse", false);

    expect(showing(state).id).not.toBe(apologistChat.id);
    expect(messageBox().value).toBe("second verse");
    expect(apologistChat.unsentDraft.value).toBe("first verse");
  });

  it("sends to the chosen agent's chat, not one that's already open", async () => {
    const state = await openPanel();
    await ask(state, "a", "first question", true);
    const apologistChat = showing(state);

    await ask(state, "b", "second question", true);

    expect(sent(apologistChat)).toEqual(["first question"]);
    expect(sent(showing(state))).toEqual(["second question"]);
  });

  it("adds to the message box of the agent's chat when it's the one open", async () => {
    const state = await openPanel();
    await ask(state, "a", "first verse", false);
    const chat = showing(state);

    await ask(state, "a", "second verse", false);

    expect(showing(state).id).toBe(chat.id);
    expect(messageBox().value).toBe("first verse\n\nsecond verse");
  });

  it.each([true, false])(
    "starts a new chat instead of using one other agents are in (send: %s)",
    async (send) => {
      const state = await openPanel();
      const both = state.chats.createLocalSession();
      both.addParticipant("a");
      both.addParticipant("b");

      await ask(state, "b", "who was Lazarus", send);

      expect(showing(state).id).not.toBe(both.id);
      expect(
        showing(state)
          .participants.value.filter((participant) => participant.isAI)
          .map((participant) => participant.id)
      ).toEqual(["b"]);
    }
  );
});
