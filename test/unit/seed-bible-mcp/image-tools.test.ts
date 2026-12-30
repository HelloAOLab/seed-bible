import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { FakeRecordsServer } from "./harness";

const USER = "user_me";
/** One pixel. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG = Uint8Array.from(Buffer.from(PNG_BASE64, "base64"));
const BEACH_URL = "https://photos.example/beach.png";

let records: FakeRecordsServer;
let clients: Client[];

async function connect(userId: string | null = USER, canUseImages = true) {
  const fetchImpl: typeof fetch = async (input, init) =>
    String(input) === BEACH_URL
      ? new Response(PNG, { headers: { "Content-Type": "image/png" } })
      : records.fetch(input, init);
  const server = createBibleMcpServer(
    { recordsEndpoint: records.endpoint, fetch: fetchImpl },
    userId
      ? { userId, sessionKey: records.createSession(userId), canUseImages }
      : undefined
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
  clients.push(client);
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: {
      type: string;
      text?: string;
      data?: string;
      mimeType?: string;
    }[];
    isError?: boolean;
  };
  const text = result.content[0]!.text!;
  if (result.isError) return { error: text };
  return {
    ...JSON.parse(text),
    picture: result.content.find((part) => part.type === "image"),
  };
}

beforeEach(() => {
  records = new FakeRecordsServer();
  clients = [];
});

afterEach(async () => {
  await Promise.all(clients.map((client) => client.close()));
});

describe("the user's own images", () => {
  it("are none for someone who never saved one", async () => {
    expect(await call(await connect(), "listMyImages")).toMatchObject({
      total: 0,
      images: [],
    });
  });

  it("are saved privately, and can be listed and looked at again", async () => {
    const client = await connect();
    const added = await call(client, "addMyImage", { imageUrl: BEACH_URL });
    expect(added).toMatchObject({ private: true, url: null });

    const listed = await call(client, "listMyImages");
    expect(listed.total).toBe(1);
    expect(listed.images[0]).toMatchObject({ image: added.image, url: null });

    const viewed = await call(client, "viewMyImage", { image: added.image });
    expect(viewed.picture).toMatchObject({
      mimeType: "image/png",
      data: PNG_BASE64,
    });
  });

  it("can be a file attached to the chat, where the app passes those on", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "addMyImage")!;
    const { imageFile } = tool.inputSchema.properties as Record<
      string,
      { properties: object; required: string[] }
    >;
    // What ChatGPT needs to find the input, and to accept its schema.
    expect(tool._meta).toEqual({ "openai/fileParams": ["imageFile"] });
    expect(Object.keys(imageFile!.properties).sort()).toEqual([
      "download_url",
      "file_id",
      "file_name",
      "mime_type",
    ]);
    expect([...imageFile!.required].sort()).toEqual([
      "download_url",
      "file_id",
    ]);

    const file = { download_url: BEACH_URL, file_id: "file_1" };
    const added = await call(client, "addMyImage", { imageFile: file });
    expect(added).toMatchObject({ private: true, url: null });

    const both = await call(client, "addMyImage", {
      imageFile: file,
      imageUrl: BEACH_URL,
    });
    expect(both.error).toContain("exactly one");
    expect((await call(client, "listMyImages")).total).toBe(1);
  });

  it("can't be opened by their link, or by anyone else", async () => {
    const mine = await connect();
    const { image } = await call(mine, "addMyImage", { imageUrl: BEACH_URL });
    const [fileUrl] = [...records.files.keys()];

    expect(records.fileMarkers.get(fileUrl!)).toEqual(["private"]);
    expect((await records.fetch(fileUrl!)).status).toBe(403);
    expect(records.records.get(USER)!.get(image)!.markers).toEqual([
      "private:userGallery",
    ]);

    const stranger = await connect("user_other");
    expect((await call(stranger, "listMyImages")).total).toBe(0);
    expect((await call(stranger, "viewMyImage", { image })).error).toContain(
      "no image"
    );
  });

  it("aren't offered to a connection that isn't signed in", async () => {
    const { tools } = await (await connect(null)).listTools();

    expect(tools.map((tool) => tool.name)).not.toContain("listMyImages");
  });

  it("show the app's small copy unless the full size is asked for", async () => {
    const client = await connect();
    const { image } = await call(client, "addMyImage", {
      imageBase64: PNG_BASE64,
    });
    const stored = records.records.get(USER)!.get(image)!;
    records.put(
      USER,
      image,
      { ...(stored.data as object), thumbnail: "data:image/jpeg;base64,AAAA" },
      stored.markers
    );

    const small = await call(client, "viewMyImage", { image });
    expect(small.picture).toMatchObject({
      mimeType: "image/jpeg",
      data: "AAAA",
    });
    const full = await call(client, "viewMyImage", { image, fullSize: true });
    expect(full.picture!.data).toBe(PNG_BASE64);
  });

  it("come with a viewer, so the user sees them too", async () => {
    const client = await connect();
    const { image } = await call(client, "addMyImage", { imageUrl: BEACH_URL });

    const { tools } = await client.listTools();
    const meta = tools.find(({ name }) => name === "viewMyImage")!._meta as {
      ui: { resourceUri: string };
    };
    const { contents } = await client.readResource({
      uri: meta.ui.resourceUri,
    });
    const viewed = await client.callTool({
      name: "viewMyImage",
      arguments: { image },
    });

    expect(contents[0]).toMatchObject({
      uri: meta.ui.resourceUri,
      mimeType: "text/html;profile=mcp-app",
    });
    expect(viewed._meta).toEqual({
      "seedbible/image": { mimeType: "image/png", data: PNG_BASE64 },
    });
  });

  it("include the public covers uploaded in the app, newest first", async () => {
    const client = await connect();
    records.put(
      USER,
      "photo_cover",
      {
        id: "photo_cover",
        url: "https://files.test/cover.jpg",
        createdAtMs: 1,
      },
      ["publicRead:userGallery"]
    );
    const { image } = await call(client, "addMyImage", { imageUrl: BEACH_URL });

    const { images } = await call(client, "listMyImages");
    expect(images).toMatchObject([
      { image, private: true },
      {
        image: "photo_cover",
        private: false,
        url: "https://files.test/cover.jpg",
      },
    ]);
  });

  it("can be as large as the limit, and still be opened", async () => {
    const client = await connect();
    const largest = Buffer.concat([
      Buffer.from(PNG),
      Buffer.alloc(5 * 1024 * 1024 - PNG.length),
    ]);
    const { image } = await call(client, "addMyImage", {
      imageBase64: largest.toString("base64"),
    });
    const viewed = await call(client, "viewMyImage", { image });

    expect(viewed.picture?.mimeType).toBe("image/png");
  });

  it("leave no file behind when they can't be listed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const real = records.fetch;
    vi.spyOn(records, "fetch").mockImplementation(async (input, init) =>
      String(init?.body).includes('"procedure":"recordData"')
        ? Response.json({
            success: false,
            errorCode: "server_error",
            errorMessage: "Down.",
          })
        : real(input, init)
    );
    const result = await call(await connect(), "addMyImage", {
      imageUrl: BEACH_URL,
    });

    expect(result.error).toBeDefined();
    expect(records.files.size).toBe(0);
    vi.restoreAllMocks();
  });

  it("aren't shared with an app that connected before asking for them", async () => {
    const { image } = await call(await connect(), "addMyImage", {
      imageUrl: BEACH_URL,
    });
    const older = await connect(USER, false);

    const names = (await older.listTools()).tools.map(({ name }) => name);
    expect(names).toContain("createPlaylist");
    expect(names.filter((name) => name.includes("Image"))).toEqual([]);
    expect(older.getInstructions()).toContain("connect it again");

    const asCover = await call(older, "createPlaylist", {
      title: "Psalms",
      coverImage: image,
    });
    expect(asCover.error).toContain("connect it again");
    expect([...records.fileMarkers.values()]).toEqual([["private"]]);
    // A public link was never private, so it still works.
    const linked = await call(older, "createPlaylist", {
      title: "Psalms",
      coverImage: BEACH_URL,
    });
    expect(linked.error).toBeUndefined();
  });

  it.each([
    ["addMyImage", { imageUrl: BEACH_URL }],
    ["createPlaylist", { title: "Psalms", coverImage: BEACH_URL }],
  ])(
    "leave nothing behind when %s's save goes through but its answer is lost",
    async (tool, args) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const real = records.fetch;
      let isFirst = true;
      vi.spyOn(records, "fetch").mockImplementation(async (input, init) => {
        const answer = await real(input, init);
        if (isFirst && String(init?.body).includes('"recordData"')) {
          isFirst = false;
          throw new TypeError("connection lost");
        }
        return answer;
      });
      const client = await connect();

      expect((await call(client, tool, args)).error).toContain(
        "connection lost"
      );

      expect((await call(client, "listMyImages")).total).toBe(0);
      expect(records.files.size).toBe(0);
      vi.restoreAllMocks();
    }
  );

  it("refuse a file that isn't a picture", async () => {
    const client = await connect();
    const result = await call(client, "addMyImage", {
      imageBase64: Buffer.from("hello").toString("base64"),
    });

    expect(result.error).toContain("isn't an image");
    expect(records.files.size).toBe(0);
  });
});

describe("a private image as a playlist's cover", () => {
  it("is copied to a public file, and stays private itself", async () => {
    const client = await connect();
    const { image } = await call(client, "addMyImage", { imageUrl: BEACH_URL });
    const [privateUrl] = [...records.files.keys()];

    const playlist = await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: image,
    });

    expect(playlist.coverImage).not.toBe(privateUrl);
    const cover = await records.fetch(playlist.coverImage);
    expect(new Uint8Array(await cover.arrayBuffer())).toEqual(PNG);
    expect((await records.fetch(privateUrl!)).status).toBe(403);
  });

  it("stays private when the same picture was a public cover first", async () => {
    const client = await connect();
    await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: BEACH_URL,
    });
    const before = new Set(records.files.keys());

    await call(client, "addMyImage", { imageUrl: BEACH_URL });

    const added = [...records.files.keys()].filter((url) => !before.has(url));
    expect(added).toHaveLength(1);
    expect((await records.fetch(added[0]!)).status).toBe(403);
  });

  /** A JPEG whose camera wrote down where it was taken. */
  const PLACE = "GPS 51.5007N";
  const JPEG = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 2 + 6 + PLACE.length]),
    Buffer.from(`Exif\0\0${PLACE}`, "latin1"),
    Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]),
  ]);
  const addJpeg = async (client: Client): Promise<string> =>
    (
      await call(client, "addMyImage", {
        imageBase64: JPEG.toString("base64"),
      })
    ).image;
  const publicFiles = () =>
    [...records.files.keys()].filter((url) =>
      records.fileMarkers.get(url)!.includes("publicRead")
    );

  it("loses the camera's notes in the public copy only", async () => {
    const client = await connect();
    const image = await addJpeg(client);
    const playlist = await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: image,
    });

    const cover = Buffer.from(records.files.get(playlist.coverImage)!.bytes);
    expect(cover.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(cover.includes(PLACE)).toBe(false);
    const own = await call(client, "viewMyImage", { image, fullSize: true });
    expect(Buffer.from(own.picture!.data!, "base64").includes(PLACE)).toBe(
      true
    );
  });

  it("isn't made public when its notes can't be removed", async () => {
    const client = await connect();
    const { image } = await call(client, "addMyImage", {
      imageBase64: JPEG.subarray(0, -2).toString("base64"),
    });
    const result = await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: image,
    });

    expect(result.error).toContain("wasn’t made public");
    expect(publicFiles()).toEqual([]);
  });

  it("lists the public copy with the user's images, so they can delete it", async () => {
    const client = await connect();
    const { image } = await call(client, "addMyImage", { imageUrl: BEACH_URL });
    const { coverImage } = await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: image,
    });
    // The same picture again is the same file, and isn't listed twice.
    await call(client, "createPlaylist", {
      title: "Proverbs",
      coverImage: image,
    });

    const { images } = await call(client, "listMyImages");
    expect(images).toHaveLength(2);
    expect(images).toContainEqual(
      expect.objectContaining({ private: false, url: coverImage })
    );
  });

  it("isn't copied again when the image is already public", async () => {
    const client = await connect();
    const first = await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: BEACH_URL,
    });
    const { images } = await call(client, "listMyImages");
    const second = await call(client, "createPlaylist", {
      title: "Proverbs",
      coverImage: images[0].image,
    });

    expect(second.coverImage).toBe(first.coverImage);
    expect(records.files.size).toBe(1);
  });

  it("isn't made public when another part of the change is refused", async () => {
    const client = await connect();
    const image = await addJpeg(client);
    const { playlist } = await call(client, "createPlaylist", {
      title: "Psalms",
    });
    const updated = await call(client, "updatePlaylist", {
      playlist,
      coverImage: image,
      changes: [{ action: "delete", steps: [9] }],
    });
    const created = await call(client, "createPlaylist", {
      title: "Proverbs",
      coverImage: image,
      steps: [{ type: "passage", passage: "Nowhere 3:16" }],
    });

    expect(updated.error).toBeDefined();
    expect(created.error).toBeDefined();
    expect(publicFiles()).toEqual([]);
  });

  /** Makes saving playlists fail, before or after the server has saved them. */
  function breakPlaylistSaves(when: "before" | "after") {
    const real = records.fetch;
    vi.spyOn(records, "fetch").mockImplementation(async (input, init) => {
      const body = typeof init?.body === "string" ? init.body : "";
      const isSave =
        body.includes('"procedure":"recordData"') && body.includes('"items":');
      if (!isSave) return real(input, init);
      if (when === "after") await real(input, init);
      throw new TypeError("connection lost");
    });
  }

  it("takes the public copy back when the playlist can't be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = await connect();
    const image = await addJpeg(client);
    breakPlaylistSaves("before");
    const result = await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: image,
    });

    expect(result.error).toBeDefined();
    expect(publicFiles()).toEqual([]);
    expect((await call(client, "listMyImages")).total).toBe(1);
    vi.restoreAllMocks();
  });

  it("keeps the copy when the playlist was saved but the answer was lost", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = await connect();
    const image = await addJpeg(client);
    breakPlaylistSaves("after");
    await call(client, "createPlaylist", {
      title: "Psalms",
      coverImage: image,
    });

    expect(publicFiles()).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("is refused when there's no such image", async () => {
    const result = await call(await connect(), "createPlaylist", {
      title: "Psalms",
      coverImage: "photo_gone",
    });

    expect(result.error).toContain("no image");
  });
});

describe("a private image as a reading plan's cover", () => {
  const publicFiles = () =>
    [...records.files.keys()].filter((url) =>
      records.fileMarkers.get(url)!.includes("publicRead")
    );

  it("is copied to a public file when the plan is made or changed", async () => {
    const client = await connect();
    const { image } = await call(client, "addMyImage", { imageUrl: BEACH_URL });
    const [privateUrl] = [...records.files.keys()];

    const made = await call(client, "createReadingPlan", {
      title: "Psalms",
      coverImage: image,
    });
    const plain = await call(client, "createReadingPlan", {
      title: "Proverbs",
    });
    const changed = await call(client, "updateReadingPlan", {
      readingPlan: plain.readingPlan,
      coverImage: image,
    });

    expect(publicFiles()).toEqual([made.coverImage]);
    expect(changed.coverImage).toBe(made.coverImage);
    expect((await records.fetch(privateUrl!)).status).toBe(403);
  });

  it("isn't made public when a session is refused", async () => {
    const client = await connect();
    const { image } = await call(client, "addMyImage", { imageUrl: BEACH_URL });
    const created = await call(client, "createReadingPlan", {
      title: "Psalms",
      coverImage: image,
      sessions: [{ readings: [{ type: "passage", passage: "Nowhere 3:16" }] }],
    });

    expect(created.error).toBeDefined();
    expect(publicFiles()).toEqual([]);
  });

  it("takes the public copy back when the plan can't be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = await connect();
    const { image } = await call(client, "addMyImage", { imageUrl: BEACH_URL });
    const real = records.fetch;
    vi.spyOn(records, "fetch").mockImplementation(async (input, init) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (
        body.includes('"procedure":"recordData"') &&
        body.includes('"sessions":')
      ) {
        throw new TypeError("connection lost");
      }
      return real(input, init);
    });
    const result = await call(client, "createReadingPlan", {
      title: "Psalms",
      coverImage: image,
    });

    expect(result.error).toBeDefined();
    expect(publicFiles()).toEqual([]);
    vi.restoreAllMocks();
  });
});
