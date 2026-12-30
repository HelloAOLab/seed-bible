// @vitest-environment node
import { handleRequest } from "../../../workers/content-import/src/api";
import { CUSTOMIZATION_MARKER } from "@packages/seed-bible/seed-bible/managers/customizationModel";
import {
  APP_ORIGIN,
  createFakeCasualOS,
  createServiceKey,
  createTestWorker,
  type FakeCasualOS,
  type TestWorker,
} from "./harness";

const CRAIG = "craig";
const STUDIO = "studio-grace";
const BRANDING = "customization_grace";

function brandingRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: BRANDING,
    name: "Grace Fellowship",
    studioId: STUDIO,
    variants: [],
    futureField: "kept",
    sample: {
      preparedFor: "Grace Fellowship",
      domain: "gracefellowship.org",
      createdBy: CRAIG,
      createdAt: 1,
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function saveBranding(
  casualos: FakeCasualOS,
  studioId: string,
  id: string,
  data: unknown
) {
  if (!casualos.records.has(studioId)) {
    casualos.createRecord(studioId, studioId);
  }
  casualos.records
    .get(studioId)!
    .set(id, { data, markers: [CUSTOMIZATION_MARKER] });
}

function setup(options: { workerKey?: boolean } = {}) {
  const key = createServiceKey();
  const casualos = createFakeCasualOS({ serviceKey: key.config });
  casualos.createStudio(STUDIO, { [CRAIG]: "admin" });
  saveBranding(casualos, STUDIO, BRANDING, brandingRecord());
  const worker = createTestWorker(casualos);
  if (options.workerKey !== false) {
    worker.env.SERVICE_KEY_ID = key.keyId;
    worker.env.SERVICE_PRIVATE_KEY = key.privateKey;
  }
  return { casualos, worker, craigKey: casualos.signIn(CRAIG) };
}

async function call(
  worker: TestWorker,
  method: "POST" | "DELETE",
  path: string,
  options: { key?: string; body?: unknown } = {}
) {
  const headers = new Headers({ Origin: APP_ORIGIN });
  if (options.key) {
    headers.set("Authorization", `Bearer ${options.key}`);
  }
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const response = await handleRequest(
    new Request(`https://import.test${path}`, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    worker.env,
    worker.deps
  );
  return { status: response.status, body: (await response.json()) as any };
}

function register(
  worker: TestWorker,
  key: string,
  body: Record<string, unknown> = {}
) {
  return call(worker, "POST", "/samples", {
    key,
    body: {
      studioId: STUDIO,
      brandingId: BRANDING,
      domain: "gracefellowship.org",
      ...body,
    },
  });
}

function startClaim(worker: TestWorker, email: string) {
  return call(worker, "POST", "/samples/claims", {
    body: { studioId: STUDIO, brandingId: BRANDING, email },
  });
}

function completeClaim(worker: TestWorker, claimId: string, code: string) {
  return call(worker, "POST", `/samples/claims/${claimId}/complete`, {
    body: { code },
  });
}

describe("sample brandings", () => {
  it("makes the studio's service account an admin when a sample is registered", async () => {
    const { casualos, worker, craigKey } = setup();

    const result = await register(worker, craigKey);

    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      studioId: STUDIO,
      brandingId: BRANDING,
      domain: "gracefellowship.org",
    });
    const serviceUser = result.body.serviceAccountUserId;
    expect(casualos.studios.get(STUDIO)!.get(serviceUser)).toBe("admin");
  });

  it("refuses to register a branding that isn't saved as a sample for that domain", async () => {
    const { worker, craigKey } = setup();

    expect(
      (await register(worker, craigKey, { domain: "other.org" })).body.error
    ).toBe("sample_not_found");
    expect(
      (await register(worker, craigKey, { domain: "not a domain" })).body.error
    ).toBe("invalid_domain");
  });

  it("refuses someone who isn't a Manager of the team, and a worker without a service key", async () => {
    const { casualos, worker } = setup();
    casualos.studios.get(STUDIO)!.set("helper", "member");

    expect((await register(worker, casualos.signIn("helper"))).body.error).toBe(
      "not_authorized"
    );

    const unconfigured = setup({ workerKey: false });
    const result = await register(unconfigured.worker, unconfigured.craigKey);
    expect(result.status).toBe(409);
    expect(result.body.error).toBe("importer_not_configured");
  });

  it("lets one person make as many samples as they like", async () => {
    const { casualos, worker, craigKey } = setup();
    for (let i = 0; i < 30; i++) {
      const studio = `studio-${i}`;
      casualos.createStudio(studio, { [CRAIG]: "admin" });
      saveBranding(casualos, studio, "b", brandingRecord({ id: "b" }));
      const result = await register(worker, craigKey, {
        studioId: studio,
        brandingId: "b",
      });
      expect(result.status).toBe(201);
    }
  });

  it("hands the sample to someone who signs in at its domain, and takes its maker off", async () => {
    const { casualos, worker, craigKey } = setup();
    const { serviceAccountUserId } = (await register(worker, craigKey)).body;

    const started = await startClaim(worker, " Pastor@GraceFellowship.org ");
    expect(started.status).toBe(201);
    expect(started.body.email).toBe("pastor@gracefellowship.org");
    const claimer = casualos.users.get("pastor@gracefellowship.org")!;

    const claimed = await completeClaim(
      worker,
      started.body.claimId,
      casualos.LOGIN_CODE
    );

    expect(claimed.status).toBe(200);
    expect(claimed.body).toMatchObject({
      userId: claimer,
      studioId: STUDIO,
      brandingId: BRANDING,
    });
    expect([...casualos.studios.get(STUDIO)!]).toEqual([
      [serviceAccountUserId, "admin"],
      [claimer, "admin"],
    ]);
    const saved = casualos.records.get(STUDIO)!.get(BRANDING)!;
    expect(saved.data).not.toHaveProperty("sample");
    expect(saved.data).toMatchObject({
      futureField: "kept",
      name: "Grace Fellowship",
    });
    expect(saved.markers).toEqual([CUSTOMIZATION_MARKER]);
    // The session handed back is the claimer's own, and works.
    expect(casualos.sessions.get(claimed.body.sessionKey)).toMatchObject({
      userId: claimer,
      live: true,
    });

    const again = await startClaim(worker, "comms@gracefellowship.org");
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("sample_claimed");
  });

  it("only sends a code to an address at exactly the sample's domain", async () => {
    const { casualos, worker, craigKey } = setup();
    await register(worker, craigKey);

    for (const email of [
      "pastor@evilgracefellowship.org",
      "pastor@gracefellowship.org.evil.example",
      "pastor@mail.gracefellowship.org",
      "gracefellowship.org",
    ]) {
      const result = await startClaim(worker, email);
      expect(result.status).toBe(403);
      expect(result.body).toMatchObject({
        error: "wrong_domain",
        domain: "gracefellowship.org",
      });
    }
    expect(casualos.loginRequests.size).toBe(0);
  });

  it("ends a claim after too many wrong codes, even if the right one comes next", async () => {
    const { casualos, worker, craigKey } = setup();
    await register(worker, craigKey);
    const { claimId } = (await startClaim(worker, "pastor@gracefellowship.org"))
      .body;

    for (let i = 0; i < 5; i++) {
      const wrong = await completeClaim(worker, claimId, "000000");
      expect(wrong.body.error).toBe("invalid_code");
    }
    const blocked = await completeClaim(worker, claimId, casualos.LOGIN_CODE);

    expect(blocked.status).toBe(429);
    expect(casualos.studios.get(STUDIO)!.get(CRAIG)).toBe("admin");
  });

  it("ends a claim 5 minutes after it starts", async () => {
    const { casualos, worker, craigKey } = setup();
    await register(worker, craigKey);
    const started = (await startClaim(worker, "pastor@gracefellowship.org"))
      .body;
    expect(started.expiresAt).toBe(worker.clock.now + 5 * 60 * 1000);

    worker.clock.now += 5 * 60 * 1000 + 1;
    const result = await completeClaim(
      worker,
      started.claimId,
      casualos.LOGIN_CODE
    );

    expect(result.status).toBe(410);
    expect(result.body.error).toBe("claim_expired");
    expect(casualos.studios.get(STUDIO)!.get(CRAIG)).toBe("admin");
  });

  it("accepts the code up to the end of those 5 minutes", async () => {
    const { casualos, worker, craigKey } = setup();
    await register(worker, craigKey);
    const { claimId } = (await startClaim(worker, "pastor@gracefellowship.org"))
      .body;

    worker.clock.now += 5 * 60 * 1000 - 1;
    const result = await completeClaim(worker, claimId, casualos.LOGIN_CODE);

    expect(result.status).toBe(200);
  });

  it("leaves the sample unclaimed when the hand-over fails, so it can be claimed again", async () => {
    const { casualos, worker, craigKey } = setup();
    const { serviceAccountUserId } = (await register(worker, craigKey)).body;
    // Someone took the service account off the team.
    casualos.studios.get(STUDIO)!.delete(serviceAccountUserId);
    const first = (await startClaim(worker, "pastor@gracefellowship.org")).body;

    const failed = await completeClaim(
      worker,
      first.claimId,
      casualos.LOGIN_CODE
    );

    expect(failed.status).toBe(502);
    expect(failed.body.error).toBe("claim_failed");
    expect(casualos.records.get(STUDIO)!.get(BRANDING)!.data).toHaveProperty(
      "sample"
    );

    casualos.studios.get(STUDIO)!.set(serviceAccountUserId, "admin");
    const second = (await startClaim(worker, "pastor@gracefellowship.org"))
      .body;
    const claimed = await completeClaim(
      worker,
      second.claimId,
      casualos.LOGIN_CODE
    );
    expect(claimed.status).toBe(200);
  });

  it("makes a claimer who was already a member a Manager", async () => {
    const { casualos, worker, craigKey } = setup();
    await register(worker, craigKey);
    casualos.users.set("comms@gracefellowship.org", "comms");
    casualos.studios.get(STUDIO)!.set("comms", "member");
    const { claimId } = (await startClaim(worker, "comms@gracefellowship.org"))
      .body;

    await completeClaim(worker, claimId, casualos.LOGIN_CODE);

    expect(casualos.studios.get(STUDIO)!.get("comms")).toBe("admin");
    expect(casualos.studios.get(STUDIO)!.has(CRAIG)).toBe(false);
  });

  it("can't be claimed once its maker deletes it", async () => {
    const { worker, craigKey } = setup();
    await register(worker, craigKey);

    const deleted = await call(worker, "DELETE", `/samples/${STUDIO}`, {
      key: craigKey,
    });
    expect(deleted.body).toEqual({ deleted: true });

    const result = await startClaim(worker, "pastor@gracefellowship.org");
    expect(result.status).toBe(404);
  });

  describe("Discord notice", () => {
    const WEBHOOK = "https://discord.web.test/api/webhooks/1/token";

    function listen(worker: TestWorker, status = 204) {
      const posts: any[] = [];
      worker.env.SAMPLE_CLAIMED_WEBHOOK_URL = WEBHOOK;
      worker.web.set(WEBHOOK, (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(null, { status });
      });
      return posts;
    }

    async function claim(casualos: FakeCasualOS, worker: TestWorker) {
      const { claimId } = (
        await startClaim(worker, "pastor@gracefellowship.org")
      ).body;
      return completeClaim(worker, claimId, casualos.LOGIN_CODE);
    }

    it("tells Discord who claimed which sample, with a link to it", async () => {
      const { casualos, worker, craigKey } = setup();
      saveBranding(
        casualos,
        STUDIO,
        BRANDING,
        brandingRecord({ name: "Grace_Fellowship *Bible* @everyone" })
      );
      await register(worker, craigKey);
      const posts = listen(worker);

      const claimed = await claim(casualos, worker);

      expect(claimed.status).toBe(200);
      expect(posts).toEqual([
        {
          content: [
            "**Grace\\_Fellowship \\*Bible\\* \\@everyone** was claimed by pastor\\@gracefellowship.org.",
            "Prepared for Grace Fellowship.",
            `<${APP_ORIGIN}/?customization=${STUDIO}.${BRANDING}>`,
          ].join("\n"),
          allowed_mentions: { parse: [] },
        },
      ]);
    });

    it("says nothing when a claim fails", async () => {
      const { casualos, worker, craigKey } = setup();
      const { serviceAccountUserId } = (await register(worker, craigKey)).body;
      casualos.studios.get(STUDIO)!.delete(serviceAccountUserId);
      const posts = listen(worker);

      const { claimId } = (
        await startClaim(worker, "pastor@gracefellowship.org")
      ).body;
      const wrong = await completeClaim(worker, claimId, "000000");
      const failed = await completeClaim(worker, claimId, casualos.LOGIN_CODE);

      expect(wrong.status).toBe(400);
      expect(failed.status).toBe(502);
      expect(posts).toEqual([]);
    });

    it("still hands the sample over when Discord can't be reached or refuses", async () => {
      const unreachable = setup();
      await register(unreachable.worker, unreachable.craigKey);
      unreachable.worker.env.SAMPLE_CLAIMED_WEBHOOK_URL = WEBHOOK;
      const refused = setup();
      await register(refused.worker, refused.craigKey);
      const posts = listen(refused.worker, 500);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        expect(
          (await claim(unreachable.casualos, unreachable.worker)).status
        ).toBe(200);
        expect((await claim(refused.casualos, refused.worker)).status).toBe(
          200
        );
      } finally {
        errors.mockRestore();
      }
      expect(posts).toHaveLength(1);
      expect(
        refused.casualos.records.get(STUDIO)!.get(BRANDING)!.data
      ).not.toHaveProperty("sample");
    });

    it("only posts to an https address", async () => {
      const { casualos, worker, craigKey } = setup();
      await register(worker, craigKey);
      worker.env.SAMPLE_CLAIMED_WEBHOOK_URL =
        "http://discord.web.test/api/webhooks/1/token";
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        expect((await claim(casualos, worker)).status).toBe(200);
      } finally {
        errors.mockRestore();
      }
      expect(worker.requests.some((r) => r.host === "discord.web.test")).toBe(
        false
      );
    });
  });
});
