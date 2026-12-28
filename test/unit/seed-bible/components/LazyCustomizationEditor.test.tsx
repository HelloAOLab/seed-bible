import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

// Stands in for the network: the editor's chunk arrives when a test lets it.
const chunk = {
  arrive: () => {},
  available: true,
  wait: null as Promise<void> | null,
};
const whenEditsSettled = vi.fn();

/** Registered anew for each test, since a loaded mock is otherwise kept. */
const mockEditorChunk = () =>
  vi.doMock(
    "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane",
    async () => {
      await chunk.wait;
      if (!chunk.available) {
        throw new TypeError("Failed to fetch dynamically imported module");
      }
      return {
        CustomizationEditPane: () => <div className="stub-editor" />,
        CustomizationEditPaneTitle: () => <span>stub title</span>,
        CustomizationEditPaneLeading: () => <button className="stub-back" />,
        CustomizationEditPaneActions: () => <button className="stub-save" />,
        whenEditsSettled,
      };
    }
  );

describe("loading the Custom Branding editor on demand", () => {
  let container: HTMLDivElement;
  const closePane = vi.fn();
  const backOut = vi.fn();
  const state = {
    panes: { closePane },
    customizations: {
      editingCustomization: signal({ name: "Our church" }),
      stopEditing: vi.fn(),
    },
    customizationEditorBack: signal(backOut),
  } as unknown as SeedBibleState;

  beforeEach(() => {
    // Each test starts as a fresh page, with the editor not yet downloaded.
    vi.resetModules();
    mockEditorChunk();
    chunk.wait = new Promise((resolve) => {
      chunk.arrive = resolve;
    });
    chunk.available = true;
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function waitFor(selector: string): Promise<Element> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const element = container.querySelector(selector);
      if (element) {
        return element;
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for ${selector}`);
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  /** The editor's pane: its title, buttons and body. */
  async function openPane() {
    const { customizationEditorPaneOptions } =
      await import("@packages/seed-bible/seed-bible/components/CustomizationEditPane/customizationEditorPane");
    const options = customizationEditorPaneOptions(state);
    const slot = (content: unknown) =>
      typeof content === "function" ? content() : content;
    await act(async () =>
      render(
        <>
          <header>
            {slot(options.leading)}
            <h1>{slot(options.title)}</h1>
            {slot(options.header)}
          </header>
          <main>{slot(options.component)}</main>
        </>,
        container
      )
    );
    return options;
  }

  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent === label || el.ariaLabel === label
    )!;

  it("names the branding and says it's loading, then shows the editor", async () => {
    await openPane();
    expect(container.querySelector("h1")?.textContent).toBe("Our church");
    expect(container.querySelector('main [role="status"]')).not.toBeNull();

    chunk.arrive();
    await waitFor(".stub-editor");
    expect(container.querySelector(".stub-save")).not.toBeNull();
    expect(container.querySelector(".stub-back")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("stub title");
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("goes back to the screen it came from without waiting for the download", async () => {
    await openPane();
    act(() => button("Back").click());
    expect(closePane).toHaveBeenCalledWith("customization-edit-pane", "user");
    expect(backOut).toHaveBeenCalledTimes(1);
  });

  it("closes at once while loading, but asks about edits once it's here", async () => {
    const options = await openPane();
    expect(options.confirmClose?.()).toBe(true);

    chunk.arrive();
    await waitFor(".stub-editor");
    expect(options.confirmClose?.()).toBe(false);
    expect(whenEditsSettled).toHaveBeenCalledTimes(1);
    expect(closePane).not.toHaveBeenCalled();
  });

  it("offers to close or try again when it can't be downloaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const capture = vi.fn();
    vi.stubGlobal("posthog", { capture });
    await openPane();
    chunk.available = false;
    chunk.arrive();

    const alert = await waitFor('[role="alert"]');
    expect(alert.textContent).toContain(
      "Couldn't open the Custom Branding editor"
    );
    expect(capture).toHaveBeenCalledWith(
      "customization_editor_load_failed",
      expect.objectContaining({ retry: false })
    );
    act(() => button("Close").click());
    expect(closePane).toHaveBeenCalledWith("customization-edit-pane", "user");

    chunk.available = true;
    await act(async () => button("Try again").click());
    await waitFor(".stub-editor");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
