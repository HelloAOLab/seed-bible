import { readWidgetWords } from "../../../../script/lib/widgetWords";
import { buildWidget } from "../../../../script/lib/vite-plugin-widget";

describe("buildWidget", () => {
  it("builds one script with the words in it, readable in any encoding", async () => {
    const code = await buildWidget();

    expect(code).toContain(readWidgetWords().en.description);
    // eslint-disable-next-line no-control-regex
    expect(code).toMatch(/^[\0-\x7f]*$/);
    // It still runs: here there's no script tag for it to read.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("document", { currentScript: null });
    vi.stubGlobal("HTMLScriptElement", class {});
    new Function(code)();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Seed Bible widget")
    );
    vi.unstubAllGlobals();
    warn.mockRestore();
  });
});
