import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DisplayNamePrompt } from "@packages/seed-bible/seed-bible/components/DisplayNamePrompt/DisplayNamePrompt";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { OnboardingManager } from "@packages/seed-bible/seed-bible/managers/OnboardingManager";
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
  let needsDisplayNamePrompt: ReturnType<typeof signal<boolean>>;
  let dismissDisplayNamePrompt: ReturnType<typeof vi.fn>;
  let updateProfile: ReturnType<typeof vi.fn>;
  let onboardingStep: ReturnType<typeof signal<"done" | "install">>;

  const login = () =>
    ({
      userId: signal(USER_ID),
      profile: signal({ name: "" }),
      needsDisplayNamePrompt,
      dismissDisplayNamePrompt,
      updateProfile,
    }) as unknown as LoginManager;

  const onboarding = () =>
    ({
      step: onboardingStep,
    }) as unknown as OnboardingManager;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    needsDisplayNamePrompt = signal(true);
    dismissDisplayNamePrompt = vi.fn(() => {
      needsDisplayNamePrompt.value = false;
    });
    updateProfile = vi.fn();
    onboardingStep = signal<"done" | "install">("done");
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  const dialog = () =>
    document.body.querySelector<HTMLElement>('[role="dialog"]');
  const button = (label: string) =>
    Array.from(dialog()!.querySelectorAll("button")).find(
      (el) => el.textContent === label
    )!;
  const typeName = (name: string) => {
    const input = dialog()!.querySelector("input")!;
    act(() => {
      input.value = name;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const mount = () => {
    act(() => {
      render(
        <DisplayNamePrompt login={login()} onboarding={onboarding()} />,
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
    expect(document.body.textContent).toContain(expected);
    expect(dialog()?.textContent).toContain("Choose a display name");
  });

  it("stays hidden while onboarding is still up", () => {
    onboardingStep.value = "install";
    mount();
    expect(dialog()).toBeNull();
  });

  it("stays hidden when the prompt flag is off", () => {
    needsDisplayNamePrompt.value = false;
    mount();
    expect(dialog()).toBeNull();
  });

  it("saves an empty profile when keeping the default, so the account has a record on the next load", () => {
    mount();
    act(() => button("Keep default").click());
    expect(updateProfile).toHaveBeenCalledWith({ name: "" });
    expect(dismissDisplayNamePrompt).not.toHaveBeenCalled();
  });

  it("saves a typed name onto the profile", () => {
    mount();
    typeName("Ada");
    act(() => button("Save name").click());
    expect(updateProfile).toHaveBeenCalledWith({ name: "Ada" });
  });

  it("is a modal window over a dimmed page, with the cursor in the name box", () => {
    mount();
    expect(dialog()?.getAttribute("aria-modal")).toBe("true");
    expect(dialog()?.closest(".sb-dialog-backdrop")).not.toBeNull();
    expect(document.activeElement).toBe(dialog()!.querySelector("input"));
  });

  it("keeps the default on Escape", () => {
    mount();
    typeName("Ada");
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });
    expect(updateProfile).toHaveBeenCalledExactlyOnceWith({ name: "" });
  });

  it("doesn't take a tap outside as an answer, which would drop the typed name", () => {
    mount();
    typeName("Ada");
    const backdrop = dialog()!.parentElement!;
    act(() => {
      for (const type of ["pointerdown", "mousedown", "click"]) {
        backdrop.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      }
    });
    expect(updateProfile).not.toHaveBeenCalled();
    expect(dialog()!.querySelector("input")!.value).toBe("Ada");
  });
});
