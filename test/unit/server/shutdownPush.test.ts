import { randomBytes } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { formatV1SessionKey } from "@casual-simulation/aux-common/records/AuthUtils";

const key = (userId: string) =>
  formatV1SessionKey(userId, "session", "secret", Date.now() + 60 * 60 * 1000);

/**
 * The real production host with its push relay on. CasualOS is a stand-in
 * HTTP server that holds the push until the test lets it go.
 */
describe("production host: shutting down with a push on its way", () => {
  const savedEnv = { ...process.env };
  let casualos: Server;
  let heldPush: ServerResponse | null = null;

  const answer = (res: ServerResponse, body: unknown) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const listen = (server: Server) =>
    new Promise<string>((resolve) => {
      server.listen(0, "127.0.0.1", () =>
        resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
      );
    });

  beforeEach(async () => {
    casualos = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const { procedure } = JSON.parse(raw) as { procedure: string };
        if (procedure === "sendNotification") {
          heldPush = res;
        } else if (procedure === "issueServiceAccountSession") {
          answer(res, {
            success: true,
            userId: "notifier",
            sessionKey: key("notifier"),
            expireTimeMs: Date.now() + 60 * 60 * 1000,
          });
        } else if (procedure === "listSentSharedPermissions") {
          answer(res, {
            success: true,
            totalCount: 1,
            sharedPermissions: [
              {
                id: "sp-1",
                requestingUserId: "ada",
                targetUserId: "ben",
                permissions: [
                  { marker: "friends", resourceKind: "data", action: "read" },
                ],
                status: "requested",
                createdAtMs: Date.now() - 1000,
                expireTimeMs: Date.now() + 60 * 60 * 1000,
              },
            ],
          });
        } else {
          answer(res, { success: false, errorCode: "data_not_found" });
        }
      });
    });
    Object.assign(process.env, {
      CASUALOS_AUTH_ENDPOINT: await listen(casualos),
      NOTIFIER_USER_ID: "notifier",
      NOTIFIER_SERVICE_KEY_ID: "push-test",
      NOTIFIER_SERVICE_PRIVATE_KEY: randomBytes(32).toString("base64"),
    });
  });

  afterEach(async () => {
    process.env = savedEnv;
    vi.restoreAllMocks();
    casualos.closeAllConnections();
    await new Promise((resolve) => casualos.close(resolve));
  });

  it("sends it before exiting", async () => {
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never);
    const others = new Set(process.listeners("SIGTERM"));
    const { startProdServer } = await import("../../../server/index");
    const server = startProdServer(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;

    const response = await fetch(
      `http://127.0.0.1:${port}/api/notifications/friend-request`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key("ada")}`,
          "Content-Type": "application/json",
          Connection: "close",
        },
        body: JSON.stringify({ requestId: "sp-1" }),
      }
    );
    expect(await response.json()).toEqual({ accepted: true });
    await vi.waitFor(() => expect(heldPush).not.toBeNull());

    const closed = new Promise((resolve) => server.once("close", resolve));
    // Only the host's own handler: the test runner has some too.
    const stop = process.listeners("SIGTERM").find((l) => !others.has(l))!;
    stop("SIGTERM");
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(exit).not.toHaveBeenCalled();

    answer(heldPush!, { success: true });

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });
});
