import "./DiscoverPopup.inline.css";
import { useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ReaderTab } from "../../managers/TabsManager";
import { useModalLayer } from "../useModalFocus";
import { useOverlayDismiss } from "../useOverlayDismiss";
import { DiscoverContentPanel } from "./DiscoverContentPanel";

/**
 * Discover over the reader on desktop: the selected tab's Discover panel in a
 * popup, the way Books opens the book selector, with its search box focused.
 * It's where Discover's content shows on desktop, whatever opens it (the
 * toolbar's Discover button, a click on a note); the side pane is left for the
 * playlist player and editor. Open while `sidebar.isSearchPanelOpen` is; the
 * mobile layout opens the Discover pane instead (see `app.openDiscoverSearch`).
 */
export function DiscoverPopup(props: { state: SeedBibleState }) {
  const { state } = props;
  if (!state.sidebar.isSearchPanelOpen.value || state.app.isMobile.value) {
    return null;
  }
  const { tabs } = state;
  const tab =
    tabs.tabs.value.find(
      (candidate) => candidate.id === tabs.selectedTabId.value
    ) ?? null;
  return <DiscoverPopupDialog key={tab?.id} state={state} tab={tab} />;
}

function DiscoverPopupDialog(props: {
  state: SeedBibleState;
  tab: ReaderTab | null;
}) {
  const { state, tab } = props;
  const { t } = useI18n();
  const close = state.sidebar.closeSearchPanel;
  const overlayDismiss = useOverlayDismiss(close);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalLayer(dialogRef, { onEscape: close });

  // The popup covers the reader, so it steps aside once something in it has
  // moved the reader to another chapter (a cross reference, a note's verse)
  // or opened the Discover pane (Create).
  const openedWith = useRef<{ at: string; discoverOpen: boolean } | null>(null);
  useSignalEffect(() => {
    const at = tab
      ? `${tab.readingState.bookId.value}:${tab.readingState.chapterNumber.value}`
      : "";
    const discoverOpen = state.app.isDiscoverOpen.value;
    const opened = openedWith.current;
    if (!opened) {
      openedWith.current = { at, discoverOpen };
    } else if (at !== opened.at || (discoverOpen && !opened.discoverOpen)) {
      close();
    }
  });

  return (
    <div className="sb-discover-popup-overlay" {...overlayDismiss}>
      <div
        ref={dialogRef}
        className="sb-discover-popup"
        role="dialog"
        aria-modal="true"
        aria-label={t("discover", { defaultValue: "Discover" })}
        tabIndex={-1}
      >
        <DiscoverContentPanel
          variant="popup"
          tab={tab}
          state={state}
          onClose={close}
        />
      </div>
    </div>
  );
}
