import type { Mock } from "vitest";
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import {
  setupFriendLinks,
  type FriendLinkDeps,
} from "@packages/seed-bible/seed-bible/components/FriendsPane/FriendLinkPrompts";
import {
  createFriendsManager,
  type FriendsManager,
} from "@packages/seed-bible/seed-bible/managers/FriendsManager";
import type {
  LoginManager,
  UserProfile,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { FriendLinkSeed } from "@packages/seed-bible/seed-bible/managers/FriendLinkPreviewLoader";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  fail,
  fakeSharedPermissions,
  ME,
} from "../testUtils/fakeSharedPermissions";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const ADA_ID = "11111111-1111-4111-8111-111111111111";

describe("friend links", () => {
  let dialog: HTMLDivElement;
  let userId: Signal<string | null>;
  let signInSucceeds: boolean;
  let login: LoginManager;
  /** Overrides the default profiles; null means no account has the ID. */
  let profiles: Record<string, UserProfile | null>;
  let server: ReturnType<typeof fakeSharedPermissions>;
  let friends: FriendsManager;
  let currentUrl: Signal<URL>;
  let updateQueryParams: ReturnType<typeof vi.fn>;
  let toast: Mock<(message: string) => void>;
  let openModalId: string | null;
  let friendLinkPreview: FriendLinkDeps["friendLinkPreview"];
  let openFriendProfile: Mock<(userId: string) => void>;

  const deps = (): FriendLinkDeps => ({
    navigation: {
      currentUrl,
      updateQueryParams,
    } as unknown as FriendLinkDeps["navigation"],
    login,
    friends,
    toast,
    friendLinkPreview,
    openFriendProfile,
    // Renders whichever prompt is open into `dialog`, as the app's modal host
    // would, so tests can read it and click it.
    modals: {
      openModal: (modal) => {
        openModalId = modal.id ?? "modal";
        const content = modal.content as () => VNode;
        act(() => render(content(), dialog));
        return openModalId;
      },
      closeModal: (id) => {
        if (id === openModalId) {
          openModalId = null;
          act(() => render(null, dialog));
        }
      },
    },
  });

  /** Lets an action and the refresh it starts finish (see FriendsPane.test). */
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    }
    await vi.waitFor(() => expect(friends.isLoading.value).toBe(false));
    await act(async () => {});
  };

  const openWith = async (query: string) => {
    currentUrl.value = new URL(`https://seedbible.test/${query}`);
    await act(() => setupFriendLinks(deps()));
    await settle();
  };

  const text = () => dialog.textContent ?? "";
  const button = (label: string) =>
    Array.from(dialog.querySelectorAll("button")).find(
      (el) => el.textContent === label
    ) as HTMLButtonElement | undefined;
  const click = async (label: string) => {
    const el = button(label);
    expect(el, `a "${label}" button`).toBeDefined();
    await act(async () => el!.click());
    await settle();
  };

  beforeEach(() => {
    dialog = document.createElement("div");
    document.body.appendChild(dialog);
    userId = signal<string | null>(ME);
    signInSucceeds = true;
    profiles = {};
    login = {
      userId,
      login: vi.fn(async () => {
        if (signInSucceeds) {
          userId.value = ME;
        }
        return null;
      }),
      getPublicProfile: vi.fn(async (id: string) =>
        id in profiles
          ? profiles[id]
          : { name: id === ADA_ID ? "Ada" : "", pictureUrl: null }
      ),
    } as unknown as LoginManager;
    const os = CasualOSManager();
    server = fakeSharedPermissions(os, () => userId.peek());
    friends = createFriendsManager(os, login);
    currentUrl = signal(new URL("https://seedbible.test/"));
    updateQueryParams = vi.fn();
    toast = vi.fn<(message: string) => void>();
    openModalId = null;
    openFriendProfile = vi.fn<(userId: string) => void>();
    // A loader with nothing loaded, so the prompt reads the profile itself.
    friendLinkPreview = {
      result: signal<FriendLinkSeed | null>(null),
      initialLoadPromise: Promise.resolve(),
    };
  });

  afterEach(() => {
    render(null, dialog);
    dialog.remove();
    friends.dispose();
  });

  it("does nothing without a friend link", async () => {
    await openWith("?sessionId=abc");

    expect(openModalId).toBeNull();
    expect(updateQueryParams).not.toHaveBeenCalled();
  });

  it("clears the link from the URL without adding a history entry", async () => {
    await openWith(`?addFriend=${ADA_ID}`);

    expect(updateQueryParams).toHaveBeenCalledWith(
      { addFriend: null, friendRequest: null },
      true
    );
  });

  describe("?addFriend=", () => {
    it("asks before sending, then sends a request", async () => {
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain("Send Ada a friend request?");
      expect(server.rows).toEqual([]);

      await click("Send request");

      expect(server.rows).toMatchObject([
        { requestingUserId: ME, targetUserId: ADA_ID, status: "requested" },
      ]);
      expect(toast).toHaveBeenCalledWith("Friend request sent to Ada.");
      expect(openModalId).toBeNull();
    });

    it("keeps showing the question while the request is sent", async () => {
      await openWith(`?addFriend=${ADA_ID}`);
      // Hold the refresh that follows sending: while it's in flight the
      // friends lists report loading, which the prompt mustn't redraw from.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const listRecords = server.spies.listRecords.getMockImplementation()!;
      server.spies.listRecords.mockImplementationOnce(async () => {
        await gate;
        return listRecords();
      });

      await act(async () => button("Send request")!.click());
      for (let i = 0; i < 3; i++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      }

      expect(friends.isLoading.value).toBe(true);
      expect(text()).toContain("Send Ada a friend request?");
      expect(text()).not.toContain("Loading");

      release();
      await settle();
      expect(openModalId).toBeNull();
    });

    // Coming back to the app re-reads the lists; someone with no friends
    // shouldn't see the question swapped for "Loading…" each time.
    it("keeps showing the question while the lists refresh in the background", async () => {
      await openWith(`?addFriend=${ADA_ID}`);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const listRecords = server.spies.listRecords.getMockImplementation()!;
      server.spies.listRecords.mockImplementationOnce(async () => {
        await gate;
        return listRecords();
      });

      const refreshing = friends.refresh();
      await act(async () => {});
      expect(friends.isLoading.value).toBe(true);
      expect(text()).toContain("Send Ada a friend request?");
      expect(button("Send request")).toBeDefined();

      release();
      await act(() => refreshing);
    });

    it("shows where they are and what they wrote about themselves", async () => {
      profiles[ADA_ID] = {
        name: "Ada",
        location: "London",
        description: "Reads a psalm every morning.",
      };
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain("London");
      expect(text()).toContain("Reads a psalm every morning.");
      expect(text()).not.toContain("hasn't set up");
    });

    it("says so kindly when they haven't set up their profile", async () => {
      profiles[ADA_ID] = { name: "" };
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain("This person hasn't set up their profile yet.");
      // They can still be added.
      expect(button("Send request")).toBeDefined();
    });

    it("explains a link that matches no account, without offering to send", async () => {
      profiles[ADA_ID] = null;
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain(
        "This friend link doesn't match anyone's account."
      );
      expect(button("Send request")).toBeUndefined();
    });

    it("doesn't ask a signed-out visitor to sign in for a link that matches no account", async () => {
      userId.value = null;
      profiles[ADA_ID] = null;
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain(
        "This friend link doesn't match anyone's account."
      );
      expect(button("Log in")).toBeUndefined();
    });

    it("still offers to send when the profile can't be read", async () => {
      vi.mocked(login.getPublicProfile).mockRejectedValue(new Error("offline"));
      await openWith(`?addFriend=${ADA_ID}`);

      expect(button("Send request")).toBeDefined();
      expect(text()).not.toContain("hasn't set up");
    });

    // A visitor signs in from the link, and the lists fail to load just then,
    // so the prompt offers Send. Sending reads the lists first, and finds out.
    const signInWhileListsFailToLoad = async () => {
      userId.value = null;
      server.spies.listRecords
        .mockRejectedValueOnce(new Error("offline"))
        .mockRejectedValueOnce(new Error("offline"));
      await openWith(`?addFriend=${ADA_ID}`);
      await click("Log in");
      expect(text()).toContain("Send Ada a friend request?");
    };

    it("says so when sending finds they're already friends", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      server.friendsWith(ADA_ID);
      await signInWhileListsFailToLoad();

      await click("Send request");

      expect(toast).toHaveBeenCalledWith("You're already friends with Ada.");
      expect(openModalId).toBeNull();
      consoleError.mockRestore();
    });

    it("says so when sending finds a request already waiting on them", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      server.requestTo(ADA_ID);
      await signInWhileListsFailToLoad();

      await click("Send request");

      expect(toast).toHaveBeenCalledWith(
        "You've already sent Ada a friend request."
      );
      expect(server.rows.filter((r) => r.status === "requested")).toHaveLength(
        1
      );
      consoleError.mockRestore();
    });

    it("says so when sending fails, and stays open to try again", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      await openWith(`?addFriend=${ADA_ID}`);
      server.spies.request.mockResolvedValueOnce(fail("server_error") as never);

      await click("Send request");

      expect(toast).toHaveBeenCalledWith(
        "Couldn't send the request. Try again."
      );
      expect(server.rows).toEqual([]);
      expect(openModalId).not.toBeNull();
      expect(button("Send request")!.disabled).toBe(false);
      consoleError.mockRestore();
    });

    it("sends nothing when the user cancels", async () => {
      await openWith(`?addFriend=${ADA_ID}`);

      await click("Cancel");

      expect(server.rows).toEqual([]);
      expect(openModalId).toBeNull();
    });

    it("recognises the user's own link", async () => {
      await openWith(`?addFriend=${ME}`);

      expect(text()).toContain("This is your own friend link.");
      expect(button("Send request")).toBeUndefined();
    });

    it("explains a link mangled in copying, without asking the server", async () => {
      await openWith(`?addFriend=${ADA_ID.slice(0, 20)}`);

      expect(text()).toContain(
        "This friend link doesn't match anyone's account."
      );
      expect(button("Send request")).toBeUndefined();
      expect(login.getPublicProfile).not.toHaveBeenCalled();
    });

    it("recognises the user's own link in capitals", async () => {
      await openWith(`?addFriend=${ME.toUpperCase()}`);

      expect(text()).toContain("This is your own friend link.");
      expect(button("Send request")).toBeUndefined();
    });

    it("sends the request to the account a link in capitals names", async () => {
      const bethId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";

      await openWith(`?addFriend=${bethId.toUpperCase()}`);
      await click("Send request");

      expect(server.rows).toMatchObject([
        { requestingUserId: ME, targetUserId: bethId, status: "requested" },
      ]);
    });

    it("says so when they're already friends", async () => {
      server.friendsWith(ADA_ID);
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain("You're already friends with Ada.");
      expect(button("Send request")).toBeUndefined();
    });

    it("says so when a request is already waiting on them", async () => {
      server.requestTo(ADA_ID);
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain("You've already sent Ada a friend request.");
    });

    it("offers to accept when they've already asked", async () => {
      server.requestFrom(ADA_ID);
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain("Ada has already sent you a friend request.");
      await click("Accept");

      expect(friends.friendIds.value).toEqual([ADA_ID]);
      expect(toast).toHaveBeenCalledWith("You're now friends with Ada.");
    });

    // Same wording as answering from the Friends screen or the profile card.
    it("says when their request expired before it was accepted", async () => {
      const request = server.requestFrom(ADA_ID);
      await openWith(`?addFriend=${ADA_ID}`);
      request.expireTimeMs = Date.now() - 1;

      await click("Accept");

      expect(toast).toHaveBeenCalledWith("That request has expired.");
    });

    it("says so when accepting fails, and stays open to try again", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      server.requestFrom(ADA_ID);
      await openWith(`?addFriend=${ADA_ID}`);
      server.spies.accept.mockResolvedValueOnce(fail("server_error") as never);

      await click("Accept");

      expect(toast).toHaveBeenCalledWith(
        "Couldn't answer the request. Try again."
      );
      expect(openModalId).not.toBeNull();
      expect(button("Accept")!.disabled).toBe(false);
      consoleError.mockRestore();
    });

    it("signs a signed-out visitor in first, then carries on", async () => {
      userId.value = null;
      await openWith(`?addFriend=${ADA_ID}`);

      expect(text()).toContain("Sign in to send Ada a friend request.");
      await click("Log in");

      expect(login.login).toHaveBeenCalled();
      expect(text()).toContain("Send Ada a friend request?");
    });

    it("stays closed if the visitor doesn't sign in", async () => {
      userId.value = null;
      signInSucceeds = false;
      await openWith(`?addFriend=${ADA_ID}`);

      await click("Log in");

      expect(openModalId).toBeNull();
    });

    describe("with the profile the friend link loader already has", () => {
      const loaderWith = (loaded: FriendLinkSeed | null) => {
        friendLinkPreview = {
          result: signal(loaded),
          initialLoadPromise: Promise.resolve(),
        };
      };

      it("shows that profile without reading it again", async () => {
        loaderWith({
          userId: ADA_ID,
          profile: { name: "Ada Lovelace", location: "London" },
        });
        await openWith(`?addFriend=${ADA_ID}`);

        expect(text()).toContain("Send Ada Lovelace a friend request?");
        expect(text()).toContain("London");
        expect(login.getPublicProfile).not.toHaveBeenCalledWith(ADA_ID);
      });

      it("explains a link the loader found matches no account, without reading it again", async () => {
        loaderWith({ userId: ADA_ID, profile: null });
        await openWith(`?addFriend=${ADA_ID}`);

        expect(text()).toContain(
          "This friend link doesn't match anyone's account."
        );
        expect(button("Send request")).toBeUndefined();
        expect(login.getPublicProfile).not.toHaveBeenCalledWith(ADA_ID);
      });

      it("reads the profile itself when the loader has someone else's", async () => {
        loaderWith({
          userId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
          profile: { name: "Beth" },
        });
        await openWith(`?addFriend=${ADA_ID}`);

        expect(login.getPublicProfile).toHaveBeenCalledWith(ADA_ID);
        expect(text()).toContain("Send Ada a friend request?");
        expect(text()).not.toContain("Beth");
      });

      it("reads the profile itself when the loader couldn't load it", async () => {
        loaderWith(null);
        await openWith(`?addFriend=${ADA_ID}`);

        expect(login.getPublicProfile).toHaveBeenCalledWith(ADA_ID);
        expect(text()).toContain("Send Ada a friend request?");
      });

      it("waits for a load already in flight instead of starting a second one", async () => {
        const loaded = signal<FriendLinkSeed | null>(null);
        let finishLoad!: () => void;
        friendLinkPreview = {
          result: loaded,
          initialLoadPromise: new Promise<void>(
            (resolve) => (finishLoad = resolve)
          ),
        };
        currentUrl.value = new URL(
          `https://seedbible.test/?addFriend=${ADA_ID}`
        );

        const opening = setupFriendLinks(deps());
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(openModalId).toBeNull();

        await act(async () => {
          loaded.value = { userId: ADA_ID, profile: { name: "Ada Lovelace" } };
          finishLoad();
          await opening;
        });
        await settle();

        expect(text()).toContain("Send Ada Lovelace a friend request?");
        expect(login.getPublicProfile).not.toHaveBeenCalledWith(ADA_ID);
      });
    });
  });

  describe("the way to their full profile", () => {
    const fullProfileButton = () =>
      dialog.querySelector<HTMLButtonElement>(
        'button[aria-label="View Ada\'s full profile"]'
      );

    it.each([
      ["someone you could send a request", () => {}],
      ["a friend", () => server.friendsWith(ADA_ID)],
      ["someone who already asked you", () => server.requestFrom(ADA_ID)],
      ["someone you already asked", () => server.requestTo(ADA_ID)],
    ])(
      "is offered from an add-friend link for %s, and closes the prompt",
      async (_, connect) => {
        connect();
        await openWith(`?addFriend=${ADA_ID}`);

        await act(async () => fullProfileButton()?.click());

        expect(openFriendProfile).toHaveBeenCalledWith(ADA_ID);
        expect(openModalId).toBeNull();
      }
    );

    it("isn't offered from the user's own add-friend link", async () => {
      await openWith(`?addFriend=${ME}`);

      expect(text()).toContain("This is your own friend link.");
      expect(text()).not.toContain("View full profile");
    });

    it("is offered from a friend request link, to whoever sent it", async () => {
      const request = server.requestFrom(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);

      await act(async () => fullProfileButton()?.click());

      expect(openFriendProfile).toHaveBeenCalledWith(ADA_ID);
      expect(openModalId).toBeNull();
    });

    it("is offered to the sender opening their own request link", async () => {
      const request = server.requestTo(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);
      await vi.waitFor(() => expect(fullProfileButton()).not.toBeNull());

      await act(async () => fullProfileButton()?.click());

      expect(openFriendProfile).toHaveBeenCalledWith(ADA_ID);
    });
  });

  describe("?friendRequest=", () => {
    it("says so when answering fails, and stays open to try again", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const request = server.requestFrom(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);
      server.spies.accept.mockResolvedValueOnce(fail("server_error") as never);

      await click("Accept");

      expect(toast).toHaveBeenCalledWith(
        "Couldn't answer the request. Try again."
      );
      expect(friends.friendIds.value).toEqual([]);
      expect(openModalId).not.toBeNull();
      expect(button("Accept")!.disabled).toBe(false);
      consoleError.mockRestore();
    });

    it("shows who sent it and accepts it", async () => {
      const request = server.requestFrom(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);

      expect(text()).toContain("Ada wants to be friends.");
      await click("Accept");

      expect(friends.friendIds.value).toEqual([ADA_ID]);
      expect(toast).toHaveBeenCalledWith("You're now friends with Ada.");
      expect(openModalId).toBeNull();
    });

    it("shows where the sender is and what they wrote about themselves", async () => {
      profiles[ADA_ID] = {
        name: "Ada",
        location: "London",
        description: "Reads a psalm every morning.",
      };
      const request = server.requestFrom(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);
      // The sender's profile loads after the request list does.
      await vi.waitFor(() => expect(text()).toContain("London"));

      expect(text()).toContain("Reads a psalm every morning.");
    });

    it("declines it", async () => {
      const request = server.requestFrom(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);

      await click("Decline");

      expect(request.status).toBe("rejected");
      expect(friends.friendIds.value).toEqual([]);
      expect(toast).toHaveBeenCalledWith("Declined Ada's friend request.");
    });

    it("explains when the request isn't there to answer", async () => {
      // Answered already, so it's no longer pending.
      const request = server.requestFrom(ADA_ID, { status: "rejected" });
      await openWith(`?friendRequest=${request.id}`);

      expect(text()).toContain("This friend request isn't available.");
      expect(button("Accept")).toBeUndefined();
    });

    it("says when the requests couldn't be loaded, and tries again on request", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      userId.value = null;
      const request = server.requestFrom(ADA_ID);
      const listRecords = server.spies.listRecords.getMockImplementation()!;
      server.spies.listRecords.mockRejectedValue(new Error("offline"));
      await openWith(`?friendRequest=${request.id}`);
      await click("Log in");

      expect(text()).toContain("Couldn't load your friend requests.");
      expect(text()).not.toContain("isn't available");

      // Still offline: it says so again, and can be tried once more.
      await click("Try again");
      expect(text()).toContain("Couldn't load your friend requests.");

      server.spies.listRecords.mockImplementation(listRecords);
      await click("Try again");
      expect(text()).toContain("Ada wants to be friends.");
      consoleError.mockRestore();
    });

    it("keeps saying a request isn't available while the lists refresh", async () => {
      const request = server.requestFrom(ADA_ID, { status: "rejected" });
      await openWith(`?friendRequest=${request.id}`);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const listRecords = server.spies.listRecords.getMockImplementation()!;
      server.spies.listRecords.mockImplementationOnce(async () => {
        await gate;
        return listRecords();
      });

      const refreshing = friends.refresh();
      await act(async () => {});
      expect(friends.isLoading.value).toBe(true);
      expect(text()).toContain("This friend request isn't available.");

      release();
      await act(() => refreshing);
    });

    it("tells the sender the link is for the person they asked", async () => {
      const request = server.requestTo(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);
      // Their name comes from the profile, which loads after the lists.
      await vi.waitFor(() =>
        expect(text()).toContain(
          "This is the link to your friend request to Ada."
        )
      );

      expect(text()).not.toContain("isn't available");
      expect(button("Accept")).toBeUndefined();
    });

    it("signs a signed-out visitor in, then shows the request", async () => {
      userId.value = null;
      const request = server.requestFrom(ADA_ID);
      await openWith(`?friendRequest=${request.id}`);

      expect(text()).toContain("Sign in to see this friend request.");
      await click("Log in");

      expect(text()).toContain("Ada wants to be friends.");
    });
  });
});
