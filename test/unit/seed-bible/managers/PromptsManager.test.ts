// @vitest-environment jsdom
import { signal } from "@preact/signals";
import {
  createPromptsManager,
  FOLLOW_UP_DELAY_MS,
  SUGGESTION_DELAY_MS,
  type FollowUpId,
  type SuggestionId,
} from "@packages/seed-bible/seed-bible/managers/PromptsManager";

/** A pop-up that is simply open or closed, and counts how often it opened. */
function popUp(hasSomethingToAsk = true) {
  const visible = signal(false);
  return {
    opened: 0,
    get visible() {
      return visible.value;
    },
    answer: () => {
      visible.value = false;
    },
    prompt() {
      return {
        open: () => {
          if (!hasSomethingToAsk) return false;
          this.opened += 1;
          visible.value = true;
          return true;
        },
        isOpen: () => visible.value,
      };
    },
  };
}

function setUp() {
  const busy = signal(false);
  const reading = signal(true);
  const prompts = createPromptsManager({
    isScreenBusy: () => busy.value,
    canSuggest: () => reading.value,
  });
  return {
    busy,
    reading,
    prompts,
    suggest(id: SuggestionId, hasSomethingToAsk = true) {
      const it = popUp(hasSomethingToAsk);
      prompts.suggest({ id, ...it.prompt() });
      return it;
    },
    /** One that can be taken down to make room, as the corner cards can. */
    suggestCard(id: SuggestionId) {
      const it = popUp();
      prompts.suggest({ id, ...it.prompt(), close: it.answer });
      return it;
    },
    followUp(id: FollowUpId, trigger?: string) {
      const it = popUp();
      const onSkipped = vi.fn();
      prompts.followUp({ id, trigger, ...it.prompt(), onSkipped });
      return Object.assign(it, { onSkipped });
    },
  };
}

describe("PromptsManager", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers({ now: new Date(2026, 5, 1, 9) });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("suggestions", () => {
    it("shows nothing before the app has started", () => {
      const { prompts, suggest } = setUp();
      const install = suggest("install-app");

      vi.advanceTimersByTime(SUGGESTION_DELAY_MS * 2);
      expect(install.visible).toBe(false);

      prompts.start();
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(install.visible).toBe(true);
    });

    it("shows only the first that applies, and nothing once it's answered", () => {
      const { prompts, suggest } = setUp();
      prompts.start();
      // Put forward out of order, with the first having nothing to ask.
      const christmas = suggest("christmas-theme");
      const install = suggest("install-app");
      const tutorial = suggest("tutorial-offer", false);

      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(prompts.active.value).toBe("install-app");
      expect(tutorial.visible).toBe(false);

      install.answer();
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS * 10);
      expect(prompts.active.value).toBeNull();
      expect(christmas.opened).toBe(0);
    });

    it("puts an extension's suggestion after the app's own", () => {
      const { prompts, suggest } = setUp();
      prompts.start();
      suggest("ext_example");
      suggest("christmas-theme");

      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);

      expect(prompts.active.value).toBe("christmas-theme");
    });

    it("considers one that arrives late, if nothing has popped up yet", () => {
      const { prompts, suggest } = setUp();
      prompts.start();
      suggest("install-app", false);
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);

      const late = suggest("ext_example");
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);

      expect(late.visible).toBe(true);
    });

    it.each(["busy", "reading"] as const)(
      "starts the wait over when the reader stops being free (%s)",
      (name) => {
        const context = setUp();
        const { prompts, suggest } = context;
        prompts.start();
        const install = suggest("install-app");

        vi.advanceTimersByTime(SUGGESTION_DELAY_MS - 1);
        const free = context[name].value;
        context[name].value = !free;
        vi.advanceTimersByTime(SUGGESTION_DELAY_MS * 2);
        expect(install.visible).toBe(false);

        context[name].value = free;
        vi.advanceTimersByTime(SUGGESTION_DELAY_MS - 1);
        expect(install.visible).toBe(false);
        vi.advanceTimersByTime(1);
        expect(install.visible).toBe(true);
      }
    );

    it("doesn't follow a pop-up that answered something the user did", () => {
      const { prompts, suggest, followUp } = setUp();
      prompts.start();
      const install = suggest("install-app");

      const recovery = followUp("offline-recovery");
      expect(recovery.visible).toBe(true);
      recovery.answer();

      vi.advanceTimersByTime(SUGGESTION_DELAY_MS * 2);
      expect(install.visible).toBe(false);
    });

    it("shows none once the visit's suggestion has been given up", () => {
      const { prompts, suggest } = setUp();
      prompts.start();
      const before = suggest("install-app");
      prompts.endSuggestions();
      const after = suggest("christmas-theme");

      vi.advanceTimersByTime(SUGGESTION_DELAY_MS * 2);

      expect(before.opened + after.opened).toBe(0);
    });

    it("shows one a day, and doesn't count a day that had nothing to ask", () => {
      const visit = (hasSomethingToAsk = true) => {
        const { prompts, suggest } = setUp();
        prompts.start();
        const christmas = suggest("christmas-theme", hasSomethingToAsk);
        vi.advanceTimersByTime(SUGGESTION_DELAY_MS * 2);
        return christmas.visible;
      };

      expect(visit(false)).toBe(false);
      expect(visit()).toBe(true);
      expect(visit()).toBe(false);

      vi.setSystemTime(new Date(2026, 5, 1, 23, 50));
      expect(visit()).toBe(false);
      // The next day, though not yet 24 hours later.
      vi.setSystemTime(new Date(2026, 5, 2, 7));
      expect(visit()).toBe(true);
    });

    it("still answers what the user does on a day that had its suggestion", () => {
      const first = setUp();
      first.prompts.start();
      first.suggest("install-app");
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);

      const second = setUp();
      second.prompts.start();

      expect(second.followUp("offline-recovery").visible).toBe(true);
    });

    it("allows one setup suggestion after the tour, and only a setup one", () => {
      const { prompts, suggest } = setUp();
      prompts.start();
      const tutorial = suggest("tutorial-offer");
      const christmas = suggest("christmas-theme");
      const download = suggest("offline-download");
      const install = suggest("install-app", false);
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      tutorial.answer();

      prompts.suggestSetup();
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(prompts.active.value).toBe("offline-download");

      download.answer();
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS * 10);
      expect(prompts.active.value).toBeNull();
      expect(christmas.opened + install.opened).toBe(0);
    });

    it("offers setup after a tour begun on a day that had its suggestion", () => {
      const first = setUp();
      first.prompts.start();
      first.suggest("tutorial-offer");
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);

      const { prompts, suggest } = setUp();
      prompts.start();
      const install = suggest("install-app");
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(install.visible).toBe(false);

      prompts.suggestSetup();
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(install.visible).toBe(true);
    });

    it("can be withdrawn, before or after it is shown", () => {
      const { prompts } = setUp();
      prompts.start();
      const early = popUp();
      prompts.suggest({ id: "ext_early", ...early.prompt() })();
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(early.opened).toBe(0);

      const shown = popUp();
      const withdraw = prompts.suggest({
        id: "ext_shown",
        ...shown.prompt(),
        close: shown.answer,
      });
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(shown.visible).toBe(true);
      withdraw();
      expect(shown.visible).toBe(false);
    });
  });

  describe("follow-ups", () => {
    it("shows one of the several that follow from signing in", () => {
      const { prompts, followUp } = setUp();
      prompts.start();
      const name = followUp("display-name", "sign-in-1");
      const adopt = followUp("adopt-device-content", "sign-in-1");

      vi.advanceTimersByTime(FOLLOW_UP_DELAY_MS);
      expect(prompts.active.value).toBe("adopt-device-content");
      expect(name.onSkipped).toHaveBeenCalledTimes(1);

      adopt.answer();
      // Including one that only turns up afterwards.
      const late = followUp("display-name", "sign-in-1");
      vi.advanceTimersByTime(FOLLOW_UP_DELAY_MS * 10);
      expect(late.onSkipped).toHaveBeenCalledTimes(1);
      expect(name.opened + late.opened).toBe(0);
    });

    it("asks again for a new sign-in", () => {
      const { prompts, followUp } = setUp();
      prompts.start();
      const one = followUp("display-name", "sign-in-1");
      vi.advanceTimersByTime(FOLLOW_UP_DELAY_MS);
      one.answer();
      const two = followUp("display-name", "sign-in-2");
      vi.advanceTimersByTime(FOLLOW_UP_DELAY_MS);
      expect(two.visible).toBe(true);
    });

    it("waits for the sign-in dialog to close", () => {
      const { busy, prompts, followUp } = setUp();
      prompts.start();
      busy.value = true;
      const adopt = followUp("adopt-device-content", "sign-in-1");

      vi.advanceTimersByTime(FOLLOW_UP_DELAY_MS * 10);
      expect(adopt.visible).toBe(false);

      busy.value = false;
      vi.advanceTimersByTime(FOLLOW_UP_DELAY_MS);
      expect(adopt.visible).toBe(true);
    });

    it("skips one that doesn't wait when a dialog is up", () => {
      const { busy, prompts, followUp } = setUp();
      prompts.start();
      busy.value = true;

      const language = followUp("ui-language-switch");
      busy.value = false;
      vi.advanceTimersByTime(FOLLOW_UP_DELAY_MS * 10);

      expect(language.onSkipped).toHaveBeenCalledTimes(1);
      expect(language.opened).toBe(0);
    });

    it("replaces a card nobody has answered, rather than joining it", () => {
      const { prompts, suggestCard, followUp } = setUp();
      prompts.start();
      const tutorial = suggestCard("tutorial-offer");
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(tutorial.visible).toBe(true);

      const recovery = followUp("offline-recovery");

      expect(recovery.visible).toBe(true);
      expect(tutorial.visible).toBe(false);
      expect(prompts.active.value).toBe("offline-recovery");
    });

    it("doesn't replace another follow-up, or a suggestion that covers the page", () => {
      const first = setUp();
      first.prompts.start();
      first.followUp("offline-recovery");
      expect(first.followUp("ui-language-switch").opened).toBe(0);

      const second = setUp();
      second.prompts.start();
      const install = second.suggest("install-app");
      vi.advanceTimersByTime(SUGGESTION_DELAY_MS);
      expect(second.followUp("ui-language-switch").opened).toBe(0);
      expect(install.visible).toBe(true);
    });
  });
});
