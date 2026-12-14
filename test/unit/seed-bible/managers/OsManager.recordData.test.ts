import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";

describe("CasualOSManager.recordData()", () => {
  let os: ReturnType<typeof CasualOSManager>;
  let recordData: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    os = CasualOSManager();
    recordData = vi.fn(async () => ({ success: true }));
    // The records client is a proxy, so the SDK method is assigned, not spied on.
    (os.client as unknown as { recordData: unknown }).recordData = recordData;
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves under one marker", async () => {
    await os.recordData("user-1", "ann-1", { a: 1 }, { marker: "publicRead" });

    expect(recordData).toHaveBeenCalledWith({
      recordKey: "user-1",
      address: "ann-1",
      data: { a: 1 },
      markers: ["publicRead"],
    });
  });

  it("saves under every marker it's given", async () => {
    await os.recordData(
      "user-1",
      "ann-1",
      { a: 1 },
      { marker: ["publicRead:annotations/GEN/1", "publicRead:annotations"] }
    );

    expect(recordData).toHaveBeenCalledWith(
      expect.objectContaining({
        markers: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
      })
    );
  });

  // The server makes an unmarked record publicRead, so leaving markers out
  // is a choice that has to reach it as "none given", not as an empty list.
  it("leaves the markers to the server when none are given", async () => {
    await os.recordData("user-1", "ann-1", { a: 1 }, {});
    await os.recordData("user-1", "ann-2", { a: 1 }, { marker: [] });

    expect(recordData.mock.calls.map(([call]) => call.markers)).toEqual([
      undefined,
      undefined,
    ]);
  });
});
