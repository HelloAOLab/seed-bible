import { PointerCache } from "../../../server/pointerCache";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(ttlMs = 1000) {
  let now = 0;
  const reads: { key: string; result: ReturnType<typeof deferred<string>> }[] =
    [];
  const lookups: string[] = [];
  const cache = new PointerCache<string>(
    (key) => {
      const result = deferred<string>();
      reads.push({ key, result });
      return result.promise;
    },
    ttlMs,
    (result) => lookups.push(result),
    () => now
  );
  return {
    cache,
    reads,
    lookups,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("PointerCache", () => {
  it("shares one storage read between concurrent first requests", async () => {
    const { cache, reads, lookups } = setup();
    const a = cache.get("main");
    const b = cache.get("main");
    expect(reads).toHaveLength(1);

    reads[0]!.result.resolve("build-1");

    await expect(a).resolves.toBe("build-1");
    await expect(b).resolves.toBe("build-1");
    expect(lookups).toEqual(["miss", "miss"]);
  });

  it("serves an expired pointer at once while one read refreshes it", async () => {
    const { cache, reads, lookups, advance } = setup();
    const first = cache.get("main");
    reads[0]!.result.resolve("build-1");
    await first;

    advance(1001);
    await expect(cache.get("main")).resolves.toBe("build-1");
    await expect(cache.get("main")).resolves.toBe("build-1");
    expect(reads).toHaveLength(2);

    reads[1]!.result.resolve("build-2");
    await flush();
    await expect(cache.get("main")).resolves.toBe("build-2");
    expect(reads).toHaveLength(2);
    expect(lookups).toEqual(["miss", "stale", "stale", "hit"]);
  });

  it("keeps serving the old pointer while refreshes fail, reported as stale, and spaces out retries", async () => {
    const { cache, reads, lookups, advance } = setup();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = cache.get("main");
    reads[0]!.result.resolve("build-1");
    await first;

    advance(1001);
    await expect(cache.get("main")).resolves.toBe("build-1");
    reads[1]!.result.reject(new Error("storage down"));
    await flush();

    // Inside the retry delay: still answered, no new read.
    advance(4000);
    await expect(cache.get("main")).resolves.toBe("build-1");
    expect(reads).toHaveLength(2);

    // After it: one new read.
    advance(1001);
    await expect(cache.get("main")).resolves.toBe("build-1");
    expect(reads).toHaveLength(3);
    reads[2]!.result.resolve("build-2");
    await flush();

    await expect(cache.get("main")).resolves.toBe("build-2");
    expect(lookups).toEqual(["miss", "stale", "stale", "stale", "hit"]);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it("rejects first requests when the read fails, then retries", async () => {
    const { cache, reads } = setup();
    const first = cache.get("main");
    reads[0]!.result.reject(new Error("storage down"));
    await expect(first).rejects.toThrow("storage down");

    const second = cache.get("main");
    expect(reads).toHaveLength(2);
    reads[1]!.result.resolve("build-1");
    await expect(second).resolves.toBe("build-1");
  });

  it("makes the next request wait for a fresh read after an invalidation", async () => {
    const { cache, reads } = setup();
    const first = cache.get("main");
    reads[0]!.result.resolve("build-1");
    await first;

    cache.delete("main");
    const next = cache.get("main");
    expect(reads).toHaveLength(2);
    reads[1]!.result.resolve("build-2");
    await expect(next).resolves.toBe("build-2");
  });

  it("doesn't let a read started before an invalidation overwrite the newer pointer", async () => {
    const { cache, reads, advance } = setup();
    const first = cache.get("main");
    reads[0]!.result.resolve("build-1");
    await first;

    advance(1001);
    void cache.get("main"); // starts a background refresh (reads[1])
    cache.clear();
    const fresh = cache.get("main"); // reads[2]
    reads[2]!.result.resolve("build-3");
    await expect(fresh).resolves.toBe("build-3");

    reads[1]!.result.resolve("build-2");
    await flush();
    await expect(cache.get("main")).resolves.toBe("build-3");
  });

  it("keeps branches apart", async () => {
    const { cache, reads } = setup();
    const main = cache.get("main");
    const dev = cache.get("develop");
    expect(reads.map((r) => r.key)).toEqual(["main", "develop"]);
    reads[0]!.result.resolve("m");
    reads[1]!.result.resolve("d");
    await expect(main).resolves.toBe("m");
    await expect(dev).resolves.toBe("d");
  });
});

describe("PointerCache size limit", () => {
  it("drops the least recently stored key once it holds more than the limit", async () => {
    const reads: string[] = [];
    const cache = new PointerCache<string>(
      async (key) => {
        reads.push(key);
        return `value-${key}`;
      },
      60_000,
      () => {},
      () => 0,
      5_000,
      2
    );

    await cache.get("a");
    await cache.get("b");
    await cache.get("c");
    await cache.get("b");
    await cache.get("a");

    // "a" was dropped when "c" arrived, so it had to be read again; "b" wasn't.
    expect(reads).toEqual(["a", "b", "c", "a"]);
  });
});
