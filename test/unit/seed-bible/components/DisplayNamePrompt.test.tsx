import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { DisplayNamePrompt } from "@packages/seed-bible/seed-bible/components/DisplayNamePrompt/DisplayNamePrompt";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { getUserAnimalVisual } from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import { visualAnonymousLabel } from "@packages/seed-bible/seed-bible/managers/Utils";
import { mockTranslate } from "../testUtils/mockI18n";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const USER_ID = "abcdefghijklmnop";

describe("DisplayNamePrompt", () => {
  let container: HTMLDivElement;
  let visible: Signal<boolean>;
  let updateProfile: ReturnType<typeof vi.fn>;

  const login = () =>
    ({
      userId: signal(USER_ID),
      updateProfile,
    }) as unknown as LoginManager;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    visible = signal(true);
    updateProfile = vi.fn();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  const mount = () => {
    act(() => {
      render(
        <DisplayNamePrompt login={login()} visible={visible} />,
        container
      );
    });
  };

  it("shows the Color + Icon default from the user's avatar", () => {
    mount();
    const expected = visualAnonymousLabel(
      getUserAnimalVisual(USER_ID),
      mockTranslate
    );
    expect(container.textContent).toContain(expected);
    expect(container.textContent).toContain("Choose a display name");
  });

  it("stays hidden until it is its turn", () => {
    visible.value = false;
    mount();
    expect(container.textContent).toBe("");
  });

  it("saves an empty profile when keeping the default, so the account has a record on the next load", () => {
    mount();
    const keep = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent === "Keep default"
    );
    act(() => keep!.click());
    expect(updateProfile).toHaveBeenCalledWith({ name: "" });
  });

  it("saves a typed name onto the profile", () => {
    mount();
    const input = container.querySelector(
      "#sb-display-name-input"
    ) as HTMLInputElement;
    act(() => {
      input.value = "Ada";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent === "Save name"
    );
    act(() => save!.click());
    expect(updateProfile).toHaveBeenCalledWith({ name: "Ada" });
  });
});
