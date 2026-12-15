// @vitest-environment node
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import {
  InMemorySpanExporter,
  type ReadableSpan,
} from "@opentelemetry/sdk-trace-base";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
} from "@opentelemetry/sdk-metrics";
import type { MockInstance } from "vitest";
import type { Telemetry } from "../../../server/telemetry";

/**
 * Drives the real production host over real sockets, with clients that leave
 * before their response is ready: a reload or a click elsewhere while a page
 * is still rendering, or a tab closed mid-download. The server must not
 * crash, log those as failures, or record them as anything but what they
 * would have been.
 *
 * Under Node a write to a closed connection fails through a callback, where
 * Bun throws; `index.test.ts` covers Bun's throw with a stand-in.
 */

/** How long a `/slow/` render takes; clients leave well before it ends. */
const SLOW_RENDER_MS = 400;
const LEAVE_AFTER_MS = 100;

// Over the gzip threshold, so the compressed path is the one exercised.
const BUNDLE = `
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const padding = "x".repeat(4096);
export async function render(opts) {
  const p = opts.path;
  if (p.includes("/slow/")) await delay(${SLOW_RENDER_MS});
  if (p.includes("/redirect")) {
    return { redirectTo: "/en/AAB/john/3", redirectStatus: 302 };
  }
  if (p.includes("/missing")) {
    return { html: "<p>not found</p>" + padding, notFound: true };
  }
  if (p.includes("/throw")) throw new Error("render broke");
  return { html: "<p>rendered " + p + "</p>" + padding };
}
`;

/** Console errors that would mean a disconnect was treated as a failure. */
const DISCONNECT_NOISE =
  /gzip HTML response failed|Render failed|Asset proxy.*failed/;

describe("production host: clients that leave before their response", () => {
  let dir: string;
  let server: Server;
  let upstream: Server;
  let baseUrl: string;
  let spans: InMemorySpanExporter;
  let telemetry: Telemetry;
  let errorSpy: MockInstance<typeof console.error>;
  const savedEnv = { ...process.env };

  /** The asset host the server proxies to, with downloads of each shape. */
  function startUpstream(): Promise<string> {
    upstream = http.createServer((req, res) => {
      const chunk = "/* " + "a".repeat(16 * 1024) + " */\n";
      if (req.url === "/slow.js") {
        // Long enough that a client can leave in the middle.
        res.writeHead(200, { "content-type": "application/javascript" });
        let sent = 0;
        const timer = setInterval(() => {
          if (sent++ === 100 || res.destroyed) {
            clearInterval(timer);
            res.end();
            return;
          }
          res.write(chunk);
        }, 10);
        res.on("close", () => clearInterval(timer));
      } else if (req.url?.startsWith("/broken.js")) {
        // The asset host itself fails partway through.
        res.writeHead(200, { "content-type": "application/javascript" });
        res.write(chunk);
        setTimeout(() => res.socket?.destroy(), 50);
      } else {
        res.writeHead(200, { "content-type": "application/javascript" });
        res.end("console.log('ok');");
      }
    });
    return new Promise((resolve) =>
      upstream.listen(0, "127.0.0.1", () =>
        resolve(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`)
      )
    );
  }

  /** Requests a path and leaves after `afterMs`, before the page is ready. */
  function leaveDuringRender(pathname: string, afterMs = LEAVE_AFTER_MS) {
    return new Promise<void>((resolve) => {
      const req = http.get(`${baseUrl}${pathname}`, {
        headers: { "accept-encoding": "gzip" },
      });
      req.on("error", () => resolve());
      req.on("response", () => {
        throw new Error(`${pathname} answered before the client left`);
      });
      setTimeout(() => {
        req.destroy();
        resolve();
      }, afterMs);
    });
  }

  /** Starts a download and leaves once the first bytes have arrived. */
  function leaveMidDownload(pathname: string) {
    return new Promise<void>((resolve, reject) => {
      const req = http.get(`${baseUrl}${pathname}`);
      req.on("error", () => resolve());
      req.on("response", (res) => {
        res.once("data", () => {
          req.destroy();
          resolve();
        });
      });
      setTimeout(() => reject(new Error("no bytes arrived")), 5_000);
    });
  }

  /**
   * The server span for a request, once the server has finished with it.
   * The host ends that span only after the response is flushed or the client
   * is gone, so its arrival means the request is fully handled.
   */
  async function serverSpanFor(pathname: string): Promise<ReadableSpan> {
    const deadline = Date.now() + 5_000;
    for (;;) {
      await telemetry.forceFlush();
      const span = spans
        .getFinishedSpans()
        .find(
          (s) =>
            s.kind === SpanKind.SERVER && s.attributes["url.path"] === pathname
        );
      if (span) return span;
      if (Date.now() > deadline) {
        throw new Error(`The server never finished handling ${pathname}`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  async function finishedSpans(name: string, traceId: string) {
    await telemetry.forceFlush();
    return spans
      .getFinishedSpans()
      .filter((s) => s.name === name && s.spanContext().traceId === traceId);
  }

  function disconnectNoise(): unknown[][] {
    return errorSpy.mock.calls.filter((args) =>
      DISCONNECT_NOISE.test(String(args[0]))
    );
  }

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "client-disconnect-"));
    const buildDir = path.join(dir, "branches", "main", "b1");
    await mkdir(buildDir, { recursive: true });
    await writeFile(path.join(buildDir, "server.mjs"), BUNDLE);
    await writeFile(path.join(buildDir, "index.html"), "<shell>");
    await writeFile(
      path.join(dir, "branches", "main", "current.json"),
      JSON.stringify({ buildId: "b1" })
    );

    Object.assign(process.env, {
      STORE_BACKEND: "local",
      STORE_DIR: dir,
      ROOT_BRANCH: "main",
      ALLOWED_SSR_BRANCHES: "main",
      DEFAULT_SSR_BRANCH: "",
      ASSET_HOST: await startUpstream(),
      SSR_RENDER_TIMEOUT_MS: "5000",
    });
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    delete process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
    vi.resetModules();
    const { startProdServer } = await import("../../../server/index");
    // The same module instance the server uses, so spans land here.
    const { initTelemetry } = await import("../../../server/telemetry");
    server = startProdServer(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // The server started with telemetry off (no endpoint); switch it on with
    // in-memory exporters.
    spans = new InMemorySpanExporter();
    telemetry = initTelemetry({
      allowedBranches: new Set(["main"]),
      rootBranch: "main",
      exporters: {
        traces: spans,
        metrics: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      },
    });

    // Loads the build's worker up front, so each test's timing is the
    // render's alone.
    expect((await fetch(`${baseUrl}/warm`)).status).toBe(200);
  });

  afterAll(async () => {
    await telemetry?.shutdown();
    // Retires the cached build worker so it doesn't outlive the file.
    await fetch(`${baseUrl}/__invalidate?branch=main`, { method: "POST" });
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
    process.env = savedEnv;
    await rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    spans.reset();
    // Silenced but recorded: the expected render-failure log would otherwise
    // clutter the output.
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  describe("a page the client stops waiting for", () => {
    it("is dropped quietly, and the server keeps serving", async () => {
      await leaveDuringRender("/slow/en/AAB/genesis/1");
      const span = await serverSpanFor("/slow/en/AAB/genesis/1");

      expect(disconnectNoise()).toEqual([]);
      expect(span.status.code).not.toBe(SpanStatusCode.ERROR);
      expect(span.attributes["http.response.status_code"]).toBe(200);

      const next = await fetch(`${baseUrl}/en/AAB/genesis/2`);
      expect(next.status).toBe(200);
      expect(await next.text()).toContain("<p>rendered /en/AAB/genesis/2</p>");
    });

    it("is still recorded as a 404 when the page didn't exist", async () => {
      await leaveDuringRender("/slow/missing");
      const span = await serverSpanFor("/slow/missing");

      expect(span.attributes["http.response.status_code"]).toBe(404);
      expect(disconnectNoise()).toEqual([]);
    });

    it("is still recorded as the redirect it would have been", async () => {
      await leaveDuringRender("/slow/redirect");
      const span = await serverSpanFor("/slow/redirect");

      expect(span.attributes["http.response.status_code"]).toBe(302);
      expect(span.status.code).not.toBe(SpanStatusCode.ERROR);
      expect(disconnectNoise()).toEqual([]);
    });

    it("still logs a render that failed, but sends no fallback page", async () => {
      await leaveDuringRender("/slow/throw");
      const span = await serverSpanFor("/slow/throw");

      // The render failure is real and still reported...
      expect(
        errorSpy.mock.calls.some((args) =>
          String(args[0]).includes("SSR render() failed")
        )
      ).toBe(true);
      expect(span.attributes["seedbible.ssr.degraded"]).toBe(true);
      // ...but the fallback page has nowhere to go, and trying isn't an error.
      expect(disconnectNoise()).toEqual([]);
      expect(span.attributes["http.response.status_code"]).toBe(200);
    });

    it("leaves the server healthy after many clients leave at once", async () => {
      const paths = Array.from(
        { length: 8 },
        (_, i) => `/slow/en/AAB/exodus/${i + 1}`
      );
      await Promise.all(paths.map((p) => leaveDuringRender(p)));
      await Promise.all(paths.map((p) => serverSpanFor(p)));

      expect(disconnectNoise()).toEqual([]);
      const next = await fetch(`${baseUrl}/en/AAB/exodus/20`);
      expect(next.status).toBe(200);
    });
  });

  describe("a client that waits for its page", () => {
    it("gets the full gzip-compressed page", async () => {
      const res = await fetch(`${baseUrl}/slow/en/AAB/john/3`, {
        headers: { "accept-encoding": "gzip" },
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("content-encoding")).toBe("gzip");
      // fetch undoes the compression, so this checks the gzip stream is whole.
      const body = await res.text();
      expect(body.startsWith("<p>rendered /slow/en/AAB/john/3</p>")).toBe(true);
      expect(body).toHaveLength(
        "<p>rendered /slow/en/AAB/john/3</p>".length + 4096
      );
    });

    it("gets the redirect", async () => {
      const res = await fetch(`${baseUrl}/slow/redirect`, {
        redirect: "manual",
      });

      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/en/AAB/john/3");
    });
  });

  describe("asset downloads", () => {
    it("treats a client leaving mid-download as normal, not a server error", async () => {
      await leaveMidDownload("/slow.js");
      const span = await serverSpanFor("/slow.js");
      const [proxy] = await finishedSpans(
        "asset.proxy",
        span.spanContext().traceId
      );

      expect(proxy).toBeDefined();
      expect(proxy!.status.code).not.toBe(SpanStatusCode.ERROR);
      expect(proxy!.events.map((e) => e.name)).not.toContain("exception");
      expect(disconnectNoise()).toEqual([]);
    });

    it.each([
      ["a gzip-compressed", "gzip", "?gzip"],
      ["an uncompressed", "identity", "?identity"],
    ])(
      "flags the asset host failing mid-way through %s download as an error",
      async (_kind, acceptEncoding, query) => {
        // Reads until the server ends or cuts the response, as a browser does.
        await new Promise<void>((resolve) => {
          const req = http.get(`${baseUrl}/broken.js${query}`, {
            headers: { "accept-encoding": acceptEncoding },
          });
          req.on("error", () => resolve());
          req.on("response", (res) => {
            res.on("data", () => {});
            res.on("end", resolve);
            res.on("error", () => resolve());
            res.on("aborted", resolve);
          });
        });
        const span = await serverSpanFor("/broken.js");
        const [proxy] = await finishedSpans(
          "asset.proxy",
          span.spanContext().traceId
        );

        expect(proxy!.status.code).toBe(SpanStatusCode.ERROR);
        expect(proxy!.events.map((e) => e.name)).toContain("exception");
        expect(
          errorSpy.mock.calls.filter((args) =>
            /^Asset proxy( gzip)? failed for \/broken\.js/.test(String(args[0]))
          )
        ).toHaveLength(1);
      }
    );

    it("serves a complete download normally", async () => {
      const res = await fetch(`${baseUrl}/ok.js`);

      expect(res.status).toBe(200);
      expect(await res.text()).toBe("console.log('ok');");
    });
  });
});
