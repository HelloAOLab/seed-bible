// @vitest-environment node
import { handleRequest } from "../../../workers/content-import/src/api";
import { REMOVAL_HOLD_MS } from "../../../workers/content-import/src/samples";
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
const PASSAGE = {
  translation: "BSB",
  book: "JHN",
  chapter: 3,
  verses: "16-17",
  label: "John 3:16-17",
};

function setup() {
  const key = createServiceKey();
  const casualos = createFakeCasualOS({ serviceKey: key.config });
  casualos.createStudio(STUDIO, { [CRAIG]: "admin" });
  casualos.createRecord(STUDIO, STUDIO);
  casualos.records.get(STUDIO)!.set(BRANDING, {
    data: {
      id: BRANDING,
      name: "Grace Fellowship Bible",
      studioId: STUDIO,
      variants: [],
      sample: {
        preparedFor: "Grace Fellowship",
        domain: "gracefellowship.org",
        createdBy: CRAIG,
        createdAt: 1,
      },
      createdAt: 1,
      updatedAt: 1,
    },
    markers: [CUSTOMIZATION_MARKER],
  });
  const worker = createTestWorker(casualos);
  worker.env.SERVICE_KEY_ID = key.keyId;
  worker.env.SERVICE_PRIVATE_KEY = key.privateKey;
  return { casualos, worker, craigKey: casualos.signIn(CRAIG) };
}

async function call(
  worker: TestWorker,
  method: "GET" | "POST" | "PATCH" | "DELETE",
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

async function registered() {
  const ctx = setup();
  const result = await call(ctx.worker, "POST", "/samples", {
    key: ctx.craigKey,
    body: {
      studioId: STUDIO,
      brandingId: BRANDING,
      domain: "gracefellowship.org",
    },
  });
  expect(result.status).toBe(201);
  return ctx;
}

function create(
  worker: TestWorker,
  key: string,
  body: Record<string, unknown> = {}
) {
  return call(worker, "POST", `/samples/${STUDIO}/showcase`, {
    key,
    body: {
      brandingId: BRANDING,
      preparedFor: "Grace Fellowship",
      note: "Pastor Dan, we built this from your sermons.",
      contact: { name: "Craig", email: "craig@aolab.example" },
      passage: PASSAGE,
      ...body,
    },
  });
}

async function claim(casualos: FakeCasualOS, worker: TestWorker) {
  const started = await call(worker, "POST", "/samples/claims", {
    body: {
      studioId: STUDIO,
      brandingId: BRANDING,
      email: "pastor@gracefellowship.org",
    },
  });
  return call(
    worker,
    "POST",
    `/samples/claims/${started.body.claimId}/complete`,
    {
      body: { code: casualos.LOGIN_CODE },
    }
  );
}

describe("showcase pages", () => {
  it("shows a sample's showcase to anyone with its link, signed out", async () => {
    const { worker, craigKey } = await registered();

    const created = await create(worker, craigKey);
    expect(created.status).toBe(201);
    expect(created.body.token).toMatch(/^[\w-]{22}$/);

    const seen = await call(worker, "GET", `/showcases/${created.body.token}`);
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({
      studioId: STUDIO,
      brandingId: BRANDING,
      preparedFor: "Grace Fellowship",
      note: "Pastor Dan, we built this from your sermons.",
      contact: { name: "Craig", email: "craig@aolab.example" },
      passage: PASSAGE,
      claimed: false,
    });

    const wrong = await call(worker, "GET", "/showcases/not-a-real-token");
    expect(wrong.status).toBe(404);
    expect(wrong.body.error).toBe("showcase_not_found");
  });

  it("only makes showcases for a sample, one each, and only for its Managers", async () => {
    const { casualos, worker, craigKey } = await registered();
    casualos.studios.get(STUDIO)!.set("helper", "member");

    expect((await create(worker, casualos.signIn("helper"))).body.error).toBe(
      "not_authorized"
    );
    expect(
      (await create(worker, craigKey, { brandingId: "another" })).body.error
    ).toBe("sample_not_found");
    expect(
      (await create(worker, craigKey, { note: "x".repeat(601) })).status
    ).toBe(400);

    expect((await create(worker, craigKey)).status).toBe(201);
    const second = await create(worker, craigKey);
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("showcase_exists");

    casualos.createStudio("studio-plain", { [CRAIG]: "admin" });
    const plain = await call(worker, "POST", "/samples/studio-plain/showcase", {
      key: craigKey,
      body: { brandingId: "b", preparedFor: "Nobody" },
    });
    expect(plain.body.error).toBe("sample_not_found");
  });

  it("changes only the fields sent, and clears a field sent as null", async () => {
    const { worker, craigKey } = await registered();
    const { token } = (await create(worker, craigKey)).body;
    worker.clock.now += 1000;

    const updated = await call(worker, "PATCH", `/samples/${STUDIO}/showcase`, {
      key: craigKey,
      body: { note: "A new note.", passage: null },
    });

    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      token,
      note: "A new note.",
      contact: { name: "Craig", email: "craig@aolab.example" },
      passage: null,
    });
    expect(updated.body.updatedAt).toBeGreaterThan(updated.body.createdAt);
    expect(
      (
        await call(worker, "GET", `/samples/${STUDIO}/showcase`, {
          key: craigKey,
        })
      ).body.token
    ).toBe(token);
  });

  it("features a playlist on the page, until it's taken off", async () => {
    const { worker, craigKey } = await registered();
    const { token } = (
      await create(worker, craigKey, { playlist: "user.craig.series_john" })
    ).body;

    expect(
      (await call(worker, "GET", `/showcases/${token}`)).body.playlist
    ).toBe("user.craig.series_john");

    await call(worker, "PATCH", `/samples/${STUDIO}/showcase`, {
      key: craigKey,
      body: { playlist: null },
    });
    expect(
      (await call(worker, "GET", `/showcases/${token}`)).body.playlist
    ).toBeNull();

    const unnamed = await call(worker, "PATCH", `/samples/${STUDIO}/showcase`, {
      key: craigKey,
      body: { playlist: "no-address" },
    });
    expect(unnamed.status).toBe(400);
  });

  it("features a reading plan beside a playlist, each taken off on its own", async () => {
    const { worker, craigKey } = await registered();
    const { token } = (
      await create(worker, craigKey, {
        playlist: "user.craig.series_john",
        readingPlan: "user.craig.plan_john",
      })
    ).body;
    const read = async () =>
      (await call(worker, "GET", `/showcases/${token}`)).body;

    expect(await read()).toMatchObject({
      playlist: "user.craig.series_john",
      readingPlan: "user.craig.plan_john",
    });

    await call(worker, "PATCH", `/samples/${STUDIO}/showcase`, {
      key: craigKey,
      body: { playlist: null },
    });
    expect(await read()).toMatchObject({
      playlist: null,
      readingPlan: "user.craig.plan_john",
    });

    await call(worker, "PATCH", `/samples/${STUDIO}/showcase`, {
      key: craigKey,
      body: { readingPlan: null },
    });
    expect((await read()).readingPlan).toBeNull();
  });

  it("keeps the contact's account, so the page can show their picture", async () => {
    const { worker, craigKey } = await registered();
    const { token } = (
      await create(worker, craigKey, {
        contact: { name: "Craig", email: null, userId: "user_craig" },
      })
    ).body;

    expect(
      (await call(worker, "GET", `/showcases/${token}`)).body.contact
    ).toEqual({
      name: "Craig",
      email: null,
      userId: "user_craig",
      title: null,
      signatureUrl: null,
    });
  });

  it("keeps the contact's title and signature until they're cleared", async () => {
    const { worker, craigKey } = await registered();
    const contact = {
      name: "Craig Bradley",
      email: null,
      userId: null,
      title: "Executive Director at AO Lab",
      signatureUrl: "https://files.test/signature.png",
    };
    const { token } = (await create(worker, craigKey, { contact })).body;
    const seen = async () =>
      (await call(worker, "GET", `/showcases/${token}`)).body.contact;
    const change = (next: Record<string, unknown>) =>
      call(worker, "PATCH", `/samples/${STUDIO}/showcase`, {
        key: craigKey,
        body: { contact: next },
      });

    expect(await seen()).toEqual(contact);

    for (const refused of [
      { ...contact, title: "x".repeat(101) },
      { ...contact, signatureUrl: "javascript:alert(1)" },
    ]) {
      expect((await change(refused)).status).toBe(400);
    }
    expect(await seen()).toEqual(contact);

    const cleared = { ...contact, title: null, signatureUrl: null };
    expect((await change(cleared)).status).toBe(200);
    expect(await seen()).toEqual(cleared);
  });

  it("keeps the note heading its letter opens with until it's cleared", async () => {
    const { worker, craigKey } = await registered();
    const { token } = (
      await create(worker, craigKey, { noteHeading: " Dear Grace team, " })
    ).body;
    const seen = async () =>
      (await call(worker, "GET", `/showcases/${token}`)).body.noteHeading;
    const change = (body: Record<string, unknown>) =>
      call(worker, "PATCH", `/samples/${STUDIO}/showcase`, {
        key: craigKey,
        body,
      });

    expect(await seen()).toBe("Dear Grace team,");
    expect((await change({ noteHeading: "x".repeat(101) })).status).toBe(400);
    await change({ note: "A new note." });
    expect(await seen()).toBe("Dear Grace team,");

    await change({ noteHeading: null });
    expect(await seen()).toBeNull();
  });

  it("says when the sample was claimed, and then can't be changed or removed from the page", async () => {
    const { casualos, worker, craigKey } = await registered();
    const { token } = (await create(worker, craigKey)).body;

    expect((await claim(casualos, worker)).status).toBe(200);

    expect(
      (await call(worker, "GET", `/showcases/${token}`)).body.claimed
    ).toBe(true);
    const removed = await call(worker, "POST", `/showcases/${token}/remove`);
    expect(removed.status).toBe(409);
    expect(casualos.records.get(STUDIO)!.has(BRANDING)).toBe(true);
  });

  it("deletes the sample and its showcase when the ministry turns it down", async () => {
    const { casualos, worker, craigKey } = await registered();
    const { token } = (await create(worker, craigKey)).body;
    const posts: any[] = [];
    const webhook = "https://discord.web.test/api/webhooks/1/token";
    worker.env.SAMPLE_CLAIMED_WEBHOOK_URL = webhook;
    worker.web.set(webhook, (init) => {
      posts.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    });

    const removed = await call(worker, "POST", `/showcases/${token}/remove`);

    expect(removed).toEqual({ status: 200, body: { removed: true } });
    expect(casualos.records.get(STUDIO)!.has(BRANDING)).toBe(false);
    expect((await call(worker, "GET", `/showcases/${token}`)).status).toBe(404);
    const claimStart = await call(worker, "POST", "/samples/claims", {
      body: {
        studioId: STUDIO,
        brandingId: BRANDING,
        email: "pastor@gracefellowship.org",
      },
    });
    expect(claimStart.status).toBe(404);
    expect(posts.map((p) => p.content)).toEqual([
      "The sample prepared for **Grace Fellowship** was removed from its showcase page.",
    ]);
  });

  it("keeps the showcase when its branding can't be deleted, so removing can be tried again", async () => {
    const { casualos, worker, craigKey } = await registered();
    const { token } = (await create(worker, craigKey)).body;
    const serviceUser = [...casualos.studios.get(STUDIO)!.keys()].find(
      (id) => id !== CRAIG
    )!;
    casualos.studios.get(STUDIO)!.delete(serviceUser);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const failed = await call(worker, "POST", `/showcases/${token}/remove`);
      expect(failed.status).toBeGreaterThanOrEqual(500);
      // Not held by the failed removal: trying again really tries again.
      const again = await call(worker, "POST", `/showcases/${token}/remove`);
      expect(again.body.error).toBe("remove_failed");
    } finally {
      errors.mockRestore();
    }
    expect(casualos.records.get(STUDIO)!.has(BRANDING)).toBe(true);
    expect((await call(worker, "GET", `/showcases/${token}`)).status).toBe(200);
  });

  it("won't hand the sample over while its showcase is removing it", async () => {
    const { casualos, worker, craigKey } = await registered();
    const { token } = (await create(worker, craigKey)).body;
    const started = await call(worker, "POST", "/samples/claims", {
      body: {
        studioId: STUDIO,
        brandingId: BRANDING,
        email: "pastor@gracefellowship.org",
      },
    });
    // The ministry's other pastor presses Remove; it's deleting the branding
    // when the code is entered.
    await worker.env.DB.prepare(
      `UPDATE samples SET removing_at = ? WHERE studio_id = ?`
    )
      .bind(worker.clock.now, STUDIO)
      .run();

    const completed = await call(
      worker,
      "POST",
      `/samples/claims/${started.body.claimId}/complete`,
      { body: { code: casualos.LOGIN_CODE } }
    );

    expect(completed.status).toBe(404);
    expect(completed.body.message).toBe("This sample is being removed.");
    expect(casualos.studios.get(STUDIO)!.get(CRAIG)).toBe("admin");
    expect(
      (await call(worker, "GET", `/showcases/${token}`)).body.claimed
    ).toBe(false);
    expect(
      (await call(worker, "POST", `/showcases/${token}/remove`)).body.error
    ).toBe("remove_in_progress");
  });

  it("lets a sample be claimed once a removal that stopped partway has run out", async () => {
    const { casualos, worker, craigKey } = await registered();
    await create(worker, craigKey);
    await worker.env.DB.prepare(
      `UPDATE samples SET removing_at = ? WHERE studio_id = ?`
    )
      .bind(worker.clock.now, STUDIO)
      .run();
    worker.clock.now += REMOVAL_HOLD_MS;

    expect((await claim(casualos, worker)).status).toBe(200);
  });

  it("goes when its maker deletes the sample", async () => {
    const { worker, craigKey } = await registered();
    const { token } = (await create(worker, craigKey)).body;

    await call(worker, "DELETE", `/samples/${STUDIO}`, { key: craigKey });

    expect((await call(worker, "GET", `/showcases/${token}`)).status).toBe(404);
  });
});
