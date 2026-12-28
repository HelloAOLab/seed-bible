import "../TextField/TextField.css";
import "../Select/Select.css";
import "./MenuSelect.css";
import { useEffect, useRef, useState } from "preact/hooks";
import type { TextInputSize } from "../TextField/TextField";

export interface MenuSelectOption {
  value: string;
  label: string;
}

let nextId = 0;

/**
 * A dropdown whose list is drawn here rather than by the browser, so the
 * keyboard does what people expect of any other control: Enter and Space open
 * it and choose the highlighted option, the arrow keys only move the
 * highlight, and Escape closes it without changing anything. The browser's own
 * list can't promise that (some apply the highlighted option on Escape, some
 * ignore Space), so use `Select` where a phone's own picker is wanted and this
 * where the keyboard matters.
 *
 * Focus stays on the button the whole time; the highlighted option is
 * announced through `aria-activedescendant`.
 */
export function MenuSelect(props: {
  value: string;
  options: readonly MenuSelectOption[];
  onValueChange: (value: string) => void;
  "aria-label"?: string;
  size?: TextInputSize;
  className?: string;
}) {
  const { value, options, onValueChange, size = "md", className } = props;
  const idRef = useRef<string | null>(null);
  if (!idRef.current) idRef.current = `sb-menu-select-${++nextId}`;
  const baseId = idRef.current;
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );
  const [highlight, setHighlight] = useState(selectedIndex);
  const selected = options[selectedIndex];
  const rootRef = useRef<HTMLSpanElement | null>(null);

  // Safari doesn't focus a button when it is clicked, so the button never
  // blurs and onBlur alone would leave the list open. A press anywhere outside
  // closes it too; onBlur stays for Tab.
  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress, true);
    return () =>
      document.removeEventListener("pointerdown", closeOnOutsidePress, true);
  }, [open]);

  const show = () => {
    setHighlight(selectedIndex);
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    setOpen(false);
    if (option && option.value !== value) onValueChange(option.value);
  };

  return (
    <span
      ref={rootRef}
      className={["sb-select", "sb-menu-select", className]
        .filter(Boolean)
        .join(" ")}
    >
      <button
        type="button"
        role="combobox"
        // Safari's Tab skips a plain button unless the user changed a browser
        // setting; an explicit tabindex keeps this one reachable.
        tabIndex={0}
        className={[
          "sb-text-input",
          "sb-select-input",
          "sb-menu-select-button",
          size === "sm" && "sb-text-input-sm",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-label={props["aria-label"]}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${baseId}-list`}
        aria-activedescendant={open ? `${baseId}-${highlight}` : undefined}
        // Safari doesn't focus a button when it is clicked. Without focus the
        // arrow keys and Escape never reach this handler (Escape would reach
        // the window around it and close that), so take focus here.
        onClick={(event: MouseEvent) => {
          (event.currentTarget as HTMLButtonElement).focus();
          if (open) setOpen(false);
          else show();
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.defaultPrevented) return;
          const { key } = event;
          if (!open) {
            if (
              key === "Enter" ||
              key === " " ||
              key === "ArrowDown" ||
              key === "ArrowUp"
            ) {
              event.preventDefault();
              show();
            }
            return;
          }
          const last = options.length - 1;
          if (key === "ArrowDown") {
            event.preventDefault();
            setHighlight(Math.min(highlight + 1, last));
          } else if (key === "ArrowUp") {
            event.preventDefault();
            setHighlight(Math.max(highlight - 1, 0));
          } else if (key === "Home") {
            event.preventDefault();
            setHighlight(0);
          } else if (key === "End") {
            event.preventDefault();
            setHighlight(last);
          } else if (key === "Enter" || key === " ") {
            event.preventDefault();
            choose(highlight);
          } else if (key === "Escape") {
            // Closes this list only: not the window around it, and nothing is
            // chosen.
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          } else if (key === "Tab") {
            setOpen(false);
          }
        }}
        // A button also "clicks" on Space's key release, which would reopen it.
        onKeyUp={(event: KeyboardEvent) => {
          if (event.key === " ") event.preventDefault();
        }}
      >
        {selected?.label}
      </button>
      {open && (
        <div
          id={`${baseId}-list`}
          role="listbox"
          className="sb-menu-select-list"
          aria-label={props["aria-label"]}
        >
          {options.map((option, index) => (
            <div
              key={option.value}
              id={`${baseId}-${index}`}
              role="option"
              aria-selected={index === selectedIndex}
              className={[
                "sb-menu-select-option",
                index === highlight && "sb-menu-select-option--highlighted",
                index === selectedIndex && "sb-menu-select-option--selected",
              ]
                .filter(Boolean)
                .join(" ")}
              // Keeps focus on the button, so pressing an option doesn't close
              // the list before the click lands.
              onMouseDown={(event: MouseEvent) => event.preventDefault()}
              onMouseEnter={() => setHighlight(index)}
              onClick={() => choose(index)}
            >
              {option.label}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
