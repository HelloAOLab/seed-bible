import "./DiscoverPopup.css";
import { useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { Pane } from "../../managers/PanesManager";
import type { ReaderTab } from "../../managers/TabsManager";
import { allowsCompactDiscoverPanel } from "../../managers/compactDiscoverPanel";
import { useModalLayer } from "../useModalFocus";
import { useOverlayDismiss } from "../useOverlayDismiss";
import { DiscoverContentPanel } from "./DiscoverContentPanel";

/**
 * How long after a click on one of the popup's cards a chapter change or an
 * opened pane still counts as that click's doing: long enough to load the book
 * list first.
 */
const CARD_CLICK_WINDOW_MS = 3000;

/** The parts of a card that can act: the whole card, or a control inside it. */
const CARD_ACTION_SELECTOR = [
  ".sb-discover-item--clickable",
  ...["button", "a", "[role='button']"].map(
    (control) => `.sb-discover-item ${control}`
  ),
].join(", ");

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
  // moved the reader to another chapter (a search result, say) or opened a
  // pane, which would sit underneath it. The note editor is watched on its
  // own, since it can take over a pane that's already open with the playlist
  // player. Verse links and videos close the popup themselves.
  //
  // In a shared session or a playing playlist the reader also moves by itself,
  // which mustn't close the popup under someone using it. Extension cards move
  // the reader without telling the popup, so there a chapter change only
  // counts just after a click on a card. A card's own pane is told apart the
  // same way, by comparing the list: a second card reuses the open pane's id.
  const lastCardClickAt = useRef(-Infinity);
  const lastSeen = useRef<{
    at: string;
    discoverOpen: boolean;
    editingNote: boolean;
    panes: Pane[];
  } | null>(null);
  useSignalEffect(() => {
    const at = tab
      ? `${tab.readingState.bookId.value}:${tab.readingState.chapterNumber.value}`
      : "";
    const discoverOpen = state.app.isDiscoverOpen.value;
    const editingNote = state.discover.view.value === "create_annotation";
    const panes = state.panes.panes.value;
    const last = lastSeen.current;
    lastSeen.current = { at, discoverOpen, editingNote, panes };
    const cardJustClicked =
      performance.now() - lastCardClickAt.current < CARD_CLICK_WINDOW_MS;
    const movedFromPopup = allowsCompactDiscoverPanel(tab) || cardJustClicked;
    if (
      last &&
      ((at !== last.at && movedFromPopup) ||
        (discoverOpen && !last.discoverOpen) ||
        (editingNote && !last.editingNote) ||
        (panes !== last.panes && cardJustClicked))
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
          const target = event.target as Element;
          // "Read more" only unfolds the card's own text.
          if (
            target.closest(CARD_ACTION_SELECTOR) &&
            !target.closest(".sb-expandable-text-toggle")
          ) {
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
