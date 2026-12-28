import "./PromptCard.css";
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

/**
 * The corner card for a pop-up the app shows on its own: it asks something
 * without covering the page, so the reader can carry on and ignore it.
 * `PromptsManager` decides when one appears.
 */
export function PromptCard(props: {
  title: ComponentChildren;
  body: ComponentChildren;
  actions: ComponentChildren;
  /** Drawn above the title. */
  decoration?: ComponentChildren;
  className?: string;
}) {
  const titleId = useId();
  return (
    <div
      className={`sb-prompt-card ${props.className ?? ""}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
    >
      {props.decoration}
      <h3 className="sb-prompt-card-title" id={titleId}>
        {props.title}
      </h3>
      <p className="sb-prompt-card-body">{props.body}</p>
      <div className="sb-prompt-card-actions">{props.actions}</div>
    </div>
  );
}
