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
