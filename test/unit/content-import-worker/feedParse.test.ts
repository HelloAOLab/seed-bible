// @vitest-environment node
import {
  FeedParseError,
  parseFeed,
} from "../../../workers/content-import/src/feeds/parse";

describe("parseFeed", () => {
  it("reads an Atom feed: alternate links, summaries, authors and dates", () => {
    const feed = parseFeed(
      `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">Daily Bread</title>
  <link rel="self" href="https://blog.example/atom.xml"/>
  <link href="https://blog.example/"/>
  <entry>
    <title type="html">Faith &amp;amp; Works &#8211; James 2</title>
    <link rel="edit" href="https://blog.example/edit/1"/>
    <link rel="alternate" type="text/html" href="/posts/faith-and-works"/>
    <id>tag:blog.example,2026:1</id>
    <published>2026-11-02T08:00:00Z</published>
    <author><name>Ruth A.</name><email>ruth@example.org</email></author>
    <summary type="html">&lt;p&gt;What does &lt;b&gt;James&lt;/b&gt; mean?&lt;/p&gt;</summary>
    <content type="html">&lt;p&gt;Read James 2:14-26 with Romans 4.&lt;/p&gt;&lt;img src="/img/james.png"&gt;</content>
  </entry>
</feed>`,
      "https://blog.example/atom.xml"
    );
    expect(feed).toEqual({
      title: "Daily Bread",
      siteUrl: "https://blog.example/",
      entries: [
        {
          url: "https://blog.example/posts/faith-and-works",
          guid: "tag:blog.example,2026:1",
          title: "Faith & Works – James 2",
          description: "What does James mean?",
          text: "Read James 2:14-26 with Romans 4.",
          image: "https://blog.example/img/james.png",
          author: "Ruth A.",
          publishedAt: Date.parse("2026-11-02T08:00:00Z"),
        },
      ],
    });
  });

  it("reads RSS 1.0 (RDF), whose items follow the channel", () => {
    const feed = parseFeed(
      `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel><title>Old School</title><link>https://old.example/</link></channel>
  <item rdf:about="https://old.example/1">
    <title>Psalm 1</title>
    <link>https://old.example/1</link>
    <dc:creator>Editor</dc:creator>
    <dc:date>2026-10-01T00:00:00Z</dc:date>
  </item>
</rdf:RDF>`,
      "https://old.example/rss"
    );
    expect(feed.title).toBe("Old School");
    expect(feed.entries).toEqual([
      expect.objectContaining({
        url: "https://old.example/1",
        title: "Psalm 1",
        author: "Editor",
        publishedAt: Date.parse("2026-10-01T00:00:00Z"),
      }),
    ]);
  });

  it("falls back to a permalink guid, then to a podcast's audio, for an entry's link", () => {
    const feed = parseFeed(
      `<rss version="2.0"><channel><title>Pod</title>
  <item><title>Permalink</title><guid>https://pod.example/ep/1</guid></item>
  <item><title>Audio only</title><guid isPermaLink="false">ep-2</guid>
    <enclosure url="https://cdn.pod.example/ep2.mp3" type="audio/mpeg" length="1"/></item>
  <item><title>Nowhere</title><guid isPermaLink="false">ep-3</guid></item>
</channel></rss>`,
      "https://pod.example/feed"
    );
    expect(feed.entries.map((entry) => [entry.title, entry.url])).toEqual([
      ["Permalink", "https://pod.example/ep/1"],
      ["Audio only", "https://cdn.pod.example/ep2.mp3"],
    ]);
  });

  it("keeps the name out of an RSS author's email, and drops a bare email", () => {
    const feed = parseFeed(
      `<rss><channel><title>T</title>
  <item><title>A</title><link>https://x.example/a</link><author>dan@x.example (Dan Smith)</author></item>
  <item><title>B</title><link>https://x.example/b</link><author>dan@x.example</author></item>
</channel></rss>`,
      "https://x.example/rss"
    );
    expect(feed.entries.map((entry) => entry.author)).toEqual([
      "Dan Smith",
      undefined,
    ]);
  });

  it("reads the language a feed declares, letting an entry's own win", () => {
    const rssFeed = parseFeed(
      `<rss><channel><title>T</title><language>es-MX</language>
  <item><title>A</title><link>https://x.example/a</link></item>
  <item><title>B</title><link>https://x.example/b</link><dc:language>en</dc:language></item>
</channel></rss>`,
      "https://x.example/rss"
    );
    expect(rssFeed.language).toBe("es-MX");
    expect(rssFeed.entries.map((entry) => entry.language)).toEqual([
      "es-MX",
      "en",
    ]);

    const atomFeed = parseFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="pt-BR"><title>T</title>
  <entry><title>A</title><link href="https://x.example/a"/></entry>
  <entry xml:lang="fr"><title>B</title><link href="https://x.example/b"/></entry>
</feed>`,
      "https://x.example/atom"
    );
    expect(atomFeed.entries.map((entry) => entry.language)).toEqual([
      "pt-BR",
      "fr",
    ]);
  });

  it("leaves the language out when a feed doesn't declare one", () => {
    const feed = parseFeed(
      `<rss><channel><title>T</title>
  <item><title>A</title><link>https://x.example/a</link></item>
</channel></rss>`,
      "https://x.example/rss"
    );
    expect(feed.language).toBeUndefined();
    expect(feed.entries[0]!.language).toBeUndefined();
  });

  it("refuses a web page that isn't a feed", () => {
    expect(() =>
      parseFeed("<html><body>Hi</body></html>", "https://x.example/")
    ).toThrow(FeedParseError);
  });
});
