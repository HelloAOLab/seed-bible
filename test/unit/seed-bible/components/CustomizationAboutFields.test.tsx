import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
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
  const serviceRows = () =>
    Array.from(container.querySelectorAll(".sb-cz-about-service"));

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
        .querySelector(".sb-cz-about-handle")!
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

  it("says a link with a label but no address isn't saved, once the label is left", () => {
    renderGeneral(branding());
    press(field(".sb-cz-about-add-link"));
    const label = linkRows()[0]!.querySelector<HTMLInputElement>(
      ".sb-cz-about-link-label"
    )!;

    type(label, "Give");
    expect(
      container.querySelector(".sb-cz-about-link .sb-field-error")
    ).toBeNull();
    leave(label);

    expect(
      container.querySelector(".sb-cz-about-link .sb-field-error")?.textContent
    ).toContain("This link isn't saved until then.");
    expect(about()?.links).toBeUndefined();
  });

  it("fills the hours from the saved card", () => {
    renderGeneral(
      branding({
        about: {
          officeHours: "Mon–Thu, 9 AM–4 PM",
          services: [{ name: "Sunday worship", time: "Sundays, 10:30 AM" }],
        },
      })
    );

    expect(field("#sb-customization-about-office-hours").value).toBe(
      "Mon–Thu, 9 AM–4 PM"
    );
    expect(field(".sb-cz-about-service-name").value).toBe("Sunday worship");
    expect(field(".sb-cz-about-service-time").value).toBe("Sundays, 10:30 AM");
  });

  it("saves office hours and services as they're typed, and shows them in the preview", () => {
    renderGeneral(branding());

    type(field("#sb-customization-about-office-hours"), "Mon–Thu, 9 AM–4 PM");
    press(field(".sb-cz-about-add-service"));
    // A service with nothing typed in it yet isn't saved.
    expect(about()?.services).toBeUndefined();
    type(
      serviceRows()[0]!.querySelector(".sb-cz-about-service-name")!,
      "Sunday worship"
    );
    type(
      serviceRows()[0]!.querySelector(".sb-cz-about-service-time")!,
      "Sundays, 10:30 AM"
    );
    press(field(".sb-cz-about-add-service"));
    type(
      serviceRows()[1]!.querySelector(".sb-cz-about-service-time")!,
      "Wednesdays, 7 PM"
    );

    expect(about()).toEqual({
      officeHours: "Mon–Thu, 9 AM–4 PM",
      services: [
        { name: "Sunday worship", time: "Sundays, 10:30 AM" },
        { name: "", time: "Wednesdays, 7 PM" },
      ],
    });
    expect(preview().textContent).toContain("Sundays, 10:30 AM");
    expect(preview().textContent).toContain("Mon–Thu, 9 AM–4 PM");
  });

  it("moves and removes services", () => {
    renderGeneral(
      branding({
        about: {
          services: [
            { name: "A", time: "1" },
            { name: "B", time: "2" },
          ],
        },
      })
    );

    act(() => {
      serviceRows()[0]!
        .querySelector(".sb-cz-about-handle")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
        );
    });
    expect(about()?.services?.map((service) => service.name)).toEqual([
      "B",
      "A",
    ]);

    press(serviceRows()[0]!.querySelector(".sb-cz-about-service-remove")!);
    press(serviceRows()[0]!.querySelector(".sb-cz-about-service-remove")!);
    expect(about()).toBeUndefined();
    expect(serviceRows()).toHaveLength(0);
  });

  it("stops offering to add services at eight", () => {
    renderGeneral(
      branding({
        about: {
          services: Array.from({ length: 7 }, (_, i) => ({
            name: `Service ${i}`,
            time: `${i} PM`,
          })),
        },
      })
    );

    press(field(".sb-cz-about-add-service"));

    expect(serviceRows()).toHaveLength(8);
    expect(container.querySelector(".sb-cz-about-add-service")).toBeNull();
  });

  it("keeps a line break typed first in an empty address", () => {
    renderGeneral(branding());
    const address = field<HTMLTextAreaElement>(
      "#sb-customization-about-address"
    );

    type(address, "\n");

    expect(address.value).toBe("\n");
    type(address, "\n412 River Road");
    expect(about()?.address).toBe("\n412 River Road");
  });

  it("shows the other copy's website, email and links after taking their version in a save conflict", () => {
    const mine = branding({
      websiteUrl: "https://mine.example.org/",
      about: {
        email: "mine@example.org",
        links: [{ label: "Mine", url: "https://mine.example.org/x" }],
      },
    });
    renderGeneral(mine);
    // What "use theirs" does to the draft; the manager tests cover that it
    // does this.
    const replaced = signal(0);
    state.customizations = Object.assign(Object.create(state.customizations), {
      draftReplacedCount: replaced,
    });
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });

    act(() => {
      state.customizations.editingCustomization.value = {
        ...mine,
        websiteUrl: "https://theirs.example.org/",
        about: {
          email: "theirs@example.org",
          links: [
            { label: "Y", url: "https://theirs.example.org/y" },
            { label: "Z", url: "https://theirs.example.org/z" },
          ],
        },
        updatedAt: 2,
      };
      replaced.value++;
    });

    expect(field("#sb-customization-website").value).toBe(
      "https://theirs.example.org/"
    );
    expect(field("#sb-customization-about-email").value).toBe(
      "theirs@example.org"
    );
    expect(
      linkRows().map(
        (row) =>
          row.querySelector<HTMLInputElement>(".sb-cz-about-link-label")!.value
      )
    ).toEqual(["Y", "Z"]);
    // Editing a link now builds on their links, not the old ones.
    type(linkRows()[0]!.querySelector(".sb-cz-about-link-label")!, "Why");
    expect(about()?.links?.map((link) => link.label)).toEqual(["Why", "Z"]);
  });
});
