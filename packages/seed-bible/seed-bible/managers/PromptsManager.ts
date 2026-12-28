import {
  batch,
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
} from "@preact/signals";

/**
 * How long the reader has to stay in view, with nothing over it, before a
 * suggestion appears. Long enough that a one-frame gap between panes (Today
 * closing, then Profile opening) can't trip it, and that the pop-up arrives
 * after the reader rather than in the same moment.
 */
export const SUGGESTION_DELAY_MS = 1750;

/**
 * How long a waiting follow-up lets the screen settle once it's clear. Lets
 * whatever the closing dialog leads to open first, and gathers everything one
 * action asks for, so the most important can be picked.
 */
export const FOLLOW_UP_DELAY_MS = 250;

/**
 * Every pop-up the app shows without being asked to, and the rules each one
 * follows. `docs/automated-prompts.md` describes them for people.
 *
 * - `suggestion`: the app's own idea. One per visit, at a quiet moment.
 * - `follow-up`: a response to something the user just did. One per action.
 *
 * When several are possible, the lowest `order` is shown and the rest don't
 * follow it. `waits` makes a follow-up hold on while a dialog is open; without
 * it, a follow-up that can't be shown right away isn't shown at all.
 */
export const PROMPT_RULES = {
  "tutorial-offer": { kind: "suggestion", order: 10 },
  "install-app": { kind: "suggestion", order: 20 },
  "offline-update": { kind: "suggestion", order: 30 },
  "offline-download": { kind: "suggestion", order: 40 },
  "christmas-theme": { kind: "suggestion", order: 50 },

  "adopt-device-content": { kind: "follow-up", order: 10, waits: true },
  "display-name": { kind: "follow-up", order: 20, waits: true },
  "ui-language-switch": { kind: "follow-up", order: 30, waits: false },
  "offline-recovery": { kind: "follow-up", order: 40, waits: false },
  "tutorial-tip": { kind: "follow-up", order: 50, waits: false },
} as const satisfies Record<string, PromptRule>;

type PromptRule =
  | { kind: "suggestion"; order: number }
  | { kind: "follow-up"; order: number; waits: boolean };

type PromptIdOfKind<Kind extends PromptRule["kind"]> = {
  [Id in keyof typeof PROMPT_RULES]: (typeof PROMPT_RULES)[Id]["kind"] extends Kind
    ? Id
    : never;
}[keyof typeof PROMPT_RULES];

/** An extension's own suggestion, named after the extension. Comes after the app's. */
export type ExtensionPromptId = `ext_${string}`;
export type SuggestionId = PromptIdOfKind<"suggestion"> | ExtensionPromptId;
export type FollowUpId = PromptIdOfKind<"follow-up">;

interface PromptBase {
  /**
   * Puts the pop-up on screen and returns true, or returns false when there is
   * nothing to ask after all. Anything recorded about having asked belongs in
   * here, so that a pop-up that never got its turn isn't counted as seen.
   */
  open: () => boolean;
  /** Whether it's on screen. Read reactively. */
  isOpen: () => boolean;
}

export interface Suggestion extends PromptBase {
  id: SuggestionId;
  /**
   * Takes it down unanswered, to make room for a follow-up. Leave it out for
   * one that covers the page: nothing should replace it while it's being read.
   */
  close?: () => void;
}

export interface FollowUp extends PromptBase {
  id: FollowUpId;
  /**
   * Names the action this responds to, when more than one follow-up can come
   * from it. Only one is ever shown for each trigger.
   */
  trigger?: string;
  /** Called instead of `open` having worked, when it won't be shown. */
  onSkipped?: () => void;
}

export interface PromptsManager {
  /** The automated pop-up on screen, or null. There is never more than one. */
  active: ReadonlySignal<SuggestionId | FollowUpId | null>;
  /** True while a dialog or a tour is up. Corner cards step aside for it. */
  screenBusy: ReadonlySignal<boolean>;
  /**
   * Puts a suggestion forward for this visit. It's shown at the next quiet
   * moment if it comes first among those put forward and nothing else has
   * popped up this visit; otherwise it has to be put forward again on another
   * one. Returns a function that withdraws it.
   */
  suggest: (suggestion: Suggestion) => () => void;
  /** Asks something that follows from what the user just did. */
  followUp: (followUp: FollowUp) => void;
  /**
   * Gives up this visit's suggestion, for when something else has already
   * interrupted the user, or is about to.
   */
  endSuggestions: () => void;
  /**
   * Lets waiting pop-ups appear. Called once, after the first render, so that
   * none is part of what the browser matches against the server's HTML.
   */
  start: () => void;
}

const EXTENSION_ORDER = 1000;

function orderOf(id: SuggestionId | FollowUpId): number {
  return id in PROMPT_RULES
    ? PROMPT_RULES[id as keyof typeof PROMPT_RULES].order
    : EXTENSION_ORDER;
}

const byOrder = (
  a: { id: SuggestionId | FollowUpId },
  b: { id: SuggestionId | FollowUpId }
) => orderOf(a.id) - orderOf(b.id);

/**
 * Decides which automated pop-up may be on screen, and when, so that:
 *
 * 1. there is never more than one at a time, and
 * 2. one trigger never leads to more than one. Closing a pop-up isn't a
 *    trigger, so it never brings up the next.
 *
 * Each pop-up's owner keeps its own rules about whether it has anything to ask
 * (once per device, once per season, and so on) and draws it.
 */
export function createPromptsManager(options: {
  /** Whether a dialog or a tour is up. Read reactively. */
  isScreenBusy: () => boolean;
  /**
   * Whether the user is somewhere a suggestion is welcome: reading, with
   * nothing over the reader. Read reactively.
   */
  canSuggest: () => boolean;
}): PromptsManager {
  const started = signal(false);
  const suggestionsEnded = signal(false);
  const suggestions = signal<Suggestion[]>([]);
  const waitingFollowUps = signal<FollowUp[]>([]);
  const usedTriggers = new Set<string>();

  const shown = signal<Suggestion | FollowUp | null>(null);
  const active = computed(() =>
    shown.value?.isOpen() ? shown.value.id : null
  );
  const screenBusy = computed(options.isScreenBusy);
  const canSuggest = computed(options.canSuggest);

  const endSuggestions = () => {
    batch(() => {
      suggestionsEnded.value = true;
      suggestions.value = [];
    });
  };

  const show = (prompt: Suggestion | FollowUp): boolean =>
    batch(() => {
      if (!prompt.open()) {
        return false;
      }
      shown.value = prompt;
      endSuggestions();
      return true;
    });

  /** Whether the pop-up on screen, if any, may give way to a follow-up. */
  const canMakeRoom = () => {
    const current = shown.value;
    return !current?.isOpen() || ("close" in current && !!current.close);
  };

  const makeRoom = () => {
    const current = shown.peek();
    if (current && "close" in current && current.isOpen()) {
      current.close?.();
    }
  };

  const readyToSuggest = computed(
    () =>
      started.value &&
      !suggestionsEnded.value &&
      active.value === null &&
      waitingFollowUps.value.length === 0 &&
      !screenBusy.value &&
      canSuggest.value
  );

  effect(() => {
    if (!readyToSuggest.value || suggestions.value.length === 0) {
      return;
    }
    const timer = setTimeout(() => {
      const candidates = [...suggestions.peek()].sort(byOrder);
      // The ones that had nothing to ask don't stay to ask later: only a
      // suggestion put forward after this gets another look.
      suggestions.value = [];
      candidates.some(show);
    }, SUGGESTION_DELAY_MS);
    return () => clearTimeout(timer);
  });

  const readyToFollowUp = computed(
    () => started.value && !screenBusy.value && canMakeRoom()
  );

  effect(() => {
    if (!readyToFollowUp.value || waitingFollowUps.value.length === 0) {
      return;
    }
    const timer = setTimeout(() => {
      const next = [...waitingFollowUps.peek()].sort(byOrder)[0]!;
      waitingFollowUps.value = waitingFollowUps
        .peek()
        .filter((waiting) => waiting !== next);
      showFollowUp(next);
    }, FOLLOW_UP_DELAY_MS);
    return () => clearTimeout(timer);
  });

  const showFollowUp = (prompt: FollowUp) => {
    makeRoom();
    if (!show(prompt)) {
      prompt.onSkipped?.();
      return;
    }
    const { trigger } = prompt;
    if (trigger === undefined) {
      return;
    }
    usedTriggers.add(trigger);
    const alsoFromTrigger = waitingFollowUps
      .peek()
      .filter((waiting) => waiting.trigger === trigger);
    waitingFollowUps.value = waitingFollowUps
      .peek()
      .filter((waiting) => waiting.trigger !== trigger);
    for (const skipped of alsoFromTrigger) {
      skipped.onSkipped?.();
    }
  };

  // Untracked, here and below: callers can be inside an effect of their own,
  // which mustn't run again because of what is read here.
  const followUp = (prompt: FollowUp) =>
    untracked(() => {
      if (prompt.trigger !== undefined && usedTriggers.has(prompt.trigger)) {
        prompt.onSkipped?.();
        return;
      }
      if (PROMPT_RULES[prompt.id].waits) {
        waitingFollowUps.value = [
          ...waitingFollowUps.value.filter(
            (waiting) => waiting.id !== prompt.id
          ),
          prompt,
        ];
        return;
      }
      if (screenBusy.value || !canMakeRoom()) {
        prompt.onSkipped?.();
        return;
      }
      showFollowUp(prompt);
    });

  const suggest = (suggestion: Suggestion) =>
    untracked(() => {
      if (!suggestionsEnded.value) {
        suggestions.value = [
          ...suggestions.value.filter((other) => other.id !== suggestion.id),
          suggestion,
        ];
      }
      return () =>
        untracked(() => {
          suggestions.value = suggestions.value.filter(
            (other) => other !== suggestion
          );
          if (shown.value === suggestion && suggestion.isOpen()) {
            suggestion.close?.();
          }
        });
    });

  return {
    active,
    screenBusy,
    suggest,
    followUp,
    endSuggestions,
    start: () => {
      started.value = true;
    },
  };
}
