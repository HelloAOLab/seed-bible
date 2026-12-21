const getInfo = vi.fn();

vi.mock("@capacitor/app", () => ({
  App: {
    getInfo: () => getInfo(),
    addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })),
    getLaunchUrl: vi.fn(() => Promise.resolve(undefined)),
  },
}));

async function loadNativeEntry() {
  vi.resetModules();
  await import("../../../standalone/native");
  const { nativeAppBuild } =
    await import("../../../packages/seed-bible/seed-bible/app/nativeAppBuild");
  // Let the getInfo() promise settle.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return nativeAppBuild.value;
}

describe("native app build number", () => {
  it("is the installed app's build number from Capacitor", async () => {
    getInfo.mockResolvedValue({
      name: "Seed Bible",
      id: "org.seedbible.app",
      version: "1.14.0",
      build: "42",
    });
    expect(await loadNativeEntry()).toBe("42");
  });

  it("stays unset when Capacitor can't report it", async () => {
    getInfo.mockRejectedValue(new Error("Not implemented on web."));
    expect(await loadNativeEntry()).toBeNull();
  });
});
