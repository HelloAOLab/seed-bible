// @vitest-environment jsdom
import { capacitorFiles } from "../../../standalone/nativeFiles";

const { getPlatform, writeFile, readdir, rmdir, share } = vi.hoisted(() => ({
  getPlatform: vi.fn(),
  writeFile: vi.fn(),
  readdir: vi.fn(),
  rmdir: vi.fn(),
  share: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform } }));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE", Documents: "DOCUMENTS" },
  Filesystem: { writeFile, readdir, rmdir },
}));
vi.mock("@capacitor/share", () => ({ Share: { share } }));

const file = new File(["image"], "PSA-23-1.png", { type: "image/png" });

describe("sharing and saving files in the native apps", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    getPlatform.mockReturnValue("ios");
    writeFile.mockReset().mockImplementation(async ({ directory, path }) => ({
      uri: `file:///${directory}/${path}`,
    }));
    readdir.mockReset().mockRejectedValue(new Error("Folder does not exist"));
    rmdir.mockReset().mockResolvedValue(undefined);
    share.mockReset().mockResolvedValue({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens the share sheet with the file's contents on disk", async () => {
    await expect(capacitorFiles.share(file)).resolves.toBe("shared");

    expect(writeFile.mock.calls[0]![0].data).toBe(btoa("image"));
    const { uri } = await writeFile.mock.results[0]!.value;
    expect(uri).toMatch(/^file:\/\/\/CACHE\/.*\/PSA-23-1\.png$/);
    expect(share).toHaveBeenCalledWith({ files: [uri] });
  });

  it("never shares a second image over the first, which may still be in use", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
    await capacitorFiles.share(file);
    vi.spyOn(Date, "now").mockReturnValue(2000);
    await capacitorFiles.share(file);

    const [first, second] = share.mock.calls.map(([options]) => options);
    expect(first.files).not.toEqual(second.files);
  });

  it("deletes images shared over a day ago, and keeps newer ones", async () => {
    const now = Date.now();
    const old = `${now - 25 * 60 * 60 * 1000}`;
    readdir.mockResolvedValue({
      files: [{ name: old }, { name: `${now - 60 * 1000}` }],
    });

    await expect(capacitorFiles.share(file)).resolves.toBe("shared");

    expect(rmdir).toHaveBeenCalledTimes(1);
    expect(rmdir.mock.calls[0]![0].path.endsWith(`/${old}`)).toBe(true);
  });

  it("still shares when old images can't be deleted", async () => {
    readdir.mockResolvedValue({ files: [{ name: "1" }] });
    rmdir.mockRejectedValue(new Error("busy"));

    await expect(capacitorFiles.share(file)).resolves.toBe("shared");
  });

  it("treats closing the share sheet as cancelling, not an error", async () => {
    share.mockRejectedValue(new Error("Share canceled"));

    await expect(capacitorFiles.share(file)).resolves.toBe("cancelled");
  });

  it("passes on any other failure", async () => {
    share.mockRejectedValue(new Error("Error sharing item"));

    await expect(capacitorFiles.share(file)).rejects.toThrow(
      "Error sharing item"
    );
  });

  it("saves to Documents on Android, never over an earlier image", async () => {
    getPlatform.mockReturnValue("android");
    vi.spyOn(Date, "now").mockReturnValueOnce(1).mockReturnValueOnce(2);

    await expect(capacitorFiles.save(file)).resolves.toBe("saved");
    await expect(capacitorFiles.save(file)).resolves.toBe("saved");

    const [first, second] = writeFile.mock.calls.map(([options]) => options);
    expect(first.directory).toBe("DOCUMENTS");
    expect(first.path).toMatch(/^Seed Bible\/PSA-23-1.*\.png$/);
    expect(second.path).not.toBe(first.path);
    expect(share).not.toHaveBeenCalled();
  });

  it("opens the share sheet when Android won't allow saving to Documents", async () => {
    getPlatform.mockReturnValue("android");
    writeFile.mockRejectedValueOnce(new Error("permission denied"));

    await expect(capacitorFiles.save(file)).resolves.toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("saves through the share sheet on iOS", async () => {
    await expect(capacitorFiles.save(file)).resolves.toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
  });
});
