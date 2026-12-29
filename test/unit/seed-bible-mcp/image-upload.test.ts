import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { handleRequest } from "../../../workers/seed-bible-mcp/src/handler";
import { seal } from "../../../workers/seed-bible-mcp/src/sealed";
import { FakeRecordsServer } from "./harness";

const ORIGIN = "https://mcp.test";
const SECRET = "test secret";
const USER = "user_me";
/** One pixel. */
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
  )
);

let records: FakeRecordsServer;
let sessionKey: string;
let clients: Client[];

const send: typeof fetch = (input, init) =>
  handleRequest(new Request(input, init), {
    authSecret: SECRET,
    recordsEndpoint: records.endpoint,
    fetch: records.fetch,
  });

beforeEach(() => {
  records = new FakeRecordsServer();
  records.users.set("pastor@example.org", USER);
  sessionKey = records.createSession(USER);
  clients = [];
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(clients.map((client) => client.close()));
});

async function connect() {
  const token = await seal(
    SECRET,
    "access",
    { u: USER, k: sessionKey, s: "brandings images" },
    60 * 60 * 1000
  );
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/account/mcp`), {
      fetch: send as never,
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    })
  );
  clients.push(client);
  return client;
}

async function call(client: Client, name: string, args = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return result.isError
    ? { error: result.content[0]!.text }
    : JSON.parse(result.content[0]!.text);
}

function upload(url: string, bytes: Uint8Array<ArrayBuffer> | null = PNG) {
  const form = new FormData();
  if (bytes) form.set("image", new File([bytes], "photo.png"));
  return send(url, { method: "POST", body: form });
}

describe("adding an image from a link", () => {
  it("saves it privately, under the id the assistant was given", async () => {
    const client = await connect();
    const link = await call(client, "getImageUploadLink");
    expect((await call(client, "viewMyImage", link)).error).toContain(
      "no image"
    );

    const saved = await upload(link.uploadUrl);

    expect(saved.status).toBe(200);
    expect(await saved.text()).toContain("Image saved");
    expect(await call(client, "listMyImages")).toMatchObject({
      total: 1,
      images: [{ image: link.image, private: true, url: null }],
    });
    expect([...records.fileMarkers.values()]).toEqual([["private"]]);
  });

  it("keeps the small copy the page made, unless it isn't a picture", async () => {
    const client = await connect();
    const view = async (thumbnail: string) => {
      const link = await call(client, "getImageUploadLink");
      const form = new FormData();
      form.set("image", new File([PNG], "photo.png"));
      form.set("thumbnail", thumbnail);
      await send(link.uploadUrl, { method: "POST", body: form });
      const result = (await client.callTool({
        name: "viewMyImage",
        arguments: { image: link.image },
      })) as { content: { mimeType?: string; data?: string }[] };
      return result.content[1];
    };

    expect(await view("data:image/jpeg;base64,AAAA")).toMatchObject({
      mimeType: "image/jpeg",
      data: "AAAA",
    });
    expect(await view("data:text/html;base64,AAAA")).toMatchObject({
      mimeType: "image/png",
    });
  });

  it("works once", async () => {
    const client = await connect();
    const link = await call(client, "getImageUploadLink");
    await upload(link.uploadUrl);

    const again = await upload(link.uploadUrl);

    expect(again.status).toBe(409);
    expect(await again.text()).toContain("already used");
    expect((await call(client, "listMyImages")).total).toBe(1);
  });

  it("can be tried again when the answer to a save was lost", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = await connect();
    const link = await call(client, "getImageUploadLink");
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

    expect((await upload(link.uploadUrl)).status).toBe(400);
    expect((await upload(link.uploadUrl)).status).toBe(200);

    vi.restoreAllMocks();
    const viewed = await client.callTool({
      name: "viewMyImage",
      arguments: { image: link.image },
    });
    expect(viewed.isError).toBeFalsy();
  });

  it("stops working after 15 minutes", async () => {
    const link = await call(await connect(), "getImageUploadLink");
    vi.useFakeTimers({
      now: Date.now() + 15 * 60 * 1000,
      toFake: ["Date"],
    });

    expect((await send(link.uploadUrl)).status).toBe(400);
    const late = await upload(link.uploadUrl);

    expect(late.status).toBe(400);
    expect(await late.text()).toContain("expired");
    expect(records.files.size).toBe(0);
  });

  it("says whose account it is without giving the email away", async () => {
    const link = await call(await connect(), "getImageUploadLink");

    const html = await (await send(link.uploadUrl)).text();

    expect(html).toContain("p•••@example.org");
    expect(html).not.toContain("pastor");
  });

  it("can't be used to sign in, and a sign-in can't be used as one", async () => {
    const link = await call(await connect(), "getImageUploadLink");
    const token = new URL(link.uploadUrl).searchParams.get("link")!;
    const access = await seal(
      SECRET,
      "access",
      { u: USER, k: sessionKey },
      60_000
    );

    const signIn = await send(`${ORIGIN}/account/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: "{}",
    });
    const asLink = await upload(`${ORIGIN}/account/upload?link=${access}`);

    expect(signIn.status).toBe(401);
    expect(asLink.status).toBe(400);
    expect(records.files.size).toBe(0);
  });

  it.each([
    [
      "isn't a picture",
      new TextEncoder().encode("hello"),
      "isn&#39;t an image",
    ],
    ["is too large", new Uint8Array(6 * 1024 * 1024), "too large"],
    ["is missing", null, "Choose an image"],
  ])(
    "refuses a file that %s, and can be tried again",
    async (_, bytes, text) => {
      const link = await call(await connect(), "getImageUploadLink");

      const refused = await upload(link.uploadUrl, bytes);

      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain(text);
      expect(records.files.size).toBe(0);
      expect((await upload(link.uploadUrl)).status).toBe(200);
    }
  );

  it("explains when the account has signed out since", async () => {
    const link = await call(await connect(), "getImageUploadLink");
    records.sessions.clear();

    const refused = await upload(link.uploadUrl);

    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("sign-in has expired");
  });
});
