import "./ContactAvatar.css";
import { initialsOf } from "./gettingStarted";

/** The contact's initials in a circle, beside their name. */
export function ContactAvatar(props: { name: string }) {
  return (
    <span className="sb-gs-avatar" aria-hidden="true">
      {initialsOf(props.name)}
    </span>
  );
}
