// @vitest-environment node
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  clientConfigFromHeaders,
  renderAndRespond,
  responseFinished,
  type RenderFn,
  type Route,
} from "../../../server/index";

/**
 * Lets a test make `pipeline` throw the way Bun does when its destination is
 * already closed. Node reports that through the callback instead, so the
 * case can't be produced for real under Vitest.
 */
const pipelineThrows = vi.hoisted(() => ({ error: null as Error | null }));
function mockPipeline(actual: typeof import("node:stream")) {
  return {
    ...actual,
    pipeline: (...args: Parameters<typeof actual.pipeline>) => {
      if (pipelineThrows.error) throw pipelineThrows.error;
      return actual.pipeline(...args);
    },
  };
}
vi.mock("node:stream", async (importOriginal) =>
  mockPipeline(await importOriginal<typeof import("node:stream")>())
);

afterEach(() => {
  pipelineThrows.error = null;
});

function makeReq(headers: Record<string, string> = {}): IncomingMessage {
  return {
    headers: { "user-agent": "Mozilla/5.0", ...headers },
  } as unknown as IncomingMessage;
}

/**
 * `sendHtml` (server/index.ts) writes the body as a `Buffer`, not the raw
 * string that was rendered — decode it back for assertions.
 */
function bodyText(body: unknown): string {
  if (!Buffer.isBuffer(body)) {
    throw new Error(`Expected a Buffer body, got ${typeof body}`);
  }
  return body.toString("utf8");
}

/**
 * Captures every `writeHead`/`end` call instead of writing to a real socket,
 * so a test can assert on exactly what `renderAndRespond` sent.
 */
function makeRes() {
  const calls: {
    writeHead: [number, Record<string, unknown>?][];
    end: unknown[];
    destroy: unknown[];
  } = { writeHead: [], end: [], destroy: [] };
  const res = {
    statusCode: 200,
    writeHead: (status: number, headers?: Record<string, unknown>) => {
      calls.writeHead.push([status, headers]);
      return res;
    },
    end: (body?: unknown) => {
      calls.end.push(body);
      return res;
    },
    destroy: (err?: unknown) => {
      calls.destroy.push(err);
      return res;
    },
  };
  return { res: res as unknown as ServerResponse, calls };
}

const ROUTE: Route = {
  branch: "main",
  basePath: "",
  appUrl: "/en/AAB/genesis/1",
};

describe("clientConfigFromHeaders", () => {
  it("parses Accept-Language into a list of tags", () => {
    const config = clientConfigFromHeaders({
      "user-agent": "Mozilla/5.0",
      "accept-language": "fr-FR,en-US;q=0.8",
    });
    expect(config.acceptedLanguages).toEqual(["fr-FR", "en-US"]);
  });

  it("defaults to an empty list when no Accept-Language header was sent", () => {
    const config = clientConfigFromHeaders({ "user-agent": "Mozilla/5.0" });
    expect(config.acceptedLanguages).toEqual([]);
  });

  it("detects a mobile user agent", () => {
    const config = clientConfigFromHeaders({
      "user-agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
    });
    expect(config.renderedAsMobile).toBe(true);
  });

  it("does not flag a desktop user agent as mobile", () => {
    const config = clientConfigFromHeaders({
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    });
    expect(config.renderedAsMobile).toBe(false);
  });

  it("detects Safari as WebKit", () => {
    const config = clientConfigFromHeaders({
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
    });
    expect(config.renderedAsWebKit).toBe(true);
  });

  it("does not flag Chrome on desktop as WebKit", () => {
    const config = clientConfigFromHeaders({
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    });
    expect(config.renderedAsWebKit).toBe(false);
  });

  it("treats a request with no User-Agent as desktop instead of throwing", () => {
    const config = clientConfigFromHeaders({});
    expect(config.renderedAsMobile).toBe(false);
    expect(config.renderedAsWebKit).toBe(false);
  });

  it("flags Chrome on iOS as WebKit, since iOS forces every browser onto WebKit", () => {
    const config = clientConfigFromHeaders({
      "user-agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1",
    });
    expect(config.renderedAsWebKit).toBe(true);
  });
});

describe("renderAndRespond", () => {
  const html = "<html>pre-rendered</html>";

  it("renders a request that sent no User-Agent", async () => {
    const render: RenderFn = async () => "<html>rendered</html>";
    const { res, calls } = makeRes();
    const req = { headers: {} } as unknown as IncomingMessage;

    await renderAndRespond(req, res, render, ROUTE, html);

    expect(calls.writeHead[0]![0]).toBe(200);
    expect(bodyText(calls.end[0])).toBe("<html>rendered</html>");
  });

  it("sends the headers a rendered page asks for, without letting them replace its content type", async () => {
    const render: RenderFn = async () => ({
      html: "<html>rendered</html>",
      headers: {
        "x-robots-tag": "noindex, nofollow",
        "content-type": "text/plain",
      },
    });
    const { res, calls } = makeRes();
    const req = { headers: {} } as unknown as IncomingMessage;

    await renderAndRespond(req, res, render, ROUTE, html);

    expect(calls.writeHead[0]![1]).toMatchObject({
      "x-robots-tag": "noindex, nofollow",
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=0, must-revalidate",
    });
  });

  it("writes a 302 with Location and Vary for a negotiated redirect", async () => {
    const render: RenderFn = async () => ({
      redirectTo: "/en/AAB/john/3",
      redirectStatus: 302,
      vary: "Accept-Language",
    });
    const { res, calls } = makeRes();

    await renderAndRespond(makeReq(), res, render, ROUTE, html);

    expect(calls.writeHead).toEqual([
      [302, { location: "/en/AAB/john/3", vary: "Accept-Language" }],
    ]);
    expect(calls.end).toEqual([undefined]);
  });

  it("defaults to a 301 with no Vary header when render() doesn't specify one", async () => {
    const render: RenderFn = async () => ({
      redirectTo: "/en/AAB/genesis/1",
    });
    const { res, calls } = makeRes();

    await renderAndRespond(makeReq(), res, render, ROUTE, html);

    expect(calls.writeHead).toEqual([[301, { location: "/en/AAB/genesis/1" }]]);
    // No `vary` key at all — not even `vary: undefined` — since a shared
    // cache treats the header's mere presence as "this response varies".
    expect(calls.writeHead[0]![1]).not.toHaveProperty("vary");
  });

  it("writes a 404 with the rendered not-found HTML for an unresolved book", async () => {
    const render: RenderFn = async () => ({
      html: "<html>not found</html>",
      notFound: true,
    });
    const { res, calls } = makeRes();

    await renderAndRespond(makeReq(), res, render, ROUTE, html);

    expect(calls.writeHead[0]![0]).toBe(404);
    expect(calls.end).toHaveLength(1);
    expect(bodyText(calls.end[0])).toBe("<html>not found</html>");
  });

  it("writes a 200 with the rendered HTML for an ordinary render", async () => {
    const render: RenderFn = async () => ({ html: "<html>rendered</html>" });
    const { res, calls } = makeRes();

    await renderAndRespond(makeReq(), res, render, ROUTE, html);

    expect(calls.writeHead[0]![0]).toBe(200);
    expect(calls.writeHead[0]![1]).toMatchObject({
      "content-type": "text/html; charset=utf-8",
    });
    expect(calls.end).toHaveLength(1);
    expect(bodyText(calls.end[0])).toBe("<html>rendered</html>");
  });

  it("reports the render's duration in a Server-Timing header", async () => {
    const render: RenderFn = async () => ({ html: "<html>rendered</html>" });
    const { res, calls } = makeRes();

    await renderAndRespond(makeReq(), res, render, ROUTE, html);

    expect(calls.writeHead[0]![1]).toMatchObject({
      "server-timing": expect.stringMatching(/^render;dur=\d+\.\d$/),
    });
  });

  it("falls back to the unrendered pre-rendered HTML at 200 when render() throws", async () => {
    const render: RenderFn = async () => {
      throw new Error("boom");
    };
    const { res, calls } = makeRes();
    const originalError = console.error;
    console.error = () => {};

    try {
      await renderAndRespond(makeReq(), res, render, ROUTE, html);
    } finally {
      console.error = originalError;
    }

    expect(calls.writeHead[0]![0]).toBe(200);
    expect(calls.end).toHaveLength(1);
    expect(bodyText(calls.end[0])).toBe(html);
  });

  it("passes Accept-Language and mobile detection through to render()'s config", async () => {
    let receivedConfig: unknown;
    const render: RenderFn = async (opts) => {
      receivedConfig = opts.config;
      return { html: "<html></html>" };
    };
    const { res } = makeRes();

    await renderAndRespond(
      makeReq({
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
        "accept-language": "es-ES",
      }),
      res,
      render,
      ROUTE,
      html
    );

    expect(receivedConfig).toMatchObject({
      basePath: ROUTE.basePath,
      renderedAsMobile: true,
      renderedAsWebKit: true,
      acceptedLanguages: ["es-ES"],
    });
  });
});

/** A page over the gzip threshold, so a gzip-accepting request compresses it. */
const LARGE_PAGE = "<html>" + "x".repeat(4096) + "</html>";

/**
 * The ways a response can show the client already left. Node marks the
 * response itself; Bun leaves it untouched and only destroys the socket.
 */
const GONE_SIGNALS: [string, Record<string, unknown>][] = [
  ["the response is destroyed (Node)", { destroyed: true }],
  ["only the socket is destroyed (Bun)", { socket: { destroyed: true } }],
  ["the response was already ended", { writableEnded: true }],
];

/** What the render produced, and the status the request should record. */
const RENDER_RESULTS: [string, Awaited<ReturnType<RenderFn>>, number][] = [
  ["a page", "<html>rendered</html>", 200],
  ["a page large enough to gzip", LARGE_PAGE, 200],
  ["a not-found page", { html: "<html>not found</html>", notFound: true }, 404],
  ["a redirect", { redirectTo: "/en/AAB/john/3", redirectStatus: 302 }, 302],
  ["a redirect with the default status", { redirectTo: "/en/AAB/john/3" }, 301],
];

describe("renderAndRespond when the client left during the render", () => {
  const html = "<html>pre-rendered</html>";

  describe.each(GONE_SIGNALS)("when %s", (_signal, gone) => {
    it.each(RENDER_RESULTS)(
      "writes nothing for %s and records its status",
      async (_kind, result, status) => {
        const { res, calls } = makeRes();
        const render: RenderFn = async () => {
          Object.assign(res, gone);
          return result;
        };

        await renderAndRespond(
          makeReq({ "accept-encoding": "gzip" }),
          res,
          render,
          ROUTE,
          html
        );

        expect(calls.writeHead).toEqual([]);
        expect(calls.end).toEqual([]);
        expect(calls.destroy).toEqual([]);
        expect(res.statusCode).toBe(status);
      }
    );
  });

  it("sends no fallback page when the render also failed, but still logs the failure", async () => {
    const { res, calls } = makeRes();
    const render: RenderFn = async () => {
      Object.assign(res, { socket: { destroyed: true } });
      throw new Error("boom");
    };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await renderAndRespond(makeReq(), res, render, ROUTE, html);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(String(errorSpy.mock.calls[0]![0])).toContain(
        "SSR render() failed"
      );
    } finally {
      errorSpy.mockRestore();
    }

    expect(calls.writeHead).toEqual([]);
    expect(calls.end).toEqual([]);
    expect(res.statusCode).toBe(200);
  });

  it("never starts a second response once one is under way, and keeps its status", async () => {
    const { res, calls } = makeRes();
    // A caller's error fallback reaching a response that already started.
    Object.assign(res, { headersSent: true, statusCode: 500 });

    await renderAndRespond(
      makeReq(),
      res,
      async () => ({ html: "<html>not found</html>", notFound: true }),
      ROUTE,
      html
    );

    expect(calls.writeHead).toEqual([]);
    expect(calls.end).toEqual([]);
    expect(res.statusCode).toBe(500);
  });

  it("still answers a client that is connected but whose socket is unset", async () => {
    const { res, calls } = makeRes();
    Object.assign(res, { socket: null });

    await renderAndRespond(
      makeReq(),
      res,
      async () => "<html>rendered</html>",
      ROUTE,
      html
    );

    expect(calls.writeHead[0]![0]).toBe(200);
    expect(bodyText(calls.end[0])).toBe("<html>rendered</html>");
  });
});

describe("renderAndRespond's gzip stream", () => {
  const html = "<html>pre-rendered</html>";

  function streamError(message: string, code?: string): Error {
    return Object.assign(new Error(message), code ? { code } : {});
  }

  async function sendLargePage(res: ServerResponse) {
    await renderAndRespond(
      makeReq({ "accept-encoding": "gzip" }),
      res,
      async () => LARGE_PAGE,
      ROUTE,
      html
    );
  }

  it.each([
    ["the connection was already closed", "ERR_STREAM_UNABLE_TO_PIPE"],
    ["the connection closed mid-stream", "ERR_STREAM_PREMATURE_CLOSE"],
  ])(
    "closes the response without logging when piping fails because %s",
    async (_why, code) => {
      const { res, calls } = makeRes();
      const err = streamError("client went away", code);
      pipelineThrows.error = err;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        await sendLargePage(res);
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }

      expect(calls.writeHead[0]![1]).toMatchObject({
        "content-encoding": "gzip",
      });
      expect(calls.destroy).toEqual([err]);
      // Destroyed, not ended: ending would send an empty gzip body.
      expect(calls.end).toEqual([]);
    }
  );

  it("closes the response and logs any other failure, since it is a real fault", async () => {
    const { res, calls } = makeRes();
    const err = streamError("zlib exploded");
    pipelineThrows.error = err;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await sendLargePage(res);
      expect(errorSpy).toHaveBeenCalledWith("gzip HTML response failed:", err);
    } finally {
      errorSpy.mockRestore();
    }

    expect(calls.destroy).toEqual([err]);
  });

  it("does not compress a page under the threshold, even when gzip is accepted", async () => {
    const { res, calls } = makeRes();

    await renderAndRespond(
      makeReq({ "accept-encoding": "gzip" }),
      res,
      async () => "<html>small</html>",
      ROUTE,
      html
    );

    expect(calls.writeHead[0]![1]).not.toHaveProperty("content-encoding");
    expect(bodyText(calls.end[0])).toBe("<html>small</html>");
  });

  it("does not compress a large page for a client that doesn't accept gzip", async () => {
    const { res, calls } = makeRes();

    await renderAndRespond(makeReq(), res, async () => LARGE_PAGE, ROUTE, html);

    expect(calls.writeHead[0]![1]).not.toHaveProperty("content-encoding");
    expect(bodyText(calls.end[0])).toBe(LARGE_PAGE);
  });
});

describe("responseFinished", () => {
  function makeExchange() {
    const socket = new EventEmitter();
    const req = new EventEmitter();
    const res = Object.assign(new EventEmitter(), { socket });
    return {
      socket,
      req: req as unknown as IncomingMessage,
      res: res as unknown as ServerResponse,
    };
  }

  it("leaves no listeners on a kept-alive socket after each response", async () => {
    const { socket, req, res } = makeExchange();
    for (let i = 0; i < 20; i++) {
      const finished = responseFinished(req, res);
      (res as unknown as EventEmitter).emit("finish");
      await finished;
    }

    expect(socket.listenerCount("close")).toBe(0);
    expect((req as unknown as EventEmitter).listenerCount("aborted")).toBe(0);
    expect((res as unknown as EventEmitter).listenerCount("close")).toBe(0);
  });

  it.each<[string, { res?: Record<string, unknown>; socketDestroyed?: true }]>([
    ["the response already finished", { res: { writableFinished: true } }],
    ["the response was already destroyed", { res: { destroyed: true } }],
    ["only the socket was destroyed (Bun)", { socketDestroyed: true }],
  ])(
    "settles at once, adding no listeners, when %s",
    async (_state, { res: resState, socketDestroyed }) => {
      const { socket, req, res } = makeExchange();
      Object.assign(res, resState);
      if (socketDestroyed) Object.assign(socket, { destroyed: true });

      await expect(responseFinished(req, res)).resolves.toBeUndefined();
      expect(socket.listenerCount("close")).toBe(0);
      expect((res as unknown as EventEmitter).listenerCount("finish")).toBe(0);
    }
  );

  it("settles when the request aborts, which is all Bun reports when a client leaves", async () => {
    const { req, res } = makeExchange();
    const finished = responseFinished(req, res);
    (req as unknown as EventEmitter).emit("aborted");

    await expect(finished).resolves.toBeUndefined();
    expect((res as unknown as EventEmitter).listenerCount("close")).toBe(0);
  });

  it("settles when the socket closes without the response finishing", async () => {
    const { socket, req, res } = makeExchange();
    const finished = responseFinished(req, res);
    socket.emit("close");

    await expect(finished).resolves.toBeUndefined();
    expect((res as unknown as EventEmitter).listenerCount("finish")).toBe(0);
  });
});
