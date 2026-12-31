import "./PaneHeader.css";
import type { ComponentChild } from "preact";
import type { PaneTitle } from "../../managers/PanesManager";
import { CloseButton, type CloseButtonLook } from "../CloseButton/CloseButton";

export interface PaneHeaderProps {
  /**
   * Title shown in the header. Either a plain string, or a render function
   * rendered as a component so it can use hooks (i18n, signals).
   */
  title: PaneTitle;
  /** Called when the close button is pressed. */
  onClose: () => void;
  /**
   * Optional icon rendered before the title. Rendered as a component so it
   * can use hooks.
   */
  icon?: () => ComponentChild;
  /**
   * Optional content rendered at the very start of the header, before the icon
   * and title — a pane's own back button, for instance. Rendered as a component
   * so it can use hooks (i18n, signals).
   */
  leading?: () => ComponentChild;
  /**
   * Optional custom header content rendered between the title and the close
   * button. Rendered as a component so it can use hooks (i18n, signals).
   */
  header?: () => ComponentChild;
  /** The close button's look; `plain` unless the pane asks for `tinted`. */
  closeButtonLook?: CloseButtonLook;
  /** Extra class on the header, such as `sb-pane-header-discover-aligned`. */
  className?: string;
  /**
   * Optional pointer-down handler on the header itself (excluding the close
   * button and the custom header slot, which stop propagation). Used by
   * floating panes to start a drag-to-move gesture.
   */
  onPointerDown?: (event: PointerEvent) => void;
}

/**
 * `headerClassName` for a pane that opens in the Discover pane's place, so
 * its header lines up with the one Discover draws itself.
 */
export const DISCOVER_ALIGNED_PANE_HEADER = "sb-pane-header-discover-aligned";

/**
 * Chrome shown at the top of every pane: a title, an optional caller-provided
 * header slot, and a close button.
 */
export function PaneHeader(props: PaneHeaderProps) {
  const {
    title: Title,
    onClose,
    icon: Icon,
    leading: Leading,
    header: Header,
    closeButtonLook,
    className,
    onPointerDown,
  } = props;
  return (
    <div
      className={className ? `sb-pane-header ${className}` : "sb-pane-header"}
      onPointerDown={onPointerDown}
    >
      {Leading && (
        <div
          className="sb-pane-header-leading"
          onPointerDown={(event: PointerEvent) => {
            event.stopPropagation();
          }}
        >
          <Leading />
        </div>
      )}
      <div className="sb-pane-header-title">
        {Icon && (
          <span className="sb-pane-header-icon">
            <Icon />
          </span>
        )}
        <span className="sb-pane-header-title-text">
          {typeof Title === "function" ? <Title /> : Title}
        </span>
      </div>
      {Header && (
        <div
          className="sb-pane-header-actions"
          onPointerDown={(event: PointerEvent) => {
            event.stopPropagation();
          }}
        >
          <Header />
        </div>
      )}
      <CloseButton
        className="sb-pane-header-close-button"
        look={closeButtonLook}
        onPointerDown={(event: PointerEvent) => {
          event.stopPropagation();
        }}
        onClose={(event) => {
          event.stopPropagation();
          onClose();
        }}
      />
    </div>
  );
}
