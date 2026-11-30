import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import "./BelowReaderToolbar.inline.css";
import "./BelowReaderToolbar.css";
import "../visuallyHidden.inline.css";
import { type ToolsManager } from "../../managers/BibleToolsManager";
import type { BibleReadingState } from "../../managers/BibleReadingManager";
import type { BibleSelectorState } from "../../managers/BibleSelectorManager";
import type { TabsManager } from "../../managers/TabsManager";
import type { PanesManager } from "../../managers/PanesManager";
import type {
  TabSlot,
  TabsLayoutManager,
} from "../../managers/TabsLayoutManager";
import { useI18n } from "../../i18n/I18nManager";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import { translateTitle } from "../../app/utils";
import { handleVerticalListKeyNav } from "../../app/keyboardNav";
import type { ChatsManager } from "../../managers/ChatsManager";
import { useEffect, useRef, useState } from "preact/hooks";
import type { FeaturesManager } from "../../managers/FeaturesManager";
import type { AppState } from "../../managers/SeedBibleStateManager";

interface BelowReaderToolbarProps {
  toolsManager: ToolsManager;
  readingState: BibleReadingState;
  sharedSession: BibleReadingSession | null;
  selectorState: BibleSelectorState;
  tabsManager: TabsManager;
  panesManager: PanesManager;
  tabsLayoutManager: TabsLayoutManager;
  currentSlot: TabSlot;
  chats: ChatsManager;
  features: FeaturesManager;
  openSidebar: () => void;
  openSearch: () => void;
  toast: (message: string) => void;
  openChat: () => void;
  /** App state, so embed mode can hide tools that have not opted in. */
  app?: AppState;
}

export function BelowReaderToolbar(props: BelowReaderToolbarProps) {
  const {
    toolsManager,
    readingState,
    sharedSession,
    selectorState,
    tabsManager,
    panesManager,
    tabsLayoutManager,
    openSidebar,
    openSearch,
    currentSlot,
    toast,
    openChat,
    chats,
    features,
    app,
  } = props;
  const tools = toolsManager.getBelowReaderTools({
    readingState,
    sharedSession,
    selectorState,
    tabs: tabsManager,
    panesManager,
    tabsLayoutManager,
    openSidebar,
    currentSlot,
    openSearch,
    toast,
    openChat,
    chats,
    features,
    app,
  });

  if (tools.length === 0) {
    return null;
  }

  const { t } = useI18n();
  const [selectedToolId, setSelectedToolId] = useState<string | null>(null);
  const triggerRefs = useRef(new Map<string, HTMLButtonElement | null>());

  // When a tool menu opens, move focus to its first enabled item.
  useEffect(() => {
    if (!selectedToolId) return;
    requestAnimationFrame(() => {
      const btn = triggerRefs.current.get(selectedToolId);
      const container = btn?.closest<HTMLElement>(
        ".sb-below-reader-toolbar-item"
      );
      container
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
        ?.focus({ preventScroll: true });
    });
  }, [selectedToolId]);

  return (
    <div className="sb-below-reader-toolbar">
      {tools.map((tool) => {
        const title = translateTitle(t, tool.title);
        const ToolIcon = tool.icon;
        const menuItems =
          tool.getItems?.().filter((item) => item.visible.value) ?? [];
        const hasMenuItems = menuItems.length > 0;
        return tool.visible.value ? (
          <div key={tool.id} className="sb-below-reader-toolbar-item">
            <TooltipTrigger>
              <button
                ref={(el) => {
                  triggerRefs.current.set(tool.id, el);
                }}
                disabled={tool.disabled.value}
                onClick={() => {
                  if (hasMenuItems) {
                    setSelectedToolId((prev) =>
                      prev === tool.id ? null : tool.id
                    );
                    return;
                  }

                  setSelectedToolId(null);
                  tool.onSelect();
                }}
                className="sb-below-reader-toolbar-button"
                aria-label={title}
              >
                <ToolIcon />
                <span className="sb-visually-hidden">{title}</span>
              </button>
            </TooltipTrigger>
            {hasMenuItems && selectedToolId === tool.id && (
              <div
                className="sb-tool-context-menu"
                role="menu"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    triggerRefs.current
                      .get(tool.id)
                      ?.focus({ preventScroll: true });
                    setSelectedToolId(null);
                    return;
                  }
                  handleVerticalListKeyNav(event, event.currentTarget);
                }}
              >
                {menuItems.map((item) => {
                  const MenuItemIcon = item.icon;
                  return (
                    <button
                      key={item.id}
                      disabled={item.disabled.value}
                      onClick={() => {
                        item.onSelect();
                        setSelectedToolId(null);
                        triggerRefs.current
                          .get(tool.id)
                          ?.focus({ preventScroll: true });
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
            )}
          </div>
        ) : null;
      })}
    </div>
  );
}
