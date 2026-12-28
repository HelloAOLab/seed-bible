import { computed, signal, type ReadonlySignal } from "@preact/signals";
import {
  CHRISTMAS_THEME,
  type BibleTheme,
  type ThemeManager,
} from "../../managers/ThemeManager";
import { safeLocalStorage } from "../../app/localStorage";
import { christmasSeasonYear, isChristmasSeason } from "./christmasSeason";

/**
 * Holds the season (its year) the reader last answered the prompt in, so it
 * asks once a season on this device, whatever they chose.
 */
export const CHRISTMAS_PROMPT_ANSWERED_KEY = "sb-christmas-theme-prompt";

export interface ChristmasThemeOffer {
  /** Whether the invitation is on screen. */
  visible: ReadonlySignal<boolean>;
  /** Shows the invitation if it applies; returns whether it does. */
  offer: () => boolean;
  /** Takes it down unanswered, so it can be made again another visit. */
  withdraw: () => void;
  /** "Not now": puts it away for the rest of the season. */
  decline: () => void;
  /** "Try it": switches theme, and returns a function that switches back. */
  accept: () => () => void;
}

/**
 * During the Christmas season, invites a reader who isn't on the Christmas
 * theme to try it. Either answer is remembered for the rest of the season.
 *
 * It stays away when a Customization's own theme is on screen, and where the
 * Christmas theme isn't offered (a white-label deployment's own themes).
 */
export function createChristmasThemeOffer(options: {
  theme: ThemeManager;
  customizationTheme: ReadonlySignal<BibleTheme | null>;
  /** Today's date; an option so tests can pick the season. */
  now?: () => Date;
}): ChristmasThemeOffer {
  const { theme, customizationTheme } = options;
  const now = options.now ?? (() => new Date());

  const applies = computed(
    () =>
      theme.themes.value.some(
        (candidate) => candidate.id === CHRISTMAS_THEME.id
      ) &&
      theme.currentTheme.value.id !== CHRISTMAS_THEME.id &&
      !customizationTheme.value
  );
  const offered = signal(false);
  const visible = computed(() => offered.value && applies.value);

  const withdraw = () => {
    offered.value = false;
  };

  const decline = () => {
    safeLocalStorage.setItem(
      CHRISTMAS_PROMPT_ANSWERED_KEY,
      String(christmasSeasonYear(now()))
    );
    withdraw();
  };

  return {
    visible,
    offer: () => {
      const today = now();
      if (
        !isChristmasSeason(today) ||
        !applies.peek() ||
        safeLocalStorage.getItem(CHRISTMAS_PROMPT_ANSWERED_KEY) ===
          String(christmasSeasonYear(today))
      ) {
        return false;
      }
      offered.value = true;
      return true;
    },
    withdraw,
    decline,
    accept: () => {
      const previousThemeId = theme.selectedThemeId.peek();
      decline();
      theme.setTheme(CHRISTMAS_THEME.id);
      return () => theme.setTheme(previousThemeId);
    },
  };
}
