// @vitest-environment node
import { randomBytes } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { BRANDING_ICONS } from "../../../packages/seed-bible/seed-bible/app/brandingIcons";

// The made-up logo host has no real address; give it a public one, as a real
// file host would have.
vi.mock("node:dns/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:dns/promises")>()),
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

/**
 * Drives the real production host over HTTP with custom domains turned on.
 * CasualOS and the asset host are stand-in HTTP servers. The stand-in SSR
 * bundle echoes the path and custom domain it was rendered with, so the
 * tests see what the app would have been given.
 */
const BUNDLE = `
export async function render(opts) {
  return { html: JSON.stringify({ path: opts.path, customDomain: opts.config.customDomain ?? null, customDomainTarget: opts.config.customDomainTarget ?? null }) };
}
`;

const STUDIO = "studio-1";
const OWN = `${STUDIO}.customization_own`;
/** One with a look, for the website widget. */
const LOOK = `${STUDIO}.customization_look`;
const OTHER = "studio-2.customization_other";
const LOGO_URL = "https://files.test/grace.png";
/** The icons saved on the branding when its logo was set. */
const SAVED_ICONS = Object.fromEntries(
  BRANDING_ICONS.map((icon) => [icon.file, `https://files.test/${icon.file}`])
);

/** Stands in for the built widget, and shows what it was given. */
const WIDGET =
  'globalThis.seen = typeof __WIDGET_BRANDING__ === "undefined" ? null : __WIDGET_BRANDING__;';

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });
}

function json(
  res: import("node:http").ServerResponse,
  status: number,
  body: unknown
) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Only the two public CasualOS endpoints the host server reads. */
function fakeCasualOS(): Server {
  return createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url ?? "/", "http://casualos");
    if (url.pathname === "/api/v2/domains") {
      if (url.searchParams.get("hostname") === "bible.grace.test") {
        return json(res, 200, {
          success: true,
          domainName: "bible.grace.test",
          studioId: STUDIO,
          appConfig: { customization: OWN },
        });
      }
      return json(res, 404, { success: false, errorCode: "not_found" });
    }
    if (url.pathname === "/api/v2/records/data") {
      const key = `${url.searchParams.get("recordName")}.${url.searchParams.get("address")}`;
      if (key === OWN) {
        return json(res, 200, {
          success: true,
          data: {
            id: "customization_own",
            name: "Grace Church",
            logoUrl: LOGO_URL,
            appIcons: { logoUrl: LOGO_URL, files: SAVED_ICONS },
          },
        });
      }
      if (key === LOOK) {
        return json(res, 200, {
          success: true,
          data: {
            id: "customization_look",
            name: "Iglesia Señor",
            logoUrl: LOGO_URL,
            defaultVariantId: "l",
            variants: [{ id: "l", themes: { primaryColor: "#1f5c46" } }],
          },
        });
      }
      if (key === OTHER) {
        return json(res, 200, {
          success: true,
          data: { id: "customization_other", name: "Hope Church" },
        });
      }
      return json(res, 404, { success: false });
    }
    json(res, 404, { success: false });
  });
}

function fakeAssetHost(): Server {
  return createServer((req, res) => {
    if (req.url === "/manifest.webmanifest") {
      res.writeHead(200, { "content-type": "application/manifest+json" });
      res.end(
        JSON.stringify({
          name: "Seed Bible",
          short_name: "Seed Bible",
          icons: [{ src: "https://favicon.test/192.png", sizes: "192x192" }],
        })
      );
      return;
    }
    if (/^(\/b\/preview\/b1)?\/widget\.js(\?|$)/.test(req.url ?? "")) {
      res.writeHead(200, {
        "content-type": "text/javascript",
        "cache-control": "public, max-age=31536000, immutable",
      });
      res.end(WIDGET);
      return;
    }
    res.writeHead(404);
    res.end();
  });
}

describe("production host: custom domains", () => {
  let dir: string;
  let server: Server;
  let casualos: Server;
  let assets: Server;
  let port: number;
  const savedEnv = { ...process.env };
  const realFetch = globalThis.fetch;

  /** A request with a chosen Host header, which `fetch` won't send. */
  function get(
    host: string,
    pathname: string,
    { method = "GET", body }: { method?: string; body?: string } = {}
  ): Promise<{
    status: number;
    headers: IncomingMessage["headers"];
    body: string;
  }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path: pathname,
          method,
          headers: { host, "content-type": "application/json" },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (body += chunk));
          res.on("end", () =>
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body })
          );
        }
      );
      req.on("error", reject);
      req.end(body);
    });
  }

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "custom-domains-host-"));
    for (const branch of ["main", "preview"]) {
      const buildDir = path.join(dir, "branches", branch, "b1");
      await mkdir(buildDir, { recursive: true });
      await writeFile(path.join(buildDir, "server.mjs"), BUNDLE);
      await writeFile(path.join(buildDir, "index.html"), "html");
      await writeFile(
        path.join(dir, "branches", branch, "current.json"),
        JSON.stringify({ buildId: "b1" })
      );
    }

    casualos = fakeCasualOS();
    assets = fakeAssetHost();
    const recordsEndpoint = await listen(casualos);
    const assetHost = await listen(assets);

    Object.assign(process.env, {
      STORE_BACKEND: "local",
      STORE_DIR: dir,
      ROOT_BRANCH: "main",
      ALLOWED_SSR_BRANCHES: "main,preview",
      DEFAULT_SSR_BRANCH: "",
      ASSET_HOST: assetHost,
      PRIMARY_HOSTS: "seedbible.test",
      PUBLIC_ORIGIN: "https://seedbible.test",
      CUSTOM_DOMAIN_TARGET: "domains.seedbible.test",
      RECORDS_ENDPOINT: recordsEndpoint,
      APPLE_TEAM_ID: "TEAM123",
      INVALIDATION_SECRET: "",
      BRANDING_LOGO_HOSTS: "files.test",
      NOTIFIER_USER_ID: "notifier",
      NOTIFIER_SERVICE_KEY_ID: "push-test",
      NOTIFIER_SERVICE_PRIVATE_KEY: randomBytes(32).toString("base64"),
    });
    // A logo lives elsewhere on the web, over https, which a stand-in server
    // here can't be.
    const logo = await sharp({
      create: {
        width: 200,
        height: 100,
        channels: 4,
        background: { r: 200, g: 30, b: 40, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    globalThis.fetch = (async (input, init) =>
      String(input) === LOGO_URL
        ? new Response(new Uint8Array(logo), {
            headers: { "content-type": "image/png" },
          })
        : realFetch(input, init)) as typeof fetch;
    vi.resetModules();
    const { startProdServer } = await import("../../../server/index");
    server = startProdServer(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await get("seedbible.test", "/__invalidate?branch=main");
    await get("seedbible.test", "/__invalidate?branch=preview");
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => casualos.close(resolve));
    await new Promise((resolve) => assets.close(resolve));
    process.env = savedEnv;
    globalThis.fetch = realFetch;
    await rm(dir, { recursive: true, force: true });
  });

  describe("the website widget's script", () => {
    const given = (body: string) => {
      const scope: { seen?: unknown } = {};
      new Function("globalThis", body)(scope);
      return scope.seen;
    };

    it.each(["/widget.js", "/b/preview/b1/widget.js"])(
      "has the look of the branding asked for in %s",
      async (path) => {
        const script = await get(
          "seedbible.test",
          `${path}?customization=${LOOK}`
        );

        expect(script.status).toBe(200);
        expect(script.headers["content-type"]).toBe(
          "text/javascript; charset=utf-8"
        );
        // A branch build's own script is kept for a year, and this can't be.
        expect(script.headers["cache-control"]).toBe("public, max-age=300");
        expect(given(script.body)).toMatchObject({
          locator: LOOK,
          name: "Iglesia Señor Bible",
          logo: { url: LOGO_URL },
          colors: { light: { button: "#1f5c46" } },
        });
      }
    );

    it.each([
      ["none is asked for", ""],
      ["it doesn't exist", `?customization=${STUDIO}.customization_gone`],
      ["it has no look", `?customization=${OTHER}`],
      ["the ID can't be one", "?customization=</script>.x"],
    ])("is the plain one when %s", async (_, query) => {
      const script = await get(
        "seedbible.test",
        encodeURI(`/widget.js${query}`)
      );

      expect(script.status).toBe(200);
      expect(script.body).toBe(WIDGET);
    });

    it("leaves other scripts alone", async () => {
      const script = await get(
        "seedbible.test",
        `/other/widget.js?customization=${LOOK}`
      );
      expect(script.status).toBe(404);
    });
  });

  it("renders Seed Bible's own host without a custom domain, branch previews included", async () => {
    const page = await get("seedbible.test", "/en/AAB/john/3");
    expect(page.status).toBe(200);
    expect(JSON.parse(page.body)).toEqual({
      path: "/en/AAB/john/3",
      customDomain: null,
      customDomainTarget: "domains.seedbible.test",
    });

    const preview = await get("seedbible.test", "/b/preview/b1/en/AAB/john/3");
    expect(preview.status).toBe(200);
  });

  it("renders a branded domain with its branding passed to the app", async () => {
    const page = await get("bible.grace.test", "/en/AAB/john/3");
    expect(page.status).toBe(200);
    expect(JSON.parse(page.body)).toEqual({
      path: "/en/AAB/john/3",
      customDomain: {
        hostname: "bible.grace.test",
        customization: OWN,
        mainSiteOrigin: "https://seedbible.test",
      },
      // Domains are set up on Seed Bible's own site, never on a branded one.
      customDomainTarget: null,
    });
  });

  it("serves the root branch for a branch preview path on a branded domain", async () => {
    const page = await get("bible.grace.test", "/b/preview/b1");
    expect(page.status).toBe(200);
    expect(JSON.parse(page.body).path).toBe("/b/preview/b1");
  });

  it("answers a host that isn't set up with the not-set-up page", async () => {
    const page = await get("unknown.test", "/en/AAB/john/3");
    expect(page.status).toBe(404);
    expect(page.body).toContain("This site isn't set up");

    const asset = await get("unknown.test", "/manifest.webmanifest");
    expect(asset.status).toBe(404);
  });

  it("offers push on Seed Bible's own host but not on a branded domain", async () => {
    const own = await get("seedbible.test", "/api/notifications/config");
    expect(own.status).toBe(200);
    expect(JSON.parse(own.body)).toEqual({
      push: { notifierUserId: "notifier", addresses: ["friends"] },
    });

    const branded = await get("bible.grace.test", "/api/notifications/config");
    expect(branded.status).toBe(200);
    expect(JSON.parse(branded.body)).toEqual({ push: null });

    const send = await get(
      "bible.grace.test",
      "/api/notifications/friend-request",
      { method: "POST", body: JSON.stringify({ requestId: "request-1" }) }
    );
    expect(send.status).toBe(503);
    expect(JSON.parse(send.body)).toEqual({ error: "push_relay_off" });
  });

  it("redirects customization links on a branded domain", async () => {
    const own = await get(
      "bible.grace.test",
      `/en/AAB/john/3?customization=${OWN}`
    );
    expect(own.status).toBe(302);
    expect(own.headers.location).toBe("/en/AAB/john/3");

    const other = await get(
      "bible.grace.test",
      `/en/AAB/john/3?customization=${OTHER}`
    );
    expect(other.status).toBe(302);
    expect(other.headers.location).toBe(
      `https://seedbible.test/en/AAB/john/3?customization=${OTHER}`
    );
  });

  it("leaves customization links alone on Seed Bible's own host", async () => {
    const page = await get(
      "seedbible.test",
      `/en/AAB/john/3?customization=${OTHER}`
    );
    expect(page.status).toBe(200);
  });

  it("serves the branding's own web app manifest on a branded domain", async () => {
    const branded = await get("bible.grace.test", "/manifest.webmanifest");
    expect(branded.status).toBe(200);
    expect(JSON.parse(branded.body)).toEqual({
      name: "Grace Church",
      short_name: "Grace Church",
      icons: [
        ["icon-192.png", 192, "any"],
        ["icon-512.png", 512, "any"],
        ["maskable-192.png", 192, "maskable"],
        ["maskable-512.png", 512, "maskable"],
      ].map(([file, size, purpose]) => ({
        src: SAVED_ICONS[file as string],
        type: "image/png",
        sizes: `${size}x${size}`,
        purpose,
      })),
    });

    const plain = await get("seedbible.test", "/manifest.webmanifest");
    expect(JSON.parse(plain.body).name).toBe("Seed Bible");
  });

  it("draws a logo's icons when asked, on Seed Bible's own host and a branded one", async () => {
    for (const host of ["seedbible.test", "bible.grace.test"]) {
      const drawn = await get(host, "/api/branding-icons", {
        method: "POST",
        body: JSON.stringify({ logoUrl: LOGO_URL }),
      });
      expect(drawn.status).toBe(200);
      const body = JSON.parse(drawn.body) as {
        icons: { file: string }[];
      };
      expect(body.icons.map((icon) => icon.file)).toEqual(
        BRANDING_ICONS.map((icon) => icon.file)
      );
    }

    // Hosts that aren't set up get nothing, as for every other path.
    const unknown = await get("unknown.test", "/api/branding-icons", {
      method: "POST",
      body: JSON.stringify({ logoUrl: LOGO_URL }),
    });
    expect(unknown.status).toBe(404);
  });

  it("serves the native app-link files on Seed Bible's own host only", async () => {
    const own = await get(
      "seedbible.test",
      "/.well-known/apple-app-site-association"
    );
    expect(own.status).toBe(200);

    const branded = await get(
      "bible.grace.test",
      "/.well-known/apple-app-site-association"
    );
    expect(branded.status).toBe(404);
  });

  it("only clears caches when asked on Seed Bible's own host", async () => {
    const branded = await get("bible.grace.test", "/__invalidate");
    expect(branded.status).not.toBe(204);

    const own = await get("seedbible.test", "/__invalidate");
    expect(own.status).toBe(204);
  });

  it("answers the proxy's certificate check whatever host it asks on", async () => {
    expect(
      (await get("127.0.0.1", "/api/tls-allowed?domain=bible.grace.test"))
        .status
    ).toBe(200);
    expect(
      (await get("127.0.0.1", "/api/tls-allowed?domain=seedbible.test")).status
    ).toBe(200);
    expect(
      (await get("127.0.0.1", "/api/tls-allowed?domain=unknown.test")).status
    ).toBe(404);
  });
});
