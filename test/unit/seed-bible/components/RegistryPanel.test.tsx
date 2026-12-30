// @vitest-environment-options {"url":"https://seedbible.org/"}
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  RegistryPanel,
  canSubmit,
} from "@packages/seed-bible/seed-bible/components/Registry/RegistryPanel";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});
const screen = document.createElement("div");
afterEach(() => {
  render(null, screen);
  vi.unstubAllGlobals();
});
function fixture() {
  const sessionKey = signal<string | null>("secret");
  const registry = {
    baseUrl: location.origin + "/extension-registry/v1/",
    refresh: vi.fn(),
  };
  const state = {
    extensions: { registry },
    login: { userId: signal("reader") },
    os: { sessionKey },
  } as unknown as SeedBibleState;
  const request = vi
    .fn()
    .mockImplementation(async () =>
      Response.json({ submissions: [], listings: [], hidden: [], revision: 1 })
    );
  vi.stubGlobal("fetch", request);
  return { state, registry, sessionKey, request };
}
it("offers management only for the same-origin registry and clears private content on sign out", async () => {
  const { state, registry, sessionKey, request } = fixture();
  expect(canSubmit(state)).toBe(true);
  registry.baseUrl = "https://other.example.org/";
  expect(canSubmit(state)).toBe(false);
  await act(async () => render(<RegistryPanel state={state} />, screen));
  expect(request).not.toHaveBeenCalled();
  await act(async () => render(null, screen));
  registry.baseUrl = location.origin + "/extension-registry/v1/";
  await act(async () => render(<RegistryPanel state={state} />, screen));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(request.mock.calls[0]![1]).toMatchObject({
    redirect: "error",
    headers: { Authorization: "Bearer secret" },
    body: '{"action":"mine"}',
  });
  expect(screen.querySelector('input[type="file"]')).toBeTruthy();
  await act(async () => {
    sessionKey.value = null;
  });
  expect(screen.querySelector('input[type="file"]')).toBeNull();
});
it("opens the private review queue separately from publisher uploads", async () => {
  const { state, request } = fixture();
  await act(async () => render(<RegistryPanel state={state} admin />, screen));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(JSON.parse(request.mock.calls[0]![1].body)).toEqual({
    action: "review",
  });
  expect(screen.querySelector('input[type="file"]')).toBeNull();
});

it("compares website access to the live approval only in Admin", async () => {
  const { state, request, sessionKey } = fixture();
  const id = "https://publisher.example.org/#maps";
  const listing = {
    id,
    kind: "hosted",
    version: "1",
    editorial: { category: "visual" },
    translations: { en: { title: "Maps", description: "Explore places" } },
  };
  const entry = (key: string, status: string, origins: string[]) => ({
    key,
    status,
    listing: { ...listing, releaseId: key },
    release: {
      releaseId: key,
      extension: {
        url: "https://publisher.example.org/maps.js",
        meta: {
          permissions: ["embed:external"],
          embedOrigins: origins,
          integrity: "sha384-" + "A".repeat(64),
        },
      },
    },
  });
  const live = entry("live", "approved", [
    "https://MAPS.example.org:443/",
    "https://old.example.org",
  ]);
  const pending = entry("candidate", "pending", [
    "https://maps.example.org",
    "https://maps.example.org:8443",
  ]);
  request.mockImplementation(async () =>
    Response.json({
      revision: 3,
      hidden: [],
      listings: [live.listing],
      submissions: [
        pending,
        entry("other", "approved", ["https://unlisted.example.org"]),
        live,
      ],
    })
  );
  await act(async () => render(<RegistryPanel state={state} admin />, screen));
  const summary = () =>
    screen.querySelector("details[open] .sb-registry-sites");
  await vi.waitFor(() => expect(summary()).toBeTruthy());
  expect(summary()!.textContent).toContain("embed:external");
  expect(
    [...summary()!.querySelectorAll("dl > div")].map((group) => [
      group.querySelector("dt")!.textContent,
      group.querySelector("dd")!.textContent,
    ])
  ).toEqual([
    ["registry-sites-added", "https://maps.example.org:8443"],
    ["registry-sites-retained", "https://maps.example.org"],
    ["registry-sites-removed", "https://old.example.org"],
  ]);
  expect(summary()!.querySelector("a, iframe")).toBeNull();
  await act(async () => render(<RegistryPanel state={state} />, screen));
  await vi.waitFor(() =>
    expect(screen.querySelector("details[open]")).toBeTruthy()
  );
  expect(screen.querySelector(".sb-registry-sites")).toBeNull();
  await act(async () => {
    sessionKey.value = null;
  });
  expect(screen.textContent).not.toContain("maps.example.org");
});
it("switches local queues without changing the signed-in account", async () => {
  vi.stubEnv("VITE_LOCAL_REGISTRY", "true");
  try {
    const { state, sessionKey, request } = fixture();
    await act(async () => render(<RegistryPanel state={state} />, screen));
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0]![1].headers.Authorization).toBe(
      "Bearer local-publisher"
    );
    const role = screen.querySelector("select")!;
    await act(async () => {
      role.value = "local-admin";
      role.dispatchEvent(new Event("change"));
    });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1]![1]).toMatchObject({
      headers: { Authorization: "Bearer local-admin" },
      body: '{"action":"review"}',
    });
    await act(async () => {
      role.value = "";
      role.dispatchEvent(new Event("change"));
    });
    expect(screen.querySelector("fieldset")).toBeNull();
    expect(sessionKey.value).toBe("secret");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("opens the local admin panel as the reviewer", async () => {
  vi.stubEnv("VITE_LOCAL_REGISTRY", "true");
  try {
    const { state, request } = fixture();
    await act(async () =>
      render(<RegistryPanel state={state} admin />, screen)
    );
    await vi.waitFor(() =>
      expect(request.mock.calls[0]![1]).toMatchObject({
        headers: { Authorization: "Bearer local-admin" },
        body: '{"action":"review"}',
      })
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps failed submissions editable, displays proxy errors inline and resets on success", async () => {
  const { state, request } = fixture();
  await act(async () => render(<RegistryPanel state={state} />, screen));
  await vi.waitFor(() =>
    expect(screen.textContent).toContain("registry-no-submissions-yet")
  );
  const form = screen.querySelector("form")!;
  const reset = vi.spyOn(form, "reset");
  const files = [
    {
      name: "demo.js",
      size: 20 * 1024 * 1024,
      arrayBuffer: async () => new ArrayBuffer(1),
    },
  ];
  const values = vi
    .spyOn(FormData.prototype, "getAll")
    .mockReturnValue(files as unknown as File[]);
  const submit = async () => {
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
  };
  try {
    await submit();
    expect(form.querySelector('[role="alert"]')?.textContent).toContain(
      "registry-choose-the-compiled-files-only"
    );
    expect(request).toHaveBeenCalledOnce();
    files[0]!.size = 1;
    request.mockResolvedValueOnce(
      new Response("<html>Too big</html>", { status: 413 })
    );
    await submit();
    await vi.waitFor(() =>
      expect(form.querySelector('[role="alert"]')?.textContent).toBe(
        "registry-refresh-and-try-again"
      )
    );
    expect(reset).not.toHaveBeenCalled();
    await submit();
    await vi.waitFor(() => expect(reset).toHaveBeenCalledOnce());
    expect(form.querySelector('[role="alert"]')).toBeNull();
  } finally {
    values.mockRestore();
    reset.mockRestore();
  }
});

it("shows rejected placement changes alongside their save button", async () => {
  const { state, request } = fixture();
  request.mockResolvedValueOnce(
    Response.json({
      revision: 1,
      hidden: [],
      submissions: [],
      listings: [
        { kind: "builtin", id: "demo", editorial: { category: "study" } },
      ],
    })
  );
  await act(async () => render(<RegistryPanel state={state} admin />, screen));
  await vi.waitFor(() => expect(screen.querySelector("form")).toBeTruthy());
  const form = screen.querySelector("form")!;
  request.mockResolvedValueOnce(
    Response.json({ error: "Choose an unused featured rank." }, { status: 400 })
  );
  await act(async () => {
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true })
    );
  });
  await vi.waitFor(() =>
    expect(form.querySelector('[role="alert"]')?.textContent).toBe(
      "Choose an unused featured rank."
    )
  );
});
