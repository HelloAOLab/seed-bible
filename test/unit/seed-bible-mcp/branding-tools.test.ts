import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {} from "../../../workers/seed-bible-mcp/src/branding";
import {
  CUSTOMIZATION_MARKER,
  parseCustomization as parseAppCustomization,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  getContrastRatio,
  lightenColor,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { BRANDING_ICONS } from "../../../packages/seed-bible/seed-bible/app/brandingIcons";
import { FakeImportService, FakeRecordsServer } from "./harness";

const USER = "user_me";
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>';

let records: FakeRecordsServer;
let client: Client;

function stored(recordName: string, id: string, overrides = {}) {
  return {
    id,
    name: `Branding ${id}`,
    variants: [
      {
        id: `${id}_light`,
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: `${id}_light`,
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: { ext_audioReader: "auto-installed" },
    futureField: "kept",
    ...(recordName === USER ? {} : { studioId: recordName }),
    ...overrides,
  };
}

async function connect(fetchImpl: typeof fetch, contentImportUrl?: string) {
  const server = createBibleMcpServer(
    { recordsEndpoint: records.endpoint, fetch: fetchImpl, contentImportUrl },
    { userId: USER, sessionKey: records.createSession(USER) }
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
}

beforeEach(async () => {
  records = new FakeRecordsServer();
  records.users.set("me@example.org", USER);
  records.addStudio("studio_a", { [USER]: "admin" }, "Grace");
  records.addStudio("studio_b", { [USER]: "member", user_x: "admin" });
  records.addStudio("studio_other", { user_x: "admin" });
  records.put(USER, "c_own", stored(USER, "c_own"), [CUSTOMIZATION_MARKER]);
  records.put("studio_a", "c_a1", stored("studio_a", "c_a1"), [
    CUSTOMIZATION_MARKER,
  ]);
  records.put("studio_a", "c_a2", stored("studio_a", "c_a2"), [
    CUSTOMIZATION_MARKER,
  ]);
  records.put("studio_a", "c_a3", stored("studio_a", "c_a3"), [
    CUSTOMIZATION_MARKER,
  ]);
  records.put("studio_b", "c_b", stored("studio_b", "c_b"), [
    CUSTOMIZATION_MARKER,
  ]);
  records.put("studio_other", "c_x", stored("studio_other", "c_x"), [
    CUSTOMIZATION_MARKER,
  ]);
  // Not brandings: an unrelated item, and a branding's leftover copy.
  records.put(USER, "note", { hello: "world" }, ["publicRead"]);
  records.put(USER, "c_a1", stored("studio_a", "c_a1"), [CUSTOMIZATION_MARKER]);
  await connect(records.fetch);
});

afterEach(async () => {
  await client?.close();
});

/** Calls a tool that declares an outputSchema; the text and structured results must agree. */
async function callStructured(
  name: string,
  args: Record<string, unknown> = {}
) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  if (result.isError) return { error: text };
  expect(result.structuredContent).toEqual(JSON.parse(text));
  return result.structuredContent as any;
}

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  if (result.isError) return { error: text };
  return JSON.parse(text);
}

describe("branding tools", () => {
  it("lists every branding the user made or was added to", async () => {
    const result = await callTool("listCustomBrandings");
    expect(result.brandings.map((b: any) => [b.id, b.role]).sort()).toEqual([
      ["c_a1", "admin"],
      ["c_a2", "admin"],
      ["c_a3", "admin"],
      ["c_b", "member"],
      ["c_own", "owner"],
    ]);
    const a1 = result.brandings.find((b: any) => b.id === "c_a1");
    expect(a1.link).toBe("https://seedbible.org/?customization=studio_a.c_a1");
  });

  it("shows a branding’s details", async () => {
    const result = await callTool("getCustomBranding", {
      brandingId: "c_b",
    });
    expect(result).toMatchObject({
      id: "c_b",
      role: "member",
      defaultThemes: {
        light: "c_b_light",
        dark: null,
        fallback: "c_b_light",
      },
      extensions: { settings: { ext_audioReader: "auto-installed" } },
    });
    expect(result.themes[0]).toMatchObject({
      id: "c_b_light",
      defaultFor: ["light", "fallback"],
      effective: { primaryColor: "#e07b4c" },
    });

    expect(
      (await callTool("getCustomBranding", { brandingId: "c_x" })).error
    ).toMatch(/no Custom Branding/);
  });

  it("creates a branding in a new studio", async () => {
    const result = await callTool("createCustomBranding", {
      name: "Grace Fellowship",
      defaultTranslationId: "web",
    });
    expect(result).toMatchObject({
      name: "Grace Fellowship",
      role: "admin",
      shared: true,
      defaultTranslationId: "ENGWEBP",
    });
    const studioId = [...records.studioNames.entries()].find(
      ([, name]) => name === "Grace Fellowship"
    )![0];
    const saved = records.get(studioId, result.id) as any;
    expect(saved).toMatchObject({
      studioId,
      extensionSettings: {
        "example-extension": "hidden",
        ext_audioReader: "auto-installed",
      },
      variants: [{ baseTheme: "light", themes: {} }],
    });
    expect(records.records.get(studioId)!.get(result.id)!.markers).toEqual([
      CUSTOMIZATION_MARKER,
    ]);
  });

  it("changes general details and keeps fields it doesn’t know", async () => {
    const result = await callTool("updateCustomBranding", {
      brandingId: "c_a2",
      name: "New name",
      defaultTranslationId: "BSB",
    });
    expect(result).toMatchObject({
      name: "New name",
      defaultTranslationId: "BSB",
    });
    const saved = records.get("studio_a", "c_a2") as any;
    expect(saved.futureField).toBe("kept");
    expect(saved.updatedAt).toBeGreaterThan(1);

    await callTool("updateCustomBranding", {
      brandingId: "c_a2",
      defaultTranslationId: null,
    });
    expect(
      (records.get("studio_a", "c_a2") as any).defaultTranslationId
    ).toBeUndefined();
  });

  it("uploads a logo from base64 into the branding’s record", async () => {
    const result = await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      imageBase64: Buffer.from(PNG).toString("base64"),
    });
    expect(result.logoUrl).toMatch(/^https:\/\/files\.test\/user_me\//);
    expect(records.files.get(result.logoUrl)!.type).toBe("image/png");
    expect((records.get(USER, "c_own") as any).logoUrl).toBe(result.logoUrl);

    const removed = await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      remove: true,
    });
    expect(removed.logoUrl).toBeNull();
  });

  describe("app icons", () => {
    const ENDPOINT = "https://seedbible.org/api/branding-icons";
    let asked: string[];

    async function connectWithIcons(answer: () => Response) {
      asked = [];
      await client.close();
      await connect(async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === ENDPOINT) {
          asked.push(JSON.parse(String(init?.body)).logoUrl);
          return answer();
        }
        return records.fetch(input, init);
      });
    }

    const drawn = () =>
      new Response(
        JSON.stringify({
          success: true,
          icons: BRANDING_ICONS.map((icon) => ({
            file: icon.file,
            png: Buffer.from(`png ${icon.file}`).toString("base64"),
          })),
        })
      );

    it("makes the logo's app icons and saves them to the branding's files", async () => {
      await connectWithIcons(drawn);

      const result = await callTool("setCustomBrandingLogo", {
        brandingId: "c_a1",
        imageBase64: Buffer.from(PNG).toString("base64"),
      });

      expect(asked).toEqual([result.logoUrl]);
      expect(result.appIcons).toMatch(/^Made from the logo/);
      const saved = records.get("studio_a", "c_a1") as any;
      expect(saved.appIcons.logoUrl).toBe(result.logoUrl);
      for (const icon of BRANDING_ICONS) {
        const url = saved.appIcons.files[icon.file];
        expect(url).toMatch(/^https:\/\/files\.test\/studio_a\//);
        const file = records.files.get(url)!;
        expect(file.type).toBe("image/png");
        expect(new TextDecoder().decode(file.bytes)).toBe(`png ${icon.file}`);
      }
    });

    it("still sets the logo when the icons can't be made, and says so", async () => {
      await connectWithIcons(
        () =>
          new Response(
            JSON.stringify({ success: false, errorCode: "logo_unavailable" }),
            { status: 422 }
          )
      );
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      const result = await callTool("setCustomBrandingLogo", {
        brandingId: "c_a1",
        imageBase64: Buffer.from(PNG).toString("base64"),
      });
      warn.mockRestore();

      expect(result.logoUrl).toMatch(/^https:\/\/files\.test\//);
      expect(result.appIcons).toMatch(/Couldn't be made/);
      const saved = records.get("studio_a", "c_a1") as any;
      expect(saved.logoUrl).toBe(result.logoUrl);
      expect(saved.appIcons).toBeUndefined();
    });

    it("drops icons made for the previous logo, and takes them off with the logo", async () => {
      await connectWithIcons(drawn);
      await callTool("setCustomBrandingLogo", {
        brandingId: "c_a1",
        imageBase64: Buffer.from(PNG).toString("base64"),
      });

      await connectWithIcons(
        () =>
          new Response(JSON.stringify({ success: false, errorCode: "busy" }), {
            status: 503,
          })
      );
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await callTool("setCustomBrandingLogo", {
        brandingId: "c_a1",
        imageBase64: Buffer.from([...PNG, 1]).toString("base64"),
      });
      warn.mockRestore();
      expect((records.get("studio_a", "c_a1") as any).appIcons).toBeUndefined();

      await connectWithIcons(drawn);
      await callTool("setCustomBrandingLogo", {
        brandingId: "c_a1",
        imageBase64: Buffer.from(PNG).toString("base64"),
      });
      await callTool("setCustomBrandingLogo", {
        brandingId: "c_a1",
        remove: true,
      });
      const removed = records.get("studio_a", "c_a1") as any;
      expect(removed.logoUrl).toBeNull();
      expect(removed.appIcons).toBeUndefined();
    });
  });

  it("sets and removes one theme's own logo, leaving the default one", async () => {
    const main = await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      imageBase64: Buffer.from(PNG).toString("base64"),
    });
    // Different bytes from the default logo, so it's stored as its own file.
    const themePng = Uint8Array.from([...PNG, 0]);
    const themed = await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      themeId: "light",
      imageBase64: Buffer.from(themePng).toString("base64"),
    });
    const themeLogo = themed.themes[0].logoUrl;
    expect(themeLogo).toMatch(/^https:\/\/files\.test\/user_me\//);
    expect(themeLogo).not.toBe(main.logoUrl);
    expect(themed.logoUrl).toBe(main.logoUrl);
    expect(records.get(USER, "c_own")).toMatchObject({
      logoUrl: main.logoUrl,
      variants: [{ id: "c_own_light", logoUrl: themeLogo }],
    });

    const removed = await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      themeId: "c_own_light",
      remove: true,
    });
    expect(removed.themes[0].logoUrl).toBeNull();
    expect(removed.logoUrl).toBe(main.logoUrl);
  });

  it("refuses a theme the branding doesn't have, before uploading anything", async () => {
    const result = await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      themeId: "Sepia",
      imageBase64: Buffer.from(PNG).toString("base64"),
    });

    expect(result.error).toContain('no theme "Sepia"');
    expect(records.files.size).toBe(0);
  });

  // The records server answers a second upload of the same bytes with
  // `file_already_exists` and the URL it already has.
  it("accepts an image the branding already has, such as the same picture as a theme's logo", async () => {
    const image = Buffer.from(PNG).toString("base64");
    await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      imageBase64: image,
    });

    const again = await callTool("setCustomBrandingLogo", {
      brandingId: "c_own",
      themeId: "light",
      imageBase64: image,
    });

    expect(again.error).toBeUndefined();
    expect(again.themes[0].logoUrl).toBe(again.logoUrl);
  });

  it("downloads a logo from a URL", async () => {
    await client.close();
    await connect(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === "https://church.example/logo.png") {
        return new Response(PNG, {
          headers: { "Content-Type": "image/png" },
        });
      }
      return records.fetch(input, init);
    });
    const result = await callTool("setCustomBrandingLogo", {
      brandingId: "c_a1",
      imageUrl: "https://church.example/logo.png",
    });
    expect(result.logoUrl).toMatch(/^https:\/\/files\.test\/studio_a\//);
  });

  it("refuses images that aren’t images, and private URLs", async () => {
    expect(
      (
        await callTool("setCustomBrandingLogo", {
          brandingId: "c_own",
          imageBase64: Buffer.from("hello").toString("base64"),
        })
      ).error
    ).toMatch(/isn't an image/);
    expect(
      (
        await callTool("setCustomBrandingLogo", {
          brandingId: "c_own",
          imageUrl: "http://169.254.169.254/latest",
        })
      ).error
    ).toMatch(/Can't download/);
  });

  it("sets and removes an SVG icon", async () => {
    const icons = await callTool("setCustomBrandingIcon", {
      brandingId: "c_a1",
      icon: "books",
      svg: SVG,
    });
    expect(icons.books).toMatch(/\.svg$/);
    expect(records.files.get(icons.books)!.type).toBe("image/svg+xml");

    expect(
      await callTool("setCustomBrandingIcon", {
        brandingId: "c_a1",
        icon: "books",
        remove: true,
      })
    ).toEqual({});

    expect(
      (
        await callTool("setCustomBrandingIcon", {
          brandingId: "c_a1",
          icon: "books",
          svg: "<html></html>",
        })
      ).error
    ).toBeDefined();
  });

  it("warns about text a theme makes hard to read, with the nearest shade that reads", async () => {
    const theme = await callTool("updateCustomBrandingTheme", {
      brandingId: "c_a1",
      themeId: "Light",
      colors: { primaryColor: "#60a5fa", fontColor: "#bbbbbb" },
      highlightColors: { yellow: { fontColor: "#ffff00" } },
    });
    const byPair = Object.fromEntries(
      theme.contrastWarnings.map((w: any) => [w.pair, w])
    );
    // A mid-blue can't be read on any tint of itself, so the tab label
    // needs a darker primary color.
    const tab = byPair["Primary on secondary (selected tabs)"];
    expect(tab).toMatchObject({
      foreground: { key: "primaryColor", color: "#60a5fa" },
      background: { key: "secondaryColor" },
      nearestContrastFixedKey: "primaryColor",
    });
    expect(tab.ratio).toBeLessThan(4.5);
    expect(
      getContrastRatio(tab.nearestContrastFixedColor, tab.background.color)
    ).toBeGreaterThanOrEqual(4.5);

    expect(byPair["Text on app background"]).toMatchObject({
      nearestContrastFixedKey: "fontColor",
    });
    expect(byPair["Yellow highlight text"]).toMatchObject({
      foreground: { key: "highlightColors.yellow.fontColor", color: "#ffff00" },
      nearestContrastFixedKey: "highlightColors.yellow.fontColor",
    });
    expect(byPair["Yellow highlight text"].detail).toContain(
      "set with highlightColors: { yellow: { fontColor:"
    );
    // Worst first.
    const ratios = theme.contrastWarnings.map((w: any) => w.ratio);
    expect(ratios).toEqual([...ratios].sort((a, b) => a - b));

    // Setting a pair's nearest readable shade clears its warning. (Not the
    // primary color's: a new primary color moves the secondary along.)
    const fixed = await callTool("updateCustomBrandingTheme", {
      brandingId: "c_a1",
      themeId: "Light",
      colors: {
        fontColor: byPair["Text on app background"].nearestContrastFixedColor,
      },
      highlightColors: {
        yellow: {
          fontColor: byPair["Yellow highlight text"].nearestContrastFixedColor,
        },
      },
    });
    expect(fixed.contrastWarnings.map((w: any) => w.pair)).toEqual([
      "Primary on secondary (selected tabs)",
    ]);
  });

  it("doesn't warn about Seed Bible's own colors a theme leaves alone", async () => {
    // The stock Light theme's orange has white text under 4.5:1; a theme that
    // only changes its fonts isn't asked to fix that.
    const theme = await callTool("updateCustomBrandingTheme", {
      brandingId: "c_a1",
      themeId: "Light",
      fonts: { verseFontFamily: "Lora" },
    });
    expect(theme.contrastWarnings).toEqual([]);
  });

  it("configures a theme like the app’s editor does", async () => {
    const theme = await callTool("updateCustomBrandingTheme", {
      brandingId: "c_a1",
      themeId: "Light",
      colors: { primaryColor: "#1e3a8a", background: "#fffdf7" },
      fonts: { verseFontFamily: "Lora" },
      highlightColors: { yellow: { color: "#fde68a" } },
    });
    expect(theme.colors).toEqual({
      primaryColor: "#1e3a8a",
      secondaryColor: expect.any(String),
      tertiaryColor: expect.any(String),
      background: "#fffdf7",
    });
    expect(theme.colors.secondaryColor).not.toBe(lightenColor("#1e3a8a", 0.35));
    expect(theme.contrastWarnings).toEqual([]);
    expect(theme.fonts).toEqual({ verseFontFamily: "Lora, sans-serif" });
    expect(theme.highlightColors).toEqual({
      yellow: { color: "#fde68a" },
    });
    const saved = records.get("studio_a", "c_a1") as any;
    expect(saved.variants[0].themes.primaryColor).toBe("#1e3a8a");

    const bad = await callTool("updateCustomBrandingTheme", {
      brandingId: "c_a1",
      themeId: "c_a1_light",
      colors: { notAColor: "#fff" },
    });
    expect(bad.error).toMatch(/isn't a theme color/);
  });

  it("adds a Dark theme as the Dark default, then deletes it", async () => {
    const added = await callTool("addCustomBrandingTheme", {
      brandingId: "c_a3",
      name: "Night",
      baseTheme: "dark",
      colors: { primaryColor: "#fbbf24" },
      makeDefault: true,
    });
    expect(added).toMatchObject({
      name: "Night",
      baseTheme: "dark",
      defaultFor: ["dark"],
    });
    let saved = records.get("studio_a", "c_a3") as any;
    expect(saved.defaultDarkVariantId).toBe(added.id);
    expect(saved.defaultLightVariantId).toBe("c_a3_light");
    expect(saved.defaultVariantId).toBe("c_a3_light");

    const after = await callTool("deleteCustomBrandingTheme", {
      brandingId: "c_a3",
      themeId: added.id,
    });
    expect(after.themes.map((t: any) => t.id)).toEqual(["c_a3_light"]);
    saved = records.get("studio_a", "c_a3") as any;
    expect(saved.defaultDarkVariantId).toBeUndefined();

    expect(
      (
        await callTool("deleteCustomBrandingTheme", {
          brandingId: "c_a3",
          themeId: "c_a3_light",
        })
      ).error
    ).toMatch(/at least one theme/);
  });

  it("describes the theme options", async () => {
    const options = await callTool("getThemeOptions");
    expect(options.baseThemes.map((t: any) => t.id)).toEqual(["light", "dark"]);
    expect(options.colors[0].fields[0]).toEqual({
      key: "primaryColor",
      label: "Primary",
      light: "#e07b4c",
      dark: "#f5f5f5",
    });
  });

  it("tells the person to sign in again when the session has ended", async () => {
    records.sessions.clear();
    const result = await callTool("listCustomBrandings");
    expect(result.error).toMatch(/sign in again/i);
  });

  it("shows the signed-in account", async () => {
    expect(await callTool("getSeedBibleAccount")).toEqual({
      userId: USER,
      name: "Test Person",
      email: "me@example.org",
    });
  });
});

describe("About card tool", () => {
  it("fills in the website and About card so the app shows them", async () => {
    const result = await callStructured("updateCustomBrandingAbout", {
      brandingId: "c_a1",
      website: "https://grace.example",
      description: "  A church for the city.  ",
      links: [
        { label: "Give", url: "https://grace.example/give" },
        { url: "https://youtube.com/@grace" },
      ],
      email: "hello@grace.example",
      phone: "555-0100",
      services: [{ name: "Sunday Worship", time: "Sundays, 10 AM" }],
    });

    expect(result).toEqual({
      brandingId: "c_a1",
      name: "Branding c_a1",
      website: "https://grace.example",
      about: {
        description: "A church for the city.",
        links: [
          { label: "Give", url: "https://grace.example/give" },
          { label: "", url: "https://youtube.com/@grace" },
        ],
        email: "hello@grace.example",
        phone: "555-0100",
        services: [{ name: "Sunday Worship", time: "Sundays, 10 AM" }],
      },
    });
    const app = parseAppCustomization(records.get("studio_a", "c_a1"));
    expect(app?.websiteUrl).toBe("https://grace.example");
    expect(app?.about).toEqual(result.about);
    expect(
      await callTool("getCustomBranding", { brandingId: "c_a1" })
    ).toMatchObject({ website: "https://grace.example", about: result.about });
  });

  it("changes only the parts passed, and clears parts given null", async () => {
    await callTool("updateCustomBrandingAbout", {
      brandingId: "c_own",
      website: "https://grace.example",
      description: "Mission",
      phone: "555-0100",
    });

    const result = await callStructured("updateCustomBrandingAbout", {
      brandingId: "c_own",
      phone: null,
      officeHours: "Mon–Fri, 9 AM–5 PM",
    });

    expect(result.website).toBe("https://grace.example");
    expect(result.about).toEqual({
      description: "Mission",
      officeHours: "Mon–Fri, 9 AM–5 PM",
    });

    await callTool("updateCustomBrandingAbout", {
      brandingId: "c_own",
      website: null,
      description: null,
      officeHours: "",
    });
    const saved = records.get(USER, "c_own") as any;
    expect(saved).not.toHaveProperty("about");
    expect(saved).not.toHaveProperty("websiteUrl");
    expect(saved.futureField).toBe("kept");
  });

  it("refuses what the app wouldn’t keep, and saves nothing", async () => {
    const before = structuredClone(records.get(USER, "c_own"));
    const tooMany = Array.from({ length: 7 }, (_, i) => ({
      url: `https://grace.example/${i}`,
    }));
    for (const args of [
      { links: tooMany },
      { links: [{ url: "javascript:alert(1)" }] },
      { email: "not an email" },
      { description: "x".repeat(281) },
      {},
    ]) {
      const result = await callTool("updateCustomBrandingAbout", {
        brandingId: "c_own",
        ...args,
      });
      expect(result.error).toBeTruthy();
    }
    expect(records.get(USER, "c_own")).toEqual(before);
  });
});

describe("extension tools", () => {
  const SET_URL = "https://ext.example/sets/set.json";
  const LINKED_ID = "https://ext.example/sets/bundle/#prayer-wall";
  const extensionSet = {
    id: "grace-set",
    extensions: [
      {
        url: "bundle/index.js",
        meta: {
          id: "prayer-wall",
          translations: {
            en: { title: "Prayer Wall", description: "Share prayer requests." },
          },
        },
      },
    ],
  };

  /** Serves the set at SET_URL: `body`, or what `body()` gives at each request. */
  async function connectWithSet(body: unknown = extensionSet) {
    await client.close();
    await connect(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === SET_URL) {
        return Response.json(typeof body === "function" ? body() : body);
      }
      return records.fetch(input, init);
    });
  }

  it("lists the built-in extensions", async () => {
    const result = await callStructured("listAvailableExtensions");

    expect(result.extensions).toContainEqual({
      id: "ext_audioReader",
      name: "Audio Reader",
      description: expect.any(String),
      builtIn: true,
    });
    expect(result.extensions.every((e: any) => e.builtIn)).toBe(true);
  });

  it("shows how a branding offers each extension", async () => {
    const result = await callStructured("listAvailableExtensions", {
      brandingId: "c_own",
    });

    const byId = Object.fromEntries(
      result.extensions.map((e: any) => [e.id, e])
    );
    expect(byId.ext_audioReader).toMatchObject({
      mode: "auto",
      followsDefault: false,
    });
    expect(byId["compare-extension"]).toMatchObject({
      mode: "available",
      followsDefault: true,
    });
    expect(result.defaultMode).toBe("available");
  });

  it("sets extensions by id the way the app saves them", async () => {
    const result = await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_a1",
      extensions: [
        { id: "word-study-extension", mode: "auto" },
        { id: "compare-extension", mode: "hidden" },
        { id: "ext_audioReader", mode: "default" },
      ],
      defaultMode: "hidden",
    });

    const saved = records.get("studio_a", "c_a1") as any;
    expect(saved.extensionSettings).toEqual({
      "word-study-extension": "auto-installed",
      "compare-extension": "hidden",
    });
    expect(saved.defaultExtensionAvailability).toBe("hidden");
    expect(parseAppCustomization(saved)).not.toBeNull();
    expect(
      result.extensions.find((e: any) => e.id === "ext_audioReader")
    ).toMatchObject({ mode: "hidden", followsDefault: true });
  });

  it("sets the Apologist agent's name and icon, and clears them", async () => {
    const result = await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [
        {
          id: "ext_Apologist",
          mode: "auto",
          settings: { name: "Ask Grace", iconUrl: "https://a.example/i.png" },
        },
      ],
    });

    let saved = records.get(USER, "c_own") as any;
    expect(saved.extensionSettings.ext_Apologist).toBe("auto-installed");
    expect(parseAppCustomization(saved)!.extensionSettingDefaults).toEqual({
      ext_Apologist: { name: "Ask Grace", iconUrl: "https://a.example/i.png" },
    });
    const { settings } = result.extensions.find(
      (e: any) => e.id === "ext_Apologist"
    );
    expect(settings).toContainEqual(
      expect.objectContaining({
        key: "name",
        type: "string",
        title: "Agent name",
        value: "Ask Grace",
      })
    );
    expect(settings.map((s: any) => s.key)).not.toContain("apiKey");

    // Changing one setting leaves the other and the mode alone.
    await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ id: "ext_Apologist", settings: { name: null } }],
    });
    saved = records.get(USER, "c_own") as any;
    expect(saved.extensionSettings.ext_Apologist).toBe("auto-installed");
    expect(saved.extensionSettingDefaults.ext_Apologist).toEqual({
      iconUrl: "https://a.example/i.png",
    });
  });

  it.each([
    [{ apiKey: "secret" }, /is a secret/],
    [{ nickname: "Grace" }, /no setting "nickname".*name, iconUrl/],
    [{ name: 7 }, /7 is a number, but this setting is a string/],
    [{ teamId: 0 }, /less than minimum 1/],
    [{}, /pass mode or settings/],
  ])("refuses the settings %j, and saves nothing", async (settings, error) => {
    const before = structuredClone(records.get(USER, "c_own"));

    const result = await callTool("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ id: "ext_Apologist", settings }],
    });

    expect(result.error).toMatch(error);
    expect(records.get(USER, "c_own")).toEqual(before);
  });

  it("sets a linked extension's settings, and clears them when its link is down", async () => {
    let up = true;
    await connectWithSet(() =>
      up
        ? {
            id: "grace-set",
            extensions: [
              entry("wall", {
                settings: {
                  tone: { type: "string", enum: ["plain", "warm"] },
                  broken: "not a setting",
                },
              }),
            ],
          }
        : { error: "down" }
    );
    const linked = await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ url: SET_URL }],
    });
    const wall = linked.extensions.find((e: any) => e.name === "wall");
    expect(wall.settings).toEqual([
      { key: "tone", type: "string", enum: ["plain", "warm"], title: "tone" },
    ]);
    const set = (tone: string | null) =>
      callTool("setCustomBrandingExtensions", {
        brandingId: "c_own",
        extensions: [{ id: wall.id, settings: { tone } }],
      });

    expect((await set("loud")).error).toMatch(/"loud" is not one of/);
    await set("warm");
    const values = () =>
      (records.get(USER, "c_own") as any).extensionSettingDefaults[wall.id];
    expect(values()).toEqual({ tone: "warm" });

    up = false;
    expect((await set("plain")).error).toMatch(/couldn't be read/);
    await set(null);
    expect(values()).toEqual({});
  });

  it("refuses an extension it doesn’t know, and saves nothing", async () => {
    const before = structuredClone(records.get(USER, "c_own"));

    const result = await callTool("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [
        { id: "compare-extension", mode: "hidden" },
        { id: "made-up", mode: "auto" },
      ],
    });

    expect(result.error).toMatch(/"made-up" isn't a built-in extension/);
    expect(records.get(USER, "c_own")).toEqual(before);
  });

  it("adds an extension link, sets its extensions, and removes it", async () => {
    await connectWithSet();

    const linked = await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ url: SET_URL, mode: "auto" }],
    });

    expect(linked.extensions).toContainEqual({
      id: LINKED_ID,
      name: "Prayer Wall",
      description: "Share prayer requests.",
      builtIn: false,
      link: SET_URL,
      mode: "auto",
      followsDefault: false,
    });
    expect(linked.links).toEqual([{ url: SET_URL }]);
    let saved = records.get(USER, "c_own") as any;
    expect(saved.extensionSets).toEqual([
      { url: SET_URL, extensionIds: [LINKED_ID] },
    ]);
    expect(saved.extensionSettings[LINKED_ID]).toBe("auto-installed");

    // Once linked, its extensions are set by id like built-in ones.
    await callTool("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ id: LINKED_ID, mode: "available" }],
    });
    expect(
      (records.get(USER, "c_own") as any).extensionSettings[LINKED_ID]
    ).toBe("available");

    const removed = await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_own",
      removeLinks: [SET_URL],
    });
    saved = records.get(USER, "c_own") as any;
    expect(saved.extensionSets).toEqual([]);
    expect(saved.extensionSettings).toEqual({
      ext_audioReader: "auto-installed",
    });
    expect(removed.extensions.some((e: any) => e.id === LINKED_ID)).toBe(false);
  });

  function entry(id: string, extra: Record<string, unknown> = {}) {
    return {
      url: `${id}/index.js`,
      meta: {
        id,
        translations: { en: { title: id, description: `About ${id}.` } },
        ...extra,
      },
    };
  }

  it("refuses a set the app would ignore, naming the extension that breaks it", async () => {
    const before = structuredClone(records.get(USER, "c_own"));

    for (const broken of [
      entry("bad-autoinstall", { autoinstall: "yes" }),
      entry("bad-dependencies", { dependencies: "word-study" }),
    ]) {
      await connectWithSet({
        id: "grace-set",
        extensions: [entry("fine"), broken],
      });
      const result = await callTool("setCustomBrandingExtensions", {
        brandingId: "c_own",
        extensions: [{ url: SET_URL, mode: "auto" }],
      });
      expect(result.error).toContain(`("${broken.meta.id}")`);
      expect(result.error).toMatch(/ignores the whole set/);
    }
    expect(records.get(USER, "c_own")).toEqual(before);
  });

  it("leaves out an extension whose bundle address can't be read, as the app does", async () => {
    await connectWithSet({
      id: "grace-set",
      extensions: [{ ...entry("broken"), url: "http://[bad" }, entry("fine")],
    });

    const result = await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ url: SET_URL }],
    });

    const fromLink = result.extensions.filter((e: any) => !e.builtIn);
    expect(fromLink.map((e: any) => e.name)).toEqual(["fine"]);
    expect((records.get(USER, "c_own") as any).extensionSets).toEqual([
      { url: SET_URL, extensionIds: [fromLink[0].id] },
    ]);
  });

  it("sets an extension its link gained after it was added", async () => {
    let body: unknown = extensionSet;
    await connectWithSet(() => body);
    await callTool("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ url: SET_URL }],
    });
    body = {
      ...extensionSet,
      extensions: [...extensionSet.extensions, entry("sermon-notes")],
    };
    const listed = await callStructured("listAvailableExtensions", {
      brandingId: "c_own",
    });
    const added = listed.extensions.find((e: any) => e.name === "sermon-notes");
    expect(added).toMatchObject({ link: SET_URL, mode: "available" });

    const result = await callStructured("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ id: added.id, mode: "auto" }],
    });

    expect(result.extensions).toContainEqual(
      expect.objectContaining({ id: added.id, mode: "auto" })
    );
    const saved = records.get(USER, "c_own") as any;
    expect(saved.extensionSets).toEqual([
      { url: SET_URL, extensionIds: [LINKED_ID, added.id] },
    ]);
    expect(saved.extensionSettings[added.id]).toBe("auto-installed");
  });

  it("stops a branding at 20 extension links", async () => {
    await connectWithSet();
    const full = Array.from({ length: 20 }, (_, i) => ({
      url: `https://ext.example/other/${i}.json`,
      extensionIds: [],
    }));
    records.put(
      USER,
      "c_own",
      { ...(records.get(USER, "c_own") as any), extensionSets: full },
      [CUSTOMIZATION_MARKER]
    );

    const result = await callTool("setCustomBrandingExtensions", {
      brandingId: "c_own",
      extensions: [{ url: SET_URL }],
    });

    expect(result.error).toMatch(/at most 20 extension links/);
    expect((records.get(USER, "c_own") as any).extensionSets).toEqual(full);
  });

  it("refuses links that aren’t public extension sets, and saves nothing", async () => {
    await connectWithSet({ hello: "world" });
    const before = structuredClone(records.get(USER, "c_own"));

    for (const url of [SET_URL, "https://10.0.0.1/set.json"]) {
      const result = await callTool("setCustomBrandingExtensions", {
        brandingId: "c_own",
        extensions: [{ url }],
      });
      expect(result.error).toBeTruthy();
    }
    expect(
      (
        await callTool("setCustomBrandingExtensions", {
          brandingId: "c_own",
          extensions: [{ url: "http://ext.example/set.json" }],
        })
      ).error
    ).toBeTruthy();
    expect(records.get(USER, "c_own")).toEqual(before);
  });
});

describe("sample brandings", () => {
  let importer: FakeImportService;

  beforeEach(async () => {
    importer = new FakeImportService(records);
    await client.close();
    await connect(importer.fetch, importer.url);
  });

  async function createSample(overrides: Record<string, unknown> = {}) {
    return callTool("createCustomBranding", {
      name: "Grace Fellowship",
      kind: "sample",
      preparedFor: "Grace Fellowship",
      domain: "@GraceFellowship.org",
      ...overrides,
    });
  }

  it("creates a sample that its studio's service account runs, with a claim link", async () => {
    const result = await createSample();

    const createdStudio = records.calls.find(
      (c) => c.procedure === "createStudio"
    )!;
    expect(createdStudio).toBeTruthy();
    const recordName = new URL(result.link).searchParams
      .get("customization")!
      .split(".")[0]!;
    expect(result).toMatchObject({
      kind: "sample",
      preparedFor: "Grace Fellowship",
      claimDomain: "gracefellowship.org",
    });
    const claim = new URL(result.claimLink);
    expect(claim.searchParams.get("claim")).toBe("1");
    expect(claim.searchParams.get("customization")).toBe(
      `${recordName}.${result.id}`
    );
    expect(importer.samples.get(recordName)).toEqual({
      brandingId: result.id,
      domain: "gracefellowship.org",
      userId: USER,
    });
    // Saved so the app reads it as a sample.
    expect(
      parseAppCustomization(records.get(recordName, result.id))?.sample
    ).toEqual({
      preparedFor: "Grace Fellowship",
      domain: "gracefellowship.org",
      createdBy: USER,
      createdAt: expect.any(Number),
    });
  });

  it("lists samples apart from other brandings", async () => {
    const sample = await createSample();

    const samples = await callTool("listCustomBrandings", { kind: "sample" });
    const standard = await callTool("listCustomBrandings", {
      kind: "standard",
    });

    expect(samples.brandings.map((b: any) => b.id)).toEqual([sample.id]);
    expect(standard.brandings.map((b: any) => b.id)).not.toContain(sample.id);
    expect(standard.brandings.every((b: any) => b.kind === "standard")).toBe(
      true
    );
  });

  it("needs a ministry name and a real email domain", async () => {
    expect((await createSample({ domain: undefined })).error).toMatch(
      /needs preparedFor/
    );
    expect((await createSample({ domain: "not a domain" })).error).toMatch(
      /isn't an email domain/
    );
    expect(
      (
        await callTool("createCustomBranding", {
          name: "Plain",
          domain: "grace.org",
        })
      ).error
    ).toMatch(/only for kind "sample"/);
    expect(importer.samples.size).toBe(0);
  });

  it("removes the sample again when the import service can't run it", async () => {
    importer.sampleFailure = {
      status: 409,
      error: "importer_not_configured",
      message:
        "This service isn't set up with a service key, which samples need.",
    };

    const result = await createSample();

    expect(result.error).toMatch(/service key/);
    const listed = await callTool("listCustomBrandings", { kind: "sample" });
    expect(listed.total).toBe(0);
  });

  it("can't make a sample without the import service", async () => {
    await client.close();
    await connect(records.fetch);

    expect((await createSample()).error).toMatch(/aren’t set up/);
    expect(records.calls.some((c) => c.procedure === "createStudio")).toBe(
      false
    );
  });

  it("deletes a sample only once the user has confirmed", async () => {
    const sample = await createSample();
    const recordName = new URL(sample.link).searchParams
      .get("customization")!
      .split(".")[0]!;

    const unconfirmed = await callTool("deleteCustomBranding", {
      brandingId: sample.id,
    });
    expect(unconfirmed.error).toMatch(/Nothing was deleted/);
    expect(records.get(recordName, sample.id)).toBeDefined();

    const deleted = await callStructured("deleteCustomBranding", {
      brandingId: sample.id,
      confirm: true,
    });
    expect(deleted).toEqual({ deleted: sample.id, name: "Grace Fellowship" });
    expect(records.get(recordName, sample.id)).toBeUndefined();
    expect(importer.samples.has(recordName)).toBe(false);
  });

  it("won't delete a branding that isn't a sample", async () => {
    const result = await callTool("deleteCustomBranding", {
      brandingId: "c_a1",
      confirm: true,
    });

    expect(result.error).toMatch(/isn’t a sample/);
    expect(records.get("studio_a", "c_a1")).toBeDefined();
  });
});
