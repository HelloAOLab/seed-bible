import "./SectionPage.css";
import type { ComponentChildren } from "preact";
import { MaterialIcon } from "../icons";

/**
 * The layout the full-screen Admin, Extensions and Custom Branding pages
 * share: a list of sections (or filters) down the left and the chosen one on
 * the right. The columns wrap, so on a narrow window the list sits above.
 */
export function SectionPage(props: {
  className?: string;
  /** Rendered above the columns, at the same width (a search bar, say). */
  toolbar?: ComponentChildren;
  /** The `SectionNavItem`s (and any dividers or headings) for the list. */
  nav: ComponentChildren;
  navLabel: string;
  navClassName?: string;
  mainClassName?: string;
  /** The page's main landmark, unless the page already has one. */
  mainElement?: "main" | "div";
  children: ComponentChildren;
}) {
  const Main = props.mainElement ?? "main";
  return (
    <div className={`sb-section-page ${props.className ?? ""}`}>
      {props.toolbar}
      <div className="sb-section-page-columns">
        <nav
          className={`sb-section-page-nav ${props.navClassName ?? ""}`}
          aria-label={props.navLabel}
        >
          {props.nav}
        </nav>
        <Main className={`sb-section-page-main ${props.mainClassName ?? ""}`}>
          {props.children}
        </Main>
      </div>
    </div>
  );
}

/**
 * One entry in a `SectionPage` list. A section the page shows is marked as
 * the current page; a filter over one list is a pressed toggle instead.
 */
export function SectionNavItem(props: {
  label: ComponentChildren;
  selected: boolean;
  onClick: () => void;
  /** `current` for a section, `pressed` for a filter. */
  kind?: "current" | "pressed";
  icon?: string;
  /** Shown at the end of the row, such as a count. */
  trailing?: ComponentChildren;
  /** `danger` for an action that destroys something, set apart in the list. */
  tone?: "default" | "danger";
  className?: string;
}) {
  const kind = props.kind ?? "current";
  return (
    <button
      type="button"
      className={`sb-section-nav-item ${
        props.tone === "danger" ? "sb-section-nav-item-danger" : ""
      } ${props.className ?? ""}`}
      aria-current={kind === "current" && props.selected ? "page" : undefined}
      aria-pressed={kind === "pressed" ? props.selected : undefined}
      onClick={props.onClick}
    >
      {props.icon && (
        <MaterialIcon aria-hidden="true">{props.icon}</MaterialIcon>
      )}
      <span className="sb-section-nav-item-label">{props.label}</span>
      {props.trailing !== undefined && (
        <span className="sb-section-nav-item-trailing">{props.trailing}</span>
      )}
    </button>
  );
}

/** A line between groups in a `SectionPage` list. */
export function SectionNavDivider() {
  return <hr className="sb-section-nav-divider" />;
}

/** A small heading over a group in a `SectionPage` list. */
export function SectionNavHeading(props: { children: ComponentChildren }) {
  return <span className="sb-section-nav-heading">{props.children}</span>;
}
