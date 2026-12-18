import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import {
  createShowcaseManager,
  showcaseBibleUrl,
  showcaseFrameUrl,
  showcaseTokenFrom,
} from "@packages/seed-bible/seed-bible/managers/ShowcaseManager";

describe("showcaseTokenFrom", () => {
  it("reads the token only from a link that also names the branding", () => {
    expect(
      showcaseTokenFrom(
        new URL("https://seedbible.org/?customization=s.c&showcase=tok")
      )
    ).toBe("tok");
    expect(
      showcaseTokenFrom(new URL("https://seedbible.org/?showcase=tok"))
    ).toBeNull();
    expect(
      showcaseTokenFrom(
        new URL("https://seedbible.org/?customization=s.c&showcase=%20")
      )
    ).toBeNull();
  });
});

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
    expect(showcaseBibleUrl("/preview", "s.c", { claim: true })).toBe(
      "/preview/?customization=s.c&claim=1"
    );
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
      brandingId: () => BRANDING,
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
      contactPicture: "https://cdn.test/c.png",
    });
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
    ["another branding", { brandingId: "customization_other" }],
    ["a malformed read", { showcase: { note: 3 } }],
  ])(
    "reads the showcase itself when the page's read is for %s",
    async (_, change) => {
      const seed = {
        token: TOKEN,
        status: "ready",
        showcase: showcaseBody(
          "brandingId" in change ? { brandingId: change.brandingId } : {}
        ),
        playlist: null,
        contactPicture: null,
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
});
