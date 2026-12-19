import "./ChristmasDecorations.css";
import type { ReadonlySignal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { CHRISTMAS_THEME, type BibleTheme } from "../../managers/ThemeManager";

/** Set on `<body>` while the decorations show, so CSS can add the snow caps. */
export const CHRISTMAS_BODY_CLASS = "sb-christmas";

const BULB_COLORS = ["#ff4d5e", "#3fd47a", "#ffd166", "#5aa9ff", "#fff6e0"];

/** Roughly how far apart neighbouring bulbs hang, in CSS pixels. */
const BULB_SPACING_PX = 72;

/** Flakes in the left and right gutters beside scripture text. */
const GUTTER_FLAKE_COUNT = 28;

/** Flakes in the middle band that gently dissolve in on fullscreen panes. */
const MIDDLE_FLAKE_COUNT = 18;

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
  /** Which vertical band the flake falls in: left/right gutters, or the middle band shown on fullscreen panes. */
  side: "start" | "end" | "middle";
  /** Where across its band it falls, from 0 to 1. */
  across: number;
  size: number;
  fall: number;
  delay: number;
  sway: number;
  drift: number;
  opacity: number;
  /** Staggered fade delay so middle flakes dissolve in and out organically instead of all at once. */
  fadeDelay: number;
  /** Soft background flake that stays lightly visible on mobile/narrow readers when there are no gutters. */
  ambient: boolean;
  crystal: boolean;
}

const FLAKES: Flake[] = (() => {
  const random = seededRandom(2512);
  const makeFlake = (
    side: Flake["side"],
    index: number,
    ambient = false
  ): Flake => {
    const fall = between(random, 11, 22);
    // Every sixth flake is a six-pointed crystal; the rest are soft dots.
    const crystal = index % 6 === 5;
    return {
      side,
      across: between(random, 0, 1),
      size: crystal ? between(random, 0.7, 1.05) : between(random, 0.2, 0.55),
      fall,
      // Negative delays start each flake part-way down, so the snow is
      // already falling when the theme is picked instead of arriving as one
      // wave from the top.
      delay: -between(random, 0, fall),
      sway: between(random, 3, 6.5),
      drift: between(random, 0.4, 1.4),
      opacity: between(random, 0.19, 0.33),
      fadeDelay: between(random, 0, 0.45),
      ambient: ambient && !crystal,
      crystal,
    };
  };
  return [
    ...Array.from({ length: GUTTER_FLAKE_COUNT }, (_, index) =>
      makeFlake(index % 2 === 0 ? "start" : "end", index)
    ),
    ...Array.from({ length: MIDDLE_FLAKE_COUNT }, (_, index) =>
      makeFlake("middle", GUTTER_FLAKE_COUNT + index, index % 2 === 0)
    ),
  ];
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

function Strand(props: { count: number }) {
  const random = seededRandom(1225);
  return (
    <div className="sb-xmas-strand">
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
            "--sb-xmas-bulb-color": BULB_COLORS[index % BULB_COLORS.length],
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
 * How many bulbs fit across the top of the screen. Starts from a fixed guess
 * (what the server renders) and corrects to the real window width after
 * mount.
 */
function useBulbCount(): number {
  const [count, setCount] = useState(18);
  useEffect(() => {
    const measure = () => setCount(bulbCount(window.innerWidth));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return count;
}

/**
 * The chapter text. Snow falls only in the gutters beside it, so it never
 * drifts over the words being read.
 */
const TEXT_COLUMN_SELECTOR = ".sb-chapter-content";

/**
 * Fullscreen panes (Today, Extensions, About, Profile, etc.). They cover the
 * chapter left open underneath and aren't a page of scripture to read through,
 * so snow falls across the whole pane, phones included, where a chapter's
 * gutters are too narrow for any.
 */
const FULLSCREEN_PANE_SELECTOR =
  '.sb-pane-shell-detached[data-placement="fullscreen"], .sb-today-pane';

/**
 * The narrowest gutter, in CSS pixels, that gets snow; anything thinner would
 * only show flakes poking in at its edge.
 */
const MIN_SNOWY_GUTTER_PX = 128;

/** How often the text column is re-measured, for layout changes no resize reports (a pane opening, the sidebar folding). */
const TEXT_COLUMN_CHECK_MS = 1000;

/**
 * The reading area: everything right of the sidebar. Snow is clipped to it,
 * so it never falls over the sidebar.
 */
const READING_AREA_SELECTOR = ".sb-content-row";

/**
 * Where snow may fall, in CSS pixels: the reading area's edges, and the
 * width of the gutter between each of its edges and the text.
 */
interface Gutters {
  areaLeft: number;
  areaRight: number;
  start: number;
  end: number;
  /** Snow across the whole area, not just its gutters. */
  everywhere: boolean;
}

/**
 * Measures the gutters beside the text on screen, spanning every visible
 * column (side-by-side panes included). Null when no text column is on
 * screen.
 */
function isOnScreen(rect: DOMRect, left: number, right: number): boolean {
  return (
    rect.width > 0 &&
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.right > left &&
    rect.left < right
  );
}

function measureGutters(): Gutters | null {
  const width = window.innerWidth;
  const area = document
    .querySelector(READING_AREA_SELECTOR)
    ?.getBoundingClientRect();
  const areaLeft = Math.max(0, area?.width ? area.left : 0);
  const areaRight = Math.min(width, area?.width ? area.right : width);

  const fullscreenPane = document
    .querySelector(FULLSCREEN_PANE_SELECTOR)
    ?.getBoundingClientRect();
  const everywhere = Boolean(
    fullscreenPane && isOnScreen(fullscreenPane, areaLeft, areaRight)
  );
  const snowLeft = everywhere
    ? Math.max(areaLeft, fullscreenPane!.left)
    : areaLeft;
  const snowRight = everywhere
    ? Math.min(areaRight, fullscreenPane!.right)
    : areaRight;

  // Still measure the chapter text column even while a fullscreen pane covers
  // it, so the gutter flakes keep their exact horizontal positions and only
  // the middle flakes dissolve in and out when switching screens.
  let left = Infinity;
  let right = -Infinity;
  for (const element of document.querySelectorAll(TEXT_COLUMN_SELECTOR)) {
    const rect = element.getBoundingClientRect();
    // Off-screen columns (a neighbouring chapter waiting beside the one in
    // view, a pane slid away) don't count.
    if (!isOnScreen(rect, snowLeft, snowRight)) {
      continue;
    }
    const style = getComputedStyle(element);
    left = Math.min(left, rect.left + (parseFloat(style.paddingLeft) || 0));
    right = Math.max(right, rect.right - (parseFloat(style.paddingRight) || 0));
  }
  const hasColumn = left < right;
  if (!everywhere && !hasColumn) {
    return null;
  }
  return {
    areaLeft: Math.round(snowLeft),
    areaRight: Math.round(snowRight),
    start: hasColumn ? Math.round(Math.max(0, left - snowLeft)) : 0,
    end: hasColumn ? Math.round(Math.max(0, snowRight - right)) : 0,
    everywhere,
  };
}

function sameGutters(a: Gutters | null, b: Gutters | null): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.areaLeft === b.areaLeft &&
      a.areaRight === b.areaRight &&
      a.start === b.start &&
      a.end === b.end &&
      a.everywhere === b.everywhere)
  );
}

function useGutters(): { gutters: Gutters | null; ready: boolean } {
  const [gutters, setGutters] = useState<Gutters | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let measureFrame = 0;
    let readyFrame1 = 0;
    let readyFrame2 = 0;

    const measure = () => {
      const next = measureGutters();
      setGutters((current) => (sameGutters(current, next) ? current : next));
    };

    const scheduleMeasure = () => {
      if (measureFrame) {
        return;
      }
      measureFrame = window.requestAnimationFrame(() => {
        measureFrame = 0;
        measure();
      });
    };

    measure();
    // Enable CSS transitions only after the initial measured layout has
    // painted, so flakes start in place instead of swooping in from the
    // default fallback on mount.
    readyFrame1 = window.requestAnimationFrame(() => {
      readyFrame1 = 0;
      readyFrame2 = window.requestAnimationFrame(() => {
        readyFrame2 = 0;
        setReady(true);
      });
    });

    window.addEventListener("resize", scheduleMeasure);
    const contentRow = document.querySelector(READING_AREA_SELECTOR);
    let mutationObserver: MutationObserver | null = null;
    if (contentRow && typeof MutationObserver !== "undefined") {
      // Fullscreen and side panes mount directly inside `.sb-content-row`, so
      // watching its child list catches pane switches on the very next frame
      // instead of waiting for the fallback polling interval.
      mutationObserver = new MutationObserver(scheduleMeasure);
      mutationObserver.observe(contentRow, { childList: true });
    }
    let resizeObserver: ResizeObserver | null = null;
    if (contentRow && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(contentRow);
    }
    const timer = window.setInterval(measure, TEXT_COLUMN_CHECK_MS);

    return () => {
      if (measureFrame) window.cancelAnimationFrame(measureFrame);
      if (readyFrame1) window.cancelAnimationFrame(readyFrame1);
      if (readyFrame2) window.cancelAnimationFrame(readyFrame2);
      window.removeEventListener("resize", scheduleMeasure);
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      window.clearInterval(timer);
    };
  }, []);

  return { gutters, ready };
}

function ChristmasScene() {
  const bulbs = useBulbCount();
  const { gutters, ready } = useGutters();

  useEffect(() => {
    document.body.classList.add(CHRISTMAS_BODY_CLASS);
    return () => document.body.classList.remove(CHRISTMAS_BODY_CLASS);
  }, []);

  const noStart = Boolean(gutters && gutters.start < MIN_SNOWY_GUTTER_PX);
  const noEnd = Boolean(gutters && gutters.end < MIN_SNOWY_GUTTER_PX);

  return (
    <div className="sb-christmas-decorations" aria-hidden="true">
      <div
        className={`sb-xmas-snowfall${
          ready ? " sb-xmas-snowfall-ready" : ""
        }${gutters?.everywhere ? " sb-xmas-snowfall-everywhere" : ""}${
          noStart ? " sb-xmas-snowfall-no-start" : ""
        }${noEnd ? " sb-xmas-snowfall-no-end" : ""}`}
        style={
          gutters
            ? {
                left: `${gutters.areaLeft}px`,
                width: `${gutters.areaRight - gutters.areaLeft}px`,
                "--sb-xmas-gutter-start": `${gutters.start}px`,
                "--sb-xmas-gutter-end": `${gutters.end}px`,
                // When a gutter is too narrow for gutter flakes, let the middle
                // band reach all the way to that edge on fullscreen panes.
                "--sb-xmas-middle-start": `${noStart ? 0 : gutters.start}px`,
                "--sb-xmas-middle-end": `${noEnd ? 0 : gutters.end}px`,
              }
            : undefined
        }
      >
        {FLAKES.map((flake, index) => (
          <span
            key={index}
            className={`sb-xmas-flake sb-xmas-flake-${flake.side}${
              flake.ambient ? " sb-xmas-flake-ambient" : ""
            }`}
            style={{
              "--sb-xmas-flake-across": flake.across.toFixed(3),
              "--sb-xmas-flake-fall": `${flake.fall.toFixed(2)}s`,
              "--sb-xmas-flake-delay": `${flake.delay.toFixed(2)}s`,
              "--sb-xmas-flake-sway": `${flake.sway.toFixed(2)}s`,
              "--sb-xmas-flake-drift": `${flake.drift.toFixed(2)}rem`,
              "--sb-xmas-flake-fade-delay": `${flake.fadeDelay.toFixed(2)}s`,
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
      <Strand count={bulbs} />
    </div>
  );
}

/**
 * Twinkling lights along the top of the screen, falling snow and snow caps on a few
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
