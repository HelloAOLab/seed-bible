import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createApproachDetector,
  quietStage,
  settleQuiet,
  wakeQuiet,
} from "@packages/seed-bible/seed-bible/components/QuietMode/quietModeState";

describe("quiet mode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    wakeQuiet();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const settleAfter = (ms: number, isPhone = false) => {
    vi.advanceTimersByTime(ms);
    settleQuiet(isPhone);
    return quietStage.value;
  };

  it("dims the interface after 5 seconds and hides it after 10", () => {
    expect(settleAfter(4_999)).toBe("awake");
    expect(settleAfter(1)).toBe("dim");
    expect(settleAfter(4_999)).toBe("dim");
    expect(settleAfter(1)).toBe("hidden");
  });

  it("dims and hides twice as soon on a phone", () => {
    expect(settleAfter(2_499, true)).toBe("awake");
    expect(settleAfter(1, true)).toBe("dim");
    expect(settleAfter(2_499, true)).toBe("dim");
    expect(settleAfter(1, true)).toBe("hidden");
  });

  it("comes back when used, and starts the wait again", () => {
    settleAfter(10_000);
    wakeQuiet();
    expect(quietStage.value).toBe("awake");
    expect(settleAfter(4_999)).toBe("awake");
    expect(settleAfter(1)).toBe("dim");
  });
});

describe("createApproachDetector", () => {
  const run = (distances: number[], msApart = 16) => {
    const isApproaching = createApproachDetector();
    return distances.map((distance, i) => isApproaching(distance, i * msApart));
  };

  it("fires once more than half the distance is covered", () => {
    expect(run([800, 600, 400, 399])).toEqual([false, false, false, true]);
  });

  it("measures from where the cursor last turned around", () => {
    expect(run([800, 500, 700, 450, 340])).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it("isn't put off by an unsteady hand", () => {
    expect(run([800, 500, 505, 390]).at(-1)).toBe(true);
  });

  it("starts over after a pause", () => {
    expect(run([800, 500, 390], 1_500).at(-1)).toBe(false);
  });

  it("ignores small movements near the target", () => {
    expect(run([60, 20])).toEqual([false, false]);
  });
});
