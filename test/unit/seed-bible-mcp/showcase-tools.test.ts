// @vitest-environment node
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSharedPagePath } from "../../../packages/seed-bible/seed-bible/managers/SharedPagePath";
import { CUSTOMIZATION_MARKER } from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { showcasePassage } from "../../../workers/seed-bible-mcp/src/showcase-tools";
import { FakeImportService, FakeRecordsServer } from "./harness";

const USER = "user_me";

let records: FakeRecordsServer;
let importer: FakeImportService;
let client: Client;

async function connect(
  withImporter = true,
  fetchImpl: typeof fetch = withImporter ? importer.fetch : records.fetch
) {
  const server = createBibleMcpServer(
    {
      recordsEndpoint: records.endpoint,
      fetch: fetchImpl,
      contentImportUrl: withImporter ? importer.url : undefined,
    },
    {
      userId: USER,
      sessionKey: records.createSession(USER),
      canUseImages: true,
    }
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  if (result.isError) return { error: text } as any;
  if (result.structuredContent) {
    expect(result.structuredContent).toEqual(JSON.parse(text));
  }
  return JSON.parse(text);
}

async function createSample() {
  const sample = await call("createCustomBranding", {
    name: "Grace Fellowship Bible",
    kind: "sample",
    preparedFor: "Grace Fellowship",
    domain: "gracefellowship.org",
  });
  expect(sample.error).toBeUndefined();
  const locator = new URL(sample.link).searchParams.get("customization")!;
  return { ...sample, studioId: locator.split(".")[0]!, locator };
}

beforeEach(async () => {
  records = new FakeRecordsServer();
  records.addStudio("studio_plain", { [USER]: "admin" }, "Plain");
  records.put(
    "studio_plain",
    "c_plain",
    {
      id: "c_plain",
      name: "Plain",
      studioId: "studio_plain",
      variants: [
        {
          id: "light",
          name: "Light",
          baseTheme: "light",
          themes: {},
          highlightColors: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "light",
      createdAt: 1,
      updatedAt: 1,
    },
    [CUSTOMIZATION_MARKER]
  );
  importer = new FakeImportService(records);
  await connect();
});

afterEach(async () => {
  await client.close();
});

describe("createBrandingShowcase", () => {
  it("makes a sample's showcase page and hands back the link to send", async () => {
    const sample = await createSample();

    const result = await call("createBrandingShowcase", {
      brandingId: sample.id,
      note: "Pastor Dan, we built this from your sermons on John.",
      contactName: "Craig",
      contactEmail: "craig@aolab.example",
      passage: "John 3:16-17",
    });

    expect(result.showcaseLink).toBe(
      `https://seedbible.org/showcase/${importer.showcases.get(sample.studioId)!.token}`
    );
    expect(result).toMatchObject({
      brandingId: sample.id,
      preparedFor: "Grace Fellowship",
      note: "Pastor Dan, we built this from your sermons on John.",
      contact: { name: "Craig", email: "craig@aolab.example" },
      passage: "John 3:16-17",
      claimed: false,
    });
    expect(importer.showcases.get(sample.studioId)).toMatchObject({
      brandingId: sample.id,
      passage: {
        translation: "BSB",
        book: "JHN",
        chapter: 3,
        verses: "16-17",
        label: "John 3:16-17",
      },
    });
  });

  it("only makes showcases for samples", async () => {
    const result = await call("createBrandingShowcase", {
      brandingId: "c_plain",
    });

    expect(result.error).toMatch(/isn’t a sample/);
    expect(importer.showcases.size).toBe(0);
  });

  it("refuses a passage it can't show", async () => {
    const sample = await createSample();

    for (const passage of [
      "Not a book 9",
      "John 3:16; Romans 8:28",
      "John 3:36-4:2",
    ]) {
      const result = await call("createBrandingShowcase", {
        brandingId: sample.id,
        passage,
      });
      expect(result.error).toBeTruthy();
    }
    expect(importer.showcases.size).toBe(0);
  });

  it("says to change the showcase when the sample already has one", async () => {
    const sample = await createSample();
    await call("createBrandingShowcase", { brandingId: sample.id });

    const again = await call("createBrandingShowcase", {
      brandingId: sample.id,
    });

    expect(again.error).toMatch(/Change it instead/);
  });

  it("isn't offered without the import service", async () => {
    await client.close();
    await connect(false);

    const result = await call("createBrandingShowcase", {
      brandingId: "c_plain",
    });
    expect(result.error).toBeTruthy();
  });
});

describe("updateBrandingShowcase", () => {
  it("changes only what's passed, keeping the link", async () => {
    const sample = await createSample();
    const created = await call("createBrandingShowcase", {
      brandingId: sample.id,
      note: "First note.",
      contactName: "Craig",
      contactEmail: "craig@aolab.example",
      passage: "Psalm 23",
    });

    const updated = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactEmail: null,
      passage: "Romans 8:28",
    });

    expect(updated).toMatchObject({
      showcaseLink: created.showcaseLink,
      note: "First note.",
      contact: { name: "Craig", email: null },
      passage: "Romans 8:28",
    });
    expect(
      await call("updateBrandingShowcase", { brandingId: sample.id })
    ).toEqual(updated);
  });

  it("opens with a letter until the note heading is removed", async () => {
    const sample = await createSample();
    const brandingId = sample.id;
    const created = await call("createBrandingShowcase", {
      brandingId,
      noteHeading: "Dear Grace team,",
      note: "We made you a Bible.",
    });
    expect(created.noteHeading).toBe("Dear Grace team,");

    const renoted = await call("updateBrandingShowcase", {
      brandingId,
      note: "We made you your own Bible.",
    });
    expect(renoted.noteHeading).toBe("Dear Grace team,");

    const removed = await call("updateBrandingShowcase", {
      brandingId,
      noteHeading: null,
    });
    expect(removed).toMatchObject({
      noteHeading: null,
      note: "We made you your own Bible.",
    });
  });

  it("removes a field passed as null", async () => {
    const sample = await createSample();
    await call("createBrandingShowcase", {
      brandingId: sample.id,
      note: "First note.",
      contactName: "Craig",
    });

    const updated = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      note: null,
      contactName: null,
    });

    expect(updated).toMatchObject({ note: null, contact: null });
  });

  it("removes a contact that has an email when its name is passed as null", async () => {
    const sample = await createSample();
    await call("createBrandingShowcase", {
      brandingId: sample.id,
      contactName: "Craig",
      contactEmail: "craig@example.org",
    });

    const updated = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactName: null,
    });

    expect(updated.contact).toBeNull();
    expect(importer.showcases.get(sample.studioId)!.contact).toBeNull();
  });

  it("says to make a showcase first when there's none", async () => {
    const sample = await createSample();

    expect(
      (await call("updateBrandingShowcase", { brandingId: sample.id })).error
    ).toMatch(/createBrandingShowcase/);
    expect(
      (
        await call("updateBrandingShowcase", {
          brandingId: sample.id,
          note: "Hi",
        })
      ).error
    ).toMatch(/no showcase yet/);
  });
});

describe("contact's picture", () => {
  function putProfile(userId: string, profile: Record<string, unknown>) {
    records.put(userId, "profile", profile, ["publicRead"]);
  }

  it("signs the note with the account's profile name when only its ID is given", async () => {
    putProfile(USER, {
      name: "Craig Anders",
      pictureUrl: "https://cdn.test/craig.jpg",
    });
    const sample = await createSample();

    const created = await call("createBrandingShowcase", {
      brandingId: sample.id,
      note: "Hi Pastor Dan.",
      contactUserId: USER,
    });

    expect(created.contact).toEqual({
      name: "Craig Anders",
      email: null,
      userId: USER,
      title: null,
      signatureUrl: null,
    });
    expect(importer.showcases.get(sample.studioId)!.contact).toEqual({
      name: "Craig Anders",
      email: null,
      userId: USER,
      title: null,
      signatureUrl: null,
    });
  });

  it("keeps the name it was given, and takes the picture off with null", async () => {
    putProfile(USER, { name: "Craig Anders" });
    const sample = await createSample();
    await call("createBrandingShowcase", {
      brandingId: sample.id,
      contactName: "Craig",
      contactUserId: USER,
    });

    const updated = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactUserId: null,
    });
    expect(updated.contact).toEqual({
      name: "Craig",
      email: null,
      userId: null,
      title: null,
      signatureUrl: null,
    });

    await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactUserId: USER,
    });
    const removed = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactName: null,
    });
    expect(removed.contact).toBeNull();
  });

  it("refuses an ID no account has, and an account with no name to sign with", async () => {
    const sample = await createSample();

    expect(
      (
        await call("createBrandingShowcase", {
          brandingId: sample.id,
          contactUserId: "user_nobody",
        })
      ).error
    ).toMatch(/No Seed Bible account has the ID "user_nobody"/);

    records.put(USER, "something", {}, []);
    expect(
      (
        await call("createBrandingShowcase", {
          brandingId: sample.id,
          contactUserId: USER,
        })
      ).error
    ).toMatch(/no name to sign the note with/);
    expect(importer.showcases.has(sample.studioId)).toBe(false);
  });
});

describe("contact's title and signature", () => {
  const PNG = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
  ]);
  const base64 = Buffer.from(PNG).toString("base64");

  it("uploads the signature to the user's own files, and removes each with null", async () => {
    const sample = await createSample();

    const created = await call("createBrandingShowcase", {
      brandingId: sample.id,
      note: "Hi Pastor Dan.",
      contactName: "Craig Bradley",
      contactTitle: "Executive Director at AO Lab",
      contactSignature: `data:image/png;base64,${base64}`,
    });

    const { signatureUrl } = created.contact;
    expect(created.contact.title).toBe("Executive Director at AO Lab");
    expect(signatureUrl).toContain(`/${USER}/`);
    expect(records.files.get(signatureUrl)!.type).toBe("image/png");

    const renamed = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactName: "Craig B.",
    });
    expect(renamed.contact).toMatchObject({
      name: "Craig B.",
      title: "Executive Director at AO Lab",
      signatureUrl,
    });

    const unsigned = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactSignature: null,
    });
    expect(unsigned.contact).toMatchObject({
      title: "Executive Director at AO Lab",
      signatureUrl: null,
    });
    const untitled = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactTitle: null,
    });
    expect(untitled.contact).toMatchObject({ name: "Craig B.", title: null });
  });

  it("doesn't sign for someone else when the contact becomes another account", async () => {
    records.put(USER, "profile", { name: "Craig" }, ["publicRead"]);
    records.put("user_alice", "profile", { name: "Alice" }, ["publicRead"]);
    const sample = await createSample();
    const created = await call("createBrandingShowcase", {
      brandingId: sample.id,
      contactName: "Craig",
      contactEmail: "craig@aolab.example",
      contactTitle: "Executive Director",
      contactSignature: base64,
    });

    // Adding the account of someone who had none doesn't change who they are.
    const linked = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactUserId: USER,
    });
    expect(linked.contact).toEqual({ ...created.contact, userId: USER });

    const replaced = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      contactUserId: "user_alice",
      contactTitle: "Outreach Lead",
    });
    expect(replaced.contact).toEqual({
      name: "Alice",
      email: null,
      userId: "user_alice",
      title: "Outreach Lead",
      signatureUrl: null,
    });
  });

  it("downloads a signature given by its address", async () => {
    await client.close();
    await connect(true, async (input, init) =>
      String(input) === "https://aolab.example/signature.png"
        ? new Response(PNG)
        : importer.fetch(input, init)
    );
    const sample = await createSample();

    const created = await call("createBrandingShowcase", {
      brandingId: sample.id,
      contactName: "Craig",
      contactSignature: "https://aolab.example/signature.png",
    });

    const file = records.files.get(created.contact.signatureUrl)!;
    expect([...file.bytes]).toEqual([...PNG]);
  });

  it("uploads nothing when the request is refused", async () => {
    const sample = await createSample();
    const files = records.files.size;
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64");
    const signed = { brandingId: sample.id, contactSignature: base64 };

    const refused = [
      await call("createBrandingShowcase", signed),
      await call("createBrandingShowcase", {
        ...signed,
        contactName: "Craig",
        passage: "Not a book 9",
      }),
      await call("createBrandingShowcase", {
        brandingId: sample.id,
        contactName: "Craig",
        contactSignature: jpeg,
      }),
      await call("createBrandingShowcase", {
        brandingId: sample.id,
        contactName: "Craig",
        contactTitle: "x".repeat(101),
      }),
      await call("updateBrandingShowcase", { ...signed, contactName: "Craig" }),
    ];
    expect(refused[0].error).toMatch(/needs a contactName/);
    expect(refused[2].error).toMatch(/image\/jpeg/);
    expect(refused[4].error).toMatch(/no showcase yet/);
    expect(refused.every((result) => result.error)).toBe(true);
    expect(importer.showcases.has(sample.studioId)).toBe(false);

    await call("createBrandingShowcase", { brandingId: sample.id });
    const again = await call("createBrandingShowcase", {
      ...signed,
      contactName: "Craig",
    });
    expect(again.error).toMatch(/already has a showcase/);
    expect(records.files.size).toBe(files);
  });
});

describe("featured playlist", () => {
  const PLAYLIST_RECORD = "user.craig";

  function putPlaylist(id: string, overrides: Record<string, unknown> = {}) {
    records.put(
      PLAYLIST_RECORD,
      id,
      {
        id,
        recordName: PLAYLIST_RECORD,
        authorUserId: "craig",
        title: "Life in His Name",
        description: null,
        items: [],
        createdAtMs: 1,
        updatedAtMs: 1,
        ...overrides,
      },
      ["publicRead:playlists"]
    );
  }

  it("features a playlist from its share link, and takes it off with null", async () => {
    putPlaylist("series_john");
    const sample = await createSample();
    await call("createBrandingShowcase", { brandingId: sample.id });

    const updated = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      playlist: `https://seedbible.org/en/playlist/${PLAYLIST_RECORD}.series_john/life-in-his-name`,
    });

    expect(importer.showcases.get(sample.studioId)!.playlist).toBe(
      `${PLAYLIST_RECORD}.series_john`
    );
    const link = new URL(updated.playlistLink);
    expect(link.pathname).toBe(
      `/en/playlist/${encodeURIComponent(`${PLAYLIST_RECORD}.series_john`)}`
    );
    expect(link.searchParams.get("customization")).toBe(sample.locator);

    const cleared = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      playlist: null,
    });
    expect(cleared.playlistLink).toBeNull();
    expect(importer.showcases.get(sample.studioId)!.playlist).toBeNull();
  });

  it("refuses a playlist the ministry couldn't open", async () => {
    putPlaylist("draft_series", { title: "Next Series", draft: true });
    const sample = await createSample();

    const draft = await call("createBrandingShowcase", {
      brandingId: sample.id,
      playlist: `${PLAYLIST_RECORD}.draft_series`,
    });
    expect(draft.error).toMatch(/"Next Series" is a draft/);

    const missing = await call("createBrandingShowcase", {
      brandingId: sample.id,
      playlist: `${PLAYLIST_RECORD}.gone`,
    });
    expect(missing.error).toMatch(/couldn’t be found/);

    const notAPlaylist = await call("createBrandingShowcase", {
      brandingId: sample.id,
      playlist: "https://www.youtube.com/playlist?list=PL123",
    });
    expect(notAPlaylist.error).toMatch(/isn’t a Seed Bible playlist/);
    expect(importer.showcases.has(sample.studioId)).toBe(false);
  });
});

describe("featured reading plan", () => {
  const RECORD = "user.craig";

  function putPlan(address: string, overrides: Record<string, unknown> = {}) {
    records.put(
      RECORD,
      address,
      {
        address,
        recordName: RECORD,
        title: "A Week in John",
        description: null,
        status: "complete",
        sessions: [],
        ...overrides,
      },
      ["publicRead:readingPlans"]
    );
  }

  it("features a plan from its share link, and leaves the playlist alone", async () => {
    putPlan("plan_john");
    const sample = await createSample();
    await call("createBrandingShowcase", { brandingId: sample.id });
    importer.showcases.get(sample.studioId)!.playlist = "user.craig.series";

    const updated = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      readingPlan: `https://seedbible.org${buildSharedPagePath({
        kind: "readingPlan",
        language: "en",
        locator: `${RECORD}.plan_john`,
        title: "A Week in John",
      })}`,
    });

    expect(importer.showcases.get(sample.studioId)).toMatchObject({
      playlist: "user.craig.series",
      readingPlan: `${RECORD}.plan_john`,
    });
    const link = new URL(updated.readingPlanLink);
    expect(link.pathname).toBe(
      buildSharedPagePath({
        kind: "readingPlan",
        language: "en",
        locator: `${RECORD}.plan_john`,
        title: null,
      })
    );
    expect(link.searchParams.get("customization")).toBe(sample.locator);

    const cleared = await call("updateBrandingShowcase", {
      brandingId: sample.id,
      readingPlan: null,
    });
    expect(cleared.readingPlanLink).toBeNull();
    expect(cleared.playlistLink).not.toBeNull();
  });

  it("refuses a plan the ministry couldn't open, or something that isn't one", async () => {
    putPlan("draft_plan", { title: "Next Plan", status: "draft" });
    putPlan("a_playlist", { sessions: undefined, items: [] });
    const sample = await createSample();
    const errorFor = async (readingPlan: string) =>
      (
        await call("createBrandingShowcase", {
          brandingId: sample.id,
          readingPlan,
        })
      ).error;

    expect(await errorFor(`${RECORD}.draft_plan`)).toMatch(
      /"Next Plan" is a draft/
    );
    expect(await errorFor(`${RECORD}.gone`)).toMatch(
      /reading plan couldn’t be found/
    );
    expect(await errorFor(`${RECORD}.a_playlist`)).toMatch(
      /isn’t to a reading plan/
    );
    expect(
      await errorFor(`https://seedbible.org/en/playlist/${RECORD}.series`)
    ).toMatch(/isn’t a Seed Bible reading plan/);
    expect(importer.showcases.has(sample.studioId)).toBe(false);
  });
});

describe("showcasePassage", () => {
  it("writes a whole chapter without verses, in the branding's translation", () => {
    expect(showcasePassage("Psalm 23", "WEB")).toEqual({
      translation: "WEB",
      book: "PSA",
      chapter: 23,
      verses: null,
      label: "Psalms 23",
    });
    expect(showcasePassage("Rom 8:28", "BSB").verses).toBe("28");
  });
});
