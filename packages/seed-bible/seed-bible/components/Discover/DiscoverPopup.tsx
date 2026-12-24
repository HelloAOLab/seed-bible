import "./DiscoverPopup.css";
import { useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ReaderTab } from "../../managers/TabsManager";
import { allowsCompactDiscoverPanel } from "../../managers/compactDiscoverPanel";
import { useModalLayer } from "../useModalFocus";
import { useOverlayDismiss } from "../useOverlayDismiss";
import { DiscoverContentPanel } from "./DiscoverContentPanel";

/**
 * How long after a click on one of the popup's cards a chapter change still
 * counts as that click's doing: long enough to load the book list first.
 */
const CARD_CLICK_WINDOW_MS = 3000;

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
  // moved the reader to another chapter (a search result, a note's verse),
  // started a video in the reader, or opened the Discover pane. The note
  // editor is watched on its own, since it can take over a pane that's already
  // open with the playlist player.
  //
  // In a shared session or a playing playlist the reader also moves by itself,
  // which mustn't close the popup under someone using it. Extension cards move
  // the reader without telling the popup, so there a chapter change only
  // counts just after a click on a card.
  const lastCardClickAt = useRef(-Infinity);
  const lastSeen = useRef<{
    at: string;
    discoverOpen: boolean;
    editingNote: boolean;
    videoStarts: number;
  } | null>(null);
  useSignalEffect(() => {
    const at = tab
      ? `${tab.readingState.bookId.value}:${tab.readingState.chapterNumber.value}`
      : "";
    const discoverOpen = state.app.isDiscoverOpen.value;
    const editingNote = state.discover.view.value === "create_annotation";
    const videoStarts = state.discover.inlineVideoStarts.value;
    const last = lastSeen.current;
    lastSeen.current = { at, discoverOpen, editingNote, videoStarts };
    const movedFromPopup =
      allowsCompactDiscoverPanel(tab) ||
      performance.now() - lastCardClickAt.current < CARD_CLICK_WINDOW_MS;
    if (
      last &&
      ((at !== last.at && movedFromPopup) ||
        (discoverOpen && !last.discoverOpen) ||
        (editingNote && !last.editingNote) ||
        videoStarts !== last.videoStarts)
    ) {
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
        onClickCapture={(event) => {
          if ((event.target as Element).closest(".sb-discover-item")) {
            lastCardClickAt.current = performance.now();
          }
        }}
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
