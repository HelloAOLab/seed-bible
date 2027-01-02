import "./ContextMenu.css";
import { signal, useSignal } from "@preact/signals";
import {
  type ComponentChild,
  type ComponentChildren,
  type ComponentProps,
  type JSX,
  type Ref,
  type Signalish,
} from "preact";
import type { MutableRef } from "preact/hooks";
import {
  handleMenuTriggerKeyDown,
  handleVerticalListKeyNav,
} from "../../app/keyboardNav";

import { useEffect, useRef } from "preact/hooks";
import { createPortal } from "preact/compat";
import {
  IconButton,
  type IconButtonLook,
  type IconButtonSize,
} from "../IconButton/IconButton";
import { usePopover } from "../Popover/Popover";

const activeContextMenuId = signal<string | null>(null);
let nextContextMenuId = 0;

function joinClassNames(
  ...classNames: Array<Signalish<string | undefined> | undefined>
) {
  return classNames
    .filter(Boolean)
    .map((className) =>
      typeof className === "string" ? className : className?.value
    )
    .join(" ");
}

export function closeContextMenus() {
  activeContextMenuId.value = null;
}

function ContextMenuInner({
  children,
  className,
  onKeyDown,
  elementRef,
  ...props
}: {
  elementRef: MutableRef<HTMLDivElement | null>;
  children: ComponentChildren;
} & ComponentProps<"div">) {
  const ref = elementRef;
  // const ref = useRef<HTMLDivElement | null>(null);

  // Auto-focus the first menu item when the menu mounts. The menu is
  // remounted on each open (since `ContextMenu` returns null when
  // `isOpen` is false), so this fires for every open.
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    if (container.contains(document.activeElement)) return;
    const first = container.querySelector<HTMLElement>(
      '[role="menuitem"]:not([disabled]),[role="menuitemradio"]:not([disabled]),[role="menuitemcheckbox"]:not([disabled])'
    );
    // A picker with a search box and a list has no menu items; it still
    // takes focus, so the keys that follow act on it and not on the page.
    (
      first ??
      container.querySelector<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )
    )?.focus();
  }, []);

  return (
    <div
      ref={ref}
      className={joinClassNames("sb-context-menu", className)}
      role="menu"
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        handleVerticalListKeyNav(event, event.currentTarget);
      }}
      {...props}
    >
      {children}
    </div>
  );
}

export function ContextMenu({
  isOpen,
  menuElementRef,
  ...props
}: {
  isOpen: boolean;
  children: ComponentChildren;
  menuElementRef: MutableRef<HTMLDivElement | null>;
} & ComponentProps<"div">) {
  if (!isOpen) {
    return null;
  }
  return <ContextMenuInner elementRef={menuElementRef} {...props} />;
}

export function ContextMenuItem({
  children,
  className,
  onClick,
  ...props
}: {
  children: ComponentChildren;
} & ComponentProps<"button">) {
  return (
    <button
      className={joinClassNames("sb-context-menu-item", className)}
      role="menuitem"
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          closeContextMenus();
        }
      }}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * What a menu's own button needs so it opens the menu: spread it onto a
 * `Button` (which takes `buttonRef`), or onto a `<button>` with
 * `ref={buttonRef}`.
 */
export type ContextMenuTriggerProps = {
  buttonRef: Ref<HTMLButtonElement>;
  className: string;
  disabled?: boolean;
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
  onClick: (event: JSX.TargetedMouseEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: JSX.TargetedKeyboardEvent<HTMLButtonElement>) => void;
};

export type ContextMenuWithButtonProps = {
  children: ComponentChildren;
  anchorClassName?: string;
  menuClassName?: string;
  /** Extra classes for the button that opens the menu, for placement. */
  buttonClassName?: string;
  disabled?: boolean;
  /** Runs before the menu opens or closes; `preventDefault()` keeps it as it is. */
  onClick?: (event: JSX.TargetedMouseEvent<HTMLButtonElement>) => void;
  onKeyDown?: (event: JSX.TargetedKeyboardEvent<HTMLButtonElement>) => void;
} & (
  | {
      /** What the menu is for, for screen readers and the tooltip: "Bookmark options". */
      label: string;
      /** A Material Symbols name or an icon element. Defaults to ⋮ (`more_vert`). */
      icon?: string | ComponentChild;
      /** IconButton's size; sm (28px) by default, for a row's ⋮. */
      size?: IconButtonSize;
      look?: IconButtonLook;
      trigger?: undefined;
    }
  | {
      /**
       * Draws the button yourself, for a menu opened from text or a row (a
       * "+ Create" pill) rather than an icon. Spread the props onto it.
       */
      trigger: (props: ContextMenuTriggerProps) => ComponentChild;
      label?: undefined;
      icon?: undefined;
      size?: undefined;
      look?: undefined;
    }
);

/** A menu opened by its own button: an IconButton (⋮ by default), or a button you draw with `trigger`. */
export function ContextMenuWithButton({
  children,
  anchorClassName,
  buttonClassName,
  menuClassName,
  disabled,
  onClick,
  onKeyDown,
  ...button
}: ContextMenuWithButtonProps) {
  const menuId = useSignal("");
  const menuRef = useRef<HTMLDivElement | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  if (!menuId.value) {
    nextContextMenuId += 1;
    menuId.value = `context-menu-${nextContextMenuId}`;
  }

  const setIsOpen = (nextIsOpen: boolean) => {
    activeContextMenuId.value = nextIsOpen ? menuId.value : null;
  };

  const currentIsOpen = activeContextMenuId.value === menuId.value;

  // Positioned, and closed by Escape, Tab or a press outside, by `usePopover`.
  // The menu is portaled to <body>, so an ancestor's `overflow: hidden` or
  // scroll area can't clip it.
  const { style: menuStyle } = usePopover({
    open: currentIsOpen,
    anchorRef,
    contentRef: menuRef,
    onClose: () => setIsOpen(false),
    returnFocusRef: triggerRef,
    // A menu of actions closes on Tab; one holding a search box and a list
    // (no menu items) is worked in, so Tab stays inside it.
    // Only the menu's own items count, not those of a menu inside it (a
    // picker's filter options).
    trapTab: () =>
      !Array.from(
        menuRef.current?.querySelectorAll('[role^="menuitem"]') ?? []
      ).some((el) => el.closest('[role="menu"]') === menuRef.current),
  });

  // Picking something closes the menu and removes the control that had focus,
  // which would drop focus on the page. It goes back to the trigger instead,
  // unless focus had already moved on (a dialog the pick opened, a click
  // elsewhere).
  useEffect(() => {
    if (!currentIsOpen) return;
    let focusInside = true;
    const onFocusIn = (event: FocusEvent) => {
      focusInside = !!menuRef.current?.contains(event.target as Node | null);
    };
    const onPress = (event: Event) => {
      focusInside = !!menuRef.current?.contains(event.target as Node | null);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("mousedown", onPress, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("mousedown", onPress, true);
      const active = document.activeElement;
      if (
        focusInside &&
        (!active || active === document.body) &&
        triggerRef.current?.isConnected
      ) {
        triggerRef.current.focus();
      }
    };
  }, [currentIsOpen]);

  const getMenuContainer = () => menuRef.current;

  const triggerProps: ContextMenuTriggerProps = {
    buttonRef: triggerRef,
    // `sb-context-menu-button` styles nothing; it's how code and tests find
    // the button that opens a menu.
    className: joinClassNames("sb-context-menu-button", buttonClassName),
    disabled,
    "aria-haspopup": "menu",
    "aria-expanded": currentIsOpen,
    onClick: (event) => {
      onClick?.(event);
      if (event.defaultPrevented) {
        return;
      }
      setIsOpen(!currentIsOpen);
      event.preventDefault();
    },
    onKeyDown: (event) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;
      handleMenuTriggerKeyDown(event, {
        isOpen: currentIsOpen,
        open: () => setIsOpen(true),
        getMenuContainer,
      });
    },
  };

  return (
    <div
      ref={anchorRef}
      className={joinClassNames("sb-context-menu-anchor", anchorClassName)}
    >
      {button.trigger ? (
        button.trigger(triggerProps)
      ) : (
        <IconButton
          {...triggerProps}
          icon={button.icon ?? "more_vert"}
          label={button.label}
          size={button.size ?? "sm"}
          look={button.look}
        />
      )}
      {currentIsOpen &&
        createPortal(
          <ContextMenu
            isOpen={currentIsOpen}
            menuElementRef={menuRef}
            style={menuStyle}
            className={joinClassNames(
              "sb-context-menu",
              // Menus stack below modal dialogs, but leaving the dialog for
              // <body> would put one opened from inside a dialog behind it.
              anchorRef.current?.closest('[aria-modal="true"]')
                ? "sb-context-menu--over-modal"
                : undefined,
              menuClassName
            )}
          >
            {children}
          </ContextMenu>,
          document.body
        )}
    </div>
  );
}
