/**
 * The parts of the Cloudflare Workers runtime this worker uses, described
 * here instead of through `@cloudflare/workers-types` (whose globals clash
 * with the DOM types the rest of the repo is checked against). The real
 * bindings satisfy these shapes, and so do the test doubles.
 */

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  meta: { changes: number };
}

export interface D1PreparedStatement {
  bind: (...values: unknown[]) => D1PreparedStatement;
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  all: <T = Record<string, unknown>>() => Promise<D1Result<T>>;
  run: () => Promise<D1Result>;
}

export interface D1Database {
  prepare: (query: string) => D1PreparedStatement;
  batch: (statements: D1PreparedStatement[]) => Promise<D1Result[]>;
}

export interface QueueSender<Body> {
  send: (body: Body, options?: { delaySeconds?: number }) => Promise<void>;
  sendBatch: (
    messages: { body: Body; delaySeconds?: number }[]
  ) => Promise<void>;
}

export interface QueueMessage<Body> {
  readonly body: Body;
  readonly attempts: number;
  ack: () => void;
  retry: (options?: { delaySeconds?: number }) => void;
}

export interface MessageBatch<Body> {
  readonly queue: string;
  readonly messages: readonly QueueMessage<Body>[];
}

export interface DurableObjectStub {
  fetch: (request: Request) => Promise<Response>;
}

export interface DurableObjectNamespace {
  idFromName: (name: string) => unknown;
  get: (id: unknown) => DurableObjectStub;
}

/**
 * Work on an import's next link that's ready. Never carries the session key.
 * Messages queued before links were taken in turn name one in `itemId`;
 * it's ignored.
 */
export interface ImportItemMessage {
  kind?: "item";
  jobId: string;
  itemId?: string;
}

/**
 * One lookup in Common Crawl's index for a website import: how many result
 * pages a crawl has (`page` -1), or one of those pages.
 */
export interface SiteLookupMessage {
  kind: "lookup";
  jobId: string;
  crawlId: string;
  page: number;
}

/** Check a followed feed for entries it hasn't handed over yet. */
export interface FeedCheckMessage {
  kind: "feed";
  /** The feeds to check, in turn. */
  feedIds?: string[];
  /** One feed, as messages sent before checks were batched name it. */
  feedId?: string;
}

export type ImportMessage =
  | ImportItemMessage
  | SiteLookupMessage
  | FeedCheckMessage;

export interface Env {
  DB: D1Database;
  IMPORT_QUEUE: QueueSender<ImportMessage>;
  LIBRARY_WRITER: DurableObjectNamespace;
  /** The CasualOS records server, e.g. `https://auth.seedbible.org`. */
  CASUALOS_ENDPOINT: string;
  /**
   * The origin CasualOS calls are made as: the app this worker serves, e.g.
   * `https://seedbible.org`. It must be one of CasualOS's allowed origins.
   */
  CASUALOS_ORIGIN: string;
  /** Comma-separated origins allowed to call the API, e.g. `https://seedbible.org`. */
  ALLOWED_ORIGINS: string;
  /** Base64 of 32 random bytes. Encrypts the session keys imports hold. A secret, set with `wrangler secret put`. */
  SESSION_KEY_SECRET: string;
  /**
   * The id CasualOS knows the worker's service key by
   * (`serviceAccounts.keys[].keyId` in its config). With
   * `SERVICE_PRIVATE_KEY`, imports in a studio's libraries run as the
   * studio's own account instead of with the key of whoever started them,
   * which expires (casual-simulation/casualos#940). Without both, every
   * import uses its starter's session key.
   */
  SERVICE_KEY_ID?: string;
  /**
   * The service key's Ed25519 private key, base64: its 32-byte seed, or the
   * 64-byte secret key CasualOS's `decryptPrivateKeyV1` gives. CasualOS
   * holds only the public key. A secret, set with `wrangler secret put`.
   */
  SERVICE_PRIVATE_KEY?: string;
  /**
   * The audience CasualOS expects in signed requests
   * (`serviceAccounts.audience`). Defaults to `CASUALOS_ENDPOINT`'s origin.
   */
  CASUALOS_SERVICE_AUDIENCE?: string;
  /**
   * A YouTube Data API key, for listing playlists' videos. A secret, set
   * with `wrangler secret put`. Without one, playlist import is off.
   */
  YOUTUBE_API_KEY?: string;
  /**
   * A Discord webhook address (https) told whenever a sample branding is
   * claimed. A secret, set with `wrangler secret put`. Without one, claims
   * aren't announced.
   */
  SAMPLE_CLAIMED_WEBHOOK_URL?: string;
  /** Name of the dead-letter queue, so the consumer can tell its batches apart. */
  DEAD_LETTER_QUEUE?: string;
}
