// @vitest-environment node
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LOGO_HOSTS,
  Limiter,
  MAX_LOGO_BYTES,
  fetchLogo,
  isAllowedLogoHost,
  isPublicAddress,
  logoHostsFromEnv,
  handleBrandingIconsRequest,
  isFetchableLogoUrl,
  logoBackground,
  renderBrandingIcons,
} from "../../../server/brandingIcons";
import {
  BRANDING_ICONS,
  requestBrandingIcons,
} from "../../../packages/seed-bible/seed-bible/app/brandingIcons";

type Rgba = { r: number; g: number; b: number; alpha: number };

const RED: Rgba = { r: 200, g: 30, b: 40, alpha: 1 };
const NAVY: Rgba = { r: 20, g: 30, b: 90, alpha: 1 };
const WHITE: Rgba = { r: 255, g: 255, b: 255, alpha: 1 };
const CLEAR: Rgba = { r: 0, g: 0, b: 0, alpha: 0 };

/** A `width`×`height` image of `background` with a `fill` box in the middle. */
async function logo(
  width: number,
  height: number,
  background: Rgba,
  fill: Rgba,
  format: "png" | "jpeg" = "png"
): Promise<Uint8Array> {
  const box = await sharp({
    create: {
      width: Math.round(width / 2),
      height: Math.round(height / 2),
      channels: 4,
      background: fill,
    },
  })
    .png()
    .toBuffer();
  const image = sharp({
    create: { width, height, channels: 4, background },
  }).composite([{ input: box, gravity: "center" }]);
  return new Uint8Array(
    await (format === "png" ? image.png() : image.jpeg()).toBuffer()
  );
}

async function pixel(png: Buffer, x: number, y: number): Promise<Rgba> {
  const { data, info } = await sharp(png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * 4;
  return {
    r: data[i]!,
    g: data[i + 1]!,
    b: data[i + 2]!,
    alpha: data[i + 3]! / 255,
  };
}

function close(actual: Rgba, expected: Rgba, tolerance = 6) {
  expect(Math.abs(actual.r - expected.r)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.g - expected.g)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.b - expected.b)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.alpha - expected.alpha)).toBeLessThanOrEqual(0.03);
}

function fakeFetch(
  respond: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
    respond(String(input), init)
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

function pngResponse(bytes: Uint8Array): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": "image/png" },
  });
}

describe("isFetchableLogoUrl", () => {
  it.each([
    "https://cdn.example.com/logo.png",
    "https://assets.seedbible.org/files/abc.svg?x=1",
  ])("allows the public https address %s", (url) => {
    expect(isFetchableLogoUrl(url)).toBe(true);
  });

  it.each([
    ["plain http", "http://cdn.example.com/logo.png"],
    ["a port", "https://cdn.example.com:8443/logo.png"],
    ["credentials", "https://user:pw@cdn.example.com/logo.png"],
    ["an IPv4 address", "https://169.254.169.254/latest/meta-data"],
    ["an IPv6 address", "https://[::1]/logo.png"],
    ["a single-label name", "https://intranet/logo.png"],
    ["localhost", "https://localhost/logo.png"],
    ["a .localhost name", "https://app.localhost/logo.png"],
    ["a .internal name", "https://metadata.google.internal/logo.png"],
    ["a .local name", "https://printer.local/logo.png"],
    ["a data URL", "data:image/png;base64,AAAA"],
    ["not a URL", "logo.png"],
  ])("refuses %s", (_name, url) => {
    expect(isFetchableLogoUrl(url)).toBe(false);
  });
});

/** Logo hosts for these tests, and a name lookup that finds a public address. */
const TEST_LOGO_HOSTS = [".example.com"];
const publicLookup = async () => [{ address: "93.184.216.34" }];

function logoOptions(fetchImpl: typeof fetch) {
  return { fetchImpl, allowedHosts: TEST_LOGO_HOSTS, lookup: publicLookup };
}

/** A body sent bit by bit, with no Content-Length, as a server can. */
function streamedResponse(chunks: number, chunkBytes: number) {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent++ >= chunks) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array(chunkBytes));
    },
  });
  return { response: new Response(body), read: () => sent };
}

describe("logo hosts", () => {
  it("only downloads from the file storage logos are uploaded to, unless told otherwise", () => {
    expect(logoHostsFromEnv({})).toEqual(DEFAULT_LOGO_HOSTS);
    expect(
      isAllowedLogoHost(
        "auth-aux-aobot-prod-filesbucket-141297942820.s3.amazonaws.com",
        DEFAULT_LOGO_HOSTS
      )
    ).toBe(true);
    expect(
      isAllowedLogoHost("s3.amazonaws.com.evil.example", DEFAULT_LOGO_HOSTS)
    ).toBe(false);
    expect(isAllowedLogoHost("127.0.0.1.nip.io", DEFAULT_LOGO_HOSTS)).toBe(
      false
    );

    const configured = logoHostsFromEnv({
      BRANDING_LOGO_HOSTS: " files.church.example , .cdn.example ",
    });
    expect(configured).toEqual(["files.church.example", ".cdn.example"]);
    expect(isAllowedLogoHost("files.church.example", configured)).toBe(true);
    expect(isAllowedLogoHost("a.cdn.example", configured)).toBe(true);
    expect(isAllowedLogoHost("cdn.example", configured)).toBe(false);
    expect(isAllowedLogoHost("other.church.example", configured)).toBe(false);
  });

  it.each([
    "10.0.0.5",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.4.1",
    "192.168.1.1",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fe80::1",
    "fd00::1",
    "::ffff:10.0.0.5",
  ])("treats %s as private", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["93.184.216.34", "52.217.138.144", "2600:1f18::1"])(
    "treats %s as public",
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    }
  );
});

describe("fetchLogo", () => {
  it("refuses a host that isn't one logos come from, without looking it up", async () => {
    const fetchImpl = fakeFetch(() => pngResponse(new Uint8Array([1])));
    const lookup = vi.fn(publicLookup);

    await expect(
      fetchLogo("https://127.0.0.1.nip.io/anything", {
        fetchImpl,
        lookup,
        allowedHosts: DEFAULT_LOGO_HOSTS,
      })
    ).rejects.toThrow("aren't fetched");
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses an allowed name that leads to a private address", async () => {
    const fetchImpl = fakeFetch(() => pngResponse(new Uint8Array([1])));

    for (const addresses of [
      [{ address: "169.254.169.254" }],
      // One private answer among public ones is enough to refuse.
      [{ address: "93.184.216.34" }, { address: "10.0.0.5" }],
      [],
    ]) {
      await expect(
        fetchLogo("https://cdn.example.com/logo.png", {
          fetchImpl,
          allowedHosts: TEST_LOGO_HOSTS,
          lookup: async () => addresses,
        })
      ).rejects.toThrow("public address");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("stops reading a logo with no Content-Length once it's too big", async () => {
    const chunkBytes = 1024 * 1024;
    const streamed = streamedResponse(100, chunkBytes);
    const fetchImpl = fakeFetch(() => streamed.response);

    await expect(
      fetchLogo("https://cdn.example.com/logo.png", logoOptions(fetchImpl))
    ).rejects.toThrow("too big");
    // 100 MB on offer; it gave up just past the 5 MB limit.
    expect(streamed.read()).toBeLessThanOrEqual(
      Math.ceil(MAX_LOGO_BYTES / chunkBytes) + 2
    );
  });

  it("reads a logo with no Content-Length that's within the limit", async () => {
    const streamed = streamedResponse(3, 1000);
    const fetchImpl = fakeFetch(() => streamed.response);

    const bytes = await fetchLogo(
      "https://cdn.example.com/logo.png",
      logoOptions(fetchImpl)
    );

    expect(bytes.byteLength).toBe(3000);
  });

  it("returns the logo's bytes without following redirects", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const fetchImpl = fakeFetch(() => pngResponse(bytes));

    await expect(
      fetchLogo("https://cdn.example.com/logo.png", logoOptions(fetchImpl))
    ).resolves.toEqual(bytes);
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ redirect: "manual" });
  });

  it("refuses an address it may not fetch without asking for it", async () => {
    const fetchImpl = fakeFetch(() => pngResponse(new Uint8Array([1])));

    await expect(
      fetchLogo("https://127.0.0.1/logo.png", logoOptions(fetchImpl))
    ).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails on a redirect, which could lead anywhere", async () => {
    const fetchImpl = fakeFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/" },
        })
    );

    await expect(
      fetchLogo("https://cdn.example.com/logo.png", logoOptions(fetchImpl))
    ).rejects.toThrow("302");
  });

  it("fails on an error answer", async () => {
    const fetchImpl = fakeFetch(() => new Response("gone", { status: 404 }));

    await expect(
      fetchLogo("https://cdn.example.com/logo.png", logoOptions(fetchImpl))
    ).rejects.toThrow("404");
  });

  it("refuses a logo that says it is too big without reading it", async () => {
    const fetchImpl = fakeFetch(
      () =>
        new Response("x", {
          headers: { "content-length": String(MAX_LOGO_BYTES + 1) },
        })
    );

    await expect(
      fetchLogo("https://cdn.example.com/logo.png", logoOptions(fetchImpl))
    ).rejects.toThrow("too big");
  });

  it("refuses a logo that turns out too big without saying so", async () => {
    const fetchImpl = fakeFetch(() =>
      pngResponse(new Uint8Array(MAX_LOGO_BYTES + 1))
    );

    await expect(
      fetchLogo("https://cdn.example.com/logo.png", logoOptions(fetchImpl))
    ).rejects.toThrow("too big");
  });
});

describe("logoBackground", () => {
  it("uses a logo's own colour when it fills its background", async () => {
    const background = await logoBackground(
      Buffer.from(await logo(300, 300, NAVY, WHITE))
    );

    expect(background.filled).toBe(true);
    close(background.color, NAVY);
  });

  it("puts a dark logo with a transparent background on white", async () => {
    const background = await logoBackground(
      Buffer.from(await logo(300, 200, CLEAR, NAVY))
    );

    expect(background).toEqual({ filled: false, color: WHITE });
  });

  it("puts a white logo with a transparent background on a dark colour, so it doesn't vanish", async () => {
    const background = await logoBackground(
      Buffer.from(await logo(300, 200, CLEAR, WHITE))
    );

    expect(background.filled).toBe(false);
    expect(background.color.r).toBeLessThan(60);
  });
});

describe("renderBrandingIcons", () => {
  it("makes every icon as a square PNG of its size", async () => {
    const icons = await renderBrandingIcons(await logo(600, 200, CLEAR, RED));

    expect([...icons.keys()].sort()).toEqual(
      BRANDING_ICONS.map((icon) => icon.file).sort()
    );
    for (const spec of BRANDING_ICONS) {
      const meta = await sharp(icons.get(spec.file)!).metadata();
      expect(meta.format).toBe("png");
      expect([meta.width, meta.height]).toEqual([spec.size, spec.size]);
    }
  });

  it("keeps a transparent logo's general icon transparent, but gives the maskable and iOS icons a background", async () => {
    const icons = await renderBrandingIcons(await logo(600, 200, CLEAR, RED));

    close(await pixel(icons.get("icon-512.png")!, 0, 0), CLEAR, 255);
    expect((await pixel(icons.get("icon-512.png")!, 0, 0)).alpha).toBe(0);
    close(await pixel(icons.get("maskable-512.png")!, 0, 0), WHITE);
    close(await pixel(icons.get("apple-touch-icon.png")!, 0, 0), WHITE);
    // The logo itself is in the middle of each.
    close(await pixel(icons.get("icon-512.png")!, 256, 256), RED);
    close(await pixel(icons.get("maskable-512.png")!, 256, 256), RED);
  });

  it("keeps a wide logo inside the circle Android may crop a maskable icon to", async () => {
    const icons = await renderBrandingIcons(await logo(800, 100, CLEAR, RED));
    const maskable = icons.get("maskable-512.png")!;

    // The safe zone is a centred circle 80% of the icon wide (radius 205).
    // A wide logo at full width would reach x = 0; here even its ends stay
    // inside the circle, so nothing of it is cropped away.
    close(await pixel(maskable, 256 - 215, 256), WHITE);
    close(await pixel(maskable, 256 + 215, 256), WHITE);
    close(await pixel(maskable, 256 - 150, 256), RED);
  });

  it("extends a logo that fills its background with its own colour", async () => {
    const icons = await renderBrandingIcons(await logo(800, 300, NAVY, WHITE));

    close(await pixel(icons.get("icon-512.png")!, 0, 0), NAVY);
    close(await pixel(icons.get("maskable-512.png")!, 0, 0), NAVY);
    close(await pixel(icons.get("apple-touch-icon.png")!, 0, 0), NAVY);
  });

  it("fills the whole icon with a square logo that has its own background", async () => {
    // Red edges, navy middle: shrunk onto a border, the corner would be the
    // extended edge colour too, but the middle box would be smaller.
    const icons = await renderBrandingIcons(
      await logo(400, 400, RED, NAVY, "jpeg")
    );
    const icon = icons.get("icon-512.png")!;

    close(await pixel(icon, 0, 0), RED, 12);
    // The navy box is half the logo, so it spans 128..384 when the logo
    // fills the icon (and less if it had been shrunk).
    close(await pixel(icon, 132, 256), NAVY, 12);
  });

  it("puts a white logo's opaque icons on a dark background", async () => {
    const icons = await renderBrandingIcons(await logo(600, 200, CLEAR, WHITE));
    const corner = await pixel(icons.get("apple-touch-icon.png")!, 0, 0);

    expect(corner.alpha).toBe(1);
    expect(corner.r).toBeLessThan(60);
  });

  it("draws a tiny SVG logo large enough to stay sharp", async () => {
    const svg = new TextEncoder().encode(
      `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="rgb(200,30,40)"/></svg>`
    );
    const icons = await renderBrandingIcons(svg);
    const icon = icons.get("icon-512.png")!;

    close(await pixel(icon, 256, 256), RED);
    // A 24px drawing blown up to 450px would have a blurred rim many pixels
    // wide; drawn at size, the edge goes from circle to clear within a few.
    const row = await Promise.all(
      Array.from({ length: 40 }, (_, i) => pixel(icon, 10 + i, 256))
    );
    const partial = row.filter((p) => p.alpha > 0.05 && p.alpha < 0.95);
    expect(partial.length).toBeLessThanOrEqual(3);
  });

  it("fails on something that isn't an image", async () => {
    await expect(
      renderBrandingIcons(new TextEncoder().encode("<html>not found</html>"))
    ).rejects.toThrow();
  });
});

describe("Limiter", () => {
  it("runs only so many tasks at once, queues some more, and turns the rest away", async () => {
    const limiter = new Limiter(1, 1);
    const started: string[] = [];
    let finishFirst!: () => void;
    const first = limiter.run(async () => {
      started.push("first");
      await new Promise<void>((resolve) => (finishFirst = resolve));
      return "first";
    });
    const second = limiter.run(async () => {
      started.push("second");
      return "second";
    });
    const third = await limiter.run(async () => "third");

    expect(third).toBeNull();
    expect(started).toEqual(["first"]);
    finishFirst();
    await expect(first).resolves.toBe("first");
    await expect(second).resolves.toBe("second");
    expect(started).toEqual(["first", "second"]);
  });

  it("frees a turn when a task fails", async () => {
    const limiter = new Limiter(1, 0);
    await expect(
      limiter.run(async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
    await expect(limiter.run(async () => "next")).resolves.toBe("next");
  });
});

describe("handleBrandingIconsRequest", () => {
  const LOGO_URL = "https://files.example.com/logo.png";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function request(
    body: string,
    { method = "POST", origin }: { method?: string; origin?: string } = {}
  ): IncomingMessage {
    const req = Readable.from([
      Buffer.from(body),
    ]) as unknown as IncomingMessage;
    req.method = method;
    req.headers = origin ? { origin } : {};
    return req;
  }

  function response() {
    const sent: {
      status?: number;
      headers: Record<string, string>;
      body?: string;
    } = { headers: {} };
    const res = {
      setHeader: (name: string, value: string) => {
        sent.headers[name] = value;
      },
      writeHead: (status: number, headers: Record<string, string> = {}) => {
        sent.status = status;
        Object.assign(sent.headers, headers);
      },
      end: (body?: string) => {
        sent.body = body;
      },
    };
    return { res: res as unknown as ServerResponse, sent };
  }

  async function call(
    req: IncomingMessage,
    fetchImpl: typeof fetch,
    limiter = new Limiter(2, 2)
  ) {
    const { res, sent } = response();
    await handleBrandingIconsRequest(req, res, {
      ...logoOptions(fetchImpl),
      limiter,
    });
    return sent;
  }

  it("draws a logo's icons and sends each as a PNG", async () => {
    const bytes = await logo(300, 300, CLEAR, RED);
    const fetchImpl = fakeFetch(() => pngResponse(bytes));

    const sent = await call(
      request(JSON.stringify({ logoUrl: LOGO_URL })),
      fetchImpl
    );

    expect(sent.status).toBe(200);
    expect(sent.headers["cache-control"]).toBe("no-store");
    const body = JSON.parse(sent.body!) as {
      success: boolean;
      icons: { file: string; png: string }[];
    };
    expect(body.success).toBe(true);
    expect(body.icons.map((icon) => icon.file)).toEqual(
      BRANDING_ICONS.map((icon) => icon.file)
    );
    for (const spec of BRANDING_ICONS) {
      const png = body.icons.find((icon) => icon.file === spec.file)!.png;
      const meta = await sharp(Buffer.from(png, "base64")).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual([
        "png",
        spec.size,
        spec.size,
      ]);
    }
  });

  it("is read back by the app's own client", async () => {
    const bytes = await logo(300, 300, CLEAR, RED);
    const logoFetch = fakeFetch(() => pngResponse(bytes));
    const clientFetch = (async (_input: string | URL | Request, init) => {
      const sent = await call(request(String(init?.body)), logoFetch);
      return new Response(sent.body, { status: sent.status });
    }) as typeof fetch;

    const icons = await requestBrandingIcons(
      "https://seedbible.test/api/branding-icons",
      LOGO_URL,
      clientFetch
    );

    expect(icons.map((icon) => icon.file)).toEqual(
      BRANDING_ICONS.map((icon) => icon.file)
    );
    const meta = await sharp(icons[1]!.png).metadata();
    expect([meta.width, meta.height]).toEqual([512, 512]);
  });

  it.each([
    ["no logo address", "{}"],
    [
      "an address it may not fetch",
      JSON.stringify({ logoUrl: "https://10.0.0.1/a.png" }),
    ],
    ["a body that isn't JSON", "logo"],
    [
      "a body that's too big",
      JSON.stringify({ logoUrl: LOGO_URL, pad: "x".repeat(10_000) }),
    ],
  ])("refuses %s without fetching anything", async (_name, body) => {
    const fetchImpl = fakeFetch(() => pngResponse(new Uint8Array([1])));

    const sent = await call(request(body), fetchImpl);

    expect(sent.status).toBe(400);
    expect(JSON.parse(sent.body!)).toEqual({
      success: false,
      errorCode: "invalid_request",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("says so when the logo can't be downloaded or read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const missing = fakeFetch(() => new Response("gone", { status: 404 }));
    const notImage = fakeFetch(() =>
      pngResponse(new TextEncoder().encode("<html>"))
    );

    for (const fetchImpl of [missing, notImage]) {
      const sent = await call(
        request(JSON.stringify({ logoUrl: LOGO_URL })),
        fetchImpl
      );
      expect(sent.status).toBe(422);
      expect(JSON.parse(sent.body!).errorCode).toBe("logo_unavailable");
    }
  });

  it("asks callers to come back later while it's drawing as much as it may", async () => {
    const limiter = new Limiter(1, 0);
    let release!: () => void;
    const busy = limiter.run(
      () => new Promise<void>((resolve) => (release = resolve))
    );
    const fetchImpl = fakeFetch(() => pngResponse(new Uint8Array([1])));

    const sent = await call(
      request(JSON.stringify({ logoUrl: LOGO_URL })),
      fetchImpl,
      limiter
    );
    release();
    await busy;

    expect(sent.status).toBe(503);
    expect(sent.headers["retry-after"]).toBe("5");
    expect(JSON.parse(sent.body!).errorCode).toBe("busy");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("only takes POST", async () => {
    const sent = await call(
      request("", { method: "GET" }),
      fakeFetch(() => new Response())
    );
    expect(sent.status).toBe(405);
  });

  it("lets the native apps ask, and no other site", async () => {
    const native = await call(
      request("", { method: "OPTIONS", origin: "capacitor://localhost" }),
      fakeFetch(() => new Response())
    );
    expect(native.status).toBe(204);
    expect(native.headers["access-control-allow-origin"]).toBe(
      "capacitor://localhost"
    );

    const other = await call(
      request("", { method: "OPTIONS", origin: "https://evil.example" }),
      fakeFetch(() => new Response())
    );
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
