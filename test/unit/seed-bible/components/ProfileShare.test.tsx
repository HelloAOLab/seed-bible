import { render } from "preact";
import { act } from "preact/test-utils";
import { ProfileMenu } from "@packages/seed-bible/seed-bible/components/ProfilePane/ProfileMenu";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

const ADA = "ada0ada0-0000-4000-8000-000000000ada";

describe("sharing a profile", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  const buttonWith = (text: string) =>
    Array.from(document.body.querySelectorAll("button")).find((button) =>
      button.textContent?.includes(text)
    );

  async function openShareSheet(own: { pictureUrl: string | null }) {
    await act(async () =>
      render(
        <TestHost state={state}>
          <>
            <ProfileMenu state={state} userId={ADA} name="Ada" own={own} />
            <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
          </>
        </TestHost>,
        container
      )
    );
    await act(async () =>
      container.querySelector<HTMLElement>(".sb-context-menu-button")!.click()
    );
    await act(async () => buttonWith("Share profile")!.click());
    expect(buttonWith("Copy profile link")).toBeDefined();
  }

  it("offers your own for websites, with your name and picture", async () => {
    await openShareSheet({ pictureUrl: "https://files.example/ada.png" });
    await act(async () => buttonWith("Add to a website")!.click());

    const code = document.body.querySelector("textarea")!.value;
    expect(code).toContain("Ada");
    expect(code).toContain("https://files.example/ada.png");
  });
});
