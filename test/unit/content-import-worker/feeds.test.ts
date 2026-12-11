// @vitest-environment node
import { handleRequest } from "../../../workers/content-import/src/api";
import { runCleanup } from "../../../workers/content-import/src/cleanup";
import { FEED_CHECK_INTERVAL_MS } from "../../../workers/content-import/src/feeds/feedStore";
import type { FeedCheckMessage } from "../../../workers/content-import/src/platform";
import {
  CONTENT_CHAPTER_INDEX_ADDRESS,
  CONTENT_IMPORT_STATUS_ADDRESS,
  CONTENT_ITEM_MARKER,
  CONTENT_LIBRARY_MARKER,
  CONTENT_MANIFEST_ADDRESS,
  contentChapterAddress,
  type ContentItem,
} from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import type {
  ContentFeed,
  FeedLookup,
} from "@packages/seed-bible/seed-bible/managers/customContent/importApi";
import {
  APP_ORIGIN,
  createFakeCasualOS,
  createTestWorker,
  type FakeCasualOS,
  type TestWorker,
} from "./harness";

const OWNER = "owner-1";
const LIBRARY = "seedbible-content-test";
const FEED_URL = "https://church.web.test/feed.xml";

interface Episode {
  slug: string;
  title: string;
  description?: string;
}

function rss(episodes: Episode[], language?: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Grace Community Sermons</title>
    <link>https://church.web.test/</link>
    ${language ? `<language>${language}</language>` : ""}
    ${episodes
      .map(
        (episode) => `<item>
      <title>${episode.title}</title>
      <link>https://church.web.test/sermons/${episode.slug}</link>
      <guid isPermaLink="false">${episode.slug}</guid>
      <description><![CDATA[<p>${episode.description ?? ""}</p>]]></description>
      <itunes:image href="https://church.web.test/art/${episode.slug}.jpg"/>
      <itunes:author>Pastor Dan</itunes:author>
      <pubDate>Sun, 01 Nov 2026 10:00:00 GMT</pubDate>
    </item>`
      )
      .join("\n")}
  </channel>
</rss>`;
}

function setup() {
  const casualos = createFakeCasualOS();
  casualos.createRecord(LIBRARY, OWNER);
  casualos.records.get(LIBRARY)!.set(CONTENT_MANIFEST_ADDRESS, {
    data: {
      schemaVersion: 1,
      name: "Grace Community",
      customizationLocator: `${OWNER}.c1`,
      defaultAuthor: "Grace Community Church",
      categories: [{ id: "sermons", name: "Sermons" }],
      updatedAt: 1,
    },
    markers: [CONTENT_LIBRARY_MARKER],
  });
  const key = casualos.signIn(OWNER);
  const worker = createTestWorker(casualos);
  const feed = {
    episodes: [
      {
        slug: "good-shepherd",
        title: "The Good Shepherd",
        description: "This week we read John 10:1-18.",
      },
      { slug: "welcome", title: "Welcome Sunday", description: "Come on in." },
    ] as Episode[],
    etag: '"v1"',
    hits: 0,
    language: undefined as string | undefined,
  };
  worker.web.set(FEED_URL, (init) => {
    feed.hits++;
    const ifNoneMatch = new Headers(init?.headers).get("If-None-Match");
    if (ifNoneMatch && ifNoneMatch === feed.etag) {
      return new Response(null, { status: 304 });
    }
    return new Response(rss(feed.episodes, feed.language), {
      headers: { "Content-Type": "application/rss+xml", ETag: feed.etag },
    });
  });
  return { casualos, worker, key, feed };
}

function call(
  worker: TestWorker,
  method: "GET" | "POST",
  path: string,
  options: { key?: string | null; body?: unknown } = {}
) {
  const headers = new Headers({ Origin: APP_ORIGIN });
  if (options.key) {
    headers.set("Authorization", `Bearer ${options.key}`);
  }
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  return handleRequest(
    new Request(`https://import.test${path}`, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    worker.env,
    worker.deps
  );
}

async function addFeed(
  worker: TestWorker,
  key: string,
  body: Record<string, unknown> = {}
): Promise<ContentFeed> {
  const response = await call(worker, "POST", "/feeds", {
    key,
    body: {
      contentRecordName: LIBRARY,
      url: FEED_URL,
      autoPublish: "with_passage",
      ...body,
    },
  });
  expect(response.status).toBe(201);
  return (await response.json()) as ContentFeed;
}

async function listFeeds(worker: TestWorker, key: string) {
  const response = await call(
    worker,
    "GET",
    `/feeds?contentRecordName=${LIBRARY}`,
    { key }
  );
  expect(response.status).toBe(200);
  return (await response.json()) as ContentFeed[];
}

function libraryItems(casualos: FakeCasualOS): ContentItem[] {
  return [...casualos.records.get(LIBRARY)!.values()]
    .filter((entry) => entry.markers.includes(CONTENT_ITEM_MARKER))
    .map((entry) => entry.data as ContentItem);
}

function itemTitled(casualos: FakeCasualOS, title: string) {
  return libraryItems(casualos).find((item) => item.title === title);
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("followed feeds", () => {
  it("looks a feed up before it's added", async () => {
    const { worker, key } = setup();
    const response = await call(
      worker,
      "GET",
      `/feeds/lookup?url=${encodeURIComponent(FEED_URL)}`,
      { key }
    );
    expect(response.status).toBe(200);
    const lookup = (await response.json()) as FeedLookup;
    expect(lookup).toMatchObject({
      url: FEED_URL,
      title: "Grace Community Sermons",
      siteUrl: "https://church.web.test/",
    });
    expect(lookup.entries.map((entry) => entry.title)).toEqual([
      "The Good Shepherd",
      "Welcome Sunday",
    ]);
  });

  it("says plainly when a link isn't a feed or can't be reached", async () => {
    const { worker, key } = setup();
    worker.web.set(
      "https://church.web.test/",
      () => new Response("<html><body>Hello</body></html>")
    );
    const page = await call(
      worker,
      "GET",
      `/feeds/lookup?url=${encodeURIComponent("https://church.web.test/")}`,
      { key }
    );
    expect(page.status).toBe(400);
    expect(await page.json()).toMatchObject({ error: "not_a_feed" });

    const gone = await call(
      worker,
      "GET",
      `/feeds/lookup?url=${encodeURIComponent("https://nowhere.web.test/rss")}`,
      { key }
    );
    expect(gone.status).toBe(502);
    expect(await gone.json()).toMatchObject({ error: "feed_unreachable" });
  });

  it("imports a new feed's entries, publishing the ones that name a passage", async () => {
    const { worker, key, casualos } = setup();
    const feed = await addFeed(worker, key, { categoryId: "sermons" });
    expect(feed).toMatchObject({
      title: "Grace Community Sermons",
      autoPublish: "with_passage",
      categoryId: "sermons",
      status: "active",
      mine: true,
    });
    await worker.drain();

    const shepherd = itemTitled(casualos, "The Good Shepherd")!;
    expect(shepherd).toMatchObject({
      url: "https://church.web.test/sermons/good-shepherd",
      status: "published",
      description: "This week we read John 10:1-18.",
      image: "https://church.web.test/art/good-shepherd.jpg",
      author: "Pastor Dan",
      categoryIds: ["sermons"],
      origin: { kind: "feed", feedId: feed.id },
      references: [
        expect.objectContaining({ book: "JHN", chapter: 10, verse: 1 }),
      ],
    });
    // Published means Discover shows it: its chapter was rebuilt.
    expect(
      casualos.records.get(LIBRARY)!.get(contentChapterAddress("JHN", 10))
    ).toBeDefined();
    expect(
      casualos.records.get(LIBRARY)!.get(CONTENT_CHAPTER_INDEX_ADDRESS)?.data
    ).toMatchObject({ chapters: { "JHN.10": 1 } });

    expect(itemTitled(casualos, "Welcome Sunday")).toMatchObject({
      status: "needs_review",
      references: [],
    });

    const [listed] = await listFeeds(worker, key);
    expect(listed).toMatchObject({
      importing: false,
      lastError: null,
      lastImport: { added: 2, published: 1, failed: 0 },
    });
    // A feed's import doesn't replace the owner's own import summary.
    expect(
      casualos.records.get(LIBRARY)!.has(CONTENT_IMPORT_STATUS_ADDRESS)
    ).toBe(false);
  });

  it("gives each entry the language its feed declares", async () => {
    const { worker, key, casualos, feed } = setup();
    feed.language = "es-MX";
    await addFeed(worker, key);
    await worker.drain();
    expect(
      libraryItems(casualos).map((item) => item.metadata?.language)
    ).toEqual(["es", "es"]);
  });

  it("leaves everything for review when auto-publish is off", async () => {
    const { worker, key, casualos } = setup();
    await addFeed(worker, key, { autoPublish: "off" });
    await worker.drain();
    expect(libraryItems(casualos).map((item) => item.status)).toEqual([
      "needs_review",
      "needs_review",
    ]);
  });

  it("skips the entries it's told to, such as ones already in the library", async () => {
    const { worker, key, casualos } = setup();
    await addFeed(worker, key, {
      skipUrls: ["https://www.church.web.test/sermons/welcome?utm_source=x"],
    });
    await worker.drain();
    expect(libraryItems(casualos).map((item) => item.title)).toEqual([
      "The Good Shepherd",
    ]);
  });

  it("checks again every hour, importing only entries it hasn't seen", async () => {
    const { worker, key, casualos, feed } = setup();
    await addFeed(worker, key);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(2);

    // Nothing new, and the feed says so with its ETag: nothing imported.
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(2);

    feed.episodes = [
      { slug: "psalm-23", title: "The Lord Is My Shepherd (Psalm 23)" },
      ...feed.episodes,
    ];
    feed.etag = '"v2"';
    // Not due yet: a run before the hour is up leaves the feed alone.
    const hits = feed.hits;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(feed.hits).toBe(hits);

    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(3);
    expect(
      itemTitled(casualos, "The Lord Is My Shepherd (Psalm 23)")
    ).toMatchObject({
      status: "published",
      references: [expect.objectContaining({ book: "PSA", chapter: 23 })],
    });
  });

  it("checks straight away when asked", async () => {
    const { worker, key, casualos, feed } = setup();
    const added = await addFeed(worker, key);
    await worker.drain();
    feed.episodes = [{ slug: "new", title: "Romans 8" }, ...feed.episodes];
    feed.etag = '"v2"';
    const response = await call(worker, "POST", `/feeds/${added.id}/check`, {
      key,
    });
    expect(response.status).toBe(200);
    await worker.drain();
    expect(itemTitled(casualos, "Romans 8")).toMatchObject({
      status: "published",
    });
  });

  it("runs beside the owner's own imports instead of blocking them", async () => {
    const { worker, key } = setup();
    await addFeed(worker, key);
    // The feed's check has run, so its import is under way.
    await worker.drain({ batchSize: 1 });
    const own = await call(worker, "POST", "/imports", {
      key,
      body: {
        contentRecordName: LIBRARY,
        items: [{ url: "https://example.org/mine" }],
      },
    });
    expect(own.status).toBe(201);
    const active = await call(
      worker,
      "GET",
      `/imports?contentRecordName=${LIBRARY}`,
      { key }
    );
    expect(await active.json()).toMatchObject({ kind: "links" });
  });

  it("pauses when the sign-in it checks with ends, and picks up when the owner's app hands over a new one", async () => {
    const { worker, key, casualos, feed } = setup();
    await addFeed(worker, key);
    await worker.drain();

    // The owner's app replaces its session, retiring the one the feed had.
    casualos.endSession(key);
    feed.episodes = [{ slug: "acts-2", title: "Acts 2" }, ...feed.episodes];
    feed.etag = '"v2"';
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(itemTitled(casualos, "Acts 2")).toBeUndefined();
    const fresh = casualos.signIn(OWNER, "session-2");
    const [paused] = await listFeeds(worker, fresh);
    expect(paused).toMatchObject({
      status: "paused_signin",
      nextCheckAt: null,
    });
    const stored = worker.db.sqlite
      .prepare("SELECT session_key_enc FROM feeds")
      .get() as { session_key_enc: string | null };
    expect(stored.session_key_enc).toBeNull();

    // While paused, the scheduled job doesn't check it.
    const hits = feed.hits;
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(feed.hits).toBe(hits);

    const handed = await call(worker, "POST", "/feeds/session", { key: fresh });
    expect(await handed.json()).toEqual({ updated: 1 });
    await worker.drain();
    expect(itemTitled(casualos, "Acts 2")).toMatchObject({
      status: "published",
    });
    const [resumed] = await listFeeds(worker, fresh);
    expect(resumed!.status).toBe("active");
  });

  it("resumes a feed import that paused partway", async () => {
    const { worker, key, casualos } = setup();
    await addFeed(worker, key);
    // The check runs and its import starts, then the session ends as the
    // first entry is saved.
    casualos.failures.set("recordData", { code: "session_expired", times: 1 });
    await worker.drain();
    expect(libraryItems(casualos).length).toBeLessThan(2);
    expect((await listFeeds(worker, key))[0]).toMatchObject({
      status: "paused_signin",
      importing: true,
    });

    const fresh = casualos.signIn(OWNER, "session-2");
    await call(worker, "POST", "/feeds/session", { key: fresh });
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(2);
    expect(
      casualos.records.get(LIBRARY)!.get(contentChapterAddress("JHN", 10))
    ).toBeDefined();
  });

  it("notes a failing check and waits longer before the next", async () => {
    const { worker, key } = setup();
    await addFeed(worker, key);
    await worker.drain();
    worker.web.set(FEED_URL, () => new Response("Gone", { status: 404 }));

    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    const [failing] = await listFeeds(worker, key);
    expect(failing!.lastError).toMatch(/^feed_not_found/);
    expect(failing!.nextCheckAt).toBe(
      worker.clock.now + 2 * FEED_CHECK_INTERVAL_MS
    );
  });

  it("refuses a second copy of the same feed", async () => {
    const { worker, key } = setup();
    await addFeed(worker, key);
    const again = await call(worker, "POST", "/feeds", {
      key,
      body: { contentRecordName: LIBRARY, url: FEED_URL, autoPublish: "off" },
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: "feed_exists" });
  });

  it("changes a feed's settings, and keeps feeds from people who can't change the library", async () => {
    const { worker, key, casualos } = setup();
    const feed = await addFeed(worker, key);
    const updated = await call(worker, "POST", `/feeds/${feed.id}`, {
      key,
      body: { autoPublish: "off", categoryId: "sermons" },
    });
    expect(await updated.json()).toMatchObject({
      autoPublish: "off",
      categoryId: "sermons",
    });

    const stranger = casualos.signIn("someone-else");
    const listed = await call(
      worker,
      "GET",
      `/feeds?contentRecordName=${LIBRARY}`,
      { key: stranger }
    );
    expect(listed.status).toBe(403);
    const removed = await call(worker, "POST", `/feeds/${feed.id}/remove`, {
      key: stranger,
    });
    expect(removed.status).toBe(404);
    expect(await listFeeds(worker, key)).toHaveLength(1);
  });

  it("shows a feed's entries to the audience chosen for it, and its new ones once that changes", async () => {
    const { worker, key, casualos, feed } = setup();
    const added = await addFeed(worker, key, {
      audience: { filter: "translation", translation: "BSB" },
    });
    expect(added.audience).toEqual({
      filter: "translation",
      translation: "BSB",
    });
    await worker.drain();
    expect(
      libraryItems(casualos).map((item) => [
        item.filter,
        item.metadata?.translation,
      ])
    ).toEqual([
      ["translation", "BSB"],
      ["translation", "BSB"],
    ]);

    const updated = await call(worker, "POST", `/feeds/${added.id}`, {
      key,
      body: { autoPublish: "with_passage", audience: { filter: "always" } },
    });
    expect(await updated.json()).toMatchObject({
      audience: { filter: "always" },
    });
    feed.episodes = [
      { slug: "psalm-23", title: "The Lord Is My Shepherd (Psalm 23)" },
      ...feed.episodes,
    ];
    feed.etag = '"v2"';
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(
      itemTitled(casualos, "The Lord Is My Shepherd (Psalm 23)")
    ).toMatchObject({ filter: "always" });

    // Back to the default: the setting is cleared, not left behind.
    const reset = await call(worker, "POST", `/feeds/${added.id}`, {
      key,
      body: { autoPublish: "with_passage" },
    });
    expect((await reset.json()).audience).toBeUndefined();
  });

  it("forgets a removed feed along with its sign-in", async () => {
    const { worker, key, feed } = setup();
    const added = await addFeed(worker, key);
    await worker.drain();
    const response = await call(worker, "POST", `/feeds/${added.id}/remove`, {
      key,
    });
    expect(response.status).toBe(200);
    expect(await listFeeds(worker, key)).toEqual([]);
    expect(
      worker.db.sqlite.prepare("SELECT COUNT(*) AS n FROM feed_entries").get()
    ).toEqual({ n: 0 });
    const hits = feed.hits;
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(feed.hits).toBe(hits);
  });

  describe("checking many feeds", () => {
    /** Follows `count` more feeds, each with one episode of its own. */
    async function followMany(worker: TestWorker, key: string, count: number) {
      const urls: string[] = [];
      for (let i = 0; i < count; i++) {
        const url = `https://church.web.test/feed-${i}.xml`;
        urls.push(url);
        let episodes: Episode[] = [{ slug: `ep-${i}`, title: `Episode ${i}` }];
        const etag = { value: `"${i}-1"` };
        worker.web.set(url, (init) => {
          if (new Headers(init?.headers).get("If-None-Match") === etag.value) {
            return new Response(null, { status: 304 });
          }
          return new Response(rss(episodes), { headers: { ETag: etag.value } });
        });
        await addFeed(worker, key, { url, autoPublish: "off" });
        // Lets a test give this feed something new.
        Object.assign(worker.web.get(url)!, {
          publish: (episode: Episode) => {
            episodes = [episode, ...episodes];
            etag.value = `"${i}-2"`;
          },
        });
      }
      return urls;
    }

    const feedMessages = (worker: TestWorker) =>
      worker.sent.filter(
        (message): message is FeedCheckMessage => message.kind === "feed"
      );

    it("checks feeds ten to a queue message", async () => {
      const { worker, key, casualos } = setup();
      await followMany(worker, key, 12);
      await worker.drain();
      expect(libraryItems(casualos)).toHaveLength(12);

      const before = feedMessages(worker).length;
      worker.clock.now += FEED_CHECK_INTERVAL_MS;
      await runCleanup(worker.env, worker.deps);
      await worker.drain();
      // Nothing new anywhere: two messages checked all twelve.
      expect(
        feedMessages(worker)
          .slice(before)
          .map((message) => message.feedIds?.length)
      ).toEqual([10, 2]);
    });

    it("hands the rest of a batch to a fresh message once a feed starts an import, and still checks them all", async () => {
      const { worker, key, casualos } = setup();
      const urls = await followMany(worker, key, 3);
      await worker.drain();
      for (const [i, url] of urls.entries()) {
        (
          worker.web.get(url) as unknown as {
            publish: (episode: Episode) => void;
          }
        ).publish({ slug: `new-${i}`, title: `New ${i}` });
      }

      const before = feedMessages(worker).length;
      worker.clock.now += FEED_CHECK_INTERVAL_MS;
      await runCleanup(worker.env, worker.deps);
      await worker.drain();
      expect(
        feedMessages(worker)
          .slice(before)
          .map((message) => message.feedIds?.length)
      ).toEqual([3, 2, 1]);
      expect(
        libraryItems(casualos)
          .map((item) => item.title)
          .filter((title) => title.startsWith("New"))
          .sort()
      ).toEqual(["New 0", "New 1", "New 2"]);
    });

    it("keeps checking the rest of a batch when one feed fails unexpectedly", async () => {
      const { worker, key, casualos } = setup();
      const urls = await followMany(worker, key, 3);
      await worker.drain();
      // The first feed's answer breaks off partway.
      worker.web.set(
        urls[0]!,
        () =>
          new Response(
            new ReadableStream({
              start: (controller) => controller.error(new Error("reset")),
            })
          )
      );
      (
        worker.web.get(urls[2]!) as unknown as {
          publish: (episode: Episode) => void;
        }
      ).publish({ slug: "late", title: "Late arrival" });

      worker.clock.now += FEED_CHECK_INTERVAL_MS;
      await runCleanup(worker.env, worker.deps);
      await worker.drain();
      expect(itemTitled(casualos, "Late arrival")).toBeDefined();
      // Handled within the batch, not by retrying it: the broken feed was
      // asked once, and is left for its next check.
      expect(
        worker.requests.filter(
          (request) =>
            request.url === urls[0] && request.at === worker.clock.now
        )
      ).toHaveLength(1);
    });
  });
});
