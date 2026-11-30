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
  vi.spyOn(os, "addStudioMember").mockImplementation(
    async (_studioId, email, role) => {
      if (email === "nobody@example.com") {
        return {
          success: false,
          errorCode: "user_not_found",
          errorMessage: "",
        };
      }
      studio.push({ userId: `id-${email}`, role, name: null, email });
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
    await openSection("Admin users");

    expect(listedNames()).toEqual(["Ann (you)", "Bo"]);
    expect(
      Array.from(container.querySelectorAll(".sb-admin-user-role")).map(
        (role) => role.textContent
      )
    ).toEqual(["Lead admin", "Admin"]);
  });

  it("lets a lead admin add an admin by email", async () => {
    await renderAs("ann");
    await openSection("Admin users");

    const input = container.querySelector<HTMLInputElement>(
      "#sb-admin-add-email"
    )!;
    act(() => {
      input.value = "cy@example.org";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
    });
    await settle();

    expect(listedNames()).toContain("cy@example.org");
    expect(toast).toHaveBeenCalledWith("Added cy@example.org");
  });

  it("explains when no account uses the email", async () => {
    await renderAs("ann");
    await openSection("Admin users");

    const input = container.querySelector<HTMLInputElement>(
      "#sb-admin-add-email"
    )!;
    act(() => {
      input.value = "nobody@example.com";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
    });
    await settle();

    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining("No Seed Bible account uses that email")
    );
    expect(listedNames()).toEqual(["Ann (you)", "Bo"]);
  });

  it("removes an admin once confirmed", async () => {
    await renderAs("ann");
    await openSection("Admin users");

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

  it("offers no add or remove controls to a plain admin", async () => {
    await renderAs("bo");
    await openSection("Admin users");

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
