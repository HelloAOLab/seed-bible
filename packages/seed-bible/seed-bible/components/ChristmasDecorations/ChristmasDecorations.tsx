import "./ChristmasDecorations.css";
import type { ReadonlySignal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { CHRISTMAS_THEME, type BibleTheme } from "../../managers/ThemeManager";

/** Set on `<body>` while the decorations show, so CSS can add the snow caps. */
export const CHRISTMAS_BODY_CLASS = "sb-christmas";

const BULB_COLORS = ["#ff4d5e", "#3fd47a", "#ffd166", "#5aa9ff", "#fff6e0"];

/** Roughly how far apart neighbouring bulbs hang, in CSS pixels. */
const BULB_SPACING_PX = 72;

/** Enough flakes for a quiet snowfall; phones show fewer (see the CSS). */
const FLAKE_COUNT = 36;

/**
 * Small seeded random generator, so every render (server and client alike)
 * lays out the same snowflakes and bulb timings and hydration never differs.
 */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function between(random: () => number, min: number, max: number): number {
  return min + random() * (max - min);
}

interface Flake {
  left: number;
  size: number;
  fall: number;
  delay: number;
  sway: number;
  drift: number;
  opacity: number;
  crystal: boolean;
}

const FLAKES: Flake[] = (() => {
  const random = seededRandom(2512);
  return Array.from({ length: FLAKE_COUNT }, (_, index) => {
    const fall = between(random, 11, 22);
    // Every sixth flake is a six-pointed crystal; the rest are soft dots.
    const crystal = index % 6 === 5;
    return {
      left: between(random, 0, 100),
      size: crystal ? between(random, 0.7, 1.05) : between(random, 0.2, 0.55),
      fall,
      // Negative delays start each flake part-way down, so the snow is
      // already falling when the theme is picked instead of arriving as one
      // wave from the top.
      delay: -between(random, 0, fall),
      sway: between(random, 3, 6.5),
      drift: between(random, 0.4, 1.4),
      opacity: between(random, 0.55, 0.95),
      crystal,
    };
  });
})();

/**
 * A wire that sags between hooks, one sag per bulb. Drawn in a `count`-wide
 * box and stretched to the strand's length.
 */
function wirePath(count: number): string {
  let d = "M0 0.15";
  for (let i = 0; i < count; i++) {
    d += ` Q${i + 0.5} 1.15 ${i + 1} 0.15`;
  }
  return d;
}

type StrandSide = "top" | "right" | "bottom" | "left";

function Strand(props: { side: StrandSide; count: number; seed: number }) {
  const random = seededRandom(props.seed);
  return (
    <div className={`sb-xmas-strand sb-xmas-strand-${props.side}`}>
      <svg
        className="sb-xmas-wire"
        viewBox={`0 0 ${props.count} 1.2`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <path d={wirePath(props.count)} />
      </svg>
      {Array.from({ length: props.count }, (_, index) => (
        <span
          key={index}
          className="sb-xmas-bulb"
          style={{
            left: `${((index + 0.5) / props.count) * 100}%`,
            "--sb-xmas-bulb-color":
              BULB_COLORS[(index + props.seed) % BULB_COLORS.length],
            "--sb-xmas-twinkle-speed": `${between(random, 1.6, 3.4).toFixed(2)}s`,
            "--sb-xmas-twinkle-delay": `${(-between(random, 0, 3.4)).toFixed(2)}s`,
            "--sb-xmas-bulb-tilt": `${(index % 2 === 0 ? -1 : 1) * between(random, 4, 14)}deg`,
          }}
        />
      ))}
    </div>
  );
}

function bulbCount(lengthPx: number): number {
  return Math.min(40, Math.max(5, Math.round(lengthPx / BULB_SPACING_PX)));
}

/**
 * How many bulbs fit along each edge. Starts from a fixed guess (what the
 * server renders) and corrects to the real window size after mount.
 */
function useBulbCounts(): { across: number; down: number } {
  const [counts, setCounts] = useState({ across: 18, down: 10 });
  useEffect(() => {
    const measure = () => {
      const next = {
        across: bulbCount(window.innerWidth),
        down: bulbCount(window.innerHeight),
      };
      setCounts((current) =>
        current.across === next.across && current.down === next.down
          ? current
          : next
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return counts;
}

function ChristmasScene() {
  const { across, down } = useBulbCounts();

  useEffect(() => {
    document.body.classList.add(CHRISTMAS_BODY_CLASS);
    return () => document.body.classList.remove(CHRISTMAS_BODY_CLASS);
  }, []);

  return (
    <div className="sb-christmas-decorations" aria-hidden="true">
      <div className="sb-xmas-snowfall">
        {FLAKES.map((flake, index) => (
          <span
            key={index}
            className="sb-xmas-flake"
            style={{
              left: `${flake.left.toFixed(2)}%`,
              "--sb-xmas-flake-fall": `${flake.fall.toFixed(2)}s`,
              "--sb-xmas-flake-delay": `${flake.delay.toFixed(2)}s`,
              "--sb-xmas-flake-sway": `${flake.sway.toFixed(2)}s`,
              "--sb-xmas-flake-drift": `${flake.drift.toFixed(2)}rem`,
            }}
          >
            <span
              className={`sb-xmas-flake-inner${
                flake.crystal ? " sb-xmas-flake-crystal" : ""
              }`}
              style={{
                width: `${flake.size.toFixed(2)}rem`,
                height: `${flake.size.toFixed(2)}rem`,
                opacity: flake.opacity.toFixed(2),
              }}
            />
          </span>
        ))}
      </div>
      <Strand side="top" count={across} seed={0} />
      <Strand side="right" count={down} seed={1} />
      <Strand side="bottom" count={across} seed={2} />
      <Strand side="left" count={down} seed={3} />
    </div>
  );
}

/**
 * Twinkling lights around the screen, falling snow and snow caps on a few
 * surfaces, shown only while the built-in Christmas theme is the one on
 * screen. A Customization's own theme replaces the preset's look, so the
 * decorations step aside for it too. Purely decorative: hidden from screen
 * readers and transparent to taps and clicks.
 */
export function ChristmasDecorations(props: {
  currentTheme: ReadonlySignal<BibleTheme>;
  customizationTheme?: ReadonlySignal<BibleTheme | null>;
}) {
  const active =
    props.currentTheme.value.id === CHRISTMAS_THEME.id &&
    !props.customizationTheme?.value;
  return active ? <ChristmasScene /> : null;
}
