import "./Confetti.css";
import { createPortal } from "preact/compat";
import { useEffect, useMemo, useState } from "preact/hooks";
import { prefersReducedMotion } from "../prefersReducedMotion";

const COLORS = [
  "var(--sb-primary-color)",
  "var(--sb-highlight-yellow-color)",
  "var(--sb-highlight-green-color)",
  "var(--sb-highlight-blue-color)",
  "var(--sb-highlight-pink-color)",
  "var(--sb-highlight-orange-color)",
];
const PIECES = 120;
const CONFETTI_MS = 4200;

/**
 * One burst of confetti over the whole screen, in the theme's colors. Falls
 * when it's mounted, never blocks a tap, and is gone a few seconds later.
 * Nothing falls for someone who asked their device for less motion, so say
 * the good news in words as well.
 */
export function Confetti() {
  const [done, setDone] = useState(prefersReducedMotion);
  const pieces = useMemo(
    () =>
      Array.from({ length: PIECES }, (_, i) => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.8,
        duration: 2.2 + Math.random() * 1.4,
        drift: (Math.random() - 0.5) * 30,
        spin: 360 + Math.random() * 720,
        size: 6 + Math.random() * 6,
        round: i % 3 === 0,
        color: COLORS[i % COLORS.length],
      })),
    []
  );

  useEffect(() => {
    const timer = setTimeout(() => setDone(true), CONFETTI_MS);
    return () => clearTimeout(timer);
  }, []);

  if (done) return null;
  return createPortal(
    <div className="sb-confetti" aria-hidden="true">
      {pieces.map((piece, i) => (
        <span
          key={i}
          className={`sb-confetti-piece${piece.round ? " sb-confetti-piece-round" : ""}`}
          style={{
            left: `${piece.left}%`,
            width: `${piece.size}px`,
            height: `${piece.size * (piece.round ? 1 : 0.6)}px`,
            background: piece.color,
            animationDelay: `${piece.delay}s`,
            animationDuration: `${piece.duration}s`,
            "--sb-confetti-drift": `${piece.drift}vw`,
            "--sb-confetti-spin": `${piece.spin}deg`,
          }}
        />
      ))}
    </div>,
    document.body
  );
}
