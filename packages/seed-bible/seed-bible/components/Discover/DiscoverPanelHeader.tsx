import "./DiscoverPane.css";
import "./DiscoverPanelHeader.css";
import type { ComponentChild, ComponentChildren, Ref } from "preact";
import { CloseButton } from "../CloseButton/CloseButton";

interface DiscoverPanelHeaderProps {
  title: ComponentChild;
  /** Buttons rendered before the close button, e.g. "+ Create". */
  actions?: ComponentChild;
  /** Shows a close (X) button when given. */
  onClose?: () => void;
  /** What the close button does, for screen readers and its tooltip. Defaults to "Close". */
  closeLabel?: string;
}

/**
 * Title row shared by every Discover view: the compact panel beside the
 * scripture, the full panel in the side pane, and the create/play sub-views.
 * The side pane is opened without its own `PaneHeader`, so in there this is
 * the only header, and `onClose` is what closes the pane.
 */
export function DiscoverPanelHeader(props: DiscoverPanelHeaderProps) {
  const { title, actions, onClose, closeLabel } = props;
  return (
    <div className="sb-discover-panel-header">
      <div className="sb-discover-panel-header-title">{title}</div>
      <div className="sb-discover-panel-header-actions">
        {actions}
        {onClose && (
          <CloseButton
            className="sb-discover-panel-header-close"
            label={closeLabel}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}

/**
 * A Discover sub-view inside the side pane: a `DiscoverPanelHeader` pinned to
 * the top, with `children` scrolling beneath it.
 */
export function DiscoverPanelLayout(
  props: DiscoverPanelHeaderProps & {
    /** Extra classes for the scrolling body, next to `sb-discover-pane`. */
    bodyClassName?: string;
    /** The scrolling body, for a screen that needs to reach into it. */
    bodyRef?: Ref<HTMLDivElement>;
    children: ComponentChildren;
  }
) {
  const { bodyClassName, bodyRef, children, ...header } = props;

  return (
    <div className="sb-discover-panel-layout">
      <DiscoverPanelHeader {...header} />
      <div
        ref={bodyRef}
        className={`sb-discover-pane sb-discover-panel-layout-body${
          bodyClassName ? ` ${bodyClassName}` : ""
        }`}
      >
        {children}
      </div>
    </div>
  );
}
