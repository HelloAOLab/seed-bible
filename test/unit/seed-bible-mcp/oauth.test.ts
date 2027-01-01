import { createHash } from "node:crypto";
import {
  handleRequest,
  type HandlerOptions,
} from "../../../workers/seed-bible-mcp/src/handler";
import { isAllowedRedirectUri } from "../../../workers/seed-bible-mcp/src/oauth";
import { seal } from "../../../workers/seed-bible-mcp/src/sealed";
import { FakeRecordsServer } from "./harness";

const ORIGIN = "https://mcp.test";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(43) + "verifier-for-tests";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

let records: FakeRecordsServer;
let options: HandlerOptions;

beforeEach(() => {
  records = new FakeRecordsServer();
  options = {
    authSecret: "test secret",
    recordsEndpoint: records.endpoint,
    fetch: records.fetch,
  };
});

function call(path: string, init?: RequestInit) {
  return handleRequest(new Request(`${ORIGIN}${path}`, init), options);
}

function form(fields: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  };
}

/** The value of a hidden input on a page. */
function hidden(html: string, name: string): string {
  const match = html.match(new RegExp(`name="${name}" value="([^"]*)"`));
  if (!match) throw new Error(`No ${name} field on the page:\n${html}`);
  return match[1]!;
}

async function registerClient(redirectUris = [REDIRECT]) {
  const res = await call("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Claude",
      redirect_uris: redirectUris,
    }),
  });
  expect(res.status).toBe(201);
  return (await res.json()).client_id as string;
}

function authorizeUrl(clientId: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "xyz",
    scope: "brandings",
    ...extra,
  });
  return `/oauth/authorize?${params}`;
}

/** Signs in through the pages and returns the authorization code. */
async function signIn(clientId: string, email = "pastor@example.org") {
  const start = await call(authorizeUrl(clientId));
  expect(start.status).toBe(200);
  const startHtml = await start.text();
  expect(startHtml).toContain("Claude");
  expect(startHtml).toContain("claude.ai");

  const sent = await call(
    "/oauth/authorize",
    form({
      step: "email",
      request: hidden(startHtml, "request"),
      email,
      action: "continue",
    })
  );
  const sentHtml = await sent.text();
  expect(sent.status).toBe(200);
  expect(sentHtml).toContain(email);

  const done = await call(
    "/oauth/authorize",
    form({
      step: "code",
      login: hidden(sentHtml, "login"),
      request: hidden(sentHtml, "request"),
      code: "123 456",
      action: "continue",
    })
  );
  expect(done.status).toBe(302);
  const location = new URL(done.headers.get("Location")!);
  expect(location.origin + location.pathname).toBe(REDIRECT);
  expect(location.searchParams.get("state")).toBe("xyz");
  return location.searchParams.get("code")!;
}

async function exchange(fields: Record<string, string>) {
  const res = await call("/oauth/token", form(fields));
  return { status: res.status, body: await res.json() };
}

/** The instructions an MCP endpoint gives a client that connects to it. */
async function instructions(path: string, accessToken?: string) {
  const res = await call(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json()).result.instructions as string;
}

async function toolNames(accessToken: string): Promise<string[]> {
  const res = await call("/account/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json()).result.tools.map((t: { name: string }) => t.name);
}

describe("OAuth sign-in", () => {
  it("advertises the account endpoint and its authorization server", async () => {
    const resource = await (
      await call("/.well-known/oauth-protected-resource/account/mcp")
    ).json();
    expect(resource).toMatchObject({
      resource: `${ORIGIN}/account/mcp`,
      authorization_servers: [ORIGIN],
    });
    const server = await (
      await call("/.well-known/oauth-authorization-server")
    ).json();
    expect(server).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      code_challenge_methods_supported: ["S256"],
    });
  });

  it("gives out https addresses behind a tunnel that passes on http", async () => {
    const ask = async (path: string, init: RequestInit = {}) =>
      handleRequest(
        new Request(`http://tunnel.test${path}`, {
          ...init,
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-Proto": "https",
          },
        }),
        options
      );

    const server = await (
      await ask("/.well-known/oauth-authorization-server")
    ).json();
    expect(server).toMatchObject({
      issuer: "https://tunnel.test",
      registration_endpoint: "https://tunnel.test/oauth/register",
    });
    const refused = await ask("/account/mcp", { method: "POST", body: "{}" });
    expect(refused.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="https://tunnel.test/'
    );
    const registered = await ask("/oauth/register", {
      method: "POST",
      body: JSON.stringify({ redirect_uris: [REDIRECT] }),
    });
    expect(registered.status).toBe(201);
  });

  it("asks MCP clients to sign in at the account endpoint", async () => {
    const res = await call("/account/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain(
      `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/account/mcp"`
    );
    // The public endpoint still needs no sign-in.
    const health = await call("/health");
    expect(await health.json()).toMatchObject({
      accountMcpEndpoint: "/account/mcp",
    });
  });

  it("signs in with an emailed code and issues working tokens", async () => {
    const clientId = await registerClient();
    const code = await signIn(clientId);

    const { status, body } = await exchange({
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    // The Seed Bible session key never reaches the client in the clear.
    const sessionKey = [...records.sessions.keys()][0]!;
    expect(JSON.stringify(body)).not.toContain(sessionKey);

    expect(await toolNames(body.access_token)).toEqual(
      expect.arrayContaining([
        "fetchVerse",
        "listCustomBrandings",
        "updateCustomBrandingTheme",
        "listContent",
        "publishContent",
      ])
    );

    const refreshed = await exchange({
      grant_type: "refresh_token",
      refresh_token: body.refresh_token,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).toEqual(expect.any(String));
  });

  it("shares images with an app once the person has been asked", async () => {
    const clientId = await registerClient();
    const page = await (await call(authorizeUrl(clientId))).text();
    expect(page).toContain("images saved in your account, private ones too");

    const { body } = await exchange({
      grant_type: "authorization_code",
      code: await signIn(clientId),
      code_verifier: VERIFIER,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    expect(body.scope).toBe("brandings images");
    expect(await toolNames(body.access_token)).toContain("viewMyImage");

    const refreshed = await exchange({
      grant_type: "refresh_token",
      refresh_token: body.refresh_token,
      client_id: clientId,
    });
    expect(await toolNames(refreshed.body.access_token)).toContain(
      "viewMyImage"
    );
  });

  it("doesn't share images with an app that connected before that", async () => {
    const clientId = await registerClient();
    const userId = "user_me";
    const sessionKey = records.createSession(userId);
    // Tokens as they were when the sign-in page didn't mention images.
    const access = await seal(
      "test secret",
      "access",
      { u: userId, k: sessionKey },
      60_000
    );
    const refresh = await seal(
      "test secret",
      "refresh",
      { c: clientId, u: userId, k: sessionKey, x: null, s: "brandings" },
      60_000
    );
    const refreshed = await exchange({
      grant_type: "refresh_token",
      refresh_token: refresh,
      client_id: clientId,
    });

    for (const token of [access, refreshed.body.access_token]) {
      const names = await toolNames(token);
      expect(names).toContain("listCustomBrandings");
      expect(names).not.toContain("listMyImages");
      expect(names).not.toContain("viewMyImage");
    }
  });

  it("refuses a code without the right PKCE verifier", async () => {
    const clientId = await registerClient();
    const code = await signIn(clientId);
    const { status, body } = await exchange({
      grant_type: "authorization_code",
      code,
      code_verifier: "b".repeat(43),
    });
    expect(status).toBe(400);
    expect(body.error).toBe("invalid_grant");
  });

  it("refuses a code issued to another client", async () => {
    const clientId = await registerClient();
    const otherClientId = await registerClient();
    const code = await signIn(clientId);
    const { body } = await exchange({
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      client_id: otherClientId,
    });
    expect(body.error).toBe("invalid_grant");
  });

  it("shows the code page again when the code is wrong", async () => {
    const clientId = await registerClient();
    const start = await (await call(authorizeUrl(clientId))).text();
    const sent = await (
      await call(
        "/oauth/authorize",
        form({
          step: "email",
          request: hidden(start, "request"),
          email: "a@example.org",
        })
      )
    ).text();
    const wrong = await call(
      "/oauth/authorize",
      form({
        step: "code",
        login: hidden(sent, "login"),
        request: hidden(sent, "request"),
        code: "000000",
      })
    );
    expect(wrong.status).toBe(400);
    expect(await wrong.text()).toContain("That code isn’t right");
  });

  it("sends the person back when they cancel", async () => {
    const clientId = await registerClient();
    const start = await (await call(authorizeUrl(clientId))).text();
    const res = await call(
      "/oauth/authorize",
      form({
        step: "email",
        request: hidden(start, "request"),
        action: "cancel",
      })
    );
    const location = new URL(res.headers.get("Location")!);
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(location.searchParams.get("state")).toBe("xyz");
  });

  it("never redirects to an address the client did not register", async () => {
    const clientId = await registerClient();
    const res = await call(
      authorizeUrl(clientId, { redirect_uri: "https://evil.example/cb" })
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("Location")).toBeNull();
  });

  it("requires PKCE", async () => {
    const clientId = await registerClient();
    const res = await call(
      authorizeUrl(clientId, { code_challenge_method: "plain" })
    );
    expect(res.status).toBe(302);
    expect(
      new URL(res.headers.get("Location")!).searchParams.get("error")
    ).toBe("invalid_request");
  });

  it("turns the account endpoint off without a secret", async () => {
    options = {};
    const res = await call("/account/mcp", { method: "POST", body: "{}" });
    expect(res.status).toBe(503);
    expect((await call("/oauth/register", { method: "POST" })).status).toBe(
      404
    );
  });
});

describe("the unsigned-in endpoint's instructions", () => {
  it("point to the account endpoint for the branding and content tools", async () => {
    const text = await instructions("/mcp");
    expect(text).toContain(`${ORIGIN}/account/mcp`);
    expect(text).toContain("Custom Brandings");
    expect(text).toContain("content libraries");
  });

  it("don't mention signing in when the account endpoint is off", async () => {
    options = {};
    const text = await instructions("/mcp");
    expect(text).toContain("fetchVerse()");
    expect(text).not.toContain("/account/mcp");
  });

  it("aren't given to a signed-in connection, which has the tools already", async () => {
    const clientId = await registerClient();
    const code = await signIn(clientId);
    const { body } = await exchange({
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    const text = await instructions("/account/mcp", body.access_token);
    expect(text).toContain("signed in to the user’s Seed Bible account");
    expect(text).not.toContain("isn’t signed in");
  });
});

describe("isAllowedRedirectUri()", () => {
  it("allows https, loopback http and app schemes", () => {
    expect(isAllowedRedirectUri("https://claude.ai/cb")).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1:3334/cb")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost/cb")).toBe(true);
    expect(isAllowedRedirectUri("cursor://anysphere.cursor/cb")).toBe(true);
  });

  it("refuses everything else", () => {
    expect(isAllowedRedirectUri("http://example.com/cb")).toBe(false);
    expect(isAllowedRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isAllowedRedirectUri("data:text/html,x")).toBe(false);
    expect(isAllowedRedirectUri("https://a.example/cb#frag")).toBe(false);
    expect(isAllowedRedirectUri("not a url")).toBe(false);
  });
});
