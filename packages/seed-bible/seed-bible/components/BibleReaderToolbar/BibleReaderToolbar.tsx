import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import "./BibleReaderToolbar.inline.css";
import "../visuallyHidden.inline.css";
import {
  effect,
  signal,
  useComputed,
  useSignal,
  useSignalEffect,
} from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { useI18n } from "../../i18n/I18nManager";
import { translateTitle } from "../../app/utils";
import { flingSafeTapHandlers } from "../../app/flingSafeTap";
import {
  isPlaylistEditorTab,
  playlistEditorScriptureStep,
} from "../PlaylistEditor/PlaylistEditorWorkspace";
import { PlaylistEditorToolbarStack } from "../PlaylistEditor/PlaylistEditorToolbarStack";
import { PlaylistStepNoteSheet } from "../PlaylistEditor/PlaylistStepNoteSheet";
import { QuestionAnswersSheet } from "../QuestionAnswers/QuestionAnswersSheet";
import {
  MAX_CUSTOM_HIGHLIGHT_COLORS,
  UI_SIZE_SCALE_MAP,
} from "../../managers/SettingsManager";
import { highlightContainsVerse } from "../../managers/HighlightsManager";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import type {
  BibleReadingState,
  BibleSelectedVerse,
} from "../../managers/BibleReadingManager";
import type { BibleReaderToolbarTool } from "../../managers/BibleToolsManager";
import { ToolActionElement } from "../ToolActionElement";
import { BottomSheet, type BottomSheetProps } from "../BottomSheet/BottomSheet";
import {
  handleGridKeyNav,
  handleHorizontalListKeyNav,
  handleVerticalListKeyNav,
} from "../../app/keyboardNav";
import {
  MaterialIcon,
  SeedBibleIcon,
  SbTabsIcon,
  StopIcon,
  TodayIcon,
  DiscoverSearchIcon,
} from "../../components/icons";
import { DISCOVER_PANE_ID } from "../Discover/DiscoverPane";
import { Fragment, type ComponentChildren, type JSX, type Ref } from "preact";
import { createPortal } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useRef } from "preact/hooks";
import {
  SaveStarIcon,
  SelfAvatarVisual,
  openSaveModalForLocation,
} from "../Tabs/Tabs";
import { BookmarkStackIcon } from "../Bookmarks/Bookmarks";
import { CustomizableIcon } from "../CustomizableIcon/CustomizableIcon";
import {
  SessionGroupBar,
  isSessionGroupBarShown,
} from "../SessionGroupBar/SessionGroupBar";
import { PlaylistReturnBar } from "../PlaylistReturnBar/PlaylistReturnBar";
import { playlistItemLabel } from "../playlistItemLabel";
import {
  ScriptureNoteSheet,
  ScriptureNoteShowTab,
} from "../ScriptureNote/ScriptureNote";
import {
  AudioProgressRing,
  AudioScrubber,
} from "../AudioScrubber/AudioScrubber";
import type { PlayingState } from "../../managers/PlaylistManager";
import type { AudioPlaybackController } from "../../managers/AudioPlaybackManager";
import {
  annotationVerseNumbers,
  annotationListHasOtherAuthors,
  buildThreads,
  groupAnnotationsByVerseRange,
  type Annotation,
  type AnnotationGroup,
  type AnnotationsManager,
} from "../../managers/AnnotationsManager";
import {
  AnnotationThread,
  annotationLocationLabel,
} from "../Discover/AnnotationsSection";
import {
  VerseTaggedResultsSections,
  type VerseTaggedResultGroup,
  verseTaggedResultsFor,
} from "../Discover/DiscoveredResultsSections";
import type { TabsManager } from "../../managers/TabsManager";
import type {
  BibleDataManager,
  VerseRef,
} from "../../managers/BibleDataManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { ModalManager } from "../../managers/ModalManager";
import { DEFAULT_HIGHLIGHT_IDS } from "../../managers/ThemeManager";
import {
  LazyColorPicker,
  preloadColorPicker,
} from "../ColorPicker/LazyColorPicker";
import { IconButton } from "../IconButton/IconButton";
import { FilterPills } from "../FilterPills/FilterPills";

/** Shared always-true visibility for Chat when `?chatFirst=true`. */
const CHAT_FIRST_VISIBLE = signal(true);

/**
 * Boot-only integration flag: `?chatFirst=true` promotes Chat on mobile (fourth
 * bottom tab instead of Saves/Discover) and keeps Chat prominent on
 * desktop/laptop. Case-insensitive `"true"` only — `"1"` / `"yes"` stay off.
 */
function readChatFirstFlag(url: URL): boolean {
  return url.searchParams.get("chatFirst")?.toLowerCase() === "true";
}

/**
 * When chat-first is on, force Chat into the labeled (desktop/laptop) toolbar
 * even if it was hidden by visibility rules, and park
 * it just after the non-controllable reading nav cluster so it reads as a
 * primary action without displacing chapter navigation.
 */
function applyChatFirstDesktopTools(
  resolved: BibleReaderToolbarTool[]
): BibleReaderToolbarTool[] {
  const chatTool = resolved.find((tool) => tool.id === "open-chat");
  if (!chatTool) {
    return resolved;
  }

  const promoted: BibleReaderToolbarTool = {
    ...chatTool,
    visible: CHAT_FIRST_VISIBLE,
  };
  const withoutChat = resolved.filter((tool) => tool.id !== "open-chat");
  const firstControllable = withoutChat.findIndex(
    (tool) => tool.isControllable
  );
  const insertAt =
    firstControllable === -1 ? withoutChat.length : firstControllable;
  return [
    ...withoutChat.slice(0, insertAt),
    promoted,
    ...withoutChat.slice(insertAt),
  ];
}

/** Navigation tools that sit before Today at the start of the desktop toolbar. */
const LEADING_NAV_TOOL_IDS = new Set(["previous-chapter", "previous-item"]);

/** Places in the desktop toolbar's primary group, the More button included. */
const DESKTOP_PRIMARY_SLOTS = 4;

/** Navigation tools that sit after More at the end of the desktop toolbar. */
const TRAILING_NAV_TOOL_IDS = new Set(["next-chapter", "next-item"]);

/** `findIndex` result, with "not found" mapped to the end of `list`. */
function indexOrEnd(index: number, list: readonly unknown[]): number {
  return index === -1 ? list.length : index;
}

/**
 * Breathing room between the reader's last content and the bottom chrome, in
 * pixels. The measurement in `--sb-reader-bottom-inset` is exact occlusion —
 * how many pixels of toolbar / nav / verse sheet cover the viewport bottom —
 * so without this the trailing element (translation license line, the
 * "Powered by" row) ends flush against the toolbar's top edge.
 */
const BOTTOM_CHROME_GAP_PX = 48;
/** Space between the desktop toolbar and the playlist editor's stack above it (CSS too). */
const PE_TOOLBAR_STACK_GAP_PX = 8;

/**
 * Spawns a Material-style ripple inside the pressed button: a circle centered on
 * the button (not the touch point) that scales up and fades out, then removes
 * itself. Used for tap feedback on the mobile floating-nav buttons, where the
 * CSS `:active` state is too brief to reliably paint on touch devices.
 */
function spawnRipple(event: PointerEvent) {
  const button = event.currentTarget as HTMLElement | null;
  if (!button) return;
  const rect = button.getBoundingClientRect();
  // Oversize the circle so the ripple reads big and bold (clipped to the
  // button's rounded shape by overflow: hidden).
  const size = Math.max(rect.width, rect.height) * 1.6;
  const ripple = document.createElement("span");
  ripple.className = "sb-ripple";
  ripple.style.width = `${size}px`;
  ripple.style.height = `${size}px`;
  // Always center the ripple on the button, regardless of where it was tapped.
  ripple.style.left = `${(rect.width - size) / 2}px`;
  ripple.style.top = `${(rect.height - size) / 2}px`;
  ripple.addEventListener("animationend", () => ripple.remove());
  button.appendChild(ripple);
}

interface MobileBottomTabProps {
  iconName?: string;
  iconNode?: preact.ComponentChildren;
  label: string;
  active?: boolean;
  onClick: () => void;
  "aria-label"?: string;
}

function MobileBottomTab(props: MobileBottomTabProps) {
  const { iconName, iconNode, label, active, onClick } = props;
  const ariaLabel = props["aria-label"] ?? label;
  return (
    <div className="sb-reader-toolbar-item sb-reader-toolbar-mobile-tab">
      <button
        type="button"
        onClick={onClick}
        className={`sb-reader-toolbar-button sb-reader-toolbar-mobile-tab-button${
          active ? " sb-reader-toolbar-mobile-tab-button-active" : ""
        }`}
        aria-label={ariaLabel}
      >
        {iconNode ? (
          <span
            className="sb-reader-toolbar-mobile-tab-icon sb-reader-toolbar-mobile-tab-icon-custom"
            aria-hidden="true"
          >
            {iconNode}
          </span>
        ) : (
          <span
            className="material-symbols-outlined sb-reader-toolbar-mobile-tab-icon"
            aria-hidden="true"
          >
            {iconName}
          </span>
        )}
        <span className="sb-reader-toolbar-mobile-tab-label">{label}</span>
      </button>
    </div>
  );
}

interface MoreMenuProps {
  onClose: () => void;
  tools: BibleReaderToolbarTool[];
  /**
   * App-level items (not extension tools) appended after extension tools, e.g.
   * Tabs, or Saves when chat-first has demoted it off the bottom toolbar.
   * Each item's `onClick` is responsible for closing the menu.
   */
  pinnedItems?: Array<{
    id: string;
    label: string;
    iconName?: string;
    iconNode?: preact.ComponentChildren;
    onClick: () => void;
  }>;
  /**
   * New-message indicator for the chat tool (`id === "open-chat"`), mirroring
   * the badge shown on the expanded toolbar. `unreadChatIndicator` is the badge
   * text (a count, `"99+"`, or `"@"` for a mention), or `null` when there are
   * no unread messages.
   */
  unreadChatIndicator?: string | null;
  chatWasMentioned?: boolean;
  hasTypingInChats?: boolean;
}

interface MoreMenuEntry {
  id: string;
  label: string;
  iconName?: string;
  iconNode?: preact.ComponentChildren;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * The More popover. It opens upwards from its button, so entries are listed
 * nearest-the-button last: `tools[0]` ends up at the bottom, right above the
 * button, and the DOM order matches what is on screen so Tab and the arrow
 * keys move the way the list looks. `tools` keeps the order it arrives in,
 * which is the reader's Toolbar settings order.
 */
function MoreMenu(props: MoreMenuProps) {
  const { onClose, tools, pinnedItems } = props;
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);

  // Keyboard users land on the entry next to the More button, as with any
  // menu button; the arrow keys take it from there.
  useEffect(() => {
    const entries = menuRef.current?.querySelectorAll<HTMLButtonElement>(
      ".sb-more-menu-item:not([disabled])"
    );
    entries?.[entries.length - 1]?.focus();
  }, []);

  // Each group is one tool (or pinned item): a plain entry, or — for a tool
  // with a submenu — its title over its own items, since the More menu has no
  // room for a second popover.
  const groups: Array<{
    id: string;
    title?: string;
    entries: MoreMenuEntry[];
  }> = [
    ...tools.map((tool) => {
      const ToolIcon = tool.icon;
      const label = translateTitle(t, tool.title);
      const subItems =
        tool.getItems?.().filter((item) => item.visible.value) ?? [];
      if (subItems.length > 0) {
        return {
          id: tool.id,
          title: label,
          entries: subItems.map((item) => {
            const ItemIcon = item.icon;
            return {
              id: `${tool.id}:${item.id}`,
              label: translateTitle(t, item.title),
              iconNode: <ItemIcon />,
              disabled: item.disabled.value,
              onClick: () => {
                if (item.disabled.value) return;
                onClose();
                void item.onSelect();
              },
            };
          }),
        };
      }
      return {
        id: tool.id,
        entries: [
          {
            id: tool.id,
            label,
            iconNode: <ToolIcon />,
            disabled: tool.disabled.value,
            onClick: () => {
              if (tool.disabled.value) return;
              onClose();
              tool.onSelect();
            },
          },
        ],
      };
    }),
    ...(pinnedItems ?? []).map((item) => ({
      id: item.id,
      entries: [item],
    })),
  ].reverse();

  return (
    <div
      ref={menuRef}
      className="sb-more-menu"
      role="menu"
      onKeyDown={(event) => {
        handleVerticalListKeyNav(event, event.currentTarget, {
          itemSelector: ".sb-more-menu-item:not([disabled])",
        });
      }}
    >
      {groups.map((group) => (
        <Fragment key={group.id}>
          {group.title && (
            <div className="sb-more-menu-group-title" role="presentation">
              {group.title}
            </div>
          )}
          {group.entries.map((item) => (
            <button
              key={item.id}
              type="button"
              className="sb-more-menu-item"
              onClick={item.onClick}
              disabled={item.disabled}
              role="menuitem"
            >
              {item.iconNode ? (
                <span className="sb-more-menu-icon" aria-hidden="true">
                  {item.iconNode}
                </span>
              ) : (
                <span
                  className="material-symbols-outlined sb-more-menu-icon"
                  aria-hidden="true"
                >
                  {item.iconName}
                </span>
              )}
              <span className="sb-more-menu-label">{item.label}</span>
              {item.id === "open-chat" && props.unreadChatIndicator && (
                <span
                  className="sb-more-menu-unread-indicator"
                  aria-label={
                    props.chatWasMentioned
                      ? t("unread-mention", { defaultValue: "Unread mention" })
                      : t("unread-messages", {
                          defaultValue: "Unread messages: {{count}}",
                          count: props.unreadChatIndicator,
                        })
                  }
                >
                  {props.unreadChatIndicator}
                </span>
              )}
              {item.id === "open-chat" && props.hasTypingInChats && (
                <span
                  className="sb-more-menu-typing-indicator"
                  aria-label={t("someone-is-typing", {
                    defaultValue: "Someone is typing...",
                  })}
                />
              )}
            </button>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

function getContrastTextColor(hex: string): string {
  const match = hex
    .replace("#", "")
    .match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!match) return "#333333";
  const r = parseInt(match[1] ?? "00", 16);
  const g = parseInt(match[2] ?? "00", 16);
  const b = parseInt(match[3] ?? "00", 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 160 ? "#333333" : "#ffffff";
}

/**
 * Deterministic decoration id for a per-verse shared highlight. Using a
 * stable id means re-highlighting the same verse overwrites the previous
 * decoration and un-highlighting it can target the decoration directly.
 */
function sharedHighlightDecorationId(
  bookId: string,
  chapterNumber: number,
  verseNumber: number
): string {
  return `shared-highlight:${bookId}:${chapterNumber}:${verseNumber}`;
}

/**
 * Broadcasts a decoration to the rest of a shared session by creating one
 * `VerseDecoration` per selected verse. The decoration is synced through
 * `SessionsManager`'s existing decorations CRDT, so other connected clients
 * see the same highlight, drawn by the reader's own ribbon layer.
 *
 * The decoration carries the highlight's `colorId` rather than a resolved
 * colour, so a preset lands as each participant's theme renders it — a peer in
 * dark mode gets their dark-mode yellow, not the sender's.
 *
 * If the session's `highlightDurationSeconds` is set (non-null, non-zero),
 * we schedule a local removal after that many seconds — the removal also
 * propagates through the CRDT so every client clears it at once.
 */
function broadcastDecorationToSession(
  session: BibleReadingSession,
  rs: BibleReadingState,
  details: {
    colorId: string;
    customColor?: string;
    customFontColor?: string;
  }
): void {
  const verses = rs.selectedVerses.value;
  if (verses.length === 0) return;

  const duration = session.options.value.highlightDurationSeconds;

  for (const verse of verses) {
    const id = sharedHighlightDecorationId(
      verse.bookId,
      verse.chapterNumber,
      verse.verse.number
    );
    rs.decorateVerses(
      verse.bookId,
      verse.chapterNumber,
      verse.verse.number,
      {
        highlight: details,
        preserveOnChapterChange: false,
        removeAfterMs: duration ? duration * 1000 : undefined,
      },
      id
    );
    if (duration !== null && duration > 0) {
      window.setTimeout(() => {
        // Remove from the CRDT map first — the sync subscriber will
        // clear the local copy. Calling `rs.removeDecoration` directly
        // would race with the sync effect, which would re-seed the
        // decoration from the still-present map entry.
        session.removeSharedDecoration(id);
      }, duration * 1000);
    }
  }
}

/**
 * Removes any shared-highlight decorations that match the currently
 * selected verses — keeps the session view in sync when the user
 * explicitly un-highlights verses rather than waiting for the timer.
 * Routes through the session's CRDT map so the removal propagates.
 */
function removeSharedHighlightsFromSelection(
  session: BibleReadingSession,
  rs: BibleReadingState
): void {
  for (const verse of rs.selectedVerses.value) {
    session.removeSharedDecoration(
      sharedHighlightDecorationId(
        verse.bookId,
        verse.chapterNumber,
        verse.verse.number
      )
    );
  }
}

/**
 * Ref callback (not a hook — both menus render inside a per-tool loop) for
 * the scrollable `.sb-tool-context-menu-scroll` list. Flips the menu to open
 * downward when it doesn't fit above its button (the verse toolbar can dock
 * near the top of the viewport), and toggles the `.sb-tool-context-menu-fade`
 * sibling's `hidden` attribute to show more-content-below scroll affordance.
 */
function attachMenuOverflowFade(el: HTMLDivElement | null): void {
  if (!el) {
    return;
  }
  const menu = el.parentElement;
  if (menu?.classList.contains("sb-tool-context-menu")) {
    if (menu.getBoundingClientRect().top < 0) {
      menu.classList.add("sb-tool-context-menu-below");
    }
  }

  attachMenuScrollFade(el);
}

/** Shows the fade when the menu list can still scroll. */
function attachMenuScrollFade(el: HTMLDivElement | null): void {
  if (!el) {
    return;
  }
  const fade = el.nextElementSibling as HTMLElement | null;
  if (!fade?.classList.contains("sb-tool-context-menu-fade")) {
    return;
  }
  const update = () => {
    fade.hidden = el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
  };
  update();
  el.addEventListener("scroll", update, { passive: true });
}

/** Attribute-selector escape. `CSS.escape` is missing in some test DOMs. */
function escapeAttrSelector(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Gap between a card and its submenu. Matches the card grid's 0.375rem. */
const FLOATING_TOOL_MENU_GAP_PX = 6;
/** Inset that keeps a portaled submenu off the screen edges. */
const FLOATING_TOOL_MENU_PAD_PX = 8;

/**
 * Pins a portaled submenu to its trigger in viewport coordinates.
 *
 * The menu prefers to open upward, matching the inline card menus. When that
 * would cross the top of the screen it opens downward instead, and it shifts
 * horizontally so a card near either edge doesn't push the menu off-screen.
 * The scrolling list is capped to the room on the chosen side so a long menu
 * scrolls inside the viewport rather than being cut off.
 */
function placeFloatingToolMenu(anchor: HTMLElement, menu: HTMLElement): void {
  const pad = FLOATING_TOOL_MENU_PAD_PX;
  const gap = FLOATING_TOOL_MENU_GAP_PX;
  const anchorRect = anchor.getBoundingClientRect();
  const spaceAbove = anchorRect.top - pad;
  const spaceBelow = window.innerHeight - anchorRect.bottom - pad;

  const maxWidth = Math.max(0, window.innerWidth - pad * 2);
  if (menu.style.maxWidth !== `${maxWidth}px`) {
    menu.style.maxWidth = `${maxWidth}px`;
  }

  const scroll = menu.querySelector<HTMLElement>(
    ".sb-tool-context-menu-scroll"
  );
  const menuRect = menu.getBoundingClientRect();
  const chrome = scroll
    ? Math.max(0, menuRect.height - scroll.clientHeight)
    : 0;
  // scrollHeight survives a max-height cap, so the side decision stays put
  // once the list is shortened to fit. Unmeasured (0) falls back to the box.
  const contentHeight = scroll?.scrollHeight ?? 0;
  const naturalHeight =
    contentHeight > 0 ? contentHeight + chrome : menuRect.height;
  const fitsAbove = naturalHeight + gap <= spaceAbove;
  const fitsBelow = naturalHeight + gap <= spaceBelow;
  const placeAbove = fitsAbove || (!fitsBelow && spaceAbove >= spaceBelow);
  const available = Math.max(0, (placeAbove ? spaceAbove : spaceBelow) - gap);

  // Cap only when the chosen side cannot hold the menu. An inline max-height
  // overrides the stylesheet cap (24rem), so a menu that already fits must
  // keep that stylesheet rule.
  if (scroll) {
    const chosenFits = placeAbove ? fitsAbove : fitsBelow;
    if (!chosenFits) {
      const cap = `${Math.max(0, available - chrome)}px`;
      if (scroll.style.maxHeight !== cap) scroll.style.maxHeight = cap;
    } else if (scroll.style.maxHeight !== "") {
      scroll.style.maxHeight = "";
    }
  }

  const placed = menu.getBoundingClientRect();
  const height = placed.height;
  const width = placed.width;

  let top = placeAbove
    ? anchorRect.top - gap - height
    : anchorRect.bottom + gap;
  if (top < pad) top = pad;
  const maxTop = window.innerHeight - pad - height;
  if (top > maxTop) top = Math.max(pad, maxTop);

  const alignToInlineStart = getComputedStyle(anchor).direction === "rtl";
  let left = alignToInlineStart ? anchorRect.left : anchorRect.right - width;
  if (left < pad) left = pad;
  const maxLeft = window.innerWidth - pad - width;
  if (left > maxLeft) left = Math.max(pad, maxLeft);

  const topPx = `${top}px`;
  const leftPx = `${left}px`;
  // The corner by the trigger, for the opening animation.
  const origin = `${alignToInlineStart ? "left" : "right"} ${
    placeAbove ? "bottom" : "top"
  }`;
  if (menu.style.top !== topPx) menu.style.top = topPx;
  if (menu.style.left !== leftPx) menu.style.left = leftPx;
  if (menu.style.transformOrigin !== origin) {
    menu.style.transformOrigin = origin;
  }
  if (menu.style.visibility !== "visible") menu.style.visibility = "visible";
}

/**
 * Verse-tool submenu rendered on `document.body`.
 *
 * Cards in the sheet's overflow row sit inside a container with
 * `overflow: hidden` (the drag reveal clips that row instead of laying it
 * out). An absolutely positioned menu that opens upward is painted outside
 * that box and disappears. Portaling it leaves the clip — and the reveal
 * animation — alone.
 */
function FloatingVerseToolMenu(props: {
  anchorId: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;

    let frame = 0;
    let stopped = false;
    let focused = false;

    const tick = () => {
      if (stopped) return;
      const anchor = document.querySelector<HTMLElement>(
        `[data-verse-tool-id="${escapeAttrSelector(props.anchorId)}"]`
      );
      const current = menuRef.current;
      if (!anchor || !current) return;
      // The row is fully shut (visibility: hidden). Drop the menu with it
      // rather than leaving a panel floating over the collapsed sheet.
      if (anchor.closest(".sb-verse-toolbar-overflow-closed")) {
        stopped = true;
        onCloseRef.current();
        return;
      }
      placeFloatingToolMenu(anchor, current);
      if (!focused) {
        focused = true;
        current
          .querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
          ?.focus({ preventScroll: true });
      }
      frame = requestAnimationFrame(tick);
    };

    tick();

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
    };
  }, [props.anchorId]);

  return createPortal(
    <div
      ref={menuRef}
      className="sb-tool-context-menu sb-tool-context-menu-floating"
      role="menu"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          props.onClose();
          document
            .querySelector<HTMLButtonElement>(
              `[data-verse-tool-id="${escapeAttrSelector(props.anchorId)}"] .sb-verse-toolbar-action`
            )
            ?.focus();
          return;
        }
        handleVerticalListKeyNav(event, event.currentTarget);
      }}
    >
      <div className="sb-tool-context-menu-scroll" ref={attachMenuScrollFade}>
        {props.children}
      </div>
      <div className="sb-tool-context-menu-fade" hidden />
    </div>,
    document.body
  );
}

/**
 * Applies a highlight to the current selection with the right lifetime for the
 * current context:
 *
 * - Not in a shared session → save permanently via HighlightsManager.
 * - In a shared session but not permitted to broadcast → save permanently. This
 *   highlight reaches nobody else, so it is an ordinary personal one.
 * - Broadcasting with `highlightDurationSeconds` = null (∞) → save permanently
 *   AND broadcast a decoration so other clients see it. The saved copy is the
 *   author's alone: participants get the broadcast, not a highlight of their
 *   own, and the author still has theirs once the session ends. Skipped when
 *   the user is signed out: there is nowhere to save it, and attempting to
 *   would interrupt them with a login modal for a highlight the session is
 *   already carrying. Broadcasting itself only needs a connection id.
 * - Broadcasting with a finite duration → broadcast a decoration only, and
 *   leave any existing personal highlight on those verses alone. The broadcast
 *   covers it for as long as it lives (the reader draws a decoration highlight
 *   over a saved one) and it reappears when the broadcast expires.
 *
 * By default the verse selection is cleared once the highlight is applied —
 * the selection and its toolbar were otherwise left sitting open after every
 * highlight, forcing an extra dismiss (#1704).
 */
function applyHighlightWithSession(
  rs: BibleReadingState,
  session: BibleReadingSession | null,
  details: {
    colorId: string;
    customColor?: string;
    customFontColor?: string;
  },
  isSignedIn: boolean
): void {
  if (!session || !session.userCanDecorate(session.localSessionId.value)) {
    // A participant who can't broadcast used to match neither branch here, so
    // highlighting silently did nothing for them. Saving is the only thing this
    // can mean, so a signed-out user is asked to sign in before it applies.
    void rs.highlightSelectedVerses(details);
  } else {
    const duration = session.options.value.highlightDurationSeconds;
    const isTransient = duration !== null && duration > 0;

    if (!isTransient && isSignedIn) {
      void rs.highlightSelectedVerses(details);
    }

    broadcastDecorationToSession(session, rs, details);
  }

  rs.clearSelectedVerses();
}

/**
 * One verse-range group of annotations in the mobile verse sheet's expanded
 * overflow area — mirrors `DiscoverPane`'s grouped annotation list (same
 * header/list classes, same collapsible header, same edit/delete menu). A
 * standalone component (rather than inlined in a `.map()`) so each group's
 * `expanded` signal is its own hook instance, keyed by group below.
 */
function VerseToolbarAnnotationGroup(props: {
  id: string;
  group: AnnotationGroup;
  /** The signed-in user's own notes in this chapter, which they may edit. */
  ownAnnotations: ReadonlySet<Annotation>;
  tabs: TabsManager;
  login: LoginManager;
  bibleData: BibleDataManager;
  annotations: AnnotationsManager;
  modals: ModalManager;
  toast: SeedBibleState["app"]["toast"];
  openDiscover: () => void;
  onReferenceClick?: (ref: VerseRef) => void;
  otherPeoplePresent?: boolean;
}) {
  const {
    id,
    group,
    ownAnnotations,
    tabs,
    login,
    bibleData,
    annotations,
    modals,
    toast,
    onReferenceClick,
    otherPeoplePresent,
  } = props;
  const { t } = useI18n();
  const expanded = useSignal(true);
  const label = annotationLocationLabel(group.annotations[0]!, tabs);

  return (
    <div className="sb-annotation-group" id={id}>
      <button
        type="button"
        className="sb-annotation-group-header"
        aria-expanded={expanded.value}
        aria-label={
          expanded.value
            ? t("annotation-group-collapse", {
                defaultValue: "Collapse group",
              })
            : t("annotation-group-expand", { defaultValue: "Expand group" })
        }
        onClick={() => (expanded.value = !expanded.value)}
      >
        <span className="sb-annotation-group-header-title">{label}</span>
        <MaterialIcon
          className={`sb-annotation-group-header-icon${
            expanded.value ? "" : " sb-annotation-group-header-icon--collapsed"
          }`}
        >
          expand_more
        </MaterialIcon>
      </button>
      {expanded.value ? (
        <ul className="sb-annotation-group-list">
          {buildThreads(group).map((thread) => (
            <AnnotationThread
              key={thread.annotation.id}
              thread={thread}
              groupAnnotations={group.annotations}
              label={label}
              annotations={annotations}
              modals={modals}
              toast={toast}
              login={login}
              bibleData={bibleData}
              onReferenceClick={onReferenceClick}
              otherPeoplePresent={otherPeoplePresent}
              ownAnnotations={ownAnnotations}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Room kept for the handle, reference, and action row until those are
 * measured, so a tall note can't cover the handle on the first frame.
 */
const VERSE_SHEET_FALLBACK_CHROME_PX = 200;

/** Space left above a fully open sheet so the handle clears the status bar. */
const VERSE_SHEET_TOP_GAP_PX = 8;

/**
 * Room a long note must keep below the pinned actions. Less than this and the
 * buttons would cover the note, so they scroll with it instead of sticking.
 */
const VERSE_SHEET_PINNED_MIN_NOTE_ROOM_PX = 48;

/**
 * Registered tools that come right after Highlight and Save on the mobile
 * sheet, in this order, ahead of everything else. With Highlight and Save that
 * makes the collapsed row Highlight, Save, Note, Share and starts the drawer
 * with Compare, so extension tools (Ask AI, ...) can't
 * push the core actions off the first row however low their priority.
 */
const VERSE_SHEET_LEADING_TOOL_IDS = [
  "annotate-verse",
  "share-verse",
  "compare-verses",
];

/** Leading tools in their fixed order, then the rest by priority. */
function orderVerseSheetTools<T extends { id: string }>(tools: T[]): T[] {
  const leading = VERSE_SHEET_LEADING_TOOL_IDS.flatMap((id) =>
    tools.filter((tool) => tool.id === id)
  );
  const rest = tools.filter(
    (tool) => !VERSE_SHEET_LEADING_TOOL_IDS.includes(tool.id)
  );
  return [...leading, ...rest];
}

/** Visible viewport below the notch, or 0 when it can't be measured. */
function readMobileSheetViewportCap(): number {
  if (typeof document === "undefined") return 0;
  const probe = document.createElement("div");
  probe.style.cssText = [
    "position:fixed",
    "left:0",
    "top:0",
    "width:0",
    "visibility:hidden",
    "pointer-events:none",
    "height:calc(100dvh - env(safe-area-inset-top, 0px))",
  ].join(";");
  document.body.appendChild(probe);
  try {
    return probe.offsetHeight;
  } finally {
    probe.remove();
  }
}

/** Cards kept on the collapsed mobile verse sheet — one row of the four-per-row grid. */
const VERSE_SHEET_COLLAPSED_COUNT = 4;

interface BibleReaderToolbarProps {
  state: SeedBibleState;
}

export function BibleReaderToolbar(props: BibleReaderToolbarProps) {
  const {
    tabs,
    selector,
    panes,
    tabsLayout,
    sidebar,
    chats,
    tools: toolsManager,
    settings,
    saves,
    bookmarks,
    login,
    navigation,
  } = props.state;
  const selectedTab = useComputed(
    () =>
      tabs.tabs.value.find((tab) => tab.id === tabs.selectedTabId.value) ?? null
  );
  const readingState = useComputed(
    () => selectedTab.value?.readingState ?? null
  );
  // What the verse toolbar acts on: the tab's own reading state, or the one
  // shown beside it (a compare step's second passage) when the user is
  // working there. Chapter navigation stays with the tab's own.
  const selectionState = useComputed(() =>
    selectedTab.value ? tabs.activeReadingState(selectedTab.value) : null
  );
  /**
   * What the verse sheet is closing on while it slides out. The chapter stays
   * tappable then, so a verse picked mid-slide isn't one the close clears.
   */
  const closingSelection = useRef<{
    state: BibleReadingState;
    verses: BibleSelectedVerse[];
    /** The verse the keyboard selected from, to hand focus back to. */
    verseEl: HTMLElement | null;
  } | null>(null);
  const sessionState = useComputed(
    () => selectedTab.value?.sharedSession ?? null
  );

  // On desktop the playlist editor keeps this toolbar only over a scripture
  // step's page, where moving chapters can re-point the step; its list and
  // other steps' cards cover the reader.
  if (
    !props.state.app.isMobile.value &&
    isPlaylistEditorTab(props.state, selectedTab.value) &&
    !playlistEditorScriptureStep(props.state, selectedTab.value)
  ) {
    return null;
  }

  // Server only: wait for the initial load to settle before rendering.
  //
  // `BibleReaderToolbar` is a sibling of `<TabsLayout>` (which contains
  // `BibleReader`), not a descendant of it — `BibleReader.tsx` suspending on
  // its own chapter load does nothing for this component, since
  // `preact-render-to-string` only defers the specific subtree that actually
  // threw. Without this, the tools below (`hasNext`/`hasPrevious`-driven
  // chapter nav buttons, and the chapter links this component renders for
  // them) render off of whatever `chapterData`/`translationBooks` happen to
  // hold on the very first synchronous pass — typically nothing yet — baking
  // incorrect availability, and a chapter page with no links out of it, into
  // SSR HTML a live client would never show. `chapterDataPromise` never
  // rejects, and the deadline behind it bounds the wait.
  //
  // `initialLoadSettled`, not `initialChapterLoadSettled`: the catalog is a
  // separate request from the chapter, so the chapter can settle first and
  // leave that narrower latch true while the catalog is still on its way.
  if (
    import.meta.env.SSR &&
    readingState.value &&
    !readingState.value.initialLoadSettled.value
  ) {
    throw readingState.value.chapterDataPromise;
  }

  const viewportWidth = props.state.app.viewportWidth;
  const viewportHeight = props.state.app.viewportHeight;

  // Boot-only integration flag — latched from `initialUrl` so later navigation
  // cannot flip the layout mid-session.
  //
  // It no longer changes the mobile bottom tabs, which are fixed at five:
  // Today, You, Bible, Search, More. All it does on mobile now is keep chat
  // reachable: `applyChatFirstDesktopTools` forces the chat tool visible, so
  // it appears in the More menu even where chat's own `isVisible` would hide
  // it for having no providers and no chats. It does not reorder that menu —
  // the tools there are priority-ordered and chat keeps its own slot. On
  // desktop/laptop it keeps chat in the labeled toolbar.
  const isChatFirst = readChatFirstFlag(props.state.navigation.initialUrl);

  const tools = useComputed(() => {
    const resolved = toolsManager.getToolbarTools({
      readingState: readingState.value,
      sharedSession: sessionState.value,
      selectorState: selector,
      tabs: tabs,
      panesManager: panes,
      tabsLayoutManager: tabsLayout,
      readingPlans: props.state.readingPlans,
      playlists: props.state.playlists,
      friends: props.state.friends,
      os: props.state.os,
      login: props.state.login,
      gallery: props.state.gallery,
      features: props.state.features,
      window: {
        isMobile: props.state.app.isMobile.value,
      },
      chats,
      openSidebar: sidebar.openSidebar,
      openSearch: sidebar.openSearch,
      toggleSearch: props.state.app.toggleDiscoverSearch,
      openChat: sidebar.toggleChatPanel,
      toast: props.state.app.toast,
      modals: props.state.modals,
      app: props.state.app,
      embedThemes: props.state.theme.themes,
      customizationLocator:
        props.state.customizations.activeCustomizationLocator,
      annotations: props.state.annotations,
      navigation: props.state.navigation,
      data: props.state.bibleData,
    });
    if (!isChatFirst) {
      return resolved;
    }
    return applyChatFirstDesktopTools(resolved);
  });

  const unreadChatIndicator = useComputed(() => {
    if (chats.numberOfUnreadMessages.value <= 0) {
      return null;
    }

    if (chats.wasMentioned.value) {
      return "@";
    }

    return chats.numberOfUnreadMessages.value > 99
      ? "99+"
      : `${chats.numberOfUnreadMessages.value}`;
  });

  const hasTypingInChats = useComputed(() =>
    chats.chats.value.some((chat) =>
      chat.typingParticipants.value.some((participant) => !participant.isSelf)
    )
  );

  // Align with compact reader chrome (`app.isCompactReader`): phone layout
  // or a partner-site embed. Local computed so this toolbar re-renders from
  // those signals without waiting on a parent.
  const isSmallScreen = useComputed(
    () =>
      props.state.app.isCompactReader?.value ?? props.state.app.isMobile.value
  );

  // Controllable tools that keep their own button instead of going into the
  // More menu. On mobile that's just Discover (it has its own bottom tab).
  // Chat is not kept out even under chat-first: the mobile bar is fixed at
  // five tabs, so the More menu is chat's only home there. On desktop it's
  // Discover
  // plus Chat under chat-first — Books is not controllable, so it always
  // stays. Everything else, including every extension tool, goes into More on
  // mobile; on desktop it goes into More unless it all fits in the primary
  // group (see `desktopToolsFit`).
  const primaryToolIds = useComputed(
    () =>
      new Set(
        !isSmallScreen.value && isChatFirst
          ? ["open-discover", "open-chat"]
          : ["open-discover"]
      )
  );

  const moreTools = useComputed(() =>
    tools.value.filter(
      (tool) =>
        tool.visible.value &&
        tool.isControllable &&
        !primaryToolIds.value.has(tool.id)
    )
  );

  // Chapter navigation and other non-controllable tools, plus the primary ones.
  const primaryBarTools = useComputed(() =>
    tools.value.filter(
      (tool) =>
        tool.visible.value &&
        (!tool.isControllable || primaryToolIds.value.has(tool.id))
    )
  );

  // Whether every desktop tool fits on the bar. Like the mobile bar, the
  // primary group (Today plus every non-navigation tool) has
  // DESKTOP_PRIMARY_SLOTS places: when everything fits, More would only stand
  // in for the last tool, so the tool itself is shown; when it doesn't, More
  // takes the last place and holds the rest.
  const desktopToolsFit = useComputed(() => {
    if (isSmallScreen.value) return false;
    const barToolCount = primaryBarTools.value.filter(
      (tool) =>
        !LEADING_NAV_TOOL_IDS.has(tool.id) &&
        !TRAILING_NAV_TOOL_IDS.has(tool.id)
    ).length;
    // The extra 1 is Today.
    return 1 + barToolCount + moreTools.value.length <= DESKTOP_PRIMARY_SLOTS;
  });

  // The controllable tools that keep their own desktop button. Under
  // chat-first, a full bar has room for only one of Search and Chat next to
  // More, so Chat keeps its place and Search moves into More.
  const desktopPinnedToolIds = useComputed(() =>
    !desktopToolsFit.value &&
    primaryBarTools.value.some((tool) => tool.id === "open-chat")
      ? new Set(["open-chat"])
      : primaryToolIds.value
  );

  // The tools shown directly in the desktop toolbar, apart from the More tools
  // that fit (see `desktopToolsFit`).
  const desktopBarTools = useComputed(() =>
    tools.value.filter(
      (tool) =>
        tool.visible.value &&
        (!tool.isControllable || desktopPinnedToolIds.value.has(tool.id))
    )
  );

  // The tools in the More menu, or none when the menu (and its button) is not
  // shown.
  const moreMenuTools = useComputed(() => {
    if (isSmallScreen.value) return moreTools.value;
    if (desktopToolsFit.value) return [];
    return tools.value.filter(
      (tool) =>
        tool.visible.value &&
        tool.isControllable &&
        !desktopPinnedToolIds.value.has(tool.id)
    );
  });

  // Whether the chat tool is inside the More menu. Its unread badge is hidden
  // until the menu is opened, so the More button itself has to carry the
  // indicator.
  const chatInMoreMenu = useComputed(() =>
    moreMenuTools.value.some((tool) => tool.id === "open-chat")
  );

  const verseToolbarTools = useComputed(() => {
    if (!selectionState.value) {
      return [];
    }
    const resolved = toolsManager.getVerseToolbarTools({
      readingState: selectionState.value,
      sharedSession: sessionState.value,
      selectorState: selector,
      tabs: tabs,
      panesManager: panes,
      tabsLayoutManager: tabsLayout,
      readingPlans: props.state.readingPlans,
      playlists: props.state.playlists,
      friends: props.state.friends,
      os: props.state.os,
      login: props.state.login,
      gallery: props.state.gallery,
      features: props.state.features,
      window: {
        isMobile: props.state.app.isMobile.value,
      },
      chats,
      openSidebar: sidebar.openSidebar,
      openSearch: sidebar.openSearch,
      openChat: sidebar.openChatPanel,
      toast: props.state.app.toast,
      modals: props.state.modals,
      app: props.state.app,
      embedThemes: props.state.theme.themes,
      customizationLocator:
        props.state.customizations.activeCustomizationLocator,
      annotations: props.state.annotations,
      navigation: props.state.navigation,
      data: props.state.bibleData,
    });

    const { selectionUI } = settings.settings.value;
    if (!selectionUI.showHighlightColors) {
      return resolved.filter(
        (tool) =>
          !tool.id.startsWith("highlight-") && tool.id !== "clear-highlights"
      );
    }
    return resolved;
  });

  const hasVerseSelection = useComputed(
    () => (selectionState.value?.selectedVerses.value.length ?? 0) > 0
  );
  const isMinimalEmbed = useComputed(
    () => props.state.app.isMinimalEmbed?.value ?? false
  );
  const isCompactEmbed = useComputed(
    () => props.state.app.isCompactEmbed?.value ?? false
  );

  const selectionDiscoveredContent = useComputed(() => {
    const rs = selectionState.value;
    if (!rs || !props.state.app.isMobile.value || isMinimalEmbed.value) {
      return [];
    }
    return verseTaggedResultsFor(rs, props.state.discover.contentTypes.value);
  });
  // A pane fills the whole screen when it's fullscreen, or (on mobile) for any
  // open pane — mobile renders every pane fullscreen. Mirrors the "fills the
  // screen" rule in PanesManager/SeedBibleStateManager. Used to hide the
  // floating chapter nav so it doesn't float on top of a fullscreen pane.
  const isFullscreenPaneVisible = useComputed(() =>
    panes.panes.value.some(
      (pane) => pane.placement === "fullscreen" || isSmallScreen.value
    )
  );
  // The verse toolbar belongs to the reader, so it's suspended (not dismissed)
  // while a pane covers the reader — otherwise it floats on top of the pane and
  // hides most of it. The selection itself is kept, so the toolbar comes back
  // exactly as it was once the pane is closed.
  const isVerseToolbarVisible = useComputed(
    () =>
      hasVerseSelection.value &&
      !isFullscreenPaneVisible.value &&
      !props.state.annotations?.isDraftingNewAnnotation.value &&
      // In the playlist editor, picked verses are a step's passage, applied
      // from the editor's own pick bar; as on desktop (where this whole
      // toolbar steps aside), no verse toolbar opens over it. Its "tap
      // outside clears the selection" would also empty the pick the moment
      // Apply is touched.
      !isPlaylistEditorTab(props.state, selectedTab.value)
  );
  const shouldReplaceDefaultToolbar = useComputed(
    () => isSmallScreen.value && isVerseToolbarVisible.value
  );
  const isMoreMenuOpen = useSignal(false);
  // The More button (mobile tab or desktop button), so dismissing its menu
  // with Escape can hand focus back to it instead of dropping it on the
  // removed popover.
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  // The desktop More button disappears when its menu would be empty, so the
  // menu has to close with it — otherwise it stays "open" with no button, and
  // pops back up by itself the next time a tool arrives.
  useSignalEffect(() => {
    if (!isSmallScreen.value && moreMenuTools.value.length === 0) {
      isMoreMenuOpen.value = false;
    }
  });
  // Bottom chrome elements whose measured height drives
  // `--sb-reader-bottom-inset` on the document (chapter padding clears them).
  const toolbarWrapRef = useRef<HTMLDivElement>(null);
  const verseToolbarRef = useRef<HTMLDivElement>(null);
  const selectedToolbarToolId = useSignal<string | null>(null);
  // A tool's own dropdown is drawn only while the tool is on the bar. If the
  // tool moves into More while its dropdown is open, close it, so it doesn't
  // pop back open when the tool returns to the bar.
  useSignalEffect(() => {
    const id = selectedToolbarToolId.value;
    if (
      id &&
      !isSmallScreen.value &&
      moreMenuTools.value.some((tool) => tool.id === id)
    ) {
      selectedToolbarToolId.value = null;
    }
  });
  const selectedVerseToolId = useSignal<string | null>(null);
  // Whether the mobile verse sheet is showing its overflow actions. Collapsed by
  // default; reset whenever the selection clears. Reached by dragging the grab
  // handle up, or tapping it.
  const isVerseSheetExpanded = useSignal(false);

  /**
   * Natural height of the sheet's overflow row, measured from the DOM.
   *
   * The reveal is animated as an explicit pixel height (`height: auto` can't be
   * transitioned and can't track a finger), so the target has to be measured
   * rather than assumed.
   */
  const verseSheetOverflowHeight = useSignal(0);

  /**
   * Height of the sheet that is not the overflow row (handle, reference,
   * action cards, padding, and the swipe hint while it is showing). 0 until
   * measured; the fallback chrome stands in so the first paint still fits.
   */
  const verseSheetChromeHeight = useSignal(0);

  /**
   * Pixels the sheet may occupy vertically: the dynamic viewport below the
   * notch when that can be measured, otherwise the layout viewport. 0 until
   * the first measure.
   */
  const verseSheetViewportCap = useSignal(0);

  /**
   * How much of the overflow row is showing *right now*, in pixels, while a drag
   * is in progress. Null when no drag is active, which hands the height back to
   * the expanded/collapsed state so it can animate to its resting position.
   */
  const verseSheetDragReveal = useSignal<number | null>(null);

  /** Runs a verse toolbar action and clears the selection after it succeeds. */
  const handleVerseAction = async (
    action: () => void | Promise<void>,
    preserveSelection = false
  ): Promise<void> => {
    try {
      // The clear must run after a microtask, not synchronously. Clearing the
      // selection unmounts the mobile verse sheet under the finger, and a
      // retargeted pointerdown could otherwise land "outside" a pane the action
      // just opened (e.g. Ask AI's chat panel) and dismiss it.
      await action();

      if (!preserveSelection) {
        selectionState.value?.clearSelectedVerses();
      }
    } catch (error) {
      console.error("Verse toolbar action failed:", error);
    }
  };

  /** True while a finger is on the handle, so the settle animations stand down. */
  const isVerseSheetDragging = useComputed(
    () => verseSheetDragReveal.value !== null
  );

  // Which cards the verse toolbar shows. The render and the overflow check
  // below both read these, so the swipe hint can't disagree with the cards
  // actually on screen. Highlight and Save are built in rather than registered
  // tools, which is why they get their own flags.
  const showHighlightCard = useComputed(
    () =>
      !isMinimalEmbed.value &&
      settings.settings.value.selectionUI.showHighlightColors
  );
  const showSaveCard = useComputed(() => !isMinimalEmbed.value);
  const nonCancelVerseTools = useComputed(() =>
    verseToolbarTools.value.filter((tool) => tool.id !== "clear-selection")
  );

  /**
   * Whether the collapsed sheet is hiding something: action cards past the
   * first row, or notes or discovered content on the selection. Measured
   * height is not enough — the overflow row's padding, and a height left
   * behind after that row unmounts, both read as "more" when the sheet is
   * already showing everything.
   */
  const verseSheetHasHiddenContent = useComputed(() => {
    if (!isSmallScreen.value) return false;
    const cardCount =
      nonCancelVerseTools.value.filter((tool) => tool.visible.value).length +
      (showHighlightCard.value ? 1 : 0) +
      (showSaveCard.value ? 1 : 0);
    const annotationCount =
      selectionState.value?.selectionAnnotations.value.length ?? 0;
    return (
      cardCount > VERSE_SHEET_COLLAPSED_COUNT ||
      annotationCount > 0 ||
      selectionDiscoveredContent.value.length > 0
    );
  });

  /** Whether there is anything to reveal — no overflow row, nothing to drag to. */
  const hasVerseSheetOverflow = useComputed(
    () => verseSheetHasHiddenContent.value && verseSheetOverflowHeight.value > 0
  );

  /**
   * Largest the overflow row is allowed to grow. Past this, the note scrolls
   * inside the drawer instead of pushing the grab handle off the top.
   */
  const verseSheetMaxReveal = useComputed(() => {
    const viewport =
      verseSheetViewportCap.value > 0
        ? verseSheetViewportCap.value
        : viewportHeight.value;
    const chrome =
      verseSheetChromeHeight.value > 0
        ? verseSheetChromeHeight.value
        : VERSE_SHEET_FALLBACK_CHROME_PX;
    return Math.max(0, viewport - chrome - VERSE_SHEET_TOP_GAP_PX);
  });

  /** Overflow height actually shown when the sheet is fully open. */
  const verseSheetVisibleOverflowHeight = useComputed(() =>
    Math.min(verseSheetOverflowHeight.value, verseSheetMaxReveal.value)
  );

  /**
   * Height of the drawer's pinned actions. 0 until measured. Used to decide
   * whether that row can stay pinned without covering the note or clipping itself.
   */
  const verseSheetPinnedHeight = useSignal(0);

  /**
   * The pinned row sticks only when it fits in the open drawer and still leaves
   * a thumb's worth of the note showing. A bar taller than the drawer (a short
   * landscape screen, large text, wrapped labels) would clip its own buttons,
   * and those buttons refuse the scroll gesture — so the row scrolls instead.
   */
  const verseSheetPinFits = useComputed(() => {
    const pinned = verseSheetPinnedHeight.value;
    if (pinned <= 0) return true;
    const maxReveal = verseSheetMaxReveal.value;
    if (pinned > maxReveal + 0.5) return false;
    const contentBelow = verseSheetOverflowHeight.value - pinned;
    if (contentBelow <= 1) return true;
    return maxReveal - pinned >= VERSE_SHEET_PINNED_MIN_NOTE_ROOM_PX;
  });

  /**
   * The overflow row's height as rendered: tracking the finger mid-drag,
   * otherwise the resting height for the current expanded state (which the CSS
   * transition animates towards). Never taller than the viewport cap.
   */
  const verseSheetRevealHeight = useComputed(() => {
    const visible = verseSheetVisibleOverflowHeight.value;
    if (verseSheetDragReveal.value !== null) {
      return Math.min(verseSheetDragReveal.value, visible);
    }
    return isVerseSheetExpanded.value ? visible : 0;
  });

  // A submenu opened from the overflow row is portaled out of that row. Once
  // the row is fully shut, dismiss it — otherwise reopening the drawer would
  // bring the menu back, and a closed row's trigger is no longer on screen.
  useEffect(() => {
    if (!isSmallScreen.value || verseSheetRevealHeight.value > 0) return;
    const id = selectedVerseToolId.value;
    if (!id) return;
    const anchor = document.querySelector<HTMLElement>(
      `[data-verse-tool-id="${escapeAttrSelector(id)}"]`
    );
    if (anchor?.closest(".sb-verse-toolbar-overflow")) {
      selectedVerseToolId.value = null;
    }
  }, [
    isSmallScreen.value,
    verseSheetRevealHeight.value,
    selectedVerseToolId.value,
  ]);

  /**
   * True when the open drawer is shorter than its notes, so the overflow row
   * scrolls and must not also be a drag surface.
   */
  const isVerseSheetOverflowScrollable = useComputed(
    () =>
      !isVerseSheetDragging.value &&
      isVerseSheetExpanded.value &&
      verseSheetOverflowHeight.value > verseSheetMaxReveal.value + 0.5
  );

  const isVerseSheetOverflowUnclipped = useComputed(
    () => selectedVerseToolId.value !== null && !isVerseSheetDragging.value
  );

  // True when the sidebar drawer is open showing the tabs/saves view
  // (not the settings view) with the saves filter active.
  const isSavesViewOpen = useComputed(
    () =>
      sidebar.isMobileOpen.value &&
      !sidebar.isSettingsOpen.value &&
      saves.isFilterActive.value
  );

  /**
   * How open the overflow row is, from 0 (collapsed) to 1 (fully open). Measured
   * against the on-screen travel, not the full note, so a long annotation still
   * reaches 1 once the drawer is open.
   */
  const verseSheetRevealProgress = useComputed(() =>
    verseSheetVisibleOverflowHeight.value > 0
      ? Math.min(
          1,
          verseSheetRevealHeight.value / verseSheetVisibleOverflowHeight.value
        )
      : 0
  );

  const isBookmarksViewOpen = useComputed(
    () =>
      sidebar.isMobileOpen.value &&
      !sidebar.isSettingsOpen.value &&
      bookmarks.isPanelOpen.value
  );

  // True when the sidebar drawer is open showing the tabs list (not the
  // settings view, and not the saves or bookmarks view).
  const isTabsViewOpen = useComputed(
    () =>
      sidebar.isMobileOpen.value &&
      !sidebar.isSettingsOpen.value &&
      !saves.isFilterActive.value &&
      !bookmarks.isPanelOpen.value
  );

  const isTodayOpen = useComputed(() => props.state.today.isOpen.value);
  // The Profile screen and the two screens reached from it all count as "You".
  const isProfileOpen = useComputed(
    () =>
      props.state.isProfileOpen.value ||
      props.state.isEditProfileOpen.value ||
      props.state.isYourContentOpen.value
  );
  const activeMobileTab = useComputed<
    "today" | "you" | "bible" | "discover" | "more" | "none"
  >(() => {
    if (isMoreMenuOpen.value) return "more";
    // The Discover pane, not just a Discover view: on a phone the playlist
    // editor is a Discover view too, but it stands in for the reader.
    if (panes.panes.value.some((pane) => pane.id === DISCOVER_PANE_ID)) {
      return "discover";
    }
    if (isProfileOpen.value) return "you";
    if (sidebar.isSettingsOpen.value) return "none";
    // Chat, Saves and Bookmarks are all reached from More, so More stays lit
    // while any is showing — otherwise nothing in the bar would tell the user
    // where the panel covering the reader came from.
    if (sidebar.isChatPanelOpen.value) return "more";
    if (isSavesViewOpen.value) return "more";
    if (isBookmarksViewOpen.value) return "more";
    if (isTodayOpen.value) return "today";
    // Some other extension pane is covering the reader (opened from More).
    if (isFullscreenPaneVisible.value) return "more";
    if (sidebar.isMobileOpen.value) {
      // The tabs drawer. Tabs lives in the More menu, and unlike the panels
      // above this one replaces the reader rather than covering it, so no tab
      // is a truthful "you are here".
      return "none";
    }
    return "bible";
  });

  const previousChapterTool = useComputed(() => {
    const tool =
      tools.value.find((entry) => entry.id === "previous-chapter") ?? null;
    return tool?.visible.value ? tool : null;
  });
  const nextChapterTool = useComputed(() => {
    const tool =
      tools.value.find((entry) => entry.id === "next-chapter") ?? null;
    return tool?.visible.value ? tool : null;
  });
  const openSelectorTool = useComputed(() => {
    const tool =
      tools.value.find((entry) => entry.id === "open-selector") ?? null;
    return tool?.visible.value ? tool : null;
  });
  // The audio-reader extension's play/pause control, surfaced here instead
  // of the quick toolbar on mobile. `app` is forwarded so `showInEmbedded`
  // can hide the control in a partner-site embed.
  const audioPlayTool = useComputed(() => {
    if (!readingState.value) {
      return null;
    }
    return (
      toolsManager
        .getQuickTools({
          readingState: readingState.value,
          playlists: props.state.playlists,
          annotations: props.state.annotations,
          features: props.state.features,
          settings: props.state.settings,
          surface: "mobile-navigation-bar",
          app: props.state.app,
          readingPlans: props.state.readingPlans,
        })
        .find((tool) => tool.id === "ext_audioReader-play") ?? null
    );
  });
  // The mobile floating nav pill sits above everything, including the
  // fullscreen Discover panel used for playback. While a playlist is
  // playing, its chapter prev/next arrows are replaced with playlist
  // item prev/next arrows so they don't fight the playlist's own navigation.
  const playingPlaylist = useComputed(
    () => props.state.playlists.playing.value
  );
  // The playback whose reader a link took away from its step, offering the
  // way back. Only the selected tab's playback is ever `playing`, so the bar
  // never offers to move a reader that isn't on screen.
  const returnBarPlaying = useComputed(() => {
    const playing = playingPlaylist.value;
    return playing?.awayFromStep.value ? playing : null;
  });
  // Narration started in the tab in view and not yet stopped — playing, or
  // paused with its place kept. Its progress shows above the chapter pill on
  // mobile, or along the top of the toolbar on desktop.
  const audioPlayback = useComputed(() =>
    readingState.value
      ? props.state.audioPlayback.controllerFor(readingState.value)
      : null
  );

  const floatingAnchor = useComputed(() =>
    (selectionState.value?.selectedVerses.value ?? []).reduce<{
      x: number;
      y: number;
      selectedAt: number;
    } | null>((latest, verse) => {
      if (
        typeof verse.selectionX !== "number" ||
        typeof verse.selectionY !== "number"
      ) {
        return latest;
      }

      const selectedAt = verse.selectedAt ?? 0;
      if (!latest || selectedAt >= latest.selectedAt) {
        return {
          x: verse.selectionX,
          y: verse.selectionY,
          selectedAt,
        };
      }

      return latest;
    }, null)
  );
  const uiScale = useComputed(
    () => UI_SIZE_SCALE_MAP[settings.settings.value.uiSize]
  );
  // Verse toolbar highlight picker state (declared early so position clamping
  // can account for the picker's taller fallback height before measure).
  const isHighlightPickerOpen = useSignal(false);
  // Mobile color-strip hint: shown when the picker opens, cleared after the
  // first horizontal swipe, and reset the next time the picker is opened.
  // Component-local only — not persisted across sessions/reloads.
  const showHighlightColorSwipeHint = useSignal(true);
  const colorSwatchesRef = useRef<HTMLDivElement | null>(null);
  // Measured height of the floating desktop verse toolbar. Uses the same
  // `verseToolbarRef` already attached for `--sb-reader-bottom-inset` measuring.
  // The toolbar uses `transform: translate(-50%, -100%)`, so `top` is the bottom
  // edge — we need the real height so the taller color picker stays on-screen.
  const verseToolbarHeight = useSignal(0);

  // Keep the mobile sheet from growing past the screen. The viewport cap is
  // the dynamic viewport below the notch; the chrome is everything in the
  // sheet except the overflow row, remeasured as the hint comes and goes.
  useLayoutEffect(() => {
    if (!isSmallScreen.value || !isVerseToolbarVisible.value) return;

    const measureViewport = () => {
      const probed = readMobileSheetViewportCap();
      const next = probed > 0 ? probed : viewportHeight.peek();
      if (next !== verseSheetViewportCap.peek()) {
        verseSheetViewportCap.value = next;
      }
    };

    const measureChrome = () => {
      const sheet = verseToolbarRef.current;
      if (!sheet || isHighlightPickerOpen.peek()) return;
      const overflowEl = sheet.querySelector<HTMLElement>(
        ".sb-verse-toolbar-overflow"
      );
      // The swipe hint shrinks to nothing at full open, so counting its
      // mid-reveal height would move the drawer's cap under the finger.
      const hintEl = sheet.querySelector<HTMLElement>(
        ".sb-verse-toolbar-swipe-hint-collapsible"
      );
      const chrome = Math.round(
        sheet.offsetHeight -
          (overflowEl?.offsetHeight ?? 0) -
          (hintEl?.offsetHeight ?? 0)
      );
      if (chrome > 0 && chrome !== verseSheetChromeHeight.peek()) {
        verseSheetChromeHeight.value = chrome;
      }
    };

    measureViewport();
    measureChrome();
    window.addEventListener("resize", measureViewport);

    const sheet = verseToolbarRef.current;
    if (!sheet || typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", measureViewport);
    }
    const observer = new ResizeObserver(measureChrome);
    observer.observe(sheet);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measureViewport);
    };
  }, [
    isSmallScreen.value,
    isVerseToolbarVisible.value,
    isHighlightPickerOpen.value,
    isVerseSheetExpanded.value,
  ]);

  const floatingX = useComputed(() => {
    const inset = 84 * uiScale.value;
    return Math.min(
      Math.max(floatingAnchor.value?.x ?? viewportWidth.value / 2, inset),
      Math.max(inset, viewportWidth.value - inset)
    );
  });
  const floatingY = useComputed(() => {
    const scale = uiScale.value;
    // Prefer sitting just above the selection anchor.
    const preferredY = (floatingAnchor.value?.y ?? 0) - 16 * scale;
    // Fallback heights before ResizeObserver measures (avoids a clip flash).
    const measured = verseToolbarHeight.value;
    const fallback = (isHighlightPickerOpen.value ? 200 : 88) * scale;
    const height = measured > 0 ? measured : fallback;
    // Bottom of the toolbar is at `top`; top of toolbar is at `top - height`.
    // Keep a small viewport inset so nothing is flush with the browser chrome.
    const topInset = 8 * scale;
    const bottomInset = 8 * scale;
    const minY = topInset + height;
    const maxY = Math.max(minY, viewportHeight.value - bottomInset);
    return Math.min(Math.max(preferredY, minY), maxY);
  });

  // Drag-to-move offset applied on top of the anchor-computed position.
  // Reset when a fresh verse selection arrives so the toolbar re-docks.
  const verseToolbarOffset = useSignal({ dx: 0, dy: 0 });
  const verseToolbarDrag = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startDx: number;
    startDy: number;
  } | null>(null);
  const lastSelectedAtRef = useRef<number | null>(null);

  const currentSelectedAt = floatingAnchor.value?.selectedAt ?? null;
  if (lastSelectedAtRef.current !== currentSelectedAt) {
    lastSelectedAtRef.current = currentSelectedAt;
    verseToolbarOffset.value = { dx: 0, dy: 0 };
  }

  // Keep the measured height current as the picker expands/collapses.
  useEffect(() => {
    if (isSmallScreen.value || !isVerseToolbarVisible.value) {
      verseToolbarHeight.value = 0;
      return;
    }
    const el = verseToolbarRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const measure = () => {
      verseToolbarHeight.value = el.offsetHeight;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    isSmallScreen.value,
    isVerseToolbarVisible.value,
    isHighlightPickerOpen.value,
  ]);

  // When the mobile color picker opens, reset the strip to the start so the
  // "Swipe to see more" hint is meaningful for this open session.
  useEffect(() => {
    if (!isHighlightPickerOpen.value || !isSmallScreen.value) return;
    const el = colorSwatchesRef.current;
    if (!el) return;
    el.scrollLeft = 0;
  }, [isHighlightPickerOpen.value, isSmallScreen.value]);

  // Final on-screen position after drag, clamped so the taller picker can't be
  // dragged (or open) past the top/bottom of the viewport either.
  const clampedToolbarTop = useComputed(() => {
    const scale = uiScale.value;
    const topInset = 8 * scale;
    const bottomInset = 8 * scale;
    const measured = verseToolbarHeight.value;
    const fallback = (isHighlightPickerOpen.value ? 200 : 88) * scale;
    const height = measured > 0 ? measured : fallback;
    const minY = topInset + height;
    const maxY = Math.max(minY, viewportHeight.value - bottomInset);
    const y = floatingY.value + verseToolbarOffset.value.dy;
    return Math.min(Math.max(y, minY), maxY);
  });
  const clampedToolbarLeft = useComputed(() => {
    const inset = 84 * uiScale.value;
    const x = floatingX.value + verseToolbarOffset.value.dx;
    return Math.min(
      Math.max(x, inset),
      Math.max(inset, viewportWidth.value - inset)
    );
  });

  const handleVerseToolbarPointerDown = (event: PointerEvent) => {
    if (isSmallScreen.value) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button")) return;
    const container = event.currentTarget as HTMLElement;
    container.setPointerCapture?.(event.pointerId);
    verseToolbarDrag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startDx: verseToolbarOffset.value.dx,
      startDy: verseToolbarOffset.value.dy,
    };
    event.preventDefault();
  };

  const handleVerseToolbarPointerMove = (event: PointerEvent) => {
    const drag = verseToolbarDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    verseToolbarOffset.value = {
      dx: drag.startDx + (event.clientX - drag.startX),
      dy: drag.startDy + (event.clientY - drag.startY),
    };
  };

  const handleVerseToolbarPointerUp = (event: PointerEvent) => {
    const drag = verseToolbarDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const container = event.currentTarget as HTMLElement;
    container.releasePointerCapture?.(event.pointerId);
    verseToolbarDrag.current = null;
  };

  /** The overflow row, measured so the reveal has a pixel target to animate to. */
  const stopOverflowMeasure = useRef<(() => void) | null>(null);
  /** The scrolling overflow box (parent of the measured row), so it can be rewound. */
  const verseSheetScrollerRef = useRef<HTMLElement | null>(null);
  // A fresh function each render makes Preact detach and reattach the ref,
  // which tears down the ResizeObserver and builds another — once per frame
  // while the handle is dragged.
  const measureVerseSheetOverflow = useCallback(
    (element: HTMLElement | null) => {
      stopOverflowMeasure.current?.();
      stopOverflowMeasure.current = null;
      verseSheetScrollerRef.current = element?.parentElement ?? null;
      // A missing row means there is nothing left to reveal; a stale height
      // would keep "Swipe up to see more" over an empty sheet. This callback
      // is stable, so the write can't re-trigger it.
      if (!element) {
        if (verseSheetOverflowHeight.peek() !== 0) {
          verseSheetOverflowHeight.value = 0;
        }
        return;
      }
      const measure = () => {
        const next = element.scrollHeight;
        if (next !== verseSheetOverflowHeight.peek()) {
          verseSheetOverflowHeight.value = next;
        }
        const pinned = element.querySelector<HTMLElement>(
          ".sb-verse-toolbar-overflow-pinned"
        );
        const pinnedHeight = Math.round(pinned?.offsetHeight ?? 0);
        if (pinnedHeight !== verseSheetPinnedHeight.peek()) {
          verseSheetPinnedHeight.value = pinnedHeight;
        }
      };
      measure();
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      stopOverflowMeasure.current = () => observer.disconnect();
    },
    []
  );

  const resetVerseSheetScroll = () => {
    const scroller = verseSheetScrollerRef.current;
    if (!scroller || scroller.scrollTop === 0) return;
    scroller.scrollTop = 0;
  };

  /**
   * Place a note just below the pinned actions. `scrollIntoView` aligns
   * the note with the top of the scrollport, and the pinned row then covers
   * the top of it.
   */
  const alignVerseSheetToNote = (groupEl: HTMLElement) => {
    const scroller = verseSheetScrollerRef.current;
    if (!scroller) return;
    const pinned = scroller.querySelector<HTMLElement>(
      ".sb-verse-toolbar-overflow-pinned"
    );
    const coveredByPinned =
      pinned &&
      !pinned.classList.contains("sb-verse-toolbar-overflow-pinned-inline")
        ? pinned.offsetHeight
        : 0;
    const nextTop =
      groupEl.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      coveredByPinned;
    scroller.scrollTop = Math.max(0, nextTop);
  };

  /**
   * Elements inside the mobile sheet that must keep their own tap/scroll
   * behavior instead of starting the sheet drag, beyond the buttons and inputs
   * the sheet already skips: the horizontal highlight-color
   * strip (its own swipe gesture would fight the sheet's vertical one),
   * discovered content (extension cards often toggle on a plain `div`, which
   * `button` doesn't cover), and the notes once they scroll (a drag there
   * moves the note, not the sheet).
   */
  const VERSE_SHEET_DRAG_IGNORE_SELECTOR =
    ".sb-verse-toolbar-swatches, .sb-verse-toolbar-discovered, .sb-verse-toolbar-overflow-scrollable";

  /**
   * Escape on the floating verse toolbar: in the highlight colors it goes back
   * to the verse actions, keeping the selection; otherwise it clears it.
   * Returns true if the selection was cleared, false if only the picker closed.
   */
  const leaveVerseSheetStep = (): boolean => {
    if (isHighlightPickerOpen.value) {
      closeHighlightPicker();
      return false;
    }
    selectionState.value?.clearSelectedVerses();
    return true;
  };

  // Verse toolbar highlight picker state
  // Ref to the Highlight trigger button so closing the picker returns focus to
  // it, keeping the user inside the toolbar rather than landing on page body.
  const highlightTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Closes the highlight picker and returns focus to the Highlight button.
  // Used by the picker's Escape, the Back arrow, and the VerseToolbarFrame
  // onEscape when the picker is open — all three paths where the picker closes
  // without clearing the selection.
  const closeHighlightPicker = () => {
    isHighlightPickerOpen.value = false;
    requestAnimationFrame(() => highlightTriggerRef.current?.focus());
  };

  const customColorAnchorRef = useRef<HTMLButtonElement | null>(null);
  const customColorPickerOpen = useSignal(false);
  const customHighlightColors = useComputed(
    () => settings.settings.value.customHighlightColors
  );

  const applyCustomColor = (color: string) => {
    settings.addCustomHighlightColor(color);
    const rs = selectionState.value;
    if (!rs) return;

    // Confirming a colour is not navigation. Applying the highlight still
    // dismisses the selection (so the toolbar closes), but `?verse=` is
    // bound to that selection — put it back so Confirm doesn't rewrite the
    // address bar.
    const verseParam = navigation.currentUrl.peek().searchParams.get("verse");
    applyHighlightWithSession(
      rs,
      sessionState.value,
      {
        colorId: "yellow",
        customColor: color,
        customFontColor: getContrastTextColor(color),
      },
      !!login.userId.value
    );
    if (verseParam) {
      navigation.updateQueryParams({ verse: verseParam }, true);
    }
  };

  // Clear removes a saved highlight *and* the session's broadcast copy, so it
  // stays enabled while either is present. Testing only decorations inside a
  // session meant the button greyed itself out the moment the session's
  // highlight timer expired, with the saved highlight still on screen.
  const hasAnyHighlighted = useComputed(() => {
    const rs = selectionState.value;
    if (!rs) return false;

    const hasSavedHighlight = rs.selectedVerses.value.some((verse) =>
      rs.highlights.value.highlights.some((highlight) =>
        highlightContainsVerse(highlight, verse.verse.number)
      )
    );
    if (hasSavedHighlight) {
      return true;
    }

    const session = sessionState.value;
    if (!session || !session.userCanDecorate(session.localSessionId.value)) {
      return false;
    }

    // Only decorations clear can actually remove — its own shared highlights,
    // by deterministic id. An unrelated decoration from an extension sitting on
    // the same verse shouldn't light up a button that won't touch it.
    const decorationIds = new Set(
      rs.decorations.value.map((decoration) => decoration.id)
    );
    return rs.selectedVerses.value.some((verse) =>
      decorationIds.has(
        sharedHighlightDecorationId(
          verse.bookId,
          verse.chapterNumber,
          verse.verse.number
        )
      )
    );
  });

  const selectedVersesReference = useComputed(() => {
    const rs = selectionState.value;
    if (!rs) return "";
    const verses = rs.selectedVerses.value;
    const firstVerse = verses[0];
    if (!firstVerse) return "";

    const bookName = rs.chapterData.value?.book.name ?? firstVerse.bookId;
    const chapter = firstVerse.chapterNumber;
    const numbers = verses.map((v) => v.verse.number).sort((a, b) => a - b);
    const ranges: string[] = [];
    let start = numbers[0]!;
    let end = start;
    for (let i = 1; i < numbers.length; i++) {
      const next = numbers[i]!;
      if (next === end + 1) {
        end = next;
      } else {
        ranges.push(start === end ? `${start}` : `${start}-${end}`);
        start = next;
        end = next;
      }
    }
    ranges.push(start === end ? `${start}` : `${start}-${end}`);
    return `${bookName} ${chapter}:${ranges.join(",")}`;
  });

  // Annotations covering any of the currently selected verses — shown
  // read-only in the mobile verse sheet once it's expanded. Computed by the
  // reading state itself (see `BibleReadingManager.tsx`), which already
  // tracks both the active chapter's annotations and the live selection.
  const selectionAnnotations = useComputed(
    () => selectionState.value?.selectionAnnotations.value ?? []
  );
  // Friends' notes are in the sheet too, so only these get the edit/delete
  // menu. Decided by which list a note came from, as in Discover's list.
  const ownSelectionAnnotations = useComputed(() => {
    const verse = selectionState.value?.selectedVerses.value[0];
    return new Set<Annotation>(
      verse
        ? props.state.annotations.getAnnotationsForChapter(
            verse.bookId,
            verse.chapterNumber
          ).value
        : []
    );
  });

  // Reset picker and the mobile sheet's expanded state when selection clears.
  // The drag reveal goes too, so the next selection starts from rest.
  useEffect(() => {
    if (!hasVerseSelection.value) {
      isHighlightPickerOpen.value = false;
      isVerseSheetExpanded.value = false;
      selectedVerseToolId.value = null;
      verseSheetDragReveal.value = null;
    }
  }, [hasVerseSelection.value]);

  // A scrolled note should not be where the next open — or the next verse —
  // starts. The drawer's actions live at the top of that scroll. A jump
  // to a specific note (below) opts that selection out of the rewind: in a
  // browser the rewind can run after the jump has already placed the note.
  const verseSheetSelectionKey = useComputed(() => {
    const verses = selectionState.value?.selectedVerses.value ?? [];
    return verses
      .map(
        (verse) =>
          `${verse.bookId}:${verse.chapterNumber}:${verse.verse.number}`
      )
      .join("|");
  });

  useEffect(() => {
    if (isVerseSheetExpanded.value) return;
    resetVerseSheetScroll();
  }, [isVerseSheetExpanded.value]);

  /**
   * Selection a verse-marker jump has already placed in view.
   * Kept as the key, not a flag: a jump that doesn't change the selection
   * would otherwise stay set and skip the next verse's rewind.
   */
  const verseSheetNoteScrollKeyRef = useRef<string | null>(null);

  /** The verse sheet's pill filter: "all", "annotations" or a content group. */
  const verseSheetFilter = useSignal<string>("all");
  useEffect(() => {
    verseSheetFilter.value = "all";
  }, [verseSheetSelectionKey.value]);

  useEffect(() => {
    const placedSelection = verseSheetNoteScrollKeyRef.current;
    verseSheetNoteScrollKeyRef.current = null;
    if (
      placedSelection !== null &&
      placedSelection === verseSheetSelectionKey.value
    ) {
      return;
    }
    resetVerseSheetScroll();
  }, [verseSheetSelectionKey.value]);

  // Clicking an annotated verse number (BibleReader.tsx) sets this once;
  // expand the sheet and scroll to that verse's annotation group, then clear
  // it. Mirrors `readingState.scrollToVerse`'s consumer in TabsLayout.tsx.
  useEffect(() => {
    const rs = selectionState.value;
    if (!rs) return;

    let frame = 0;
    const dispose = effect(() => {
      const verseNumber = rs.pendingAnnotationScrollVerse.value;
      if (verseNumber === null) return;
      rs.pendingAnnotationScrollVerse.value = null; // consume once, immediately

      const group = groupAnnotationsByVerseRange(
        selectionAnnotations.value
      ).find((g) =>
        g.annotations.some((a) =>
          annotationVerseNumbers(a).includes(verseNumber)
        )
      );
      if (!group) return;

      verseSheetFilter.value = "all";
      isVerseSheetExpanded.value = true;
      verseSheetNoteScrollKeyRef.current = verseSheetSelectionKey.peek();
      const groupKey =
        group.annotations[0]?.id ??
        `${group.startVerseNumber}-${group.endVerseNumber}`;

      cancelAnimationFrame(frame);
      // After layout, so the pinned row's height and the note's position
      // are the ones the open drawer will actually use.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          const groupEl = document.getElementById(
            `sb-verse-toolbar-annotation-group-${groupKey}`
          );
          if (groupEl) alignVerseSheetToNote(groupEl);
        });
      });
    });

    return () => {
      cancelAnimationFrame(frame);
      dispose();
    };
  }, [selectionState.value]);

  // Keep `--sb-reader-bottom-inset` in sync with the open bottom chrome so
  // chapter content / end-of-chapter controls clear it when the toolbar grows
  // (mobile verse sheet "More", floating nav appearing, UI scale, etc.).
  //
  // The observers are built once and only re-pointed when the open chrome
  // changes (see the effect below) — rebuilding them per signal change churned
  // allocations and re-fired ResizeObserver's initial callback each time.
  const reobserveInsetRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (typeof ResizeObserver === "undefined") return;

    let frame = 0;
    let lastValue = "";

    // `--sb-reader-bottom-inset` is inherited by the whole document, so writing
    // it invalidates style for every element in the chapter. Most measures
    // produce the value we already wrote (a re-point, a child mutation, an
    // observer's initial callback), so only write on a real change.
    // `--sb-reader-bottom-chrome` is the same without the gap, for things that
    // sit right against the toolbar (the off-screen highlight notices).
    // `--sb-reader-bottom-tabs` is the part of it that slides off the screen
    // when the reader is scrolled down (`body.sb-scroll-hide-bars`): the
    // phone's tab bar, under the chapter pill. Chrome riding on the pill (the
    // playlist editor's bars) drops by this much with it.
    // `--sb-reader-bottom-bars` is the chrome's height without the mobile
    // verse sheet: it keeps its last value while the sheet is open, for things
    // that should stay put and be covered by the sheet rather than resize
    // every time a verse is tapped (the inline video docked on a sideways
    // phone).
    const write = (chromePx: number, tabsPx = 0, isVerseSheet = false) => {
      const next = `${chromePx + BOTTOM_CHROME_GAP_PX}px/${tabsPx}px/${isVerseSheet}`;
      if (next === lastValue) return;
      lastValue = next;
      root.style.setProperty(
        "--sb-reader-bottom-inset",
        `${chromePx + BOTTOM_CHROME_GAP_PX}px`
      );
      root.style.setProperty("--sb-reader-bottom-chrome", `${chromePx}px`);
      root.style.setProperty("--sb-reader-bottom-tabs", `${tabsPx}px`);
      if (!isVerseSheet) {
        root.style.setProperty("--sb-reader-bottom-bars", `${chromePx}px`);
      }
    };

    // The session group bar also sits outside its host's box (on top of the
    // nav on mobile, on top of the toolbar on desktop), so it's added on too.
    // While a link has the reader away from a playlist's step, the way back
    // sits there instead, in a wrapper it shares with any group bar.
    const findTopBars = (host: HTMLElement) => {
      const bars = host.querySelector(
        ":scope > .sb-session-group-bar, :scope > .sb-reader-top-bars"
      );
      return bars instanceof HTMLElement ? bars : null;
    };
    const topBarsHeight = (host: HTMLElement) =>
      findTopBars(host)?.offsetHeight ?? 0;

    // A playing passage's note sheet rides on top of the floating nav, outside
    // its box, so it's added on: a long note would otherwise cover the end of
    // the chapter and the discovered content after it.
    const navHeight = (nav: HTMLElement) => {
      const noteSheet = nav.querySelector(".sb-scripture-note-sheet");
      return (
        nav.offsetHeight +
        (noteSheet instanceof HTMLElement ? noteSheet.offsetHeight : 0) +
        topBarsHeight(nav)
      );
    };

    const measure = () => {
      const verse = verseToolbarRef.current;
      const wrap = toolbarWrapRef.current;
      const toolbar = wrap?.querySelector(".sb-reader-toolbar");
      const nav = wrap?.querySelector(".sb-reader-floating-nav");
      const navHeightPx = nav instanceof HTMLElement ? navHeight(nav) : 0;

      if (verse?.classList.contains("sb-verse-toolbar-mobile")) {
        write(verse.offsetHeight, 0, true);
        return;
      }

      if (nav instanceof HTMLElement && !(toolbar instanceof HTMLElement)) {
        write(navHeightPx);
        return;
      }
      if (!(toolbar instanceof HTMLElement)) return;

      let insetPx = toolbar.offsetHeight + topBarsHeight(toolbar);
      if (nav instanceof HTMLElement) {
        insetPx += navHeight(nav);
        write(insetPx, toolbar.offsetHeight);
        return;
      }
      // Desktop: toolbar floats above the viewport bottom.
      const bottom = parseFloat(getComputedStyle(toolbar).bottom);
      if (!Number.isNaN(bottom)) insetPx += bottom;
      // The playlist editor's banners and note, stacked above it.
      const stack = toolbar.querySelector(".sb-pe-toolbar-stack");
      if (stack instanceof HTMLElement) {
        insetPx += stack.offsetHeight + PE_TOOLBAR_STACK_GAP_PX;
      }

      write(insetPx);
    };

    const scheduleMeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };

    const observer = new ResizeObserver(scheduleMeasure);
    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => reobserve())
        : null;

    const reobserve = () => {
      observer.disconnect();
      mutationObserver?.disconnect();

      const verse = verseToolbarRef.current;
      const wrap = toolbarWrapRef.current;

      if (verse?.classList.contains("sb-verse-toolbar-mobile")) {
        observer.observe(verse);
      } else if (wrap) {
        observer.observe(wrap);
        const toolbar = wrap.querySelector(".sb-reader-toolbar");
        const nav = wrap.querySelector(".sb-reader-floating-nav");
        if (toolbar instanceof HTMLElement) {
          observer.observe(toolbar);
          const stack = toolbar.querySelector(".sb-pe-toolbar-stack");
          if (stack instanceof HTMLElement) observer.observe(stack);
          // The playlist editor's stack comes and goes with its step, and the
          // desktop group bar with the session, and the way back to a
          // playlist's step with a followed link.
          mutationObserver?.observe(toolbar, { childList: true });
          const topBars = findTopBars(toolbar);
          if (topBars) observer.observe(topBars);
        }
        if (nav instanceof HTMLElement) {
          observer.observe(nav);
          // The note sheet comes and goes with the playing step, and resizes
          // as it collapses or its note loads.
          const noteSheet = nav.querySelector(".sb-scripture-note-sheet");
          if (noteSheet instanceof HTMLElement) observer.observe(noteSheet);
          const topBars = findTopBars(nav);
          if (topBars) observer.observe(topBars);
          mutationObserver?.observe(nav, { childList: true });
        }
        mutationObserver?.observe(wrap, { childList: true });
      }

      scheduleMeasure();
    };

    reobserveInsetRef.current = reobserve;
    reobserve();

    return () => {
      reobserveInsetRef.current = null;
      cancelAnimationFrame(frame);
      observer.disconnect();
      mutationObserver?.disconnect();
      // Drop the runtime override so the CSS fallback in base.css takes over.
      root.style.removeProperty("--sb-reader-bottom-inset");
      root.style.removeProperty("--sb-reader-bottom-chrome");
      root.style.removeProperty("--sb-reader-bottom-tabs");
      root.style.removeProperty("--sb-reader-bottom-bars");
    };
  }, []);

  // Re-point the observers at whichever chrome is now open. Cheap enough to run
  // on every one of these — `reobserve` only re-registers and schedules a
  // measure, and the measure no-ops unless the height actually moved.
  useEffect(() => {
    reobserveInsetRef.current?.();
  }, [
    shouldReplaceDefaultToolbar.value,
    isVerseToolbarVisible.value,
    isVerseSheetExpanded.value,
    isHighlightPickerOpen.value,
    isSmallScreen.value,
    isMinimalEmbed.value,
    isCompactEmbed.value,
    activeMobileTab.value,
    sessionState.value?.follow?.value?.connectionId,
    sessionState.value?.follow?.value?.status,
  ]);

  // Clicking anywhere outside a verse or the verse toolbar dismisses the
  // verse selection (and therefore the toolbar). Only while the toolbar is
  // actually showing — with a pane covering the reader every tap lands
  // "outside", which would silently throw the selection away behind the pane
  // instead of restoring the toolbar when the pane closes.
  //
  // Excluding only `.sb-verse-decorator` for a mouse (rather than the whole
  // `.sb-chapter-content` container, or even the whole `.sb-verse`) is
  // deliberate: a verse's own `onClick` already handles toggling that
  // verse's selection, so this listener has to stand aside for it, but empty
  // space within the chapter — padding, the gap between verse spans, a
  // section heading — isn't a verse, and a tap there is exactly the "click
  // off of it on an empty space on the page" this listener exists to catch.
  // `.sb-verse` itself is too generous a target for that with a mouse: a
  // poetry verse's outer span (`.sb-verse-poetry`, `BibleReader.tsx`) is
  // `display: block`, so it — and each `.sb-verse-line` inside it — spans the
  // full content width regardless of how short the actual line of text is,
  // making most of a poem's visible blank space still read as "on the verse".
  // A verse's own decorator span (`.sb-verse-decorator`) wraps only the words
  // actually rendered, so that's the mouse target instead.
  //
  // A touch is far less precise, though, and there's no in-between "blank
  // space" for a finger to miss into that a mouse pointer couldn't also land
  // on deliberately, so a touch keeps checking the full `.sb-verse` — a tap
  // between two wrapped poetry lines still counts as "on the verse" rather
  // than clearing the selection out from under the finger that just placed
  // it. `event.pointerType` (native to `PointerEvent`, no plumbing needed)
  // picks the selector; the verse's own `onClick` guard for the poetry case
  // makes the same touch/mouse distinction, using its own pointerdown for the
  // pointer type since a `click` never carries it.
  //
  // A pane docked beside the reader (e.g. Discover, open on desktop) doesn't
  // cover it, so `isVerseToolbarVisible` stays true and this listener stays
  // attached — clicks inside that pane (composing an annotation, say) are
  // also excluded so they can't clear a selection the pane's own content is
  // actively using (e.g. the annotation title/target derived from it). The
  // exclusion has to key on `.sb-pane-shell-detached` rather than the bare
  // `.sb-pane-shell` — every reader tab slot (`TabsLayout.tsx`) is *also* a
  // `.sb-pane-shell`, just without the `-detached` modifier a floating,
  // fullscreen, or overlay pane carries (`PaneLayout.tsx`), so matching the
  // bare class swallowed every click anywhere in the reader, verse or not,
  // and the toolbar could never be dismissed by clicking off of it.
  //
  // The annotation item's three-dot menu (`ContextMenuWithButton`) is
  // portaled to `document.body`, so a click on it — or on one of its
  // Edit/Delete items — doesn't land inside `.sb-verse-toolbar` in the DOM
  // tree even though it's visually part of the toolbar. Excluding
  // `.sb-context-menu` (the portaled popup) keeps that click from reading as
  // "outside" and clearing the selection out from under the still-open menu.
  // A verse-tool submenu opened from the overflow row is portaled the same
  // way (`.sb-tool-context-menu`), so a tap on one of its options has to be
  // excluded too — otherwise the selection clears before the option's click
  // can run.
  // Same story for dialogs and modal sheets — the delete-confirmation dialog
  // Delete opens is portaled too (`ModalHost`), so without this, confirming
  // or cancelling it would also clear the selection out from under it. The
  // custom colour picker is the same kind of portal (`.sb-color-picker-layer`).
  useEffect(() => {
    if (!isVerseToolbarVisible.value) return;

    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const verseTapSelector =
        event.pointerType === "touch" ? ".sb-verse" : ".sb-verse-decorator";
      if (target.closest(verseTapSelector)) return;
      if (target.closest(".sb-verse-toolbar")) return;
      if (target.closest(".sb-pane-side-shell")) return;
      if (target.closest(".sb-bible-reader-discover-panel")) return;
      if (target.closest(".sb-inline-video")) return;
      if (target.closest(".sb-pane-shell-detached")) return;
      if (target.closest(".sb-context-menu")) return;
      if (target.closest(".sb-tool-context-menu")) return;
      if (
        target.closest(
          ".sb-dialog-backdrop, .sb-bottom-sheet-backdrop, .sb-bottom-sheet-modal"
        )
      )
        return;
      // ColorPicker portals to `document.body`, same as the context menu —
      // a pointerdown on the square, hue slider, or backdrop must not read
      // as "outside" and clear the selection out from under the picker.
      if (target.closest(".sb-color-picker-layer, #sb-color-picker-host"))
        return;
      selectionState.value?.clearSelectedVerses();
    };

    document.addEventListener("pointerdown", handleDocumentPointerDown);
    return () => {
      document.removeEventListener("pointerdown", handleDocumentPointerDown);
    };
  }, [isVerseToolbarVisible.value]);

  // Tapping anywhere outside the mobile More menu closes it. Deliberately done
  // with a document listener rather than a backdrop element so the tap still
  // reaches whatever was tapped — selecting a verse or hitting a top quick
  // toolbar button works normally while the menu is open, it just also
  // dismisses the menu. Capture phase so we still see the tap even if the
  // target stops propagation.
  //
  // `pointerdown` (rather than `click`) means a touch-scroll that starts while
  // the menu is open also dismisses it, since a scroll gesture begins with a
  // pointerdown. That is intended: it matches how dropdowns usually behave, and
  // dismissing as the gesture starts feels more responsive than waiting for it
  // to finish. Scrolling the menu's own list is unaffected — those touches land
  // inside the anchor and return early below.
  useEffect(() => {
    if (!isMoreMenuOpen.value) return;

    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      // The anchor wraps both the More button and the popover, so this covers
      // taps on either. The button's own click handler does the toggling.
      if (target?.closest(".sb-reader-toolbar-more-anchor")) return;
      isMoreMenuOpen.value = false;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        isMoreMenuOpen.value = false;
        // Escape is a keyboard dismissal, so send focus back to the button that
        // opened the menu — otherwise it is left on the now-unmounted popover and
        // the next Tab starts over from the top of the document. Only for
        // Escape: after an outside tap the user is already interacting
        // somewhere else, and pulling focus back would fight them.
        moreButtonRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handleDocumentPointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener(
        "pointerdown",
        handleDocumentPointerDown,
        true
      );
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMoreMenuOpen.value]);

  const { t } = useI18n();

  // Tapping Today again while its screen is showing closes it, like the You
  // tab. When something covers it (search, chat, More), the tap brings Today
  // back to the front instead.
  const openTodayScreen = () => {
    if (activeMobileTab.peek() === "today") {
      props.state.today.close();
      return;
    }
    isMoreMenuOpen.value = false;
    props.state.app.openTodayScreen();
  };

  // The "You" tab. Tapping it again while the Profile screen is up closes it,
  // matching how Search and Tabs toggle.
  const openProfileScreen = () => {
    const fromToday = props.state.today.isOpen.peek();
    if (props.state.isProfileOpen.value) {
      props.state.closeProfile();
      return;
    }
    isMoreMenuOpen.value = false;
    sidebar.closeSearchPanel();
    sidebar.closeChatPanel();
    sidebar.closeSettings();
    sidebar.closeSidebar();
    panes.closeAll();
    props.state.openProfile({ fromToday });
  };

  // Chat's unread/typing badges, shown on the More button while chat is
  // tucked inside the closed More menu.
  const moreButtonChatIndicators = (
    <>
      {chatInMoreMenu.value &&
        !isMoreMenuOpen.value &&
        unreadChatIndicator.value && (
          <span
            className="sb-reader-toolbar-unread-indicator"
            aria-label={
              chats.wasMentioned.value
                ? t("unread-mention", {
                    defaultValue: "Unread mention",
                  })
                : t("unread-messages", {
                    defaultValue: "Unread messages: {{count}}",
                    count: unreadChatIndicator.value,
                  })
            }
          >
            {unreadChatIndicator.value}
          </span>
        )}
      {chatInMoreMenu.value &&
        !isMoreMenuOpen.value &&
        hasTypingInChats.value && (
          <span
            className="sb-reader-toolbar-typing-indicator"
            aria-label={t("someone-is-typing", {
              defaultValue: "Someone is typing...",
            })}
          />
        )}
    </>
  );

  const closeMoreMenu = () => {
    isMoreMenuOpen.value = false;
  };

  const desktopTodayButton = (
    <div key="today" className="sb-reader-toolbar-item">
      <button
        type="button"
        className="sb-reader-toolbar-button"
        data-tool-id="open-today"
        aria-label={t("today", { defaultValue: "Today" })}
        onClick={() => {
          selectedToolbarToolId.value = null;
          openTodayScreen();
        }}
      >
        <CustomizableIcon id="today">
          <TodayIcon />
        </CustomizableIcon>
        <span className="sb-reader-toolbar-button-label">
          {t("today", { defaultValue: "Today" })}
        </span>
      </button>
    </div>
  );

  const desktopMoreButton = (
    <div
      key="more"
      className="sb-reader-toolbar-item sb-reader-toolbar-more-anchor"
    >
      <button
        type="button"
        ref={moreButtonRef}
        className="sb-reader-toolbar-button"
        data-tool-id="more"
        aria-label={t("more", { defaultValue: "More" })}
        aria-haspopup="menu"
        aria-expanded={isMoreMenuOpen.value}
        onClick={() => {
          selectedToolbarToolId.value = null;
          isMoreMenuOpen.value = !isMoreMenuOpen.value;
        }}
      >
        <MaterialIcon>menu</MaterialIcon>
        <span className="sb-reader-toolbar-button-label">
          {t("more", { defaultValue: "More" })}
        </span>
        {moreButtonChatIndicators}
      </button>
      {isMoreMenuOpen.value && (
        <MoreMenu
          tools={moreMenuTools.value}
          unreadChatIndicator={unreadChatIndicator.value}
          chatWasMentioned={chats.wasMentioned.value}
          hasTypingInChats={hasTypingInChats.value}
          onClose={closeMoreMenu}
        />
      )}
    </div>
  );

  // One labeled toolbar button (plus the divider that follows Previous or
  // precedes Next) for the desktop toolbar.
  const renderDesktopTool = (tool: BibleReaderToolbarTool) => {
    const ToolIcon = tool.icon;
    const menuItems =
      tool.getItems?.().filter((item) => item.visible.value) ?? [];
    const hasMenuItems = menuItems.length > 0;
    const hideLabel = tool.hideLabel;
    const label = translateTitle(t, tool.title);
    const itemElement = (
      <div
        key={tool.id}
        className={`sb-reader-toolbar-item${hideLabel ? " sb-reader-toolbar-item-arrow" : ""}`}
      >
        <ToolActionElement
          // A tool that opens a menu stays a button: the href
          // would advertise a destination the click never goes to.
          href={hasMenuItems ? null : tool.href.value}
          disabled={tool.disabled.value}
          onActivate={() => {
            if (hasMenuItems) {
              selectedToolbarToolId.value =
                selectedToolbarToolId.value === tool.id ? null : tool.id;
              return;
            }

            selectedToolbarToolId.value = null;
            tool.onSelect();
          }}
          dataToolId={tool.id}
          className="sb-reader-toolbar-button"
          ariaLabel={label}
        >
          <ToolIcon />
          {hideLabel ? (
            <span className="sb-visually-hidden">{label}</span>
          ) : (
            <span className="sb-reader-toolbar-button-label">{label}</span>
          )}
          {tool.id === "open-chat" && unreadChatIndicator.value && (
            <span
              className="sb-reader-toolbar-unread-indicator"
              aria-label={
                chats.wasMentioned.value
                  ? t("unread-mention", {
                      defaultValue: "Unread mention",
                    })
                  : t("unread-messages", {
                      defaultValue: "Unread messages: {{count}}",
                      count: unreadChatIndicator.value,
                    })
              }
            >
              {unreadChatIndicator.value}
            </span>
          )}
          {tool.id === "open-chat" && hasTypingInChats.value && (
            <span
              className="sb-reader-toolbar-typing-indicator"
              aria-label={t("someone-is-typing", {
                defaultValue: "Someone is typing...",
              })}
            />
          )}
        </ToolActionElement>
        {hasMenuItems && selectedToolbarToolId.value === tool.id && (
          <div
            className="sb-tool-context-menu"
            role="menu"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                selectedToolbarToolId.value = null;
                return;
              }
              handleVerticalListKeyNav(event, event.currentTarget);
            }}
          >
            <div
              className="sb-tool-context-menu-scroll"
              ref={attachMenuOverflowFade}
            >
              {menuItems.map((item) => {
                const MenuItemIcon = item.icon;
                return (
                  <button
                    key={item.id}
                    disabled={item.disabled.value}
                    onClick={() => {
                      item.onSelect();
                      selectedToolbarToolId.value = null;
                    }}
                    className="sb-tool-context-menu-item"
                    role="menuitem"
                  >
                    <MenuItemIcon />
                    <span>{translateTitle(t, item.title)}</span>
                  </button>
                );
              })}
            </div>
            <div className="sb-tool-context-menu-fade" hidden />
          </div>
        )}
      </div>
    );
    if (tool.id === "previous-chapter" || tool.id === "previous-item") {
      return [
        itemElement,
        <div
          key="divider-after-prev"
          className="sb-reader-toolbar-divider"
          aria-hidden="true"
        />,
      ];
    }
    if (tool.id === "next-chapter" || tool.id === "next-item") {
      return [
        <div
          key="divider-before-next"
          className="sb-reader-toolbar-divider"
          aria-hidden="true"
        />,
        itemElement,
      ];
    }
    return [itemElement];
  };

  // Opens (or closes) the tabs list in the sidebar drawer. Shared by the Tabs
  // bottom tab and the Tabs entry inside the More menu.
  const openTabsView = () => {
    isMoreMenuOpen.value = false;
    if (isTabsViewOpen.value) {
      // Already on the tabs list — tapping again closes it.
      sidebar.closeSidebar();
      return;
    }
    panes.closeAll();
    sidebar.closeSearchPanel();
    sidebar.closeChatPanel();
    sidebar.closeSettings();
    // Show the tabs list, not the saves or bookmarks view.
    if (saves.isFilterActive.value) {
      saves.toggleFilter();
    }
    saves.openedFromToolbar.value = false;
    bookmarks.closePanel();
    // Opened straight from the toolbar (not the book selector), so the tabs
    // header should show a Close (X), not a Back arrow to the selector.
    sidebar.tabsOpenedFromToolbar.value = true;
    sidebar.openSidebar();
  };

  // Opens (or closes) the saves view in the sidebar drawer. Shared by the
  // Saves bottom tab and the Saves entry inside the More menu.
  const openSavesView = () => {
    isMoreMenuOpen.value = false;
    if (isSavesViewOpen.value) {
      saves.closeView();
      sidebar.closeSidebar();
      return;
    }
    panes.closeAll();
    sidebar.closeSearchPanel();
    sidebar.closeChatPanel();
    sidebar.closeSettings();
    sidebar.openSidebar();
    saves.openedFromToolbar.value = true;
    if (!saves.isFilterActive.value) {
      saves.toggleFilter();
    }
  };

  // Opens (or closes) the bookmarks view in the sidebar drawer, from the
  // Bookmarks entry in the More menu.
  const openBookmarksView = () => {
    isMoreMenuOpen.value = false;
    if (isBookmarksViewOpen.value) {
      bookmarks.closePanel();
      sidebar.closeSidebar();
      return;
    }
    panes.closeAll();
    sidebar.closeSearchPanel();
    sidebar.closeChatPanel();
    sidebar.closeSettings();
    sidebar.openSidebar();
    bookmarks.openedFromToolbar.value = true;
    bookmarks.isPanelOpen.value = true;
  };

  const savesTabIcon = (filled: boolean) => (
    <SaveStarIcon isSaved={filled} size={24} />
  );

  /**
   * Display name for a book id, resolved from the current translation's
   * catalog.
   *
   * The catalog covers every book and tracks the reader's position the instant
   * it moves; the loaded chapter only ever describes one book, and during a
   * fast skim it describes the one the reader has already left. Falls back to
   * the chapter only while that translation's catalog is still downloading, and
   * only when it happens to be the book being asked about.
   */
  const resolveBookName = (id: string | null | undefined): string => {
    if (!id) {
      return "";
    }
    const state = readingState.value;
    const loadedBook = state?.chapterData.value?.book;
    const book =
      state?.translationBooks.value?.books.find((b) => b.id === id) ??
      (loadedBook?.id === id ? loadedBook : null);
    return book?.name ?? book?.commonName ?? id;
  };

  const getReaderNavLabel = () => {
    if (!readingState.value) {
      return <div>{t("books", { defaultValue: "Books" })}</div>;
    }
    return (
      <>
        <div>{resolveBookName(readingState.value?.bookId.value) || " "}</div>
        <div>{readingState.value?.chapterNumber.value}</div>
      </>
    );
  };

  const renderDesktopAudioControls = (playback: AudioPlaybackController) => {
    const isAudioPlaying = playback.isPlaying.value;
    const toggleLabel = isAudioPlaying
      ? t("pause", { defaultValue: "Pause" })
      : t("play", { defaultValue: "Play" });
    const stopLabel = t("stop", { defaultValue: "Stop" });
    return (
      <>
        <div className="sb-reader-toolbar-audio">
          <AudioScrubber playback={playback} showTimeRemaining />
        </div>
        <div className="sb-reader-toolbar-item sb-reader-toolbar-item-arrow">
          <button
            type="button"
            className="sb-reader-toolbar-button sb-reader-toolbar-audio-toggle"
            aria-label={toggleLabel}
            onClick={() =>
              isAudioPlaying ? playback.pause() : playback.play()
            }
          >
            <MaterialIcon>
              {isAudioPlaying ? "pause" : "play_arrow"}
            </MaterialIcon>
            <span className="sb-visually-hidden">{toggleLabel}</span>
          </button>
        </div>
        {!isAudioPlaying && (
          <div className="sb-reader-toolbar-item sb-reader-toolbar-item-arrow">
            <button
              type="button"
              className="sb-reader-toolbar-button sb-reader-toolbar-audio-stop"
              aria-label={stopLabel}
              onClick={() => playback.stop()}
            >
              <StopIcon />
              <span className="sb-visually-hidden">{stopLabel}</span>
            </button>
          </div>
        )}
        <div className="sb-reader-toolbar-divider" aria-hidden="true" />
      </>
    );
  };

  const getPlayingNavLabel = (playing: PlayingState) => {
    const currentItem = playing.currentItem.value;
    if (currentItem) {
      const label = playlistItemLabel(currentItem, t, resolveBookName);
      return (
        <>
          <div>{label}</div>
        </>
      );
    }

    return getReaderNavLabel();
  };

  // Pills narrow the sheet to one category (Notes, or one kind of content,
  // named as its section is) once there's more than one to choose from.
  const contentGroupKey = (group: VerseTaggedResultGroup) =>
    group.definition ? `type:${group.definition.id}` : "content";
  const verseSheetCategories = [
    ...(selectionAnnotations.value.length > 0
      ? [
          {
            value: "annotations",
            label: t("notes", { defaultValue: "Notes" }),
          },
        ]
      : []),
    ...selectionDiscoveredContent.value.map((group) => ({
      value: contentGroupKey(group),
      label: group.definition
        ? translateTitle(t, group.definition.title)
        : t("content", { defaultValue: "Content" }),
    })),
  ];
  const showVerseSheetFilters = verseSheetCategories.length > 1;
  const verseSheetFilterOptions = showVerseSheetFilters
    ? [
        { value: "all", label: t("all", { defaultValue: "All" }) },
        ...verseSheetCategories,
      ]
    : [];
  // Back to All when the chosen kind is gone (another verse, say).
  const activeVerseSheetFilter = verseSheetFilterOptions.some(
    (option) => option.value === verseSheetFilter.value
  )
    ? verseSheetFilter.value
    : "all";
  const visibleVerseSheetContent =
    activeVerseSheetFilter === "all"
      ? selectionDiscoveredContent.value
      : selectionDiscoveredContent.value.filter(
          (group) => contentGroupKey(group) === activeVerseSheetFilter
        );

  return (
    <>
      {!shouldReplaceDefaultToolbar.value && (
        <div
          ref={toolbarWrapRef}
          className={`sb-reader-toolbar-wrap${
            isCompactEmbed.value ? " sb-reader-toolbar-wrap-embed" : ""
          }`}
          dir={readingState.value?.translation.value?.textDirection ?? "auto"}
        >
          {isSmallScreen.value &&
            activeMobileTab.value === "bible" &&
            // In the playlist editor, chapter nav floats only over a
            // scripture step's page, where moving chapters can re-point the
            // step; the list and the other steps' cards cover the reader.
            (!isPlaylistEditorTab(props.state, selectedTab.value) ||
              !!playlistEditorScriptureStep(props.state, selectedTab.value)) &&
            (() => {
              const audio =
                audioPlayTool.value && audioPlayTool.value.visible.value
                  ? audioPlayTool.value
                  : null;

              const playing = playingPlaylist.value;
              // A link that took the reader away from the playlist's step
              // hands the arrows back to chapters until they go back.
              const away = !!playing?.awayFromStep.value;
              const stepsInControl = !!playing && !away;
              const prev = stepsInControl ? null : previousChapterTool.value;
              const next = stepsInControl ? null : nextChapterTool.value;
              const selector = openSelectorTool.value;
              if (!audio && !prev && !next && !selector && !playing) {
                return null;
              }

              const AudioIcon = audio?.icon;
              const PrevIcon = prev?.icon;
              const NextIcon = next?.icon;

              const playback = audioPlayback.value;
              // While playing, progress runs above the chapter pill where it
              // can be scrubbed; paused, it shrinks to a ring around the play
              // button so the pill area goes back to plain navigation.
              const isScrubbing = !!playback?.isPlaying.value;
              // Anything the reader has to answer or act on (a host asking
              // them back, audio on offer, their own audio out of step with
              // the group's) can't wait for the playlist to finish, so it
              // takes the note sheet's place.
              const showsGroupBar =
                !!sessionState.value &&
                (!playing ||
                  !!sessionState.value.incomingComeBackRequest.value ||
                  !!sessionState.value.audioOffer.value ||
                  sessionState.value.leadsSharedAudio.value ||
                  sessionState.value.isListeningOnOwn.value);

              return (
                <div
                  className={`sb-reader-floating-nav${
                    isScrubbing ? " sb-reader-floating-nav-scrubbing" : ""
                  }`}
                  role="group"
                  aria-label={t("chapter-navigation", {
                    defaultValue: "Chapter navigation",
                  })}
                >
                  {playing && !showsGroupBar && !away && (
                    <ScriptureNoteSheet
                      playing={playing}
                      resolveBookName={resolveBookName}
                    />
                  )}
                  {playing && sessionState.value && !showsGroupBar && !away && (
                    <QuestionAnswersSheet
                      session={sessionState.value}
                      playing={playing}
                    />
                  )}
                  {returnBarPlaying.value && (
                    // Under the group bar rather than in place of it: with
                    // the arrows on chapters, it's the only way back.
                    <div className="sb-reader-top-bars sb-reader-top-bars-mobile">
                      {showsGroupBar && sessionState.value && (
                        <SessionGroupBar
                          session={sessionState.value}
                          resolveBookName={resolveBookName}
                          layout="mobile"
                        />
                      )}
                      <PlaylistReturnBar
                        playing={returnBarPlaying.value}
                        resolveBookName={resolveBookName}
                        layout="mobile"
                      />
                    </div>
                  )}
                  {!playing &&
                    !showsGroupBar &&
                    (() => {
                      // The playlist editor's scripture step keeps its note
                      // where playback shows one.
                      const step = playlistEditorScriptureStep(
                        props.state,
                        selectedTab.value
                      );
                      return step ? (
                        <PlaylistStepNoteSheet
                          key={step.index}
                          state={props.state}
                          index={step.index}
                          item={step.item}
                          resolveBookName={resolveBookName}
                        />
                      ) : null;
                    })()}
                  {/* Shares the spot above the nav with the note sheets, so
                      only one of them is ever shown. */}
                  {showsGroupBar &&
                    sessionState.value &&
                    !returnBarPlaying.value && (
                      <SessionGroupBar
                        session={sessionState.value}
                        resolveBookName={resolveBookName}
                        layout="mobile"
                      />
                    )}
                  {audio && AudioIcon && (
                    <div className="sb-reader-floating-nav-play-wrap">
                      <button
                        type="button"
                        disabled={audio.disabled.value}
                        onClick={() => audio.onSelect()}
                        className="sb-reader-floating-nav-play"
                        aria-label={translateTitle(t, audio.title)}
                      >
                        <AudioIcon />
                      </button>
                      {playback && !isScrubbing && (
                        <AudioProgressRing playback={playback} />
                      )}
                    </div>
                  )}

                  {(prev || next || selector || playing) && (
                    <div className="sb-reader-floating-nav-group-wrap">
                      {playback && isScrubbing && (
                        <AudioScrubber
                          playback={playback}
                          showTimeRemaining
                          className="sb-reader-floating-nav-scrubber"
                        />
                      )}
                      <div className="sb-reader-floating-nav-group">
                        {playing && stepsInControl ? (
                          <button
                            type="button"
                            disabled={!playing.hasPrevious.value}
                            onClick={() => playing.previous()}
                            onPointerDown={spawnRipple}
                            className="sb-reader-floating-nav-arrow"
                            aria-label={t("previous", {
                              defaultValue: "Previous",
                            })}
                          >
                            <MaterialIcon>skip_previous</MaterialIcon>
                          </button>
                        ) : (
                          prev &&
                          PrevIcon && (
                            <ToolActionElement
                              href={prev.href.value}
                              disabled={prev.disabled.value}
                              onActivate={prev.onSelect}
                              onPointerDown={spawnRipple}
                              className="sb-reader-floating-nav-arrow"
                              ariaLabel={translateTitle(t, prev.title)}
                              dataToolId={prev.id}
                            >
                              <PrevIcon />
                            </ToolActionElement>
                          )
                        )}

                        {playing && stepsInControl ? (
                          <button
                            type="button"
                            onClick={() =>
                              (props.state.playlists.view.value =
                                "play_playlist")
                            }
                            onPointerDown={spawnRipple}
                            className="sb-reader-floating-nav-label"
                          >
                            {getPlayingNavLabel(playing)}
                          </button>
                        ) : (
                          selector && (
                            <button
                              type="button"
                              {...flingSafeTapHandlers(
                                selector.onSelect,
                                spawnRipple
                              )}
                              className="sb-reader-floating-nav-label"
                            >
                              {getReaderNavLabel()}
                            </button>
                          )
                        )}

                        {playing && stepsInControl ? (
                          <button
                            type="button"
                            disabled={!playing.canPressNext.value}
                            onClick={() => playing.next()}
                            onPointerDown={spawnRipple}
                            className="sb-reader-floating-nav-arrow"
                            aria-label={t("next", { defaultValue: "Next" })}
                          >
                            <MaterialIcon>skip_next</MaterialIcon>
                          </button>
                        ) : (
                          next &&
                          NextIcon && (
                            <ToolActionElement
                              href={next.href.value}
                              disabled={next.disabled.value}
                              onActivate={next.onSelect}
                              onPointerDown={spawnRipple}
                              className="sb-reader-floating-nav-arrow"
                              ariaLabel={translateTitle(t, next.title)}
                              dataToolId={next.id}
                            >
                              <NextIcon />
                            </ToolActionElement>
                          )
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

          {!isCompactEmbed.value && (
            <div
              className={`sb-reader-toolbar${isSmallScreen.value ? " sb-reader-toolbar-mobile-layout" : " sb-reader-toolbar-labeled"}${
                !isSmallScreen.value && audioPlayback.value
                  ? " sb-reader-toolbar-has-audio"
                  : ""
              }${
                !isSmallScreen.value &&
                ((sessionState.value &&
                  isSessionGroupBarShown(sessionState.value)) ||
                  returnBarPlaying.value)
                  ? " sb-reader-toolbar-has-group-bar"
                  : ""
              }`}
            >
              {!isSmallScreen.value &&
                (returnBarPlaying.value ? (
                  // Under the group bar rather than in place of it: with the
                  // arrows on chapters, it's the only way back.
                  <div className="sb-reader-top-bars sb-reader-top-bars-desktop">
                    {sessionState.value && (
                      <SessionGroupBar
                        session={sessionState.value}
                        resolveBookName={resolveBookName}
                        layout="desktop"
                      />
                    )}
                    <PlaylistReturnBar
                      playing={returnBarPlaying.value}
                      resolveBookName={resolveBookName}
                      layout="desktop"
                    />
                  </div>
                ) : (
                  sessionState.value && (
                    <SessionGroupBar
                      session={sessionState.value}
                      resolveBookName={resolveBookName}
                      layout="desktop"
                    />
                  )
                ))}
              {!isSmallScreen.value &&
                (() => {
                  // Desktop: a shared session's answers to the playing
                  // question stack above this toolbar.
                  const playing = playingPlaylist.value;
                  const step = playing?.currentItem.value;
                  return playing &&
                    !playing.awayFromStep.value &&
                    sessionState.value &&
                    step?.type === "html" &&
                    step.question ? (
                    <div className="sb-pe-toolbar-stack sb-question-answers-dock">
                      <QuestionAnswersSheet
                        session={sessionState.value}
                        playing={playing}
                        docked
                      />
                    </div>
                  ) : null;
                })()}
              {!isSmallScreen.value &&
                (() => {
                  // Desktop: the playlist editor's scripture step stacks its
                  // banners and its note above this toolbar, as a phone
                  // stacks them above the chapter pill.
                  const step = playlistEditorScriptureStep(
                    props.state,
                    selectedTab.value
                  );
                  return step ? (
                    <PlaylistEditorToolbarStack
                      state={props.state}
                      index={step.index}
                      item={step.item}
                      resolveBookName={resolveBookName}
                    />
                  ) : null;
                })()}
              {isSmallScreen.value ? (
                <>
                  <MobileBottomTab
                    iconNode={
                      <CustomizableIcon id="today">
                        <TodayIcon />
                      </CustomizableIcon>
                    }
                    label={t("today", { defaultValue: "Today" })}
                    active={activeMobileTab.value === "today"}
                    onClick={() => {
                      void openTodayScreen();
                    }}
                  />

                  <MobileBottomTab
                    iconNode={<SelfAvatarVisual state={props.state} />}
                    label={t("you", { defaultValue: "You" })}
                    active={activeMobileTab.value === "you"}
                    onClick={openProfileScreen}
                  />

                  <MobileBottomTab
                    iconNode={
                      <CustomizableIcon
                        id="books"
                        className="sb-reader-toolbar-seed-icon"
                      >
                        <SeedBibleIcon
                          size={24}
                          animated
                          className="sb-reader-toolbar-seed-icon"
                        />
                      </CustomizableIcon>
                    }
                    label={t("bible", { defaultValue: "Bible" })}
                    active={activeMobileTab.value === "bible"}
                    onClick={() => {
                      // The Bible text is already showing, so there's nothing to
                      // dismiss — open the book selector instead of doing nothing.
                      if (activeMobileTab.value === "bible") {
                        openSelectorTool.value?.onSelect();
                        return;
                      }
                      isMoreMenuOpen.value = false;
                      sidebar.closeSearchPanel();
                      sidebar.closeChatPanel();
                      sidebar.closeSettings();
                      sidebar.closeSidebar();
                      // Close any fullscreen pane (e.g. Today).
                      panes.closeAll();
                      selectedToolbarToolId.value = null;
                    }}
                  />

                  <MobileBottomTab
                    iconNode={
                      <CustomizableIcon id="discover">
                        <DiscoverSearchIcon />
                      </CustomizableIcon>
                    }
                    label={t("discover", { defaultValue: "Discover" })}
                    active={activeMobileTab.value === "discover"}
                    onClick={() => {
                      isMoreMenuOpen.value = false;
                      // Dismiss whatever else covers the reader (Today, the
                      // tabs/saves drawer, chat, settings) before Discover
                      // fills the screen.
                      if (activeMobileTab.value !== "discover") {
                        panes.closeAll();
                      }
                      sidebar.closeChatPanel();
                      sidebar.closeSettings();
                      sidebar.closeSidebar();
                      props.state.app.toggleDiscoverSearch();
                    }}
                  />

                  <div className="sb-reader-toolbar-item sb-reader-toolbar-mobile-tab sb-reader-toolbar-more-anchor">
                    <button
                      type="button"
                      ref={moreButtonRef}
                      onClick={() => {
                        // Opening the More menu should dismiss whatever else is
                        // covering the reader — the search bar, the chat panel,
                        // the settings view, or the tabs/saves drawer — the
                        // same way the other bottom tabs do. Extension panes are
                        // left alone, since those are opened *from* this menu.
                        if (!isMoreMenuOpen.value) {
                          sidebar.closeSearchPanel();
                          sidebar.closeChatPanel();
                          sidebar.closeSettings();
                          sidebar.closeSidebar();
                        }
                        isMoreMenuOpen.value = !isMoreMenuOpen.value;
                      }}
                      className={`sb-reader-toolbar-button sb-reader-toolbar-mobile-tab-button${
                        activeMobileTab.value === "more"
                          ? " sb-reader-toolbar-mobile-tab-button-active"
                          : ""
                      }`}
                      aria-label={t("more", { defaultValue: "More" })}
                      aria-expanded={isMoreMenuOpen.value}
                    >
                      <span
                        className="material-symbols-outlined sb-reader-toolbar-mobile-tab-icon"
                        aria-hidden="true"
                      >
                        menu
                      </span>
                      <span className="sb-reader-toolbar-mobile-tab-label">
                        {t("more", { defaultValue: "More" })}
                      </span>
                      {moreButtonChatIndicators}
                    </button>

                    {isMoreMenuOpen.value && (
                      <MoreMenu
                        tools={moreTools.value}
                        unreadChatIndicator={unreadChatIndicator.value}
                        chatWasMentioned={chats.wasMentioned.value}
                        hasTypingInChats={hasTypingInChats.value}
                        pinnedItems={[
                          {
                            id: "saves",
                            label: t("saves", {
                              defaultValue: "Saves",
                            }),
                            iconNode: savesTabIcon(false),
                            onClick: openSavesView,
                          },
                          {
                            id: "bookmarks",
                            label: t("bookmarks", {
                              defaultValue: "Bookmarks",
                            }),
                            iconNode: (
                              <BookmarkStackIcon bookmarks={[]} size={24} />
                            ),
                            onClick: openBookmarksView,
                          },
                          {
                            id: "tabs",
                            label: t("tabs", {
                              defaultValue: "Tabs",
                            }),
                            iconNode: <SbTabsIcon />,
                            onClick: openTabsView,
                          },
                        ]}
                        onClose={closeMoreMenu}
                      />
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* The way back takes its spot while a link has the reader
                      away from the step the note belongs to. */}
                  {playingPlaylist.value &&
                    !playingPlaylist.value.awayFromStep.value && (
                      <ScriptureNoteShowTab playing={playingPlaylist.value} />
                    )}
                  {audioPlayback.value &&
                    renderDesktopAudioControls(audioPlayback.value)}
                  {(() => {
                    const bar = desktopBarTools.value;
                    // Today leads the primary group, right after the leading
                    // chapter/playlist navigation; More closes it, right
                    // before the trailing navigation.
                    const todayIndex = indexOrEnd(
                      bar.findIndex(
                        (tool) => !LEADING_NAV_TOOL_IDS.has(tool.id)
                      ),
                      bar
                    );
                    const moreIndex = indexOrEnd(
                      bar.findIndex((tool) =>
                        TRAILING_NAV_TOOL_IDS.has(tool.id)
                      ),
                      bar
                    );
                    return [
                      ...bar.slice(0, todayIndex).flatMap(renderDesktopTool),
                      desktopTodayButton,
                      ...bar
                        .slice(todayIndex, moreIndex)
                        .flatMap(renderDesktopTool),
                      ...(desktopToolsFit.value
                        ? moreTools.value.flatMap(renderDesktopTool)
                        : []),
                      moreMenuTools.value.length > 0 ? desktopMoreButton : null,
                      ...bar.slice(moreIndex).flatMap(renderDesktopTool),
                    ];
                  })()}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {isVerseToolbarVisible.value && verseToolbarTools.value.length > 0 && (
        <VerseToolbarFrame
          mobile={isSmallScreen.value}
          onEscape={() => {
            // Capture the element before leaveVerseSheetStep clears it.
            // leaveVerseSheetStep returns true when it cleared the selection
            // (toolbar will close) and false when it only closed the highlight
            // picker (toolbar stays open, focus returns to Highlight button via
            // the picker's own Escape handler). Only return focus to the verse
            // when the whole toolbar is dismissed.
            const el = selectionState.value?.selectedVerseEl.value ?? null;
            const selectionCleared = leaveVerseSheetStep();
            if (selectionCleared && el) {
              el.focus({ preventScroll: true });
            }
          }}
          floating={{
            ref: verseToolbarRef,
            className:
              "sb-verse-toolbar sb-verse-toolbar-floating sb-verse-toolbar-draggable",
            style: {
              left: `${clampedToolbarLeft.value}px`,
              top: `${clampedToolbarTop.value}px`,
            },
            onPointerDown: handleVerseToolbarPointerDown,
            onPointerMove: handleVerseToolbarPointerMove,
            onPointerUp: handleVerseToolbarPointerUp,
            onPointerCancel: handleVerseToolbarPointerUp,
          }}
          // Non-modal, with no backdrop: the chapter stays tappable so the
          // selection can grow while the sheet is up.
          sheet={{
            sheetRef: verseToolbarRef,
            className: `sb-verse-toolbar sb-verse-toolbar-mobile${
              // Suppresses the settle animations, so the sheet tracks the
              // finger exactly instead of easing towards it.
              isVerseSheetDragging.value ? " sb-verse-sheet-dragging" : ""
            }${
              // Lets the notes scroll. The sheet itself must not keep
              // `touch-action: none`, or that would block the scroller.
              isVerseSheetOverflowScrollable.value
                ? " sb-verse-sheet-scrollable"
                : ""
            }`,
            label: t("verse-actions", { defaultValue: "Verse actions" }),
            onCloseStart: () => {
              const state = selectionState.value;
              closingSelection.current = state
                ? {
                    state,
                    verses: state.selectedVerses.peek(),
                    verseEl: state.selectedVerseEl.peek(),
                  }
                : null;
            },
            onClose: () => {
              // Closed from the keyboard (Escape or ✕), focus is still on a
              // control inside the sheet, which is about to go. Put it back on
              // the verse, as the floating toolbar does. Left alone when a
              // verse was picked mid-slide or focus already went elsewhere.
              const handFocusBackTo = (verseEl: HTMLElement | null) => {
                const active = document.activeElement;
                const focusIsLost =
                  !active ||
                  active === document.body ||
                  !!verseToolbarRef.current?.contains(active);
                if (focusIsLost && verseEl?.isConnected) {
                  verseEl.focus({ preventScroll: true });
                }
              };
              const closing = closingSelection.current;
              closingSelection.current = null;
              if (!closing) {
                const verseEl = selectionState.value?.selectedVerseEl.peek();
                selectionState.value?.clearSelectedVerses();
                handFocusBackTo(verseEl ?? null);
                return;
              }
              const { state, verses, verseEl } = closing;
              state.selectedVerses.value = state.selectedVerses.value.filter(
                (verse) => !verses.includes(verse)
              );
              if (state.selectedVerses.value.length === 0) {
                handFocusBackTo(verseEl);
              }
            },
            // Only in the picker, where ✕ and Escape go back a step. Otherwise
            // they're left to the sheet, which slides out before `onClose`.
            onCloseButton: isHighlightPickerOpen.value
              ? closeHighlightPicker
              : undefined,
            onEscape: isHighlightPickerOpen.value
              ? closeHighlightPicker
              : undefined,
            closeLabel: isHighlightPickerOpen.value
              ? t("back", { defaultValue: "Back" })
              : t("close", { defaultValue: "Close" }),
            closeIcon: isHighlightPickerOpen.value ? (
              <MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>
            ) : (
              "close"
            ),
            backdrop: false,
            portal: false,
            scrollBody: false,
            dragSurface: "sheet",
            dragIgnoreSelector: VERSE_SHEET_DRAG_IGNORE_SELECTOR,
            // The picker has no overflow row to reveal, and its swatch strip
            // already owns horizontal swipes.
            dragDisabled: isHighlightPickerOpen.value,
            expansion: {
              expanded: isVerseSheetExpanded.value,
              onExpandedChange: (expanded) => {
                isVerseSheetExpanded.value = expanded;
              },
              canExpand: hasVerseSheetOverflow.value,
              distance: verseSheetVisibleOverflowHeight.value,
              onDragReveal: (reveal) => {
                verseSheetDragReveal.value = reveal;
              },
              expandLabel: t("show-more-verse-actions", {
                defaultValue: "Show more actions",
              }),
              collapseLabel: t("show-fewer-verse-actions", {
                defaultValue: "Show fewer actions",
              }),
            },
          }}
        >
          {(isHighlightPickerOpen.value || isSmallScreen.value) && (
            <div
              className={`sb-verse-toolbar-ref${
                isHighlightPickerOpen.value
                  ? " sb-verse-toolbar-ref-with-back"
                  : ""
              }`}
            >
              {/* Desktop keeps a back chevron next to the reference; mobile
                  matches YouVersion with a centered title only. */}
              {isHighlightPickerOpen.value && !isSmallScreen.value && (
                <IconButton
                  size="sm"
                  className="sb-verse-toolbar-back"
                  icon="chevron_left"
                  label={t("back", { defaultValue: "Back" })}
                  onClick={closeHighlightPicker}
                />
              )}
              <span
                className="sb-verse-toolbar-ref-text"
                aria-live="polite"
                title={selectedVersesReference.value}
              >
                {selectedVersesReference.value}
              </span>
            </div>
          )}
          {isHighlightPickerOpen.value ? (
            <div
              className="sb-verse-toolbar-tools sb-verse-toolbar-picker"
              role="toolbar"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeHighlightPicker();
                  return;
                }
                if (isSmallScreen.value) {
                  handleHorizontalListKeyNav(event, event.currentTarget);
                }
              }}
            >
              <div
                ref={colorSwatchesRef}
                className="sb-verse-toolbar-swatches"
                role="group"
                aria-label={t("highlight-colors", {
                  defaultValue: "Highlight colors",
                })}
                onScroll={() => {
                  if (!isSmallScreen.value) return;
                  const el = colorSwatchesRef.current;
                  if (!el) return;
                  // Any meaningful horizontal swipe dismisses the hint for this
                  // open session of the picker.
                  if (el.scrollLeft > 4) {
                    showHighlightColorSwipeHint.value = false;
                  }
                }}
                onKeyDown={(event) => {
                  if (isSmallScreen.value) {
                    handleHorizontalListKeyNav(event, event.currentTarget);
                  } else {
                    handleGridKeyNav(event, event.currentTarget);
                  }
                }}
              >
                {DEFAULT_HIGHLIGHT_IDS.map((colorId) => (
                  <button
                    key={colorId}
                    type="button"
                    className="sb-verse-toolbar-color-button"
                    onClick={() => {
                      const rs = selectionState.value;
                      if (!rs) return;
                      applyHighlightWithSession(
                        rs,
                        sessionState.value,
                        { colorId },
                        !!login.userId.value
                      );
                    }}
                    aria-label={`Highlight ${colorId}`}
                    title={colorId}
                  >
                    <span
                      className="sb-verse-toolbar-color"
                      style={{
                        background: `var(--sb-highlight-${colorId}-color)`,
                      }}
                    />
                  </button>
                ))}

                {Array.from(
                  { length: MAX_CUSTOM_HIGHLIGHT_COLORS },
                  (_, slot) => {
                    const hex = customHighlightColors.value[slot];
                    if (!hex) {
                      return (
                        <TooltipTrigger
                          key={`custom-slot-${slot}`}
                          label={t("add-color", { defaultValue: "Add color" })}
                        >
                          <button
                            type="button"
                            className="sb-verse-toolbar-color-button"
                            onPointerEnter={preloadColorPicker}
                            onFocus={preloadColorPicker}
                            onClick={() => {
                              customColorPickerOpen.value = true;
                            }}
                            aria-label={t("add-custom-color", {
                              defaultValue: "Add custom color",
                            })}
                          >
                            <span className="sb-verse-toolbar-color sb-verse-toolbar-color-slot" />
                          </button>
                        </TooltipTrigger>
                      );
                    }
                    return (
                      <button
                        key={hex}
                        type="button"
                        className="sb-verse-toolbar-color-button"
                        onClick={() => {
                          const rs = selectionState.value;
                          if (!rs) return;
                          applyHighlightWithSession(
                            rs,
                            sessionState.value,
                            {
                              colorId: "yellow",
                              customColor: hex,
                              customFontColor: getContrastTextColor(hex),
                            },
                            !!login.userId.value
                          );
                        }}
                        onContextMenu={(event: MouseEvent) => {
                          event.preventDefault();
                          settings.removeCustomHighlightColor(hex);
                        }}
                        aria-label={`Highlight ${hex}`}
                        title={`${hex} — right-click to remove`}
                      >
                        <span
                          className="sb-verse-toolbar-color"
                          style={{ background: hex }}
                        />
                      </button>
                    );
                  }
                )}

                {/* On mobile the "+" lives inside the scroll strip so custom
                    colors and defaults stay one continuous thumb-scroll row. */}
                {isSmallScreen.value && (
                  <TooltipTrigger
                    label={t("add-color", { defaultValue: "Add color" })}
                  >
                    <button
                      ref={customColorAnchorRef}
                      type="button"
                      className="sb-verse-toolbar-plus sb-verse-toolbar-plus-inline"
                      onPointerEnter={preloadColorPicker}
                      onFocus={preloadColorPicker}
                      onClick={() => {
                        customColorPickerOpen.value = true;
                      }}
                      aria-label={t("add-custom-color", {
                        defaultValue: "Add custom color",
                      })}
                      aria-haspopup="dialog"
                      aria-expanded={customColorPickerOpen.value}
                    >
                      <span className="material-symbols-outlined">add</span>
                    </button>
                  </TooltipTrigger>
                )}
              </div>

              <div className="sb-verse-toolbar-picker-actions">
                {!isSmallScreen.value && (
                  <TooltipTrigger
                    label={t("add-color", { defaultValue: "Add color" })}
                  >
                    <button
                      ref={customColorAnchorRef}
                      type="button"
                      className="sb-verse-toolbar-plus"
                      onPointerEnter={preloadColorPicker}
                      onFocus={preloadColorPicker}
                      onClick={() => {
                        customColorPickerOpen.value = true;
                      }}
                      aria-label={t("add-custom-color", {
                        defaultValue: "Add custom color",
                      })}
                      aria-haspopup="dialog"
                      aria-expanded={customColorPickerOpen.value}
                    >
                      <span className="material-symbols-outlined">add</span>
                      <span className="sb-verse-toolbar-action-text">
                        {t("add", { defaultValue: "Add" })}
                      </span>
                    </button>
                  </TooltipTrigger>
                )}
                <LazyColorPicker
                  value="#ffeb3a"
                  showTrigger={false}
                  open={customColorPickerOpen.value}
                  onOpenChange={(next) => {
                    customColorPickerOpen.value = next;
                  }}
                  anchorRef={customColorAnchorRef}
                  isMobile={props.state.app.isMobile.value}
                  ariaLabel={t("add-custom-color", {
                    defaultValue: "Add custom color",
                  })}
                  onChange={applyCustomColor}
                />

                <button
                  type="button"
                  className="sb-verse-toolbar-clear"
                  disabled={!hasAnyHighlighted.value}
                  onClick={() => {
                    const rs = selectionState.value;
                    if (!rs) return;
                    const session = sessionState.value;
                    if (
                      session &&
                      session.userCanDecorate(session.localSessionId.value)
                    ) {
                      // Clean up the shared decoration first so the removal
                      // propagates to other clients even if the local
                      // unhighlight is a no-op (e.g. user isn't logged in
                      // with HighlightsManager but the session had a
                      // decoration broadcast earlier).
                      removeSharedHighlightsFromSelection(session, rs);
                    }
                    // Clear the saved highlight too. Highlights broadcast to a
                    // session aren't saved, but a personal one can still be
                    // sitting on these verses — made before joining, or made
                    // while the user had no permission to broadcast — and
                    // "clear" has to mean the verse ends up unhighlighted.
                    void rs.unhighlightSelectedVerses();
                    // Clearing a highlight should clear the selection too,
                    // same as applying one (#1704).
                    rs.clearSelectedVerses();
                  }}
                  aria-label={t("clear-highlight", {
                    defaultValue: "Clear highlight",
                  })}
                  title={t("clear", { defaultValue: "Clear" })}
                >
                  <span className="material-symbols-outlined">ink_eraser</span>
                  <span className="sb-verse-toolbar-action-text">
                    {t("clear", { defaultValue: "Clear" })}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div
              className={`sb-verse-toolbar-tools${
                isSmallScreen.value ? " sb-verse-toolbar-cards" : ""
              }`}
            >
              {(() => {
                const renderTool = (
                  tool: (typeof verseToolbarTools.value)[number],
                  floatingMenu = false,
                  // Called just before the tool's onSelect fires. Use it to
                  // capture state (e.g. selected verse) that the action will
                  // clear, or to schedule post-action focus.
                  beforeAction?: () => void
                ) => {
                  const ToolIcon = tool.icon;
                  const menuItems =
                    tool.getItems?.().filter((item) => item.visible.value) ??
                    [];
                  const hasMenuItems = menuItems.length > 0;
                  const label = translateTitle(t, tool.title);
                  const closeMenu = () => {
                    selectedVerseToolId.value = null;
                  };
                  const menuButtons = menuItems.map((item) => {
                    const MenuItemIcon = item.icon;
                    return (
                      <button
                        key={item.id}
                        disabled={item.disabled.value}
                        onClick={() => {
                          closeMenu();
                          void handleVerseAction(
                            item.onSelect,
                            tool.preserveSelection
                          );
                        }}
                        className="sb-tool-context-menu-item"
                        role="menuitem"
                      >
                        <MenuItemIcon />
                        <span>{translateTitle(t, item.title)}</span>
                      </button>
                    );
                  });
                  const menuOpen =
                    hasMenuItems && selectedVerseToolId.value === tool.id;
                  // Only an open drawer has a visible overflow card to anchor
                  // to. While the row is shut the menu stays unmounted.
                  const floatingMenuOpen =
                    menuOpen &&
                    floatingMenu &&
                    verseSheetRevealHeight.value > 0;
                  return tool.visible.value ? (
                    <div
                      key={tool.id}
                      className="sb-verse-toolbar-action-item"
                      data-verse-tool-id={tool.id}
                    >
                      <button
                        disabled={tool.disabled.value}
                        onClick={() => {
                          if (hasMenuItems) {
                            selectedVerseToolId.value =
                              selectedVerseToolId.value === tool.id
                                ? null
                                : tool.id;
                            return;
                          }

                          selectedVerseToolId.value = null;
                          beforeAction?.();
                          void handleVerseAction(
                            tool.onSelect,
                            tool.preserveSelection
                          );
                        }}
                        className="sb-verse-toolbar-action"
                        aria-label={label}
                        title={label}
                      >
                        <span className="sb-verse-toolbar-action-icon">
                          <ToolIcon />
                        </span>
                        <span className="sb-verse-toolbar-action-label">
                          {label}
                        </span>
                      </button>

                      {floatingMenuOpen && (
                        <FloatingVerseToolMenu
                          anchorId={tool.id}
                          onClose={closeMenu}
                        >
                          {menuButtons}
                        </FloatingVerseToolMenu>
                      )}
                      {menuOpen && !floatingMenu && (
                        <div
                          className="sb-tool-context-menu"
                          role="menu"
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              event.preventDefault();
                              closeMenu();
                              return;
                            }
                            handleVerticalListKeyNav(
                              event,
                              event.currentTarget
                            );
                          }}
                        >
                          <div
                            className="sb-tool-context-menu-scroll"
                            ref={attachMenuOverflowFade}
                          >
                            {menuButtons}
                          </div>
                          <div className="sb-tool-context-menu-fade" hidden />
                        </div>
                      )}
                    </div>
                  ) : null;
                };

                const nonCancel = nonCancelVerseTools.value;
                const cancelTools = verseToolbarTools.value.filter(
                  (tool) => tool.id === "clear-selection"
                );

                const highlightLabel = t("highlight", {
                  defaultValue: "Highlight",
                });
                const rs = selectionState.value;
                const selectedVerseNumbers =
                  rs?.selectedVerses.value.map((v) => v.verse.number) ?? [];
                const verseTarget =
                  selectedVerseNumbers.length === 0
                    ? undefined
                    : selectedVerseNumbers.length === 1
                      ? selectedVerseNumbers[0]
                      : ([
                          Math.min(...selectedVerseNumbers),
                          Math.max(...selectedVerseNumbers),
                        ] as [number, number]);
                const selectionSave =
                  rs && verseTarget !== undefined
                    ? saves.getSaveForLocation(
                        rs.translationId.value,
                        rs.bookId.value,
                        rs.chapterNumber.value,
                        verseTarget
                      )
                    : undefined;
                const isSelectionSaved = selectionSave !== undefined;
                const saveLabel = isSelectionSaved
                  ? t("edit-save", { defaultValue: "Edit save" })
                  : t("save-verses", { defaultValue: "Save" });

                const highlightCard = showHighlightCard.value ? (
                  <div key="highlight" className="sb-verse-toolbar-action-item">
                    <button
                      ref={highlightTriggerRef}
                      type="button"
                      className="sb-verse-toolbar-action sb-verse-toolbar-highlight-trigger"
                      onClick={() => {
                        isHighlightPickerOpen.value = true;
                        showHighlightColorSwipeHint.value = true;
                      }}
                      aria-label={t("highlight-selection", {
                        defaultValue: "Highlight selection",
                      })}
                      title={highlightLabel}
                    >
                      <span className="sb-verse-toolbar-action-icon">
                        <span className="material-symbols-outlined">
                          format_ink_highlighter
                        </span>
                      </span>
                      <span className="sb-verse-toolbar-action-label">
                        {highlightLabel}
                      </span>
                    </button>
                  </div>
                ) : null;

                const saveCard = !showSaveCard.value ? null : (
                  <div key="save" className="sb-verse-toolbar-action-item">
                    <button
                      type="button"
                      className={`sb-verse-toolbar-action sb-verse-toolbar-save-trigger${
                        isSelectionSaved
                          ? " sb-verse-toolbar-save-trigger-active"
                          : ""
                      }`}
                      onClick={() => {
                        if (!rs) return;
                        const translationId = rs.translationId.value;
                        const bookId = rs.bookId.value;
                        const chapterNumber = rs.chapterNumber.value;
                        if (
                          !translationId ||
                          !bookId ||
                          !chapterNumber ||
                          verseTarget === undefined
                        ) {
                          return;
                        }
                        openSaveModalForLocation(props.state, {
                          translationId,
                          bookId,
                          chapterNumber,
                          verse: verseTarget,
                        });
                        rs.clearSelectedVerses();
                      }}
                      aria-label={saveLabel}
                      title={saveLabel}
                    >
                      <span className="sb-verse-toolbar-action-icon">
                        <SaveStarIcon
                          isSaved={isSelectionSaved}
                          size={20}
                          dashedWhenEmpty
                        />
                      </span>
                      <span className="sb-verse-toolbar-action-label">
                        {saveLabel}
                      </span>
                    </button>
                  </div>
                );

                // Desktop keeps the single horizontal row (highlight, save,
                // the registered tools, then cancel).
                if (!isSmallScreen.value) {
                  return (
                    <>
                      {highlightCard}
                      {saveCard}
                      {nonCancel.map((tool) => renderTool(tool))}
                      {cancelTools.map((tool) =>
                        renderTool(tool, false, () => {
                          // Capture the element now — clearSelectedVerses runs
                          // immediately after and nulls selectedVerseEl. The
                          // rAF waits one frame so the toolbar has unmounted
                          // before we try to focus the verse.
                          const el =
                            selectionState.value?.selectedVerseEl.value ?? null;
                          if (el) {
                            requestAnimationFrame(() => {
                              el.focus({ preventScroll: true });
                            });
                          }
                        })
                      )}
                    </>
                  );
                }

                // Mobile sheet: a card grid. The first row of actions is always
                // showing; the rest live in an overflow row that the grab handle
                // drags open. The X in the corner handles dismissal, so the
                // Cancel tool is dropped here.
                const builtInCards = [highlightCard, saveCard].filter(Boolean);
                const visibleTools = orderVerseSheetTools(nonCancel).filter(
                  (tool) => tool.visible.value
                );

                // One full row of cards, matching the four-per-row grid below.
                // Keeping the collapsed sheet to a single row is what makes it
                // short by default. The rest stay pinned above a long note
                // while it scrolls. Menus for cards inside the clipped overflow
                // row are portaled; the always-visible row keeps its inline menu.
                const hasOverflow = verseSheetHasHiddenContent.value;
                const primaryToolCount = hasOverflow
                  ? Math.max(
                      0,
                      VERSE_SHEET_COLLAPSED_COUNT - builtInCards.length
                    )
                  : visibleTools.length;
                const primaryCards = [
                  ...builtInCards,
                  ...visibleTools
                    .slice(0, primaryToolCount)
                    .map((tool) => renderTool(tool, false)),
                ];
                const pinnedCards = visibleTools
                  .slice(primaryToolCount)
                  .map((tool) => renderTool(tool, true));

                return (
                  <>
                    {primaryCards}
                    {hasOverflow && (
                      // Height rather than display: the row has to be in the
                      // layout at its full size for the drag to reveal it a pixel
                      // at a time, so it is clipped instead of removed.
                      <div
                        key="overflow"
                        // While fully closed the row is `visibility: hidden`, not
                        // merely clipped — otherwise its buttons stay in the tab
                        // order and the screen-reader tree while invisible. The
                        // handle above is the disclosure control that brings them
                        // back, which is why it carries `aria-expanded`.
                        className={`sb-verse-toolbar-overflow${
                          verseSheetRevealHeight.value === 0
                            ? " sb-verse-toolbar-overflow-closed"
                            : ""
                        }${
                          isVerseSheetOverflowUnclipped.value
                            ? " sb-verse-toolbar-overflow-unclipped"
                            : ""
                        }${
                          isVerseSheetOverflowScrollable.value
                            ? " sb-verse-toolbar-overflow-scrollable"
                            : ""
                        }`}
                        style={{
                          height: `${verseSheetRevealHeight.value}px`,
                          // How far a scrolled-to note must clear the pinned
                          // actions. Zero when that row scrolls with the note.
                          "--sb-verse-sheet-pinned-offset": `${
                            verseSheetPinFits.value
                              ? verseSheetPinnedHeight.value
                              : 0
                          }px`,
                        }}
                      >
                        <div
                          className="sb-verse-toolbar-overflow-row"
                          ref={measureVerseSheetOverflow}
                        >
                          {pinnedCards.length > 0 && (
                            <div
                              className={`sb-verse-toolbar-overflow-pinned${
                                verseSheetPinFits.value
                                  ? ""
                                  : " sb-verse-toolbar-overflow-pinned-inline"
                              }`}
                            >
                              {pinnedCards}
                            </div>
                          )}
                          {showVerseSheetFilters && (
                            <FilterPills
                              className="sb-verse-toolbar-filters"
                              aria-label={t("verse-content-filters", {
                                defaultValue:
                                  "Filter this verse's notes and content",
                              })}
                              options={verseSheetFilterOptions}
                              value={activeVerseSheetFilter}
                              onChange={(value) => {
                                verseSheetFilter.value = value;
                              }}
                            />
                          )}
                          {selectionAnnotations.value.length > 0 &&
                            (activeVerseSheetFilter === "all" ||
                              activeVerseSheetFilter === "annotations") && (
                              <div className="sb-verse-toolbar-annotations">
                                {groupAnnotationsByVerseRange(
                                  selectionAnnotations.value
                                ).map((group) => {
                                  const groupKey =
                                    group.annotations[0]?.id ??
                                    `${group.startVerseNumber}-${group.endVerseNumber}`;
                                  return (
                                    <VerseToolbarAnnotationGroup
                                      key={groupKey}
                                      id={`sb-verse-toolbar-annotation-group-${groupKey}`}
                                      group={group}
                                      ownAnnotations={
                                        ownSelectionAnnotations.value
                                      }
                                      tabs={tabs}
                                      login={props.state.login}
                                      bibleData={props.state.bibleData}
                                      annotations={props.state.annotations}
                                      modals={props.state.modals}
                                      toast={props.state.app.toast}
                                      openDiscover={
                                        props.state.app.openDiscover
                                      }
                                      onReferenceClick={
                                        props.state.app.openVerseReference
                                      }
                                      otherPeoplePresent={annotationListHasOtherAuthors(
                                        selectionAnnotations.value,
                                        props.state.login.userId.value
                                      )}
                                    />
                                  );
                                })}
                              </div>
                            )}
                          {visibleVerseSheetContent.length > 0 && (
                            <div className="sb-verse-toolbar-discovered">
                              <VerseTaggedResultsSections
                                groups={visibleVerseSheetContent}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}
          {/* Replaces the old "More" card: a line of text at the foot of the
              sheet naming the gesture, instead of a button occupying a whole
              card slot. Only while there is something left to reveal, and it
              fades out as the sheet opens. Hidden from assistive tech because
              the gesture it describes isn't available to them — the handle
              itself carries the accessible toggle. */}
          {isSmallScreen.value &&
            !isHighlightPickerOpen.value &&
            verseSheetHasHiddenContent.value && (
              <div
                className={`sb-verse-toolbar-swipe-hint sb-verse-toolbar-swipe-hint-collapsible${
                  verseSheetRevealProgress.value === 1
                    ? " sb-verse-toolbar-swipe-hint-closed"
                    : ""
                }`}
                // Purely decorative: the panel itself owns the drag/tap
                // gesture now, and the handle above remains the sole
                // *accessible* control, so this stays out of the a11y tree.
                aria-hidden="true"
                style={{
                  // The sheet is pinned to the bottom of the screen, so height
                  // it loses pulls its top edge down; shrinking the hint in
                  // step with the reveal keeps that edge moving only up.
                  gridTemplateRows: `${1 - verseSheetRevealProgress.value}fr`,
                  opacity: 1 - verseSheetRevealProgress.value,
                }}
              >
                <div className="sb-verse-toolbar-swipe-hint-content">
                  <div className="sb-verse-toolbar-swipe-hint-inner">
                    <span
                      className="material-symbols-outlined"
                      aria-hidden="true"
                    >
                      keyboard_double_arrow_up
                    </span>
                    <span>
                      {t("swipe-up-more", {
                        defaultValue: "Swipe up to see more",
                      })}
                    </span>
                    {selectionAnnotations.value.length > 0 && (
                      <span>
                        &#x2022;{" "}
                        {t("x-notes", {
                          defaultValue: "{{count}} notes",
                          count: selectionAnnotations.value.length,
                        })}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          {isSmallScreen.value && isHighlightPickerOpen.value && (
            <div
              className="sb-verse-toolbar-swipe-hint sb-verse-toolbar-swipe-hint-colors"
              aria-hidden="true"
              style={{
                opacity: showHighlightColorSwipeHint.value ? 1 : 0,
              }}
            >
              <span className="material-symbols-outlined">
                keyboard_double_arrow_right
              </span>

              <span>
                {t("swipe-to-see-more", {
                  defaultValue: "Swipe to see more",
                })}
              </span>
            </div>
          )}
        </VerseToolbarFrame>
      )}
    </>
  );
}

/**
 * The verse toolbar's outer box: a BottomSheet on phones, a draggable box
 * floating over the selection otherwise. Same content either way.
 */
function VerseToolbarFrame(props: {
  mobile: boolean;
  floating: JSX.HTMLAttributes<HTMLDivElement> & {
    ref: Ref<HTMLDivElement>;
  };
  sheet: Omit<BottomSheetProps, "children">;
  /** Called when the user presses Escape on the floating toolbar (desktop). */
  onEscape: () => void;
  children: ComponentChildren;
}) {
  const { mobile, floating, sheet, onEscape, children } = props;

  // On desktop the toolbar is a plain floating div — nothing moves focus into
  // it automatically. Focus the first button on mount so keyboard users (and
  // mouse users whose focus landed outside) don't get stranded in the sidebar.
  useLayoutEffect(() => {
    if (mobile) return;
    const toolbar = (floating.ref as { current: HTMLElement | null }).current;
    if (!toolbar) return;
    toolbar
      .querySelector<HTMLElement>(
        "button:not([disabled]), [href], input:not([disabled])"
      )
      ?.focus({ preventScroll: true });
  }, []);

  if (mobile) return <BottomSheet {...sheet}>{children}</BottomSheet>;

  const handleKeyDown = (event: KeyboardEvent) => {
    // A child (the highlight color picker, an inline tool menu) may have
    // already handled this key and called preventDefault(). Don't double-fire:
    // one Escape should close the picker, not close the picker AND the toolbar.
    if (event.defaultPrevented) return;

    // ArrowLeft/Right navigate between the toolbar's buttons. This also
    // blocks the global chapter-navigation shortcut in TabsLayout (which
    // checks event.defaultPrevented). ArrowUp/Down are swallowed so the
    // global "open search" shortcut doesn't fire while focus is here.
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      handleHorizontalListKeyNav(event, event.currentTarget as HTMLElement);
      // handleHorizontalListKeyNav calls preventDefault when it moves focus;
      // call it here too so the global handler is blocked even on the edges.
      event.preventDefault();
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      return;
    }

    // Close the toolbar on Escape, same as the mobile sheet.
    if (event.key === "Escape") {
      event.preventDefault();
      onEscape();
      return;
    }

    // Focus trap: Tab and Shift+Tab cycle within the toolbar so the
    // background Bible text and app chrome are unreachable by keyboard
    // while the toolbar is open. Always intercept Tab so the browser's
    // natural DOM order (which may lead outside the floating toolbar) is
    // never used while the toolbar is open.
    if (event.key === "Tab") {
      const toolbar = event.currentTarget as HTMLElement;
      const focusable = Array.from(
        toolbar.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled])"
        )
      );
      if (focusable.length === 0) return;
      event.preventDefault();
      const currentIndex = focusable.indexOf(
        document.activeElement as HTMLElement
      );
      if (event.shiftKey) {
        const prevIndex =
          currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1;
        focusable[prevIndex]!.focus();
      } else {
        const nextIndex =
          currentIndex >= focusable.length - 1 ? 0 : currentIndex + 1;
        focusable[nextIndex]!.focus();
      }
    }
  };

  return (
    <div {...floating} onKeyDown={handleKeyDown}>
      {children}
    </div>
  );
}
