// @vitest-environment jsdom
import { createGettingStartedManager } from "@packages/seed-bible/seed-bible/managers/GettingStartedManager";
import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";

const STUDIO = "studio-grace";

function showcase(contact: unknown) {
  return {
    token: "t",
    studioId: STUDIO,
    brandingId: "customization_grace",
    preparedFor: "Grace Fellowship",
    note: null,
    contact,
    passage: null,
    playlist: null,
    claimed: true,
    createdAt: 1,
    updatedAt: 1,
  };
}

function importService(respond: () => Response | Promise<Response>) {
  const requests: Request[] = [];
  const service = createContentImportClient(
    "https://import.test",
    async (input, init) => {
      requests.push(new Request(input, init));
      return respond();
    }
  );
  return { service, requests };
}

describe("GettingStartedManager", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("remembers progress per branding across page loads", () => {
    const first = createGettingStartedManager(null, () => null);
    first.setAssistantConnected("a", true);
    first.setHidden("b", true);

    const reloaded = createGettingStartedManager(null, () => null);
    expect(reloaded.isAssistantConnected("a")).toBe(true);
    expect(reloaded.isHidden("a")).toBe(false);
    expect(reloaded.isHidden("b")).toBe(true);
    expect(reloaded.isAssistantConnected("b")).toBe(false);

    reloaded.setAssistantConnected("a", false);
    expect(
      createGettingStartedManager(null, () => null).isAssistantConnected("a")
    ).toBe(false);
  });

  it("treats unreadable saved progress as nothing done", () => {
    localStorage.setItem("sb-getting-started:a", "{not json");
    const manager = createGettingStartedManager(null, () => null);
    expect(manager.isHidden("a")).toBe(false);
    expect(manager.isAssistantConnected("a")).toBe(false);
  });

  it("opens and closes the welcome kit for one branding", () => {
    const manager = createGettingStartedManager(null, () => null);
    manager.openWelcomeKit("a");
    expect(manager.welcomeKitFor.value).toBe("a");
    manager.closeWelcomeKit();
    expect(manager.welcomeKitFor.value).toBeNull();
  });

  it("reads the contact from the sample's showcase, once per studio", async () => {
    const { service, requests } = importService(() =>
      Response.json(
        showcase({ name: "Sam Rivera", email: "sam@aolab.test", userId: null })
      )
    );
    const manager = createGettingStartedManager(service, () => "session");

    expect(await manager.getContact(STUDIO)).toEqual({
      name: "Sam Rivera",
      email: "sam@aolab.test",
      userId: null,
      preparedFor: "Grace Fellowship",
    });
    await manager.getContact(STUDIO);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.headers.get("Authorization")).toBe("Bearer session");
  });

  it("has no contact when the showcase names none, or there's no showcase", async () => {
    const withoutContact = createGettingStartedManager(
      importService(() => Response.json(showcase(null))).service,
      () => "session"
    );
    expect(await withoutContact.getContact(STUDIO)).toBeNull();

    const withoutShowcase = createGettingStartedManager(
      importService(() => Response.json(null)).service,
      () => "session"
    );
    expect(await withoutShowcase.getContact(STUDIO)).toBeNull();
  });

  it("has no contact when signed out, without asking the server", async () => {
    const { service, requests } = importService(() =>
      Response.json(showcase(null))
    );
    const manager = createGettingStartedManager(service, () => null);
    expect(await manager.getContact(STUDIO)).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("asks again after a failed read", async () => {
    let fail = true;
    const { service, requests } = importService(() =>
      fail
        ? Response.json({ error: "forbidden" }, { status: 403 })
        : Response.json(
            showcase({ name: "Sam Rivera", email: null, userId: null })
          )
    );
    const manager = createGettingStartedManager(service, () => "session");

    expect(await manager.getContact(STUDIO)).toBeNull();
    fail = false;
    expect((await manager.getContact(STUDIO))?.name).toBe("Sam Rivera");
    expect(requests).toHaveLength(2);
  });
});
