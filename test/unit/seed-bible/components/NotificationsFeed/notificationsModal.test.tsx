import { render } from "preact";
import { act } from "preact/test-utils";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import { NOTIFICATIONS_MODAL_ID } from "@packages/seed-bible/seed-bible/components/NotificationsFeed/NotificationsFeed";
import { NEW_NOTIFICATIONS_TOAST_KEY } from "@packages/seed-bible/seed-bible/managers/NotificationsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../../testUtils/createTestSeedBibleState";
import {
  fakeSharedPermissions,
  ME,
} from "../../testUtils/fakeSharedPermissions";
import { pressAndRelease } from "../../testUtils/pressAndRelease";
import { TestHost } from "../TestHost";

/**
 * How the notifications list opens and closes in the app: a modal mirrored
 * from `notifications.isFeedOpen`, which is in turn bound to
 * `?notifications=open`.
 */
describe("the notifications modal", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  const feedModal = (state: SeedBibleState) =>
    state.modals.modals.value.find(
      (modal) => modal.id === NOTIFICATIONS_MODAL_ID
    );
  const urlParam = () =>
    new URL(window.location.href).searchParams.get("notifications");
  const renderModals = (state: SeedBibleState) => {
    act(() => {
      render(
        <TestHost state={state}>
          <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
        </TestHost>,
        container
      );
    });
  };
  const openList = async (state: SeedBibleState) => {
    act(() => state.notifications.openFeed());
    renderModals(state);
    await waitFor(() => urlParam() === "open");
  };
  // Opened after the first render, so the window is drawn at the end of
  // <body>, outside the container.
  const overlay = () =>
    document.querySelector<HTMLElement>(
      ".sb-dialog-backdrop, .sb-bottom-sheet-backdrop"
    );
  const expectClosed = async (state: SeedBibleState) => {
    expect(state.notifications.isFeedOpen.value).toBe(false);
    expect(feedModal(state)).toBeUndefined();
    expect(overlay()).toBeNull();
    await waitFor(() => urlParam() === null);
  };

  it("opens the list as a sheet on phones, outside any CasualOS app", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });

    await openList(state);

    const modal = feedModal(state)!;
    expect(modal.mobileSheet).toBe(true);
    expect(modal.useCasualOSApp).toBe(false);
    expect(
      document.querySelector(".sb-dialog-title, .sb-bottom-sheet-title")
        ?.textContent
    ).toBe("Notifications");
    expect(
      document.querySelector(".sb-notifications-feed")?.textContent
    ).toContain("You're all caught up.");
  });

  it("takes away the toast announcing new notifications once the list is open", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    act(() =>
      state.app.toast("You have 2 new notifications", {
        key: NEW_NOTIFICATIONS_TOAST_KEY,
        onClick: () => {},
      })
    );
    act(() => state.app.toast("Something else"));
    expect(state.app.currentToast.value?.key).toBe(NEW_NOTIFICATIONS_TOAST_KEY);

    // From the bell, not by tapping the toast.
    await openList(state);

    expect(state.app.currentToast.value?.message).toBe("Something else");
  });

  it("opens only once, however often it's asked to", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    const openModal = vi.spyOn(state.modals, "openModal");

    await openList(state);
    act(() => state.notifications.openFeed());

    expect(openModal).toHaveBeenCalledTimes(1);
    expect(
      state.modals.modals.value.filter(
        (modal) => modal.id === NOTIFICATIONS_MODAL_ID
      )
    ).toHaveLength(1);
  });

  it("closes the list from the modal's X", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    await openList(state);

    act(() =>
      document
        .querySelector<HTMLButtonElement>(
          ".sb-dialog-close, .sb-bottom-sheet-close"
        )!
        .click()
    );

    await expectClosed(state);
  });

  it("closes the list from the backdrop", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    await openList(state);

    pressAndRelease(overlay()!, overlay()!);

    await expectClosed(state);
  });

  describe("Escape", () => {
    // Where a real key press goes: an opening window takes focus.
    const pressEscape = () =>
      act(() => {
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        );
      });

    it("closes the list", async () => {
      const state = await createTestSeedBibleState({ todayOpen: true });
      await openList(state);

      pressEscape();

      await expectClosed(state);
    });

    // A profile opened from a friend request is a window over the list.
    it("closes only the window on top of the list", async () => {
      const state = await createTestSeedBibleState({ todayOpen: true });
      await openList(state);
      act(() => {
        state.modals.openModal({
          id: "profile",
          title: "Ada",
          content: () => <p>Ada's profile</p>,
          useCasualOSApp: false,
        });
      });
      renderModals(state);

      pressEscape();

      expect(state.modals.modals.value.map((modal) => modal.id)).toEqual([
        NOTIFICATIONS_MODAL_ID,
      ]);
      expect(state.notifications.isFeedOpen.value).toBe(true);
    });
  });

  it("closes the list with Back", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    await openList(state);

    await act(async () => {
      window.history.back();
    });
    await waitFor(() => urlParam() === null, 2000);
    await act(async () => {});

    await expectClosed(state);
    // Back left the list, not Today.
    expect(state.today.isOpen.value).toBe(true);
  });

  it("closes the modal when something else closes the list", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    await openList(state);

    act(() => state.notifications.closeFeed());

    await expectClosed(state);
  });

  // The link a tapped push notification opens.
  it("opens from a link with ?notifications=open", async () => {
    window.history.replaceState(null, "", "/?notifications=open");

    const state = await createTestSeedBibleState({ todayOpen: true });

    expect(state.notifications.isFeedOpen.value).toBe(true);
    expect(feedModal(state)).toBeDefined();
  });

  it("gets out of the way of someone's full profile, and Back returns to it", async () => {
    const ADA = "11111111-1111-4111-8111-111111111111";
    const state = await createTestSeedBibleState({ todayOpen: true });
    fakeSharedPermissions(state.os, () => ME).requestFrom(ADA);
    vi.spyOn(state.login, "getPublicProfile").mockResolvedValue({
      name: "Ada",
      pictureUrl: null,
    } as never);
    // The rest of the account has nothing in it.
    const empty = { success: true, items: [], totalCount: 0 } as never;
    vi.spyOn(state.os, "listAllData").mockResolvedValue(empty);
    vi.spyOn(state.os, "listAllDataByMarker").mockResolvedValue(empty);
    vi.spyOn(state.os, "listDataByMarker").mockResolvedValue(empty);
    vi.spyOn(state.os, "recordData").mockResolvedValue({
      success: true,
    } as never);
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "",
    } as never);
    try {
      state.os.sessionKey.value = formatV1SessionKey(
        ME,
        "session-1",
        "secret-1",
        Date.now() + 60 * 60 * 1000
      );
      await waitFor(() => state.login.userId.value === ME);
      await act(() => state.friends.refresh());
      await openList(state);
      const click = async (selector: string) => {
        await waitFor(() => !!document.querySelector(selector));
        await act(async () =>
          document.querySelector<HTMLButtonElement>(selector)!.click()
        );
      };

      await click(".sb-notifications-row .sb-friends-person-button");
      await click(".sb-friend-link-full-profile");

      expect(state.friendProfileUserId.value).toBe(ADA);
      await expectClosed(state);

      window.history.back();
      await waitFor(() => state.notifications.isFeedOpen.value);
      expect(state.friendProfileUserId.value).toBeNull();
    } finally {
      state.os.sessionKey.value = null;
      localStorage.removeItem("sessionKey");
      vi.restoreAllMocks();
    }
  });

  describe("an update since the last visit", () => {
    const saved = JSON.stringify({
      seen: {},
      dismissed: {},
      appVersion: {
        version: "0.0.1",
        previousVersion: null,
        sinceMs: Date.now(),
      },
    });
    const start = async (embed: string | false) => {
      localStorage.setItem("sb-notifications:signed-out", saved);
      const state = await createTestSeedBibleState({ embed });
      await act(async () => state.app.hydrateFromStorage());
      return state;
    };

    it("is announced in the app", async () => {
      const state = await start(false);

      expect(state.app.currentToast.value?.key).toBe(
        NEW_NOTIFICATIONS_TOAST_KEY
      );
    });

    it.each(["minimal", "showcase", "showcase-desktop"])(
      "isn't in an embed (%s), which reads and saves nothing",
      async (embed) => {
        const state = await start(embed);

        expect(state.app.currentToast.value).toBeNull();
        expect(state.notifications.unreadCount.value).toBe(0);
        expect(localStorage.getItem("sb-notifications:signed-out")).toBe(saved);
        expect(
          localStorage.getItem("sb-notifications-announced:signed-out")
        ).toBeNull();

        act(() => state.notifications.openFeed());
        expect(feedModal(state)).toBeUndefined();
      }
    );
  });
});
