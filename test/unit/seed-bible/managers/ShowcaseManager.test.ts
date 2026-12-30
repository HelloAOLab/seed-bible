import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import {
  createShowcaseManager,
  showcaseBibleUrl,
  showcaseCustomizationLocator,
  showcaseFrameUrl,
  showcaseMeta,
} from "@packages/seed-bible/seed-bible/managers/ShowcaseManager";
import { createReadingPlan } from "@packages/seed-bible/seed-bible/managers/readingPlanSchema";
import type { Showcase } from "@packages/seed-bible/seed-bible/managers/customContent/importApi";

describe("showcase links", () => {
  it("keep the deployment's base path", () => {
    expect(
      showcaseFrameUrl({
        basePath: "/preview",
        language: "es",
        passage: {
          translation: "RVR",
          book: "PSA",
          chapter: 23,
          verses: null,
          label: "Salmos 23",
        },
        themeId: "dark",
        customizationLocator: "s.c",
        device: "phone",
      })
    ).toBe(
      "/preview/es/RVR/psalms/23?embed=showcase&app.themeId=dark&customization=s.c"
    );
    expect(
      showcaseFrameUrl({
        basePath: "",
        language: "en",
        passage: {
          translation: "BSB",
          book: "JHN",
          chapter: 3,
          verses: null,
          label: "John 3",
        },
        themeId: "light",
        customizationLocator: "s.c",
        device: "desktop",
      })
    ).toBe(
      "/en/BSB/john/3?embed=showcase-desktop&app.themeId=light&customization=s.c"
    );
    expect(
      showcaseBibleUrl({
        basePath: "/preview",
        language: "es",
        customizationLocator: "s.c",
        claim: true,
      })
    ).toBe("/preview/es/today?customization=s.c&claim=1");
  });
});

describe("a showcase the server already read", () => {
  const TOKEN = "tok_123";
  const BRANDING = "customization_grace";

  function showcaseBody(overrides: Record<string, unknown> = {}) {
    return {
      token: TOKEN,
      studioId: "studio-grace",
      brandingId: BRANDING,
      preparedFor: "Grace Fellowship",
      note: "Pastor Dan, we built this from your sermons on John.",
      contact: { name: "Craig", email: null, userId: "craig" },
      passage: null,
      playlist: null,
      readingPlan: null,
      claimed: false,
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    };
  }

  /** The import worker, answering each showcase read with `answer`. */
  function worker(answer: () => Response) {
    const reads: string[] = [];
    const service = createContentImportClient(
      "https://import.test",
      async (input) => {
        reads.push(new URL(String(input)).pathname);
        return answer();
      }
    );
    return { service, reads };
  }

  function create(
    answer: () => Response,
    initialSeed?: unknown,
    records: Record<string, unknown> = {}
  ) {
    const { service, reads } = worker(answer);
    const manager = createShowcaseManager({
      token: TOKEN,
      service,
      getData: async (recordName, address) => {
        const key = `${recordName}/${address}`;
        return key in records
          ? { success: true, data: records[key] }
          : { success: false };
      },
      initialSeed,
    });
    return { manager, reads };
  }

  it("hands the server a finished read, picture included", async () => {
    const { manager } = create(() => Response.json(showcaseBody()), undefined, {
      "craig/profile": { name: "Craig", pictureUrl: "https://cdn.test/c.png" },
    });
    expect(manager.getSeed()).toBeNull();

    await manager.initialLoadPromise;

    expect(manager.getSeed()).toEqual({
      token: TOKEN,
      status: "ready",
      showcase: expect.objectContaining({ note: showcaseBody().note }),
      playlist: null,
      readingPlan: null,
      contactPicture: "https://cdn.test/c.png",
      complete: true,
    });
  });

  // The record names the branding the server drew the page in, so it's
  // embedded even when the server stopped waiting for the rest; otherwise
  // the browser would drop the branding until it read the showcase again.
  it("hands a server that gave up on the picture the record it did read", async () => {
    vi.useFakeTimers();
    vi.stubEnv("SSR", true);
    onTestFinished(() => {
      vi.unstubAllEnvs();
      vi.useRealTimers();
    });
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => quiet.mockRestore());
    const { service } = worker(() => Response.json(showcaseBody()));
    const manager = createShowcaseManager({
      token: TOKEN,
      service,
      getData: () => new Promise(() => {}),
    });

    await vi.advanceTimersByTimeAsync(5000);
    await manager.initialLoadPromise;

    expect(manager.getSeed()).toEqual({
      token: TOKEN,
      status: "ready",
      showcase: expect.objectContaining({ brandingId: BRANDING }),
      playlist: null,
      readingPlan: null,
      contactPicture: null,
      complete: false,
    });
  });

  it("finishes a partial read from the server without reading the record again", async () => {
    const partial = {
      token: TOKEN,
      status: "ready",
      showcase: showcaseBody(),
      playlist: null,
      readingPlan: null,
      contactPicture: null,
      complete: false,
    };
    const { manager, reads } = create(
      () => Response.json({ error: "unexpected" }, { status: 500 }),
      partial,
      {
        "craig/profile": {
          name: "Craig",
          pictureUrl: "https://cdn.test/c.png",
        },
      }
    );

    expect(manager.status.value).toBe("ready");
    expect(showcaseCustomizationLocator(manager)).toBe(
      `studio-grace.${BRANDING}`
    );
    await manager.initialLoadPromise;

    expect(reads).toEqual([]);
    expect(manager.contactPicture.value).toBe("https://cdn.test/c.png");
    expect(manager.getSeed()?.complete).toBe(true);
  });

  it("starts from the server's read without asking the worker again", async () => {
    const first = create(() => Response.json(showcaseBody()));
    await first.manager.initialLoadPromise;
    const seed = JSON.parse(JSON.stringify(first.manager.getSeed()));

    const { manager, reads } = create(
      () => Response.json({ error: "unexpected" }, { status: 500 }),
      seed
    );

    expect(manager.status.value).toBe("ready");
    expect(manager.showcase.value?.note).toBe(showcaseBody().note);
    await manager.initialLoadPromise;
    expect(reads).toEqual([]);
  });

  it("hands on the featured reading plan without its sessions", async () => {
    const body = showcaseBody({ readingPlan: "user.craig.plan_john" });
    const plan = createReadingPlan("user.craig", "craig", "plan_john", 1, {
      title: "A Week in John",
      sessions: [{ id: "day-1", note: "A long note.", readings: [] }],
    });
    const first = create(() => Response.json(body), undefined, {
      "user.craig/plan_john": plan,
    });
    await first.manager.initialLoadPromise;
    const seed = JSON.parse(JSON.stringify(first.manager.getSeed()));
    expect(seed.readingPlan.title).toBe("A Week in John");
    expect(JSON.stringify(seed)).not.toContain("A long note.");

    const { manager } = create(
      () => Response.json({ error: "unexpected" }, { status: 500 }),
      seed
    );
    expect(manager.readingPlan.value?.title).toBe("A Week in John");
  });

  it("keeps a showcase that wasn't found as not found", async () => {
    const first = create(() =>
      Response.json(
        { error: "showcase_not_found", message: "No showcase." },
        { status: 404 }
      )
    );
    await first.manager.initialLoadPromise;
    const seed = first.manager.getSeed();
    expect(seed).toMatchObject({ status: "notFound", showcase: null });

    const { manager, reads } = create(
      () => Response.json(showcaseBody()),
      seed
    );
    expect(manager.status.value).toBe("notFound");
    expect(reads).toEqual([]);
  });

  it.each([
    ["the server", true, "loading"],
    ["the browser", false, "error"],
  ])(
    "gives no read to embed when the worker couldn't be reached, drawn as %s draws it",
    async (_, ssr, expected) => {
      vi.stubEnv("SSR", ssr);
      onTestFinished(() => void vi.unstubAllEnvs());
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => quiet.mockRestore());
      const { manager } = create(() =>
        Response.json({ error: "internal" }, { status: 502 })
      );
      await manager.initialLoadPromise;

      expect(manager.status.value).toBe(expected);
      expect(manager.getSeed()).toBeNull();
    }
  );

  it.each([
    ["another showcase", { token: "tok_other" }],
    ["a malformed read", { showcase: { note: 3 } }],
  ])(
    "reads the showcase itself when the page's read is for %s",
    async (_, change) => {
      const seed = {
        token: TOKEN,
        status: "ready",
        showcase: showcaseBody(),
        playlist: null,
        readingPlan: null,
        contactPicture: null,
        complete: true,
        ...("token" in change ? { token: change.token } : {}),
        ...("showcase" in change ? { showcase: change.showcase } : {}),
      };
      const { manager, reads } = create(
        () => Response.json(showcaseBody({ note: "Fresh from the worker." })),
        seed
      );
      expect(manager.status.value).toBe("loading");

      await manager.initialLoadPromise;

      expect(reads).toEqual([`/showcases/${TOKEN}`]);
      expect(manager.showcase.value?.note).toBe("Fresh from the worker.");
    }
  );

  describe("the branding it's drawn in", () => {
    const LOCATOR = `studio-grace.${BRANDING}`;

    it("is known at once when the page came with the server's read", async () => {
      const first = create(() => Response.json(showcaseBody()));
      await first.manager.initialLoadPromise;
      const { manager } = create(
        () => Response.json(showcaseBody()),
        first.manager.getSeed()
      );

      expect(showcaseCustomizationLocator(manager)).toBe(LOCATOR);
    });

    it("comes from the showcase once it's read", async () => {
      const { manager } = create(() => Response.json(showcaseBody()));

      await expect(showcaseCustomizationLocator(manager)).resolves.toBe(
        LOCATOR
      );
    });

    it("is none for a showcase that doesn't exist", async () => {
      const { manager } = create(() =>
        Response.json(
          { error: "showcase_not_found", message: "No showcase." },
          { status: 404 }
        )
      );

      await expect(showcaseCustomizationLocator(manager)).resolves.toBeNull();
    });

    it("waits in the browser for a read that failed to be tried again", async () => {
      vi.stubEnv("SSR", false);
      onTestFinished(() => void vi.unstubAllEnvs());
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => quiet.mockRestore());
      let fail = true;
      const { manager } = create(() =>
        fail
          ? Response.json({ error: "internal" }, { status: 502 })
          : Response.json(showcaseBody())
      );
      let settled: string | null | undefined;
      void Promise.resolve(showcaseCustomizationLocator(manager)).then(
        (locator) => {
          settled = locator;
        }
      );
      await manager.initialLoadPromise;
      await Promise.resolve();
      expect(manager.status.value).toBe("error");
      expect(settled).toBeUndefined();

      fail = false;
      await manager.load();
      await Promise.resolve();

      expect(settled).toBe(LOCATOR);
    });

    it("gives up with the server render when the worker can't be reached", async () => {
      vi.stubEnv("SSR", true);
      onTestFinished(() => void vi.unstubAllEnvs());
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => quiet.mockRestore());
      const { manager } = create(() =>
        Response.json({ error: "internal" }, { status: 502 })
      );

      await expect(showcaseCustomizationLocator(manager)).resolves.toBeNull();
    });
  });
});

describe("a showcase page's title and description", () => {
  const t = (key: string, options: Record<string, unknown>) =>
    String(options.defaultValue).replace(/\{\{(\w+)\}\}/g, (_, name) =>
      String(options[name])
    );
  const read = (overrides: Partial<Showcase> = {}): Showcase => ({
    token: "tok",
    noteHeading: null,
    studioId: "studio",
    brandingId: "customization_grace",
    preparedFor: "Grace Fellowship",
    note: "A private note.",
    contact: null,
    passage: null,
    playlist: null,
    readingPlan: null,
    claimed: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  });
  const meta = (options: Partial<Parameters<typeof showcaseMeta>[1]> = {}) =>
    showcaseMeta(t, {
      status: "ready",
      showcase: read(),
      name: "Grace Fellowship",
      brandingGone: false,
      siteName: "Grace Fellowship",
      ...options,
    });

  it("names the sample and who it was made for, and keeps the note private", () => {
    expect(meta()).toEqual({
      title: "Meet the Grace Fellowship Bible",
      socialTitle: "Meet the Grace Fellowship Bible",
      description:
        "A private preview prepared for Grace Fellowship by AO Lab: your name, your colors and your teaching beside the text.",
    });
    expect(meta({ name: "Grace Bible" }).title).toBe("Meet the Grace Bible");
  });

  it("says a claimed sample is live", () => {
    expect(meta({ showcase: read({ claimed: true }) }).description).toBe(
      "Claimed by Grace Fellowship. This Bible is now live."
    );
  });

  it("stays generic until the showcase and its branding are read", () => {
    for (const options of [
      { status: "loading" as const, showcase: null },
      { name: null },
    ]) {
      expect(meta(options)).toEqual({
        title: "A private preview | Grace Fellowship",
        socialTitle: "A private preview",
        description: "A private preview prepared by AO Lab",
      });
    }
  });

  it("says when the preview is gone, as the page does", () => {
    expect(meta({ status: "notFound", showcase: null })).toMatchObject({
      socialTitle: "This preview isn't available",
      description: "It may have been removed, or the link may be incomplete.",
    });
    expect(meta({ brandingGone: true }).socialTitle).toBe(
      "This preview isn't available"
    );
    expect(meta({ status: "removed", showcase: null }).socialTitle).toBe(
      "This preview has been removed"
    );
    expect(meta({ status: "error" }).title).toBe(
      "This preview couldn't be loaded | Grace Fellowship"
    );
  });
});
