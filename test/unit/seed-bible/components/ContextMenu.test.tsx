import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuWithButton,
  closeContextMenus,
} from "@packages/seed-bible/seed-bible/components/ContextMenu/ContextMenu";

function createDomRect(partial: Partial<DOMRect> = {}): DOMRect {
  return {
    x: partial.x ?? partial.left ?? 0,
    y: partial.y ?? partial.top ?? 0,
    width: partial.width ?? 100,
    height: partial.height ?? 40,
    top: partial.top ?? 0,
    right: partial.right ?? 100,
    bottom: partial.bottom ?? 40,
    left: partial.left ?? 0,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("ContextMenu", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);

    vi.spyOn(window, "requestAnimationFrame").mockImplementation(
      (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      }
    );
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    // The menu portals directly to document.body; make sure nothing survives
    // between tests even if a test forgot to unmount cleanly.
    document.body
      .querySelectorAll('[role="menu"]')
      .forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  it("renders individual menu items", () => {
    const menuElementRef = { current: null as HTMLDivElement | null };

    act(() => {
      render(
        <ContextMenu isOpen={true} menuElementRef={menuElementRef}>
          <ContextMenuItem>Copy</ContextMenuItem>
          <ContextMenuItem>Paste</ContextMenuItem>
        </ContextMenu>,
        container
      );
    });

    const items = Array.from(container.querySelectorAll('[role="menuitem"]'));
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent?.trim()).toBe("Copy");
    expect(items[1]?.textContent?.trim()).toBe("Paste");
  });

  it("supports clicking menu items", () => {
    const menuElementRef = { current: null as HTMLDivElement | null };
    const onClick = vi.fn();

    act(() => {
      render(
        <ContextMenu isOpen={true} menuElementRef={menuElementRef}>
          <ContextMenuItem onClick={onClick}>Rename</ContextMenuItem>
        </ContextMenu>,
        container
      );
    });

    const item = container.querySelector(
      '[role="menuitem"]'
    ) as HTMLButtonElement | null;

    expect(item).not.toBeNull();

    act(() => {
      item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("supports custom CSS classes on items", () => {
    const menuElementRef = { current: null as HTMLDivElement | null };

    act(() => {
      render(
        <ContextMenu isOpen={true} menuElementRef={menuElementRef}>
          <ContextMenuItem className="custom-item">Share</ContextMenuItem>
        </ContextMenu>,
        container
      );
    });

    const item = container.querySelector('[role="menuitem"]');
    expect(item?.classList.contains("sb-context-menu-item")).toBe(true);
    expect(item?.classList.contains("custom-item")).toBe(true);
  });

  it("supports a custom CSS class on the menu", () => {
    const menuElementRef = { current: null as HTMLDivElement | null };

    act(() => {
      render(
        <ContextMenu
          isOpen={true}
          menuElementRef={menuElementRef}
          className="custom-menu"
        >
          <ContextMenuItem>Open</ContextMenuItem>
        </ContextMenu>,
        container
      );
    });

    const menu = container.querySelector('[role="menu"]');
    expect(menu?.classList.contains("sb-context-menu")).toBe(true);
    expect(menu?.classList.contains("custom-menu")).toBe(true);
  });

  it("shows menu when ContextMenuWithButton button is clicked", () => {
    act(() => {
      render(
        <ContextMenuWithButton label="More actions">
          <ContextMenuItem>Delete</ContextMenuItem>
        </ContextMenuWithButton>,
        container
      );
    });

    expect(document.body.querySelector('[role="menu"]')).toBeNull();

    const button = container.querySelector(
      ".sb-context-menu-button"
    ) as HTMLButtonElement | null;

    expect(button).not.toBeNull();

    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const menu = document.body.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.textContent).toContain("Delete");
  });

  it("positions menu to stay visible near screen sides", () => {
    act(() => {
      render(
        <div>
          <ContextMenuWithButton buttonClassName="left-trigger" label="Left">
            <ContextMenuItem>Left action</ContextMenuItem>
          </ContextMenuWithButton>
          <ContextMenuWithButton buttonClassName="right-trigger" label="Right">
            <ContextMenuItem>Right action</ContextMenuItem>
          </ContextMenuWithButton>
        </div>,
        container
      );
    });

    const anchors = Array.from(
      container.querySelectorAll(".sb-context-menu-anchor")
    ) as HTMLDivElement[];
    expect(anchors).toHaveLength(2);

    Object.defineProperty(anchors[0], "getBoundingClientRect", {
      configurable: true,
      value: vi.fn(() =>
        createDomRect({
          left: 10,
          right: 110,
          top: 0,
          bottom: 40,
          width: 100,
          height: 40,
        })
      ),
    });

    Object.defineProperty(anchors[1], "getBoundingClientRect", {
      configurable: true,
      value: vi.fn(() =>
        createDomRect({
          left: window.innerWidth - 110,
          right: window.innerWidth - 10,
          top: 0,
          bottom: 40,
          width: 100,
          height: 40,
        })
      ),
    });

    const leftButton = container.querySelector(
      ".left-trigger"
    ) as HTMLButtonElement | null;
    const rightButton = container.querySelector(
      ".right-trigger"
    ) as HTMLButtonElement | null;

    expect(leftButton).not.toBeNull();
    expect(rightButton).not.toBeNull();

    act(() => {
      leftButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const leftMenu = document.body.querySelector(
      '[role="menu"]'
    ) as HTMLDivElement | null;

    expect(leftMenu).not.toBeNull();
    // Menu is portaled to document.body and positioned in viewport-fixed
    // coordinates, so its left edge lines up with the anchor's left edge.
    expect(leftMenu?.style.left).toBe("10px");
    expect(leftMenu?.style.right).toBe("");
    // It opens below the anchor, so it grows out of its top-left corner.
    expect(leftMenu?.style.transformOrigin).toBe("left top");

    act(() => {
      rightButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const rightMenu = document.body.querySelector(
      '[role="menu"]'
    ) as HTMLDivElement | null;

    expect(rightMenu).not.toBeNull();
    // Right anchor sits at `window.innerWidth - 10`, so its right edge is
    // 10px from the viewport's right edge.
    expect(rightMenu?.style.right).toBe("10px");
    expect(rightMenu?.style.left).toBe("");
    expect(rightMenu?.style.transformOrigin).toBe("right top");
  });

  it("names its ⋮ button for screen readers", () => {
    act(() => {
      render(
        <ContextMenuWithButton label="Bookmark options">
          <ContextMenuItem>Delete</ContextMenuItem>
        </ContextMenuWithButton>,
        container
      );
    });

    const button = container.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("Bookmark options");
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("puts focus back on its button when Escape closes the menu", () => {
    act(() => {
      render(
        <ContextMenuWithButton label="More actions">
          <ContextMenuItem>Delete</ContextMenuItem>
        </ContextMenuWithButton>,
        container
      );
    });
    const button = container.querySelector("button")!;
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')!;
    menu.querySelector<HTMLElement>('[role="menuitem"]')!.focus();

    act(() => {
      menu.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  // The menu leaves for <body>, where the menu layer sits under modal
  // dialogs, so one opened from inside a dialog has to lift itself above it.
  it("lifts a menu opened inside a modal dialog above the dialog, and only then", () => {
    const openMenu = (inDialog: boolean) => {
      const menu = (
        <ContextMenuWithButton label="Note options">
          <ContextMenuItem>Edit</ContextMenuItem>
        </ContextMenuWithButton>
      );
      act(() => {
        render(
          inDialog ? (
            <div role="dialog" aria-modal="true">
              {menu}
            </div>
          ) : (
            menu
          ),
          container
        );
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            'button[aria-label="Note options"]'
          )!
          .click();
      });
      return document.body.querySelector('[role="menu"]')!;
    };

    expect(
      openMenu(true).classList.contains("sb-context-menu--over-modal")
    ).toBe(true);

    act(() => render(null, container));
    expect(
      openMenu(false).classList.contains("sb-context-menu--over-modal")
    ).toBe(false);
  });

  it("opens from a button the caller draws, such as a Create pill", () => {
    act(() => {
      render(
        <ContextMenuWithButton
          trigger={({ buttonRef, ...menu }) => (
            <button {...menu} ref={buttonRef} type="button">
              Create
            </button>
          )}
        >
          <ContextMenuItem>Playlist</ContextMenuItem>
        </ContextMenuWithButton>,
        container
      );
    });
    const button = container.querySelector("button")!;
    expect(button.textContent).toBe("Create");

    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.querySelector('[role="menu"]')?.textContent).toContain(
      "Playlist"
    );
  });

  describe("a picker with a search box and no menu items", () => {
    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.activeElement!.dispatchEvent(event);
      });
      return event;
    };

    beforeEach(() => {
      act(() => {
        render(
          <>
            <button id="behind">Behind</button>
            <ContextMenuWithButton label="Pick">
              <input id="search" />
              <button id="row1">One</button>
              <button id="row2">Two</button>
            </ContextMenuWithButton>
          </>,
          container
        );
      });
      const trigger = container.querySelector<HTMLElement>(
        ".sb-context-menu-button"
      )!;
      trigger.focus();
      act(() => trigger.click());
    });

    it("takes focus when it opens, so keys no longer act on the page behind", () => {
      expect(document.activeElement?.id).toBe("search");
    });

    it("skips rows that are kept out of the Tab order", () => {
      document.getElementById("row1")!.setAttribute("tabindex", "-1");
      tab();
      expect(document.activeElement?.id).toBe("row2");
    });

    it("gives focus back to its button when something is picked", () => {
      const trigger = container.querySelector<HTMLElement>(
        ".sb-context-menu-button"
      )!;
      act(() => {
        document.getElementById("row1")!.click();
        closeContextMenus();
      });
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });

    it("leaves focus where it is after a click elsewhere closes it", () => {
      const behind = document.getElementById("behind")!;
      act(() => {
        behind.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        behind.focus();
      });
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(behind);
    });

    it("does not pull focus back after a click on empty page closes it", () => {
      act(() => {
        document.body.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true })
        );
        (document.activeElement as HTMLElement).blur();
      });
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(document.body);
    });

    it("keeps Tab inside, wrapping at both ends, and stays open", () => {
      tab();
      expect(document.activeElement?.id).toBe("row1");
      tab();
      expect(document.activeElement?.id).toBe("row2");
      expect(tab().defaultPrevented).toBe(true);
      expect(document.activeElement?.id).toBe("search");
      tab(true);
      expect(document.activeElement?.id).toBe("row2");
      expect(document.querySelector('[role="menu"]')).not.toBeNull();
    });
  });

  describe("a picker whose filter options are a menu inside it", () => {
    function Picker() {
      const [showFilters, setShowFilters] = useState(false);
      return (
        <ContextMenuWithButton label="Pick">
          <input id="search" />
          <button id="filters" onClick={() => setShowFilters(true)}>
            Filters
          </button>
          {showFilters && (
            <div role="menu">
              <button role="menuitem" id="opt1">
                Option
              </button>
            </div>
          )}
        </ContextMenuWithButton>
      );
    }

    it("keeps Tab inside while those options show, and reaches them", () => {
      act(() => {
        render(<Picker />, container);
      });
      const trigger = container.querySelector<HTMLElement>(
        ".sb-context-menu-button"
      )!;
      trigger.focus();
      act(() => trigger.click());
      const filters = document.getElementById("filters")!;
      filters.focus();
      act(() => filters.click());
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        filters.dispatchEvent(event);
      });
      expect(document.querySelector(".sb-context-menu")).not.toBeNull();
      expect(document.activeElement?.id).toBe("opt1");
    });
  });
});
