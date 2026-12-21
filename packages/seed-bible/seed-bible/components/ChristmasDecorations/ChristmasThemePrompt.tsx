import "./ChristmasThemePrompt.css";
import type { ReadonlySignal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { ToastOptions } from "../../managers/SeedBibleStateManager";
import {
  CHRISTMAS_THEME,
  type BibleTheme,
  type ThemeManager,
} from "../../managers/ThemeManager";
import type { TutorialManager } from "../../managers/TutorialManager";
import { Button } from "../Button/Button";
import { christmasSeasonYear, isChristmasSeason } from "./christmasSeason";

/**
 * Holds the season (its year) the reader last answered the prompt in, so it
 * asks once a season on this device, whatever they chose.
 */
export const CHRISTMAS_PROMPT_ANSWERED_KEY = "sb-christmas-theme-prompt";

/** How long after the page opens the card waits, so it doesn't arrive with the reader. */
const SHOW_DELAY_MS = 4000;

function answeredThisSeason(today: Date): boolean {
  try {
    return (
      localStorage.getItem(CHRISTMAS_PROMPT_ANSWERED_KEY) ===
      String(christmasSeasonYear(today))
    );
  } catch {
    return false;
  }
}

function rememberAnswer(today: Date): void {
  try {
    localStorage.setItem(
      CHRISTMAS_PROMPT_ANSWERED_KEY,
      String(christmasSeasonYear(today))
    );
  } catch {
    // Storage unavailable: the card may come back next visit, which is harmless.
  }
}

/**
 * During the Christmas season, invites a reader who isn't on the Christmas
 * theme to try it: a small card in the corner that doesn't block the page.
 * "Try it" switches theme and offers an undo; "Not now" puts it away. Either
 * answer is remembered for the rest of the season.
 *
 * A new visitor answers the tutorial offer first: the card waits until the
 * offer is resolved (taken, declined or turned off), and stays away while a
 * tour runs. It also stays away when a
 * Customization's own theme is on screen, and where the Christmas theme
 * isn't offered (a white-label deployment's own themes). Only the client
 * shows it, after mount, so the server's HTML never includes it.
 */
export function ChristmasThemePrompt(props: {
  theme: ThemeManager;
  tutorial: Pick<
    TutorialManager,
    "promptVisible" | "activeTutorialId" | "completed" | "optedOut"
  >;
  customizationTheme?: ReadonlySignal<BibleTheme | null>;
  toast: (message: string, options?: ToastOptions) => void;
  /** Today's date; a parameter so tests can pick the season. */
  now?: () => Date;
  showDelayMs?: number;
}) {
  const { theme, tutorial } = props;
  const { t } = useI18n();
  const [today] = useState(() => (props.now ?? (() => new Date()))());
  const [ready, setReady] = useState(false);
  const [answered, setAnswered] = useState(false);

  useEffect(() => {
    if (!isChristmasSeason(today) || answeredThisSeason(today)) {
      return;
    }
    const timer = window.setTimeout(
      () => setReady(true),
      props.showDelayMs ?? SHOW_DELAY_MS
    );
    return () => window.clearTimeout(timer);
  }, []);

  const offered = theme.themes.value.some(
    (candidate) => candidate.id === CHRISTMAS_THEME.id
  );
  if (
    !ready ||
    answered ||
    !offered ||
    theme.currentTheme.value.id === CHRISTMAS_THEME.id ||
    props.customizationTheme?.value ||
    tutorial.promptVisible.value ||
    tutorial.activeTutorialId.value ||
    !(tutorial.completed.value || tutorial.optedOut.value)
  ) {
    return null;
  }

  const answer = () => {
    rememberAnswer(today);
    setAnswered(true);
  };

  const tryIt = () => {
    const previousThemeId = theme.selectedThemeId.value;
    answer();
    theme.setTheme(CHRISTMAS_THEME.id);
    props.toast(
      t("christmas-prompt-applied", {
        defaultValue: "Merry Christmas! The Christmas theme is on.",
      }),
      {
        hint: t("christmas-prompt-undo", { defaultValue: "Tap to undo" }),
        onClick: () => theme.setTheme(previousThemeId),
      }
    );
  };

  return (
    <div
      className="sb-christmas-prompt"
      role="dialog"
      aria-modal="false"
      aria-labelledby="sb-christmas-prompt-title"
    >
      <div className="sb-christmas-prompt-lights" aria-hidden="true">
        {Array.from({ length: 9 }, (_, index) => (
          <span key={index} className="sb-christmas-prompt-bulb" />
        ))}
      </div>
      <h3 className="sb-christmas-prompt-title" id="sb-christmas-prompt-title">
        {t("christmas-prompt-title", {
          defaultValue: "Celebrate the season",
        })}
      </h3>
      <p className="sb-christmas-prompt-body">
        {t("christmas-prompt-body", {
          defaultValue:
            "Try the Christmas theme: pine green and gold, with twinkling lights and gently falling snow. You can switch back anytime in Display & Theme.",
        })}
      </p>
      <div className="sb-christmas-prompt-actions">
        <Button variant="ghost" onClick={answer}>
          {t("not-now", { defaultValue: "Not now" })}
        </Button>
        <Button
          variant="primary"
          className="sb-christmas-prompt-try"
          onClick={tryIt}
        >
          {t("christmas-prompt-try", { defaultValue: "Try it" })}
        </Button>
      </div>
    </div>
  );
}
