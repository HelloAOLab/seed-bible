import { shareViaDevice } from "@packages/seed-bible/seed-bible/app/shareViaDevice";

describe("shareViaDevice", () => {
  const data = { url: "https://seedbible.org/en/AAB/john/1" };
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    errorSpy.mockRestore();
  });

  it("treats closing the share sheet as a choice, not a failure", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("Share canceled", "AbortError"));
    vi.stubGlobal("navigator", { share });

    await expect(shareViaDevice(data)).resolves.toBeUndefined();

    expect(share).toHaveBeenCalledWith(data);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("logs a real failure without rejecting", async () => {
    const failure = new DOMException("Not allowed", "NotAllowedError");
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(failure) });

    await expect(shareViaDevice(data)).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledWith(expect.any(String), failure);
  });

  it("does nothing on a device with no share sheet", async () => {
    vi.stubGlobal("navigator", {});
    await expect(shareViaDevice(data)).resolves.toBeUndefined();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
