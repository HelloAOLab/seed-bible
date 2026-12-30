import { createLazyUi } from "@packages/seed-bible/seed-bible/components/LazyScreen/LazyScreen";

vi.mock(
  "@packages/seed-bible/seed-bible/components/CreateAnnotationForm/retryChunkImport",
  () => ({ retryChunkImport: (load: () => Promise<unknown>) => load() })
);

describe("createLazyUi", () => {
  it("tells whoever waits for the screen once a retry brings it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let online = false;
    const ui = createLazyUi("test_screen", async () => {
      if (!online) throw new TypeError("Failed to fetch");
      return "the screen";
    });
    const arrived = vi.fn();
    void ui.loaded.then(arrived);

    expect(await ui.load()).toBeNull();
    expect(arrived).not.toHaveBeenCalled();

    online = true;
    await ui.load();
    expect(await ui.loaded).toBe("the screen");
    expect(arrived).toHaveBeenCalledWith("the screen");
  });
});
