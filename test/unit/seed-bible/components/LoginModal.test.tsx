import { render } from "preact";
import { act } from "preact/test-utils";
import { LoginModal } from "@packages/seed-bible/seed-bible/components/LoginModal/LoginModal";
import {
  AppConfigProvider,
  DEFAULT_APP_CONFIG,
  type AppConfig,
} from "@packages/seed-bible/seed-bible/app/appConfig";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { pressAndRelease } from "../testUtils/pressAndRelease";
import { TestHost } from "./TestHost";

describe("LoginModal logo", () => {
  let container: HTMLDivElement;
  let restoreImage: (() => void) | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    restoreImage?.();
    render(null, container);
    container.remove();
  });

  function stubImageLoad(result: { complete: boolean; naturalWidth: number }) {
    restoreImage?.();
    const proto = HTMLImageElement.prototype;
    const completeDesc = Object.getOwnPropertyDescriptor(proto, "complete");
    const widthDesc = Object.getOwnPropertyDescriptor(proto, "naturalWidth");
    Object.defineProperty(proto, "complete", {
      configurable: true,
      get: () => result.complete,
    });
    Object.defineProperty(proto, "naturalWidth", {
      configurable: true,
      get: () => result.naturalWidth,
    });
    restoreImage = () => {
      if (completeDesc) {
        Object.defineProperty(proto, "complete", completeDesc);
      }
      if (widthDesc) {
        Object.defineProperty(proto, "naturalWidth", widthDesc);
      }
      restoreImage = null;
    };
  }

  async function renderOpenLogin() {
    const state = await createTestSeedBibleState();
    act(() => {
      state.login.isLoginOpen.value = true;
      render(
        <TestHost state={state}>
          <LoginModal login={state.login} navigation={state.navigation} />
        </TestHost>,
        container
      );
    });
  }

  function logoImage() {
    const img = container.querySelector<HTMLImageElement>(".sb-login-logo img");
    expect(img).not.toBeNull();
    return img!;
  }

  it("renders the Seed Bible logo without the broken fallback", async () => {
    stubImageLoad({ complete: true, naturalWidth: 3128 });
    await renderOpenLogin();

    const img = logoImage();
    expect(img.alt).toBe("Seed Bible");
    expect(img.parentElement?.classList.contains("is-broken")).toBe(false);
  });

  it("shows the alt text when the logo fails to load", async () => {
    stubImageLoad({ complete: false, naturalWidth: 0 });
    await renderOpenLogin();

    const img = logoImage();
    act(() => {
      img.dispatchEvent(new Event("error"));
    });

    expect(img.alt).toBe("Seed Bible");
    expect(img.parentElement?.classList.contains("is-broken")).toBe(true);
  });

  it("treats an image that already failed before the handler attached as broken", async () => {
    stubImageLoad({ complete: true, naturalWidth: 0 });
    await renderOpenLogin();

    const img = logoImage();
    expect(img.alt).toBe("Seed Bible");
    expect(img.parentElement?.classList.contains("is-broken")).toBe(true);
  });
});

describe("LoginModal backdrop", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function renderOpenLogin() {
    const state = await createTestSeedBibleState();
    act(() => {
      state.login.isLoginOpen.value = true;
      render(
        <TestHost state={state}>
          <LoginModal login={state.login} navigation={state.navigation} />
        </TestHost>,
        container
      );
    });
    const overlay = container.querySelector<HTMLElement>(
      ".sb-dialog-backdrop"
    )!;
    const emailInput = container.querySelector<HTMLElement>(
      ".sb-login-modal input[type=email]"
    )!;
    expect(overlay).not.toBeNull();
    expect(emailInput).not.toBeNull();
    return { state, overlay, emailInput };
  }

  it("closes when the backdrop is clicked", async () => {
    const { state, overlay } = await renderOpenLogin();

    pressAndRelease(overlay, overlay);

    await vi.waitFor(() => expect(state.login.isLoginOpen.value).toBe(false));
  });

  it("stays open when a text selection in the email field is released over the backdrop", async () => {
    const { state, overlay, emailInput } = await renderOpenLogin();

    pressAndRelease(emailInput, overlay);
    await act(async () => {});

    expect(state.login.isLoginOpen.value).toBe(true);
    expect(container.querySelector(".sb-login-modal")).not.toBeNull();
  });

  it("is a dialog named by its title, with focus in the email field", async () => {
    const { emailInput } = await renderOpenLogin();

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("Login to your account");
    expect(document.activeElement).toBe(emailInput);
  });

  it("submits an autofilled login email even without an input event", async () => {
    const { state, emailInput } = await renderOpenLogin();
    const box = emailInput as HTMLInputElement;
    expect(box.name).toBe("email");
    expect(box.autocomplete).toBe("email");
    const request = vi
      .spyOn(state.login, "requestLoginByEmail")
      .mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "Try again",
      });

    box.value = "reader@example.com";
    act(() =>
      container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click()
    );
    await act(async () => {
      box.form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    expect(request).toHaveBeenCalledWith("reader@example.com");
  });

  it("names the email box for screen readers, not only by its placeholder", async () => {
    const { emailInput } = await renderOpenLogin();

    const box = emailInput as HTMLInputElement;
    expect(box.labels?.[0]?.textContent).toBe("Enter your email address");
    expect(box.placeholder).toBe("Enter your email address");
  });

  it("closes on Escape", async () => {
    const { state, emailInput } = await renderOpenLogin();

    act(() => {
      emailInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    await vi.waitFor(() => expect(state.login.isLoginOpen.value).toBe(false));
  });
});

describe("LoginModal terms", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("is a checkbox named by the agreement, ticked by clicking its text, with the terms still a link", async () => {
    const state = await createTestSeedBibleState();
    act(() => {
      state.login.isLoginOpen.value = true;
      render(
        <TestHost state={state}>
          <LoginModal login={state.login} navigation={state.navigation} />
        </TestHost>,
        container
      );
    });

    const terms = container.querySelector<HTMLInputElement>(
      ".sb-login-modal input[type=checkbox]"
    )!;
    const label = terms.labels![0]!;
    expect(label.textContent).toBe("I agree to the Terms of service");
    expect(label.querySelector("a")?.getAttribute("href")).toBeTruthy();
    expect(terms.checked).toBe(false);

    act(() => {
      label
        .querySelector(".sb-checkbox-label")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(terms.checked).toBe(true);
  });
});

describe("LoginModal on a Custom Branding's own domain", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function renderLogin(config: AppConfig) {
    const state = await createTestSeedBibleState();
    act(() => {
      state.login.isLoginOpen.value = true;
      render(
        <AppConfigProvider value={config}>
          <TestHost state={state}>
            <LoginModal login={state.login} navigation={state.navigation} />
          </TestHost>
        </AppConfigProvider>,
        container
      );
    });
  }

  it("says the account is separate from the person's seedbible.org account", async () => {
    await renderLogin({
      ...DEFAULT_APP_CONFIG,
      customDomain: {
        hostname: "bible.grace.test",
        customization: "studio-1.customization_1",
        mainSiteOrigin: "https://seedbible.org",
      },
    });

    expect(container.querySelector(".sb-login-note")?.textContent).toBe(
      "This account is just for this site. It's separate from your account on seedbible.org."
    );
  });

  it("says nothing about separate accounts on Seed Bible's own site", async () => {
    await renderLogin(DEFAULT_APP_CONFIG);

    expect(container.querySelector(".sb-login-note")).toBeNull();
  });
});
