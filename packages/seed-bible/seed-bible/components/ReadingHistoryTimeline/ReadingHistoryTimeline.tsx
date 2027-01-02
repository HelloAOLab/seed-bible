import "./ReadingHistoryTimeline.css";
import type { CSSProperties } from "preact";
import { useState, useMemo, useRef, useEffect } from "preact/hooks";
import { memo } from "preact/compat";

import { useClickOutside } from "../useClickOutside";
import { handleGridKeyNav, hasShortcutModifier } from "../../app/keyboardNav";
import type { TooltipAnchor } from "../Tooltip/Tooltip";

export type Range = {
  start: number;
  end: number;
};

// Re-exported, not redeclared: `seed-bible-utils` re-exports this name from
// here for Scripture Map, so the export has to stay put even though the
// canonical definition now lives with the Tooltip that consumes it.
export type { TooltipAnchor };

/**
 * Injected tooltip renderer. Kept intentionally loose (`any[]` content) so the
 * timeline stays decoupled from any specific tooltip-content shape — each
 * consumer owns its own tooltip data type.
 */
export type ReadingHistoryTooltip = (props: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  contentsData: any[];
  anchor: TooltipAnchor;
  offsetY?: number;
}) => preact.JSX.Element;

export interface ReadingHistoryLabelProps {
  gridRow: CSSProperties["gridRow"];
  gridColumn: CSSProperties["gridColumn"];
  children: React.ReactNode | React.ReactNode[];
  isDay: boolean;
}

export interface ReadingHistoryLabelData extends ReadingHistoryLabelProps {
  key: string;
  type: "label";
}

export interface ReadingHistoryItemProps<TTooltipData = unknown> {
  style: CSSProperties;
  tooltipContentsData: TTooltipData[];
  /** What a screen reader says for the square, e.g. its date. */
  label?: string;
  handleItemClick: (range: Range | null) => void;
  range: Range;
  readingHistoryRangeSeconds: Range | null;
  id: string;
  isUpcoming: boolean;
}

export interface ReadingHistoryItemData<
  TTooltipData = unknown,
> extends ReadingHistoryItemProps<TTooltipData> {
  key: string;
  type: "item";
}

export type ReadingHistoryContentData<TTooltipData = unknown> =
  | ReadingHistoryItemData<TTooltipData>
  | ReadingHistoryLabelData;

export interface ReadingHistoryLegendSquareData {
  key: number;
  style: CSSProperties;
}

export interface ReadingHistoryYearSelectorOptionData {
  key: number;
  className: string;
  onClick: () => void;
  content: number;
}

export interface ReadingHistoryTimelineFooterData {
  legendSquaresData: ReadingHistoryLegendSquareData[];
  lessText: string;
  moreText: string;
  yearSelectorLabelTextContent: string;
  yearSelectorOptionsData: ReadingHistoryYearSelectorOptionData[];
}

export interface ReadingHistoryTimelineProps<TTooltipData = unknown> {
  itemsData: ReadingHistoryContentData<TTooltipData>[];
  timelineRef: { current: HTMLDivElement | null };
  /** Optional tooltip renderer. When omitted, items render without tooltips. */
  Tooltip?: ReadingHistoryTooltip;
  /** Optional legend + year-selector footer. When omitted, no footer renders. */
  footer?: ReadingHistoryTimelineFooterData;
}

export type ReadingHistoryTimelineComponent = <TTooltipData = unknown>(
  props: ReadingHistoryTimelineProps<TTooltipData>
) => preact.JSX.Element;

const Label = memo(
  ({ gridRow, gridColumn, children, isDay }: ReadingHistoryLabelProps) => {
    const style = useMemo<CSSProperties>(() => {
      return { gridRow, gridColumn };
    }, [gridRow, gridColumn]);

    return (
      <div
        style={style}
        className={`reading-history-timeline-label reading-history-timeline-label-${isDay ? "day" : "month"}`}
      >
        {children}
      </div>
    );
  }
);

type ItemProps =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ReadingHistoryItemProps<any> & {
    Tooltip?: ReadingHistoryTooltip;
    /** The one square Tab lands on; arrow keys move between the others. */
    isTabStop: boolean;
    onItemFocus: (id: string) => void;
  };

const Item = memo(
  ({
    style,
    tooltipContentsData,
    label,
    handleItemClick,
    range,
    readingHistoryRangeSeconds,
    id,
    isUpcoming,
    Tooltip,
    isTabStop,
    onItemFocus,
  }: ItemProps) => {
    const [containerRect, setContainerRect] = useState<DOMRect | null>(null);

    const selected =
      readingHistoryRangeSeconds &&
      range.start === readingHistoryRangeSeconds.start &&
      range.end === readingHistoryRangeSeconds.end;

    const { tooltipAnchor } = useMemo<{
      tooltipAnchor: TooltipAnchor | undefined;
    }>(() => {
      let tooltipAnchor;

      if (containerRect) {
        tooltipAnchor = {
          x: containerRect.left + containerRect.width / 2,
          y: containerRect.top,
          width: containerRect.width,
          height: containerRect.height,
        };
      }

      return { tooltipAnchor };
    }, [containerRect]);

    return (
      <button
        type="button"
        id={id}
        aria-label={label}
        aria-pressed={!!selected}
        tabIndex={isTabStop ? 0 : -1}
        onPointerEnter={(e) =>
          setContainerRect(e.currentTarget.getBoundingClientRect())
        }
        onPointerLeave={() => {
          setContainerRect(null);
        }}
        onFocus={(e) => {
          const square = e.currentTarget;
          onItemFocus(id);
          // A tap focuses the square after the finger lifts; opening the
          // tooltip for that would leave it stuck on a phone.
          if (!square.matches(":focus-visible")) return;
          // Smooth scrolling would still be moving when the position is
          // measured, leaving the tooltip off its square.
          square.scrollIntoView({
            behavior: "instant",
            block: "nearest",
            inline: "nearest",
          });
          setContainerRect(square.getBoundingClientRect());
        }}
        onBlur={() => {
          setContainerRect(null);
        }}
        style={style}
        className={`reading-history-timeline-item${selected ? " selected" : ""}${isUpcoming ? " upcoming" : ""}`}
        onClick={() => {
          handleItemClick(selected ? null : range);
        }}
      >
        {containerRect && tooltipAnchor && Tooltip && (
          <Tooltip anchor={tooltipAnchor} contentsData={tooltipContentsData} />
        )}
      </button>
    );
  }
);

const LegendSquare = ({ style }: { style: CSSProperties }) => {
  return <span style={style}></span>;
};

const Legend = ({
  legendSquaresData,
  lessText,
  moreText,
}: {
  legendSquaresData: ReadingHistoryLegendSquareData[];
  lessText: string;
  moreText: string;
}) => {
  return (
    <div className="legend">
      <span>{lessText}</span>
      {legendSquaresData.map(({ key, style }) => (
        <LegendSquare key={key} style={style} />
      ))}
      <span>{moreText}</span>
    </div>
  );
};

const YearSelectorOption = ({
  className,
  onClick,
  content,
}: {
  className: string;
  onClick: () => void;
  content: number;
}) => {
  return (
    <button
      type="button"
      role="option"
      aria-selected={className.split(" ").includes("selected")}
      // Reached with the arrow keys, not Tab, so one Tab leaves the list.
      tabIndex={-1}
      className={className}
      onClick={onClick}
    >
      {content}
    </button>
  );
};

const YearSelector = ({
  yearSelectorLabelTextContent,
  yearSelectorOptionsData,
}: {
  yearSelectorLabelTextContent: string;
  yearSelectorOptionsData: ReadingHistoryYearSelectorOptionData[];
}) => {
  const optionsRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLElement | null>(null);
  // Set when the list is opened from the keyboard, which is when focus should
  // move into it; a mouse click leaves focus where it is.
  const focusOnOpen = useRef(false);

  const [showOptions, setShowOptions] = useState<boolean>(false);

  useClickOutside([optionsRef, labelRef], () => setShowOptions(false));

  useEffect(() => {
    if (!showOptions || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    const options = optionsRef.current?.querySelectorAll<HTMLElement>("button");
    const selected =
      optionsRef.current?.querySelector<HTMLElement>("button.selected");
    (selected ?? options?.[0])?.focus();
  }, [showOptions]);

  const close = (returnFocus: boolean) => {
    setShowOptions(false);
    if (returnFocus) labelRef.current?.focus();
  };

  const onOptionsKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || hasShortcutModifier(event)) return;
    const options = Array.from(
      optionsRef.current?.querySelectorAll<HTMLElement>("button") ?? []
    );
    const index = options.indexOf(document.activeElement as HTMLElement);

    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End": {
        // Claimed at the ends too, so the reader's own arrow shortcuts never
        // run from inside the list.
        event.preventDefault();
        event.stopPropagation();
        const last = options.length - 1;
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : Math.min(
                  Math.max(index + (event.key === "ArrowDown" ? 1 : -1), 0),
                  last
                );
        options[next]?.focus();
        return;
      }
      case "ArrowLeft":
      case "ArrowRight":
        event.preventDefault();
        event.stopPropagation();
        return;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case "Tab":
        if (event.shiftKey) {
          event.preventDefault();
          close(true);
        } else {
          // Focus goes back to the label first, so the Tab carries on from
          // there to whatever follows the selector.
          labelRef.current?.focus();
          setShowOptions(false);
        }
        return;
    }
  };

  return (
    <div className="year-selector">
      <button
        type="button"
        ref={(el) => {
          labelRef.current = el;
        }}
        className="year-selector-label"
        aria-haspopup="listbox"
        aria-expanded={showOptions}
        onClick={(event) => {
          focusOnOpen.current = event.detail === 0;
          setShowOptions((prev) => !prev);
        }}
        onKeyDown={(event) => {
          if (event.defaultPrevented || hasShortcutModifier(event)) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            focusOnOpen.current = true;
            setShowOptions(true);
          } else if (event.key === "Escape" && showOptions) {
            event.preventDefault();
            event.stopPropagation();
            setShowOptions(false);
          }
        }}
      >
        <span>{yearSelectorLabelTextContent}</span>
        <span className="material-symbols-outlined" aria-hidden="true">
          keyboard_arrow_down
        </span>
      </button>
      {showOptions && (
        <div
          ref={optionsRef}
          className="year-selector-options"
          role="listbox"
          aria-label={yearSelectorLabelTextContent}
          onKeyDown={onOptionsKeyDown}
        >
          {yearSelectorOptionsData.map(({ key, onClick, ...rest }) => (
            <YearSelectorOption
              key={key}
              {...rest}
              onClick={() => {
                onClick();
                // Back on the label, which the list is about to leave without.
                close(true);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
};

const Footer = ({ footer }: { footer: ReadingHistoryTimelineFooterData }) => {
  return (
    <div className="reading-history-timeline-footer">
      <Legend
        legendSquaresData={footer.legendSquaresData}
        lessText={footer.lessText}
        moreText={footer.moreText}
      />
      <YearSelector
        yearSelectorLabelTextContent={footer.yearSelectorLabelTextContent}
        yearSelectorOptionsData={footer.yearSelectorOptionsData}
      />
    </div>
  );
};

export function ReadingHistoryTimeline<TTooltipData = unknown>({
  itemsData,
  timelineRef,
  Tooltip,
  footer,
}: ReadingHistoryTimelineProps<TTooltipData>) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const tabStopId = useMemo(() => {
    const items = itemsData.filter((data) => data.type === "item");
    if (focusedId && items.some((item) => item.id === focusedId)) {
      return focusedId;
    }
    const selected = items.find(
      (item) =>
        item.readingHistoryRangeSeconds &&
        item.range.start === item.readingHistoryRangeSeconds.start &&
        item.range.end === item.readingHistoryRangeSeconds.end
    );
    const today = [...items].reverse().find((item) => !item.isUpcoming);
    return (selected ?? today ?? items[0])?.id ?? null;
  }, [itemsData, focusedId]);

  return (
    <>
      <div className="reading-history-timeline-container">
        <div
          ref={timelineRef}
          className="reading-history-timeline"
          onKeyDown={(event) => {
            if (event.defaultPrevented || hasShortcutModifier(event)) return;
            const moved = handleGridKeyNav(event, event.currentTarget, {
              itemSelector: ".reading-history-timeline-item",
            });
            // An arrow at the edge of the squares moves nothing, but must
            // still not reach the reader, which would change chapter or open
            // search.
            if (moved || event.key.startsWith("Arrow")) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          {itemsData.map((data) => {
            switch (data.type) {
              case "item": {
                const {
                  id,
                  key,
                  label,
                  tooltipContentsData,
                  range,
                  handleItemClick,
                  readingHistoryRangeSeconds,
                  style,
                  isUpcoming,
                } = data;

                return (
                  <Item
                    id={id}
                    key={key}
                    tooltipContentsData={tooltipContentsData}
                    range={range}
                    handleItemClick={handleItemClick}
                    readingHistoryRangeSeconds={readingHistoryRangeSeconds}
                    style={style}
                    isUpcoming={isUpcoming}
                    Tooltip={Tooltip}
                    label={label}
                    isTabStop={id === tabStopId}
                    onItemFocus={setFocusedId}
                  />
                );
              }
              case "label": {
                const { key, gridColumn, gridRow, isDay, children } = data;

                return (
                  <Label
                    key={key}
                    gridRow={gridRow}
                    gridColumn={gridColumn}
                    isDay={isDay}
                  >
                    {children}
                  </Label>
                );
              }
            }
          })}
        </div>
        {footer && <Footer footer={footer} />}
      </div>
    </>
  );
}
