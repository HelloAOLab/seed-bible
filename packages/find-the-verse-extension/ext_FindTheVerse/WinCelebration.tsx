import { useRef } from "preact/hooks";
import { Button, Confetti, Dialog } from "seed-bible/components";
import { formatReference } from "./books";
import { SoundToggle } from "./SoundToggle";
import type { TargetVerse } from "./types";
import "./celebration.css";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The win moment: confetti over the reader and a card in the middle, on every
 * screen size. The page stays undimmed; Escape or a tap outside the card
 * keeps reading. Loaded only when a round is won.
 */
export default function WinCelebration({
  target,
  guessCount,
  translationBooks,
  t,
  onBack,
  onDismiss,
}: {
  target: TargetVerse;
  guessCount: number;
  translationBooks:
    | readonly { id: string; name?: string; commonName?: string }[]
    | undefined;
  t: Translate;
  onBack: () => void;
  onDismiss: () => void;
}) {
  const backRef = useRef<HTMLButtonElement>(null);

  const translate = (key: string, options?: Record<string, unknown>) =>
    t(key, { ...options, ns: "find-the-verse-extension" });
  const title = translate("you-found-it", { defaultValue: "You found it!" });

  return (
    <>
      <Confetti />
      <Dialog
        className="ftv-celebration"
        label={title}
        showClose={false}
        initialFocusRef={backRef}
        onClose={onDismiss}
      >
        <div className="ftv-celebration-emoji" aria-hidden="true">
          🎉
        </div>
        <p className="ftv-celebration-title">{title}</p>
        <p className="ftv-celebration-reference">
          {formatReference(
            target.bookId,
            target.chapterNumber,
            target.verseNumber,
            translationBooks
          )}
        </p>
        {target.verseText && (
          <p className="ftv-celebration-verse">
            &ldquo;{target.verseText}&rdquo;
          </p>
        )}
        {guessCount > 0 && (
          <p className="ftv-celebration-guesses">
            {translate("guess-count", {
              count: guessCount,
              defaultValue:
                guessCount === 1 ? "{{count}} guess" : "{{count}} guesses",
            })}
          </p>
        )}
        <div className="ftv-celebration-actions">
          <Button buttonRef={backRef} variant="primary" onClick={onBack}>
            {translate("back-to-menu", { defaultValue: "Back to games" })}
          </Button>
          <Button onClick={onDismiss}>
            {translate("keep-reading", { defaultValue: "Keep reading" })}
          </Button>
        </div>
        <SoundToggle
          t={translate}
          className="ftv-celebration-sound"
          variant="ghost"
          size="sm"
        />
      </Dialog>
    </>
  );
}
