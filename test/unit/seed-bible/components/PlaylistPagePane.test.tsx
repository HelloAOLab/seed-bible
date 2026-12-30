import { render } from "preact";
import { act } from "preact/test-utils";
import {
  EARLY_PLAYLIST_ATTR,
  PlaylistPagePane,
} from "@packages/seed-bible/seed-bible/components/PlaylistPagePane/PlaylistPagePane";
import {
  PlaylistSchema,
  type Playlist,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";

const i18nDirection = vi.hoisted(() => ({ isRtl: false }));

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager({
    get isRtl() {
      return i18nDirection.isRtl;
    },
  });
});

function makePlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return PlaylistSchema.parse({
    id: "playlist_1",
    recordName: "owner",
    authorUserId: "author-1",
    title: "Exodus Stories",
    description: "Stories from the first half of Exodus.",
    heroImageUrl: "https://example.com/cover.jpg",
    items: [
      { type: "bible-verse", ref: { bookId: "EXO", chapter: 2 } },
      { type: "html", html: "<p>Reflect</p>" },
      {
        type: "bible-verse",
        ref: { bookId: "EXO", chapter: 3, verse: 1, endVerse: 6 },
      },
    ],
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides,
  });
}

describe("PlaylistPagePane", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    i18nDirection.isRtl = false;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function renderPane(
    playlist: Playlist,
    authorName: string | null = null,
    owner?: { onEdit: () => void; onDelete: () => void },
    isSaved = false,
    /** Given when the user is partway through the playlist. */
    onContinue?: () => void,
    progress: { resumeItemIndex?: number; progressLoading?: boolean } = {}
  ) {
    const onStart = vi.fn();
    const onBack = vi.fn();
    const onSave = vi.fn();
    const onShare = vi.fn();
    act(() => {
      render(
        <PlaylistPagePane
          playlist={playlist}
          authorName={authorName}
          resolveBookName={(bookId) => (bookId === "EXO" ? "Exodus" : bookId)}
          onStart={onStart}
          onBack={onBack}
          isSaved={isSaved}
          onSave={onSave}
          onShare={onShare}
          {...owner}
          {...(onContinue ? { onContinue } : {})}
          {...progress}
        />,
        container
      );
    });
    const click = (selector: string) =>
      act(() => {
        container
          .querySelector(selector)!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    return { onStart, onBack, onSave, onShare, click };
  }

  describe("its header's actions", () => {
    const menuButton = () =>
      container.querySelector<HTMLButtonElement>(
        '.sb-playlist-page-header [aria-label="Playlist options"]'
      );
    const menuItem = (label: string) =>
      Array.from(
        document.querySelectorAll<HTMLElement>(".sb-context-menu-item")
      ).find((item) => item.textContent?.includes(label));

    it("offers Save playlist with an empty star when it isn't saved", () => {
      const { onSave, click } = renderPane(makePlaylist());

      const star = container.querySelector(
        '.sb-playlist-page-header [aria-label="Save playlist"]'
      );
      expect(star?.querySelector("svg")?.getAttribute("fill")).toBe("none");

      click('.sb-playlist-page-header [aria-label="Save playlist"]');

      expect(onSave).toHaveBeenCalledTimes(1);
    });

    it("offers Edit save with a filled star once it's saved", () => {
      const { onSave, click } = renderPane(
        makePlaylist(),
        null,
        undefined,
        true
      );

      const star = container.querySelector(
        '.sb-playlist-page-header [aria-label="Edit save"]'
      );
      expect(star?.querySelector("svg")?.getAttribute("fill")).toBe(
        "currentColor"
      );
      expect(
        container.querySelector('[aria-label="Save playlist"]')
      ).toBeNull();

      click('.sb-playlist-page-header [aria-label="Edit save"]');

      expect(onSave).toHaveBeenCalledTimes(1);
    });

    // A dashed star means "not saved yet", the same as the reader's empty
    // bookmark and save buttons.
    it("dashes the star only while the playlist isn't saved", () => {
      const starDashes = () =>
        container
          .querySelector(".sb-playlist-page-save svg")!
          .getAttribute("stroke-dasharray");

      renderPane(makePlaylist());
      expect(starDashes()).not.toBeNull();

      renderPane(makePlaylist(), null, undefined, true);
      expect(starDashes()).toBeNull();
    });

    it("offers Share, which opens the playlist's share sheet", () => {
      const { onShare, click } = renderPane(makePlaylist());

      click('.sb-playlist-page-header [aria-label="Share"]');

      expect(onShare).toHaveBeenCalledTimes(1);
    });

    it("has no menu for someone who doesn't own the playlist", () => {
      renderPane(makePlaylist());

      expect(menuButton()).toBeNull();
    });

    it("gives the playlist's owner a menu to edit or delete it", () => {
      const onEdit = vi.fn();
      const onDelete = vi.fn();
      renderPane(makePlaylist(), null, { onEdit, onDelete });

      act(() => menuButton()!.click());
      act(() => menuItem("Edit")!.click());
      expect(onEdit).toHaveBeenCalledTimes(1);

      act(() => menuButton()!.click());
      act(() => menuItem("Delete")!.click());
      expect(onDelete).toHaveBeenCalledTimes(1);
    });
  });

  it("takes the early mark off the page once it can answer taps itself", () => {
    document.documentElement.setAttribute(EARLY_PLAYLIST_ATTR, "signed-in");
    renderPane(makePlaylist());
    expect(document.documentElement.hasAttribute(EARLY_PLAYLIST_ATTR)).toBe(
      false
    );
  });

  it("puts the title under the cover, out of the header's way", () => {
    renderPane(makePlaylist());

    const title = container.querySelector(".sb-playlist-page-title")!;
    expect(
      container.querySelector(".sb-playlist-page-header")?.textContent
    ).not.toContain("Exodus Stories");
    const cover = container.querySelector(".sb-playlist-page-body img")!;
    expect(
      cover.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("shows the playlist's title, cover, author, description and items", () => {
    renderPane(makePlaylist(), "Ruth");

    expect(
      container.querySelector(".sb-playlist-page-title")?.textContent
    ).toBe("Exodus Stories");
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://example.com/cover.jpg"
    );
    expect(container.textContent).toContain("By Ruth");
    expect(container.textContent).toContain(
      "Stories from the first half of Exodus."
    );
    expect(container.textContent).toContain("3 items");
    expect(
      [...container.querySelectorAll(".sb-playlist-page-item")].map(
        (item) => item.querySelector(".sb-discover-item-title")?.textContent
      )
    ).toEqual(["Exodus 2", "HTML snippet", "Exodus 3:1-6"]);
  });

  it("shows the total time beside the item count, and each item's time", () => {
    renderPane(
      makePlaylist({
        items: [
          {
            type: "bible-verse",
            ref: { bookId: "EXO", chapter: 2 },
            minutes: 5,
          },
          { type: "html", html: "<p>Reflect</p>" },
        ],
      })
    );

    // A step with no estimate counts as a minute.
    expect(
      container.querySelector(".sb-playlist-page-count")?.textContent
    ).toBe("2 items · ~6 min");
    expect(
      [...container.querySelectorAll(".sb-playlist-page-item")].map(
        (item) =>
          item.querySelector(".sb-playlist-page-item-minutes")?.textContent ??
          null
      )
    ).toEqual(["5 min", "1 min"]);
  });

  it("keeps the Start button outside the scrolling item list", () => {
    renderPane(makePlaylist());

    const start = container.querySelector(".sb-playlist-page-start");
    expect(start?.textContent).toBe("Start Reading");
    expect(start?.closest(".sb-playlist-page-body")).toBeNull();
    expect(
      container.querySelector(".sb-playlist-page-body .sb-playlist-page-item")
    ).not.toBeNull();
  });

  it("starts the playlist from Start, and leaves from Back", () => {
    const { onStart, onBack, click } = renderPane(makePlaylist());

    click(".sb-playlist-page-start");
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();

    click(".sb-playlist-page-back");
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("offers to continue, or start over, when the user is partway through", () => {
    const onContinue = vi.fn();
    const { onStart, click } = renderPane(
      makePlaylist(),
      null,
      undefined,
      false,
      onContinue
    );

    expect(
      Array.from(
        container.querySelectorAll(".sb-playlist-page-footer button")
      ).map((button) => button.textContent)
    ).toEqual(["Start over", "Continue Reading"]);

    click(".sb-playlist-page-start");
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();

    click(".sb-playlist-page-start-secondary");
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("highlights the item the user is partway through", () => {
    renderPane(makePlaylist(), null, undefined, false, vi.fn(), {
      resumeItemIndex: 1,
    });

    const rows = Array.from(
      container.querySelectorAll(".sb-playlist-page-item")
    );
    expect(rows.map((row) => row.getAttribute("aria-current"))).toEqual([
      null,
      "step",
      null,
    ]);
    expect(
      rows.map((row) => row.classList.contains("sb-playlist-step-row--current"))
    ).toEqual([false, true, false]);
  });

  it("waits to say Start Reading until it knows whether the user is partway through", () => {
    const { onStart } = renderPane(
      makePlaylist(),
      null,
      undefined,
      false,
      undefined,
      { progressLoading: true }
    );

    const start = container.querySelector<HTMLButtonElement>(
      ".sb-playlist-page-start"
    )!;
    expect(start.getAttribute("aria-busy")).toBe("true");
    expect(start.querySelector(".sb-spinner")).not.toBeNull();
    expect(start.disabled).toBe(true);
    act(() => start.click());
    expect(onStart).not.toHaveBeenCalled();
  });

  describe("before the app has loaded", () => {
    const hrefs = () =>
      Array.from(
        container.querySelectorAll(
          ".sb-playlist-page-start, .sb-playlist-page-start-secondary"
        )
      ).map((el) => [el.textContent, el.getAttribute("href")]);

    function renderWithLinks(
      props: {
        onContinue?: () => void;
        progressLoading?: boolean;
      } = {}
    ) {
      const onStart = vi.fn();
      act(() => {
        render(
          <PlaylistPagePane
            playlist={makePlaylist()}
            authorName={null}
            resolveBookName={(bookId) => bookId}
            onStart={onStart}
            startHref="/en/playlist/x/1"
            continueHref="/en/playlist/x/3"
            onBack={vi.fn()}
            isSaved={false}
            onSave={vi.fn()}
            onShare={vi.fn()}
            {...props}
          />,
          container
        );
      });
      return onStart;
    }

    it("links Start Reading to the first step, and still starts it in the app", () => {
      const onStart = renderWithLinks();
      expect(hrefs()).toEqual([["Start Reading", "/en/playlist/x/1"]]);

      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        container
          .querySelector(".sb-playlist-page-start")!
          .dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
      expect(onStart).toHaveBeenCalledTimes(1);
    });

    it("links each button to its own step when partway through", () => {
      renderWithLinks({ onContinue: vi.fn() });
      expect(hrefs()).toEqual([
        ["Start over", "/en/playlist/x/1"],
        ["Continue Reading", "/en/playlist/x/3"],
      ]);
    });

    it("isn't a link while the user's progress is unknown", () => {
      renderWithLinks({ progressLoading: true });
      expect(
        container.querySelector(".sb-playlist-page-start")!.hasAttribute("href")
      ).toBe(false);
    });
  });

  it("only offers Start Reading when the user isn't partway through", () => {
    renderPane(makePlaylist());

    expect(
      Array.from(
        container.querySelectorAll(".sb-playlist-page-footer button")
      ).map((button) => button.textContent)
    ).toEqual(["Start Reading"]);
  });

  it("can't be started when it has no items", () => {
    renderPane(makePlaylist({ items: [] }));

    const start = container.querySelector<HTMLButtonElement>(
      ".sb-playlist-page-start"
    );
    expect(start?.disabled).toBe(true);
    expect(container.textContent).toContain("0 items");
  });

  it("leaves out the cover, author and description when it has none", () => {
    renderPane(makePlaylist({ heroImageUrl: null, description: "  " }));

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".sb-playlist-page-author")).toBeNull();
    expect(container.querySelector(".sb-playlist-page-description")).toBeNull();
  });

  it("names an untitled playlist", () => {
    renderPane(makePlaylist({ title: null }));

    expect(
      container.querySelector(".sb-playlist-page-title")?.textContent
    ).toBe("Untitled playlist");
  });

  // The header is mirrored in RTL, putting Back on the right, so it points
  // right.
  it("points Back the other way in RTL languages", () => {
    i18nDirection.isRtl = true;

    renderPane(makePlaylist());

    expect(container.querySelector(".sb-playlist-page-back")?.textContent).toBe(
      "arrow_forward"
    );
  });
});
