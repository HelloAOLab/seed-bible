import "./ProfileAvatar.css";
import { useSignal } from "@preact/signals";
import { getUserAnimalVisual } from "../../managers/UserVisual";

/**
 * The user's initials, for the avatar when they have no profile picture. Takes
 * the first letter of the first two words, so "Craig Anders" reads "CA" and a
 * single-word name reads as one letter. Uppercasing is left to CSS.
 */
export function getInitials(displayName: string): string {
  return displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("");
}

/**
 * The large round avatar at the top of a profile: the person's picture, or
 * their initials when there's none or it doesn't load. Ringed in their color,
 * the same one their small avatar has everywhere else.
 */
export function ProfileAvatar(props: {
  pictureUrl: string | null;
  name: string;
  /** Whose it is, which decides the ring's color. Null: no ring. */
  userId: string | null;
  className?: string;
}) {
  // Keyed by URL so a new picture gets a fresh attempt after an old one failed.
  const failedUrl = useSignal<string | null>(null);
  const { pictureUrl, userId } = props;
  const showPicture = !!pictureUrl && failedUrl.value !== pictureUrl;
  const ring = userId ? getUserAnimalVisual(userId).color : null;

  return (
    <span
      className={["sb-profile-avatar", props.className]
        .filter(Boolean)
        .join(" ")}
      style={ring ? { "--sb-profile-avatar-ring": ring } : undefined}
      aria-hidden="true"
    >
      {showPicture ? (
        // An <img> rather than a CSS background: an address with a space,
        // quote or bracket breaks an unquoted `url(...)` and leaves it blank.
        <img
          className="sb-profile-avatar-image"
          src={pictureUrl}
          alt=""
          onError={() => {
            failedUrl.value = pictureUrl;
          }}
        />
      ) : (
        getInitials(props.name)
      )}
    </span>
  );
}
