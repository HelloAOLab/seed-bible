import { batch, computed, signal } from "@preact/signals";
import type { NavigationManager } from "./NavigationManager";
import type { ChatsManager } from "./ChatsManager";
import { safeLocalStorage } from "../app/localStorage";

/**
 * Which settings subpage the SettingsPage should jump to on its next mount.
 * Used to deep-link into a specific settings subpage without exporting the
 * internal `SettingsView` type across packages.
 */
export type RequestedSettingsView =
  | null
  | "main"
  | "display-and-theme"
  | "extensions"
  // Only once the developer tools are unlocked; until then the main view
  // shows instead.
  | "developer";

/**
 * Remembers whether the desktop sidebar is collapsed to its rail or docked
 * open. Absent until the user chooses, which means collapsed; the signal itself
 * stays expanded until `hydrateStoredCollapsed` runs, so SSR and the first
 * client render match.
 */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "sb-sidebar-collapsed";

function readStoredSidebarCollapsed(): boolean | null {
  const stored = safeLocalStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
  if (stored === "true") {
    return true;
  }
  if (stored === "false") {
    return false;
  }
  return null;
}

/**
 * Set on `<html>` by `index.html`'s early sidebar script when the app is going
 * to start with the rail collapsed, so the first paint already has the rail's
 * width (see Tabs.css). Removed once the app's own state takes over.
 */
export const EARLY_SIDEBAR_COLLAPSED_ATTR = "data-sb-early-sidebar";

export function clearEarlySidebarCollapsed() {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.removeAttribute(EARLY_SIDEBAR_COLLAPSED_ATTR);
}

function writeStoredSidebarCollapsed(collapsed: boolean) {
  safeLocalStorage.setItem(
    SIDEBAR_COLLAPSED_STORAGE_KEY,
    collapsed ? "true" : "false"
  );
}

/** How many times hovering has opened the collapsed sidebar on this device. */
const SIDEBAR_HOVER_OPENS_STORAGE_KEY = "sb-sidebar-hover-opens";
/** Hover opens before the tip about keeping it open, so it reaches people who use the sidebar. */
const HOVER_OPENS_BEFORE_DOCK_TIP = 3;

/** Whether the desktop chat panel is shown at its larger size; per device. */
export const CHAT_PANEL_EXPANDED_STORAGE_KEY = "sb-chat-panel-expanded";

function readStoredChatPanelExpanded(): boolean {
  return safeLocalStorage.getItem(CHAT_PANEL_EXPANDED_STORAGE_KEY) === "true";
}

function writeStoredChatPanelExpanded(expanded: boolean) {
  safeLocalStorage.setItem(
    CHAT_PANEL_EXPANDED_STORAGE_KEY,
    expanded ? "true" : "false"
  );
}

/**
 * How recently the user must have expanded, collapsed or opened settings for
 * the sidebar's next width change to count as theirs.
 */
const USER_RESIZE_WINDOW_MS = 1000;

export interface CreateSidebarOptions {
  chatsManager: ChatsManager;
  navigation: NavigationManager;
  onOpenChatPanel?: () => void;
  /** What `openSearch` does instead of opening the search popup. */
  openSearch?: () => void;
}

export function createSidebar(options: CreateSidebarOptions) {
  const navigation = options.navigation;
  const initialView = navigation.currentUrl.value.searchParams.get(
    "settingsView"
  ) as RequestedSettingsView | null;
  const isSidebarCollapsed = signal(false);
  // The collapsed sidebar is showing its full contents over the reader because
  // the mouse is on it. Not stored, and it never moves the reader.
  const isSidebarPeeking = signal(false);
  const isMobileOpen = signal(false);

  // When the user last asked for the sidebar to expand or collapse. The
  // sidebar animates only those changes: the ones made for them (a saved
  // choice or the collapsed default applied on load, a viewport band) snap,
  // or the page would open with the sidebar visibly closing.
  let lastUserResizeAt = 0;
  const rememberUserResize = () => {
    lastUserResizeAt = Date.now();
  };
  /** Whether a width change happening now was asked for by the user. */
  const isUserResize = () =>
    Date.now() - lastUserResizeAt < USER_RESIZE_WINDOW_MS;
  // True when the mobile tabs drawer was opened directly from the bottom
  // toolbar (rather than from the book selector).
  const tabsOpenedFromToolbar = signal(false);
  const requestedSettingsView = signal<RequestedSettingsView>(initialView);
  const isSettingsOpen = computed(() => requestedSettingsView.value !== null);

  // The Discover popup (where search lives on desktop) and the floating chat
  // panel — separate from the sidebar drawer. Only one can be open at a time
  // so opening one closes the other.
  //
  // Two-way bound to the `?search=open` query param below so the mobile Back
  // button/gesture closes the panel: opening pushes a history entry, and
  // Back pops it, which clears the param and flips this signal to false.
  const isSearchPanelOpen = signal(
    navigation.currentUrl.value.searchParams.get("search") === "open"
  );
  const isChatPanelOpen = options.chatsManager.isOpen;
  // Read at creation rather than hydrated later: the chat panel only renders
  // once opened, which never happens during the server render.
  const isChatPanelExpanded = signal(readStoredChatPanelExpanded());

  const openSearchPanel = () => {
    isChatPanelOpen.value = false;
    isSearchPanelOpen.value = true;
  };

  const closeSearchPanel = () => {
    isSearchPanelOpen.value = false;
  };

  const toggleSearchPanel = () => {
    if (isSearchPanelOpen.value) {
      closeSearchPanel();
    } else {
      openSearchPanel();
    }
  };

  const openChatPanel = () => {
    options?.onOpenChatPanel?.();
    isSearchPanelOpen.value = false;
    isChatPanelOpen.value = true;
  };

  const closeChatPanel = () => {
    isChatPanelOpen.value = false;
  };

  const toggleChatPanel = () => {
    if (isChatPanelOpen.value) {
      closeChatPanel();
    } else {
      openChatPanel();
    }
  };

  const toggleChatPanelExpanded = () => {
    const expanded = !isChatPanelExpanded.value;
    isChatPanelExpanded.value = expanded;
    writeStoredChatPanelExpanded(expanded);
  };

  // Extensions and keyboard shortcuts call `openSearch()` expecting the
  // search UI to surface: the Discover popup on desktop, unless the app
  // routes it elsewhere (the Discover pane on mobile).
  const openSearch = () => {
    if (options.openSearch) {
      options.openSearch();
    } else {
      openSearchPanel();
    }
  };

  const openSettings = () => {
    rememberUserResize();
    requestedSettingsView.value = "main";
  };

  const toggleSettings = () => {
    rememberUserResize();
    if (isSettingsOpen.value) {
      requestedSettingsView.value = null;
    } else {
      requestedSettingsView.value = "main";
    }
  };

  /** Opens the settings sidebar jumping straight to a specific subpage. */
  const openSettingsToView = (view: RequestedSettingsView) => {
    rememberUserResize();
    requestedSettingsView.value = view;
  };

  const closeSettings = () => {
    rememberUserResize();
    requestedSettingsView.value = null;
    // On mobile the sidebar is a full-screen drawer, so closing settings
    // should dismiss the drawer entirely instead of falling back to the
    // tabs view. On desktop `isMobileOpen` is already false, so this is
    // a no-op.
    isMobileOpen.value = false;
  };

  /**
   * Sets the rail and remembers the choice. Viewport-driven collapses (the
   * compact-desktop band, mobile landscape) assign `isSidebarCollapsed`
   * directly so they don't overwrite this preference.
   */
  const setSidebarCollapsed = (collapsed: boolean) => {
    rememberUserResize();
    clearEarlySidebarCollapsed();
    expandedForTour = false;
    batch(() => {
      isSidebarCollapsed.value = collapsed;
      isSidebarPeeking.value = false;
    });
    writeStoredSidebarCollapsed(collapsed);
  };

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed(!isSidebarCollapsed.value);
  };

  /** Shows or hides the collapsed sidebar's contents over the reader. */
  const setSidebarPeeking = (peeking: boolean) => {
    const next = peeking && isSidebarCollapsed.peek();
    if (next === isSidebarPeeking.peek()) {
      return;
    }
    rememberUserResize();
    isSidebarPeeking.value = next;
  };

  /**
   * Counts the sidebar opening on hover. Returns true once that has happened
   * often enough to point out the button that keeps it open; never for someone
   * with a saved choice, who has already used that button.
   */
  const recordHoverOpen = (): boolean => {
    if (readStoredSidebarCollapsed() !== null) {
      return false;
    }
    const before =
      Number(safeLocalStorage.getItem(SIDEBAR_HOVER_OPENS_STORAGE_KEY)) || 0;
    if (before < HOVER_OPENS_BEFORE_DOCK_TIP) {
      safeLocalStorage.setItem(
        SIDEBAR_HOVER_OPENS_STORAGE_KEY,
        String(before + 1)
      );
    }
    return before + 1 >= HOVER_OPENS_BEFORE_DOCK_TIP;
  };

  // The tour points at parts of the sidebar that the rail doesn't have, so it
  // docks the sidebar while it runs. That isn't the user's choice, so it isn't
  // stored, and it's undone afterwards unless they dock or collapse it
  // themselves meanwhile.
  let expandedForTour = false;
  const expandForTour = () => {
    if (!isSidebarCollapsed.peek()) {
      return;
    }
    rememberUserResize();
    clearEarlySidebarCollapsed();
    expandedForTour = true;
    batch(() => {
      isSidebarCollapsed.value = false;
      isSidebarPeeking.value = false;
    });
  };
  const restoreAfterTour = () => {
    if (!expandedForTour) {
      return;
    }
    expandedForTour = false;
    rememberUserResize();
    isSidebarCollapsed.value = true;
  };

  /**
   * Applies a saved rail preference. Returns false when nothing is stored so
   * the caller can fall back to the default; the signal stays at its
   * SSR seed (expanded) in that case.
   */
  const hydrateStoredCollapsed = (): boolean => {
    const stored = readStoredSidebarCollapsed();
    if (stored === null) {
      return false;
    }
    isSidebarCollapsed.value = stored;
    return true;
  };

  const openSidebar = () => {
    isMobileOpen.value = true;
  };

  const closeSidebar = () => {
    isMobileOpen.value = false;
  };

  /**
   * Dismisses the sidebar when it is shown as a floating overlay (the compact
   * desktop band, where an expanded sidebar floats over the reader). Closes any
   * open settings view and collapses the sidebar back to its rail. Wired to the
   * scrim rendered behind the overlay so clicking anywhere on the page outside
   * the sidebar collapses it again. The collapse is assigned directly, like
   * the other viewport-driven ones: this band is the only place the scrim
   * exists, so dismissing it must not overwrite a wide-desktop preference.
   */
  const collapseSidebarOverlay = () => {
    requestedSettingsView.value = null;
    isMobileOpen.value = false;
    isSidebarCollapsed.value = true;
  };

  navigation.syncSignalsToUrl({
    settingsView: requestedSettingsView,
    sidebar: {
      get value() {
        return isMobileOpen.value ? "open" : null;
      },
      set value(newValue) {
        isMobileOpen.value = newValue === "open";
      },
    },
    search: {
      get value() {
        return isSearchPanelOpen.value ? "open" : null;
      },
      set value(newValue) {
        isSearchPanelOpen.value = newValue === "open";
      },
    },
  });

  return {
    isSettingsOpen,
    isSidebarCollapsed,
    isSidebarPeeking,
    isMobileOpen,
    tabsOpenedFromToolbar,
    requestedSettingsView,
    toggleSettings,
    openSettings,
    openSettingsToView,
    closeSettings,
    toggleSidebarCollapsed,
    setSidebarCollapsed,
    setSidebarPeeking,
    recordHoverOpen,
    expandForTour,
    restoreAfterTour,
    isUserResize,
    hydrateStoredCollapsed,
    openSidebar,
    closeSidebar,
    collapseSidebarOverlay,
    openSearch,
    isSearchPanelOpen,
    openSearchPanel,
    closeSearchPanel,
    toggleSearchPanel,
    isChatPanelOpen,
    openChatPanel,
    closeChatPanel,
    toggleChatPanel,
    isChatPanelExpanded,
    toggleChatPanelExpanded,
  };
}
