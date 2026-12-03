import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createCustomizationEditorState } from "../testUtils/customizationEditorState";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key,
      language: "en",
    }),
  };
});

function branding(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "branding-1",
    name: "Our church",
    variants: [
      {
        id: "light-theme",
        name: "Daylight",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "light-theme",
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    ...overrides,
  };
}

describe("Custom Branding About fields", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  function renderGeneral(customization: SeedBibleCustomization) {
    state = createCustomizationEditorState(customization, {
      section: "general",
    });
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
  }

  const about = () => state.customizations.editingCustomization.value?.about;
  const field = <T extends HTMLElement = HTMLInputElement>(selector: string) =>
    container.querySelector<T>(selector)!;
  const linkRows = () =>
    Array.from(container.querySelectorAll(".sb-cz-about-link"));
  const preview = () => field<HTMLElement>(".sb-cz-about-preview");

  function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
    act(() => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function leave(input: HTMLElement) {
    act(() => {
      input.dispatchEvent(new FocusEvent("blur"));
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
  }

  function press(element: Element) {
    act(() => {
      (element as HTMLElement).click();
    });
  }

  function addLink(label: string, url: string) {
    press(field(".sb-cz-about-add-link"));
    const row = linkRows().at(-1)!;
    type(row.querySelector(".sb-cz-about-link-label")!, label);
    const urlInput = row.querySelector<HTMLInputElement>(
      ".sb-cz-about-link-url"
    )!;
    type(urlInput, url);
    leave(urlInput);
  }

  it("fills the fields from the saved card", () => {
    renderGeneral(
      branding({
        about: {
          description: "A church on the river.",
          links: [{ label: "Live", url: "https://youtube.com/@r" }],
          email: "hello@example.org",
          phone: "555 0100",
          address: "412 River Road",
        },
      })
    );

    expect(field("#sb-customization-about-description").value).toBe(
      "A church on the river."
    );
    expect(
      field(".sb-cz-about-link-label").value +
        " " +
        field(".sb-cz-about-link-url").value
    ).toBe("Live https://youtube.com/@r");
    expect(field("#sb-customization-about-email").value).toBe(
      "hello@example.org"
    );
    expect(field("#sb-customization-about-phone").value).toBe("555 0100");
    expect(field("#sb-customization-about-address").value).toBe(
      "412 River Road"
    );
  });

  it("saves the description, phone and address as they're typed, and shows them in the preview", () => {
    renderGeneral(branding());

    type(field("#sb-customization-about-description"), "Hello river.");
    type(field("#sb-customization-about-phone"), "(555) 014-2290");
    type(field("#sb-customization-about-address"), "412 River Road");

    expect(about()).toEqual({
      description: "Hello river.",
      phone: "(555) 014-2290",
      address: "412 River Road",
    });
    expect(preview().textContent).toContain("Hello river.");
    expect(preview().textContent).toContain("(555) 014-2290");
  });

  it("saves a link once its address is a web address, filling in https", () => {
    renderGeneral(branding());

    addLink("Sunday livestream", "youtube");
    expect(about()?.links).toBeUndefined();
    expect(
      linkRows()[0]?.querySelector(".sb-field-error")?.textContent
    ).toContain("Enter a web address");

    const urlInput = linkRows()[0]!.querySelector<HTMLInputElement>(
      ".sb-cz-about-link-url"
    )!;
    type(urlInput, "youtube.com/@riverside");
    leave(urlInput);

    expect(about()?.links).toEqual([
      { label: "Sunday livestream", url: "https://youtube.com/@riverside" },
    ]);
    expect(urlInput.value).toBe("https://youtube.com/@riverside");
    expect(linkRows()[0]?.querySelector(".sb-field-error")).toBeNull();
    expect(
      preview().querySelector(".sb-brand-about-link")?.textContent
    ).toContain("Sunday livestream");
  });

  it("removes a link", () => {
    renderGeneral(
      branding({
        about: {
          links: [
            { label: "A", url: "https://a.example.org/" },
            { label: "B", url: "https://b.example.org/" },
          ],
        },
      })
    );

    press(linkRows()[0]!.querySelector(".sb-cz-about-link-remove")!);

    expect(about()?.links).toEqual([
      { label: "B", url: "https://b.example.org/" },
    ]);
    expect(linkRows()).toHaveLength(1);
  });

  it("moves a link with the arrow keys on its handle", () => {
    renderGeneral(
      branding({
        about: {
          links: [
            { label: "A", url: "https://a.example.org/" },
            { label: "B", url: "https://b.example.org/" },
          ],
        },
      })
    );

    act(() => {
      linkRows()[0]!
        .querySelector(".sb-cz-about-link-handle")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
        );
    });

    expect(about()?.links?.map((link) => link.label)).toEqual(["B", "A"]);
  });

  it("stops offering to add links at six", () => {
    renderGeneral(
      branding({
        about: {
          links: Array.from({ length: 5 }, (_, i) => ({
            label: `Link ${i}`,
            url: `https://l${i}.example.org/`,
          })),
        },
      })
    );

    addLink("Sixth", "six.example.org");

    expect(about()?.links).toHaveLength(6);
    expect(container.querySelector(".sb-cz-about-add-link")).toBeNull();
  });

  it("keeps the last valid email and explains why once the field is left with something that isn't one", () => {
    renderGeneral(branding({ about: { email: "hello@example.org" } }));
    const email = field("#sb-customization-about-email");

    type(email, "hello@");
    leave(email);

    expect(about()?.email).toBe("hello@example.org");
    expect(
      container.querySelector("#sb-customization-about-email-error")
        ?.textContent
    ).toContain("Enter an email address");

    type(email, "");
    expect(about()).toBeUndefined();
  });
});
