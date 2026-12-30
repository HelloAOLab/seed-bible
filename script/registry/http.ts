// Loopback adapter for the same Web handler used by the MCP worker.
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { registryService } from "../../workers/seed-bible-mcp/registry/service";

export function serveRegistry(...args: Parameters<typeof registryService>) {
  const service = registryService(...args);
  return async (req: IncomingMessage, res: ServerResponse, path: string) => {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(key, value);
    }
    const init: RequestInit & { duplex: "half" } = {
      method: req.method,
      headers,
      duplex: "half",
    };
    if (req.method === "POST")
      init.body = Readable.toWeb(req) as ReadableStream<Uint8Array>;
    const response = await service.handle(new Request(args[0] + path, init));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  };
}
