/** How a lookup was answered: fresh from cache, from an expired entry, or by waiting on storage. */
export type PointerLookup = "hit" | "stale" | "miss";

interface Entry<T> {
  value: T;
  expires: number;
  /** No refresh starts before this, so a failing store isn't retried on every request. */
  retryAt: number;
}

/**
 * Short-lived cache of branch pointers (branch → live build).
 *
 * An expired entry keeps being served while a single background read
 * refreshes it, so no request waits on storage just because the TTL ran out.
 * Only a key with no value at all (first request, or just invalidated) makes
 * a request wait, and concurrent waiters share one read.
 */
export class PointerCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();

  constructor(
    private readonly read: (key: string) => Promise<T>,
    private readonly ttlMs: number,
    private readonly onLookup: (result: PointerLookup) => void = () => {},
    private readonly now: () => number = Date.now,
    private readonly retryAfterMs = 5_000,
    /**
     * Past this many keys the least recently stored one is dropped. Needed
     * where callers choose the keys, such as request host names.
     */
    private readonly maxEntries = Number.POSITIVE_INFINITY
  ) {}

  get(key: string): Promise<T> {
    const entry = this.entries.get(key);
    if (!entry) {
      this.onLookup("miss");
      return this.refresh(key);
    }
    const now = this.now();
    if (entry.expires > now) {
      this.onLookup("hit");
      return Promise.resolve(entry.value);
    }
    // Reported apart from hits so a store outage, during which every lookup
    // is answered from expired entries, still shows on the dashboard.
    this.onLookup("stale");
    if (now >= entry.retryAt && !this.inFlight.has(key)) {
      this.refresh(key).catch((err: unknown) => {
        console.error(`Refreshing the pointer for "${key}" failed:`, err);
      });
    }
    return Promise.resolve(entry.value);
  }

  delete(key: string): void {
    this.entries.delete(key);
    this.inFlight.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }

  private refresh(key: string): Promise<T> {
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    // `delete`/`clear` drop the in-flight entry, so a read that is no longer
    // the registered one was started before an invalidation and its result
    // may be the old pointer: it settles its own callers but isn't stored.
    const isCurrent = (): boolean => this.inFlight.get(key) === promise;
    const promise: Promise<T> = this.read(key).then(
      (value) => {
        if (isCurrent()) {
          const now = this.now();
          this.entries.delete(key);
          this.entries.set(key, {
            value,
            expires: now + this.ttlMs,
            retryAt: now,
          });
          while (this.entries.size > this.maxEntries) {
            this.entries.delete(this.entries.keys().next().value as string);
          }
          this.inFlight.delete(key);
        }
        return value;
      },
      (err: unknown) => {
        if (isCurrent()) {
          this.inFlight.delete(key);
          const entry = this.entries.get(key);
          if (entry) entry.retryAt = this.now() + this.retryAfterMs;
        }
        throw err;
      }
    );
    this.inFlight.set(key, promise);
    return promise;
  }
}
