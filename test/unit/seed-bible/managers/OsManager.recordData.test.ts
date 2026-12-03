import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";

type RecordDataRequest = {
  recordKey: string;
  address: string;
  data: unknown;
  markers?: string[];
};

describe("CasualOSManager.recordData()", () => {
  let os: ReturnType<typeof CasualOSManager>;
  let recordData: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    os = CasualOSManager();
    // Assigned rather than spied on: the records client is a proxy, so
    // `vi.spyOn` finds no own property to replace.
    recordData = vi.fn(async (_request: RecordDataRequest) => ({
      success: true,
    }));
    (os.client as unknown as { recordData: unknown }).recordData = recordData;
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function sentMarkers(): string[] | undefined {
    const [request] = recordData.mock.calls[0] as [RecordDataRequest];
    return request.markers;
  }

  it("files the record under every marker it is given", async () => {
    await os.recordData(
      "user-1",
      "note-1",
      {},
      {
        markers: [
          "publicRead:annotations/JHN/3",
          "publicRead:annotations/KJV/JHN/3",
        ],
      }
    );

    expect(sentMarkers()).toEqual([
      "publicRead:annotations/JHN/3",
      "publicRead:annotations/KJV/JHN/3",
    ]);
  });

  it("still takes a single marker", async () => {
    await os.recordData("user-1", "bookmarks", {}, { marker: "publicRead" });

    expect(sentMarkers()).toEqual(["publicRead"]);
  });

  it("sends no markers for an empty list, so the record keeps the ones it has", async () => {
    await os.recordData("user-1", "note-1", {}, { markers: [] });

    expect(sentMarkers()).toBeUndefined();
  });

  it("sends no markers when given none", async () => {
    await os.recordData("user-1", "note-1", {}, {});

    expect(sentMarkers()).toBeUndefined();
  });
});
