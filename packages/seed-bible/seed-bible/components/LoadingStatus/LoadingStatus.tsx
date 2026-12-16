import "./LoadingStatus.css";
import type { ComponentChildren, JSX } from "preact";
import { Spinner } from "../Spinner/Spinner";

export type LoadingStatusSize = "inline" | "panel" | "pill";

export type LoadingStatusProps = Omit<
  JSX.HTMLAttributes<HTMLDivElement>,
  "size" | "class" | "className" | "children" | "role"
> & {
  /** What is being waited on, as a short sentence: "Loading books…". */
  children: ComponentChildren;
  /**
   * `inline` is a spinner beside its words, for a line inside a list or
   * dropdown. `panel` stacks them and centers them in the room a whole pane
   * has, for a screen that is waiting. `pill` is a small rounded badge for a
   * list that is already showing what has arrived while more loads: it sits
   * centered above the list and sticks to the top of the scrolling area while
   * its container is on screen, so a list longer than the screen still shows
   * it is loading wherever it's scrolled to.
   */
  size?: LoadingStatusSize;
  /** Extra classes, for placement. `class` and `className` both work. */
  className?: string;
  class?: string;
};

/**
 * A spinner with the words that say what it is waiting for, marked as a
 * `status` so assistive technology can pick it up. (Some screen readers only
 * announce a status whose words change after it is on the page, so don't rely
 * on it being read out as it appears.) For a line or a screen that has nothing
 * to show until something arrives. Where the finished content has a known shape
 * (a card, a list of rows), draw `Skeleton` blocks in a `SkeletonContainer`
 * instead, and for a button that is working, give `Button` its `loading`
 * prop.
 *
 * A screen that needs it to look different sets the custom properties it
 * exposes instead of overriding its rules: `--sb-loading-status-color`,
 * `--sb-loading-status-font-size` and `--sb-loading-status-padding`, and for
 * a `pill`, `--sb-loading-status-background` and `--sb-loading-status-top`
 * (how far below the top of the scrolling area it sticks).
 */
export function LoadingStatus({
  children,
  size = "inline",
  className,
  class: classAttribute,
  ...rest
}: LoadingStatusProps) {
  return (
    <div
      {...rest}
      role="status"
      className={[
        "sb-loading-status",
        `sb-loading-status-${size}`,
        className,
        classAttribute,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Spinner size={size === "panel" ? "1.75rem" : "1em"} />
      <span>{children}</span>
    </div>
  );
}
