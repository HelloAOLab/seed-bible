import { signal } from "@preact/signals";

export const QUIET_DIM_MS = 5_000;
export const QUIET_HIDE_MS = 10_000;
/** Phones have less room to spare, so there both waits are this much shorter. */
const PHONE_SPEED = 2;
/** How long a fully open sidebar may sit unused before it's minimized. */
export const QUIET_SIDEBAR_OPEN_MS = 15_000;

/** A pause this long means the next movement is a new one. */
const APPROACH_PAUSE_MS = 1_000;
/** Movement back the other way by less than this is just an unsteady hand. */
const APPROACH_WOBBLE_PX = 8;
/** Shorter movements than this don't say where the cursor is going. */
const APPROACH_MIN_PX = 80;

export type QuietStage = "awake" | "dim" | "hidden";

/** The interface shares one stage, so it leaves and comes back as a whole. */
export const quietStage = signal<QuietStage>("awake");

let lastUsed = 0;

export const msSinceUsed = () => Date.now() - lastUsed;

/** Brings the interface back, and starts its wait again. */
export function wakeQuiet() {
  lastUsed = Date.now();
  quietStage.value = "awake";
}

/** Dims or hides the interface once it has gone unused for long enough. */
export function settleQuiet(isPhone: boolean) {
  const idle = msSinceUsed() * (isPhone ? PHONE_SPEED : 1);
  quietStage.value =
    idle >= QUIET_HIDE_MS ? "hidden" : idle >= QUIET_DIM_MS ? "dim" : "awake";
}

/**
 * Tells when the cursor is on its way to something: it has covered more than
 * half the distance from where its movement in that direction began. Call the
 * result with the distance left each time the cursor moves.
 */
export function createApproachDetector() {
  let start = 0;
  let nearest = 0;
  let movedAt = -Infinity;
  return (distance: number, now: number) => {
    if (
      now - movedAt > APPROACH_PAUSE_MS ||
      distance > nearest + APPROACH_WOBBLE_PX
    ) {
      start = distance;
      nearest = distance;
    }
    movedAt = now;
    nearest = Math.min(nearest, distance);
    return start - distance >= APPROACH_MIN_PX && distance < start / 2;
  };
}
