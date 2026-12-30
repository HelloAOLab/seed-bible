// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { safeLocalStorage as SafeLocalStorage } from "@packages/seed-bible/seed-bible/app/localStorage";

const realSetItem = Storage.prototype.setItem;

/** Makes storage refuse any save that would take it past `limit` characters. */
function limitStorage(limit: number) {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key: string,
    value: string
  ) {
    let used = key.length + value.length;
    for (let i = 0; i < this.length; i++) {
      const other = this.key(i)!;
      if (other !== key) {
        used += other.length + this.getItem(other)!.length;
      }
    }
    if (used > limit) {
      throw new DOMException("Storage is full", "QuotaExceededError");
    }
    realSetItem.call(this, key, value);
  });
}

describe("safeLocalStorage", () => {
  let safeLocalStorage: typeof SafeLocalStorage;
  let captureException: ReturnType<typeof vi.fn>;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    localStorage.clear();
    captureException = vi.fn();
    vi.stubGlobal("posthog", { captureException });
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Fresh each time: it remembers what it has already reported.
    vi.resetModules();
    ({ safeLocalStorage } =
      await import("@packages/seed-bible/seed-bible/app/localStorage"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("clears only keys nobody uses when storage is full, then saves", () => {
    const kept = {
      sessionKey: "vSK1.key",
      "sb-playlist-draft:v1:rec.1": "draft",
      ph_phc_token_posthog: "{}",
      seenSurvey_1: "true",
    };
    for (const [key, value] of Object.entries(kept)) {
      localStorage.setItem(key, value);
    }
    localStorage.setItem("left-by-an-old-version", "x".repeat(500));
    localStorage.setItem("also-unknown", "x".repeat(500));
    limitStorage(1100);

    expect(safeLocalStorage.setItem("endpoints", "y".repeat(300))).toBe(true);

    expect({ ...localStorage }).toEqual({
      ...kept,
      endpoints: "y".repeat(300),
    });
    expect(captureException).not.toHaveBeenCalled();
  });

  it("leaves unknown keys alone while there is room", () => {
    localStorage.setItem("someone-elses", "value");

    expect(safeLocalStorage.setItem("endpoints", "[]")).toBe(true);

    expect(localStorage.getItem("someone-elses")).toBe("value");
  });

  it("warns, reports once and carries on when it still doesn't fit", () => {
    safeLocalStorage.setItem("sb-profile-cache-user-123", "old");
    limitStorage(100);

    for (let i = 0; i < 2; i++) {
      expect(
        safeLocalStorage.setItem("sb-profile-cache-user-123", "z".repeat(200))
      ).toBe(false);
    }

    expect(localStorage.getItem("sb-profile-cache-user-123")).toBe("old");
    expect(warn).toHaveBeenCalled();
    // The console can end up in PostHog too.
    expect(JSON.stringify(warn.mock.calls)).not.toContain("user-123");
    expect(captureException).toHaveBeenCalledTimes(1);
    const [error, details] = captureException.mock.calls[0]!;
    expect(error).toMatchObject({ name: "QuotaExceededError" });
    expect(details).toMatchObject({
      storage_key: "sb-profile-cache-",
      value_length: 200,
    });
    expect(JSON.stringify(details)).not.toContain("user-123");
  });

  it("carries on when PostHog is missing or fails", () => {
    limitStorage(0);

    vi.stubGlobal("posthog", undefined);
    expect(safeLocalStorage.setItem("endpoints", "[]")).toBe(false);

    vi.stubGlobal("posthog", {
      captureException: () => {
        throw new Error("PostHog is down");
      },
    });
    expect(safeLocalStorage.setItem("sb-tabs-state", "{}")).toBe(false);
  });

  it("neither deletes nor reports anything when the browser blocks storage", () => {
    localStorage.setItem("someone-elses", "value");
    const blocked = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    const removeItem = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(blocked);

    expect(safeLocalStorage.getItem("endpoints")).toBeNull();
    expect(safeLocalStorage.setItem("endpoints", "[]")).toBe(false);
    expect(removeItem).not.toHaveBeenCalled();
    expect(() => safeLocalStorage.removeItem("endpoints")).not.toThrow();
    expect(captureException).not.toHaveBeenCalled();
  });
});
