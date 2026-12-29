import "./PaneLayoutPreview.css";
import {
  TAB_SLOT_LAYOUT_OPTIONS,
  type TabSlotLayoutId,
} from "../../managers/TabsLayoutManager";

interface PaneLayoutPreviewProps {
  layoutId: TabSlotLayoutId;
  /**
   * Draws a small icon with these panes (counted from 1) filled in, instead of
   * the picker's full-size preview with every pane numbered.
   */
  filledPanes?: number[];
}

/**
 * A miniature of a pane layout. Decorative: whatever holds it says in words
 * what it shows.
 */
export function PaneLayoutPreview(props: PaneLayoutPreviewProps) {
  const { layoutId, filledPanes } = props;
  const paneCount =
    TAB_SLOT_LAYOUT_OPTIONS.find((layout) => layout.id === layoutId)
      ?.slotCount ?? 1;

  return (
    <span
      className={`sb-pane-layout-preview${
        filledPanes ? " sb-pane-layout-preview-icon" : ""
      }`}
      data-layout={layoutId}
      aria-hidden="true"
    >
      {Array.from({ length: paneCount }, (_, index) => {
        const pane = index + 1;
        return (
          <span
            key={`${layoutId}-${pane}`}
            className={`sb-pane-layout-preview-cell sb-pane-layout-preview-cell-${pane}${
              filledPanes?.includes(pane)
                ? " sb-pane-layout-preview-cell-filled"
                : ""
            }`}
          >
            {filledPanes ? null : pane}
          </span>
        );
      })}
    </span>
  );
}
