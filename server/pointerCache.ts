/**
 * Short-lived cache of branch pointers (branch → live build).
 *
 * Once an entry has expired it keeps being served while a single background
 * read refreshes it. Before, every request that arrived after expiry awaited
 * its own storage read, so a slow read (seconds, under load) stalled each of
 * them — a burst of requests in the same second all paid it. Only a branch
 * with no value at all (first request, or just invalidated) makes a request
 * wait, and concurrent waiters share one read.
 */
export class PointerCache<T> {
  private readonly entries = new Map<string, { value: T; expires: number }>();
  private readonly inFlight = new Map<string, Promise<T>>();
  /**
   * Bumped by `delete`/`clear`, so a read that started before an
   * invalidation can't write its (possibly old) pointer back afterwards.
   */
  private readonly generations = new Map<string, number>();
  private epoch = 0;

  constructor(
    private readonly read: (key: string) => Promise<T>,
    private readonly ttlMs: number,
    /** `hit` is false only when the caller had to wait on storage. */
    private readonly onLookup: (hit: boolean) => void = () => {},
    private readonly now: () => number = Date.now
  ) {}

  get(key: string): Promise<T> {
    const entry = this.entries.get(key);
    if (entry) {
      this.onLookup(true);
      if (entry.expires <= this.now()) {
        // A failed refresh keeps the stale pointer; the next request retries.
        this.refresh(key).catch((err: unknown) => {
          console.error(`Refreshing the pointer for "${key}" failed:`, err);
        });
      }
      return Promise.resolve(entry.value);
    }
    this.onLookup(false);
    return this.refresh(key);
  }

  delete(key: string): void {
    this.entries.delete(key);
    this.inFlight.delete(key);
    this.generations.set(key, (this.generations.get(key) ?? 0) + 1);
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
    this.generations.clear();
    this.epoch++;
  }

  private refresh(key: string): Promise<T> {
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const generation = this.generations.get(key) ?? 0;
    const epoch = this.epoch;
    const isCurrent = (): boolean =>
      epoch === this.epoch && generation === (this.generations.get(key) ?? 0);

    const promise = this.read(key).then(
      (value) => {
        if (isCurrent()) {
          this.entries.set(key, { value, expires: this.now() + this.ttlMs });
          this.inFlight.delete(key);
        }
        return value;
      },
      (err: unknown) => {
        if (isCurrent()) this.inFlight.delete(key);
        throw err;
      }
    );
    this.inFlight.set(key, promise);
    return promise;
  }
}
