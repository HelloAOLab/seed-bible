import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { AdminPage } from "@packages/seed-bible/seed-bible/components/AdminPage/AdminPage";
import {
  ADMIN_STUDIO_ID,
  createAdminManager,
  type AdminManager,
} from "@packages/seed-bible/seed-bible/managers/AdminManager";
import {
  CasualOSManager,
  type StudioMember,
  type StudioRole,
} from "@packages/seed-bible/seed-bible/managers/OsManager";
import type { ModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** Accounts that exist but aren't in the studio yet, by user ID. */
const ACCOUNTS: Record<string, { name: string | null; email: string | null }> =
  {
    "0b6e3f2a-4c1d-4e8f-9a7b-2d5c8e1f3a60": {
      name: "Cy",
      email: "cy@example.org",
    },
  };

/**
 * CasualOS in memory: the admin studio holds `members`, and the signed-in
 * user (`me`) is in it with the role `members` gives them.
 */
function fakeOs(members: StudioMember[]) {
  const os = CasualOSManager();
  const studio = [...members];
  const listStudios = vi
    .spyOn(os, "listStudios")
    .mockImplementation(async (userId) => {
      const me = studio.find((member) => member.userId === userId);
      return {
        success: true,
        studios: me
          ? [
              {
                studioId: ADMIN_STUDIO_ID,
                displayName: "Admins",
                role: me.role,
              },
            ]
          : [],
      };
    });
  vi.spyOn(os, "listStudioMembers").mockImplementation(async () => ({
    success: true,
    members: [...studio],
  }));
  vi.spyOn(os, "addStudioMemberById").mockImplementation(
    async (_studioId, userId, role) => {
      const account = ACCOUNTS[userId];
      if (!account) {
        return {
          success: false,
          errorCode: "user_not_found",
          errorMessage: "",
        };
      }
      studio.push({ userId, role, ...account });
      return { success: true };
    }
  );
  vi.spyOn(os, "removeStudioMember").mockImplementation(
    async (_studioId, userId) => {
      studio.splice(
        studio.findIndex((member) => member.userId === userId),
        1
      );
      return { success: true };
    }
  );
  return { os, listStudios };
}

const ann: StudioMember = {
  userId: "ann",
  role: "admin",
  name: "Ann",
  email: "ann@example.org",
};
const bo: StudioMember = {
  userId: "bo",
  role: "member",
  name: "Bo",
  email: "bo@example.org",
};

describe("AdminPage", () => {
  let container: HTMLDivElement;
  let admin: AdminManager;
  let userId: Signal<string | null>;
  let toast: ReturnType<typeof vi.fn>;
  let openModal: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    admin?.dispose();
  });

  async function renderAs(
    me: string | null,
    members: StudioMember[] = [ann, bo]
  ) {
    const { os } = fakeOs(members);
    userId = signal(me);
    admin = createAdminManager(os, { userId });
    toast = vi.fn();
    openModal = vi.fn();
    const state = {
      admin,
      login: { userId },
      app: { toast },
      modals: { openModal, closeModal: vi.fn() } as unknown as ModalManager,
    } as unknown as SeedBibleState;
    act(() => {
      render(<AdminPage state={state} />, container);
    });
    await settle();
  }

  const openSection = async (label: string) => {
    const button = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-admin-page-nav-item")
    ).find((item) => item.textContent?.includes(label));
    act(() => button!.click());
    await settle();
  };

  const listedNames = () =>
    Array.from(container.querySelectorAll(".sb-admin-user-name")).map(
      (name) => name.textContent
    );

  it("turns away someone outside the admin studio", async () => {
    await renderAs("stranger");

    expect(container.textContent).toContain("You don't have access");
    expect(container.querySelector(".sb-admin-page-nav")).toBeNull();
  });

  it("turns away a signed-out visitor", async () => {
    await renderAs(null);

    expect(container.textContent).toContain("You don't have access");
  });

  it("lists every admin, marking the signed-in one", async () => {
    await renderAs("ann");
    await openSection("Users");

    expect(listedNames()).toEqual(["Ann (you)", "Bo"]);
    expect(
      Array.from(container.querySelectorAll(".sb-admin-user-role")).map(
        (role) => role.textContent
      )
    ).toEqual(["Admin", "Member"]);
  });

  const CY_ID = "0b6e3f2a-4c1d-4e8f-9a7b-2d5c8e1f3a60";
  const UNKNOWN_ID = "11111111-2222-4333-8444-555555555555";

  const typeUserId = (value: string) => {
    const input =
      container.querySelector<HTMLInputElement>("#sb-admin-add-id")!;
    act(() => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    act(() => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
    });
    await settle();
  };
  const addButton = () =>
    container.querySelector<HTMLButtonElement>('form button[type="submit"]')!;

  it("lets an Admin add someone by user ID, naming them once added", async () => {
    await renderAs("ann");
    await openSection("Users");

    typeUserId(`  ${CY_ID.toUpperCase()} `);
    await submit();

    expect(listedNames()).toContain("Cy");
    expect(toast).toHaveBeenCalledWith("Added Cy");
    expect(
      container.querySelector<HTMLInputElement>("#sb-admin-add-id")!.value
    ).toBe("");
  });

  it("won't add something that isn't a user ID", async () => {
    await renderAs("ann");
    await openSection("Users");

    typeUserId("cy@example.org");

    expect(addButton().disabled).toBe(true);
    expect(container.querySelector(".sb-admin-add-hint")?.textContent).toBe(
      "That doesn't look like a user ID."
    );
    await submit();
    expect(listedNames()).toEqual(["Ann (you)", "Bo"]);
  });

  it("explains when no account has the user ID", async () => {
    await renderAs("ann");
    await openSection("Users");

    typeUserId(UNKNOWN_ID);
    await submit();

    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining("No Seed Bible account has that user ID")
    );
    expect(listedNames()).toEqual(["Ann (you)", "Bo"]);
  });

  it("removes someone once confirmed", async () => {
    await renderAs("ann");
    await openSection("Users");

    act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Remove Bo"]')!
        .click()
    );
    const { content } = openModal.mock.calls[0]![0] as {
      content: () => preact.JSX.Element;
    };
    const modal = document.createElement("div");
    act(() => render(content(), modal));
    act(() =>
      modal.querySelector<HTMLButtonElement>(".sb-delete-button")!.click()
    );
    await settle();

    expect(listedNames()).toEqual(["Ann (you)"]);
  });

  it("offers no add or remove controls to a Member", async () => {
    await renderAs("bo");
    await openSection("Users");

    expect(listedNames()).toEqual(["Ann", "Bo (you)"]);
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector('[aria-label^="Remove"]')).toBeNull();
  });

  it("closes the page to someone who signs out while it's open", async () => {
    await renderAs("ann");
    expect(container.querySelector(".sb-admin-page-nav")).not.toBeNull();

    act(() => {
      userId.value = null;
    });
    await settle();

    expect(container.textContent).toContain("You don't have access");
  });
});

describe("createAdminManager", () => {
  it("treats a failed studio check as no access", async () => {
    const os = CasualOSManager();
    vi.spyOn(os, "listStudios").mockResolvedValue({
      success: false,
      errorCode: "server_error",
      errorMessage: "",
    });
    const admin = createAdminManager(os, {
      userId: signal<string | null>("ann"),
    });

    await vi.waitFor(() => expect(admin.access.value).toBe("none"));
    admin.dispose();
  });

  it("ignores a slow answer for an account that has since signed out", async () => {
    const os = CasualOSManager();
    let answer: (role: StudioRole) => void = () => {};
    vi.spyOn(os, "listStudios").mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = (role) =>
            resolve({
              success: true,
              studios: [{ studioId: ADMIN_STUDIO_ID, displayName: "", role }],
            });
        })
    );
    const userId = signal<string | null>("ann");
    const admin = createAdminManager(os, { userId });

    userId.value = null;
    answer("admin");
    await Promise.resolve();
    await Promise.resolve();

    expect(admin.access.value).toBe("none");
    admin.dispose();
  });
});
