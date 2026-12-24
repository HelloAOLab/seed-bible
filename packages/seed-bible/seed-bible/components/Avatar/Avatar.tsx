import "./Avatar.css";
import { useSignal } from "@preact/signals";
import {
  isConnectedUserHost,
  type ConnectedSessionUser,
  type ConnectionSessionUserVisual,
  type SessionOptions,
} from "../../managers/SessionsManager";
import { trimmedOrNull, visualAnonymousLabel } from "../../managers/Utils";
import { useI18n, type I18nHook } from "../../i18n/I18nManager";

/** Session leadership role for a connected user, shown as an avatar badge. */
export type SessionRole = "host" | "co-host";

/**
 * What to call a session participant: their profile name, or the Color + Icon
 * of the animal avatar they show in the list (e.g. "Red Forest (Anonymous)").
 *
 * Empty / whitespace-only names are treated as missing — new accounts are
 * created with `name: ""`, and `??` alone would leave a blank label beside the
 * avatar. The visual fallback uses `user.visual`, the same pair the avatar is
 * drawn with, so the label and picture always agree.
 */
export function getUserDisplayName(
  user: ConnectedSessionUser,
  t: I18nHook["t"]
): string {
  return (
    trimmedOrNull(user.profile?.name) ?? visualAnonymousLabel(user.visual, t)
  );
}

/**
 * Leadership role of a connected user within a session, or null for a plain
 * participant. Shared by the sidebar tab avatar row, the collapsed-sidebar
 * presence dots, and the mobile reader participants stack so every surface
 * agrees on who's a host / co-host.
 */
export function getUserSessionRole(
  options: SessionOptions,
  user: ConnectedSessionUser
): SessionRole | null {
  if (
    options.hostUserId === user.userId ||
    options.hostUserId === user.connectionId
  ) {
    return "host";
  }
  if (isConnectedUserHost(options, user)) {
    return "co-host";
  }
  return null;
}

/** Host first, then co-hosts, then everyone else. */
export function sessionRoleRank(role: SessionRole | null): number {
  return role === "host" ? 0 : role === "co-host" ? 1 : 2;
}

/**
 * A sorted copy of `users`: host first, then co-hosts, then everyone else.
 * The sort is stable, so people keep their existing order within a rank.
 */
export function sortUsersByRole<T extends ConnectedSessionUser>(
  users: readonly T[],
  options: SessionOptions
): T[] {
  return [...users].sort(
    (a, b) =>
      sessionRoleRank(getUserSessionRole(options, a)) -
      sessionRoleRank(getUserSessionRole(options, b))
  );
}

/** "Host" / "Co-host" for a role badge, or undefined for a plain participant. */
export function sessionRoleLabel(
  role: SessionRole | null,
  t: I18nHook["t"]
): string | undefined {
  if (role === "host") {
    return t("host", { defaultValue: "Host" });
  }
  if (role === "co-host") {
    return t("co-host", { defaultValue: "Co-host" });
  }
  return undefined;
}

/** Material icon shown when there is no profile picture and nobody else to tell apart. */
export const GENERIC_AVATAR_ICON = "account_circle";

export function Avatar({
  imageUrl,
  visual,
  title,
  isSelf,
  genericFallback,
}: {
  imageUrl: string | null;
  visual: ConnectionSessionUserVisual;
  title: string;
  isSelf?: boolean;
  /**
   * When there is no profile picture, show a generic account icon instead of
   * the animal+color combo. Used when the current user is alone, so the
   * control reads as "account / sign in" rather than a random identity.
   */
  genericFallback?: boolean;
}) {
  const selfClass = isSelf ? " sb-tab-user-icon-self" : "";
  // Keyed by URL so a new picture gets a fresh attempt after an old one failed.
  const failedImageUrl = useSignal<string | null>(null);

  if (imageUrl && failedImageUrl.value !== imageUrl) {
    return (
      <span
        className={`sb-tab-user-icon sb-tab-user-icon-has-image${selfClass}`}
        title={title}
        style={{ borderColor: visual.color }}
      >
        {/* An <img> rather than a CSS background-image: Vite inlines small
            SVGs as data URLs containing quotes, which break an unquoted
            `url(...)` and leave the avatar blank. */}
        <img
          className="sb-tab-user-icon-image"
          src={imageUrl}
          alt=""
          onError={() => {
            failedImageUrl.value = imageUrl;
          }}
        />
      </span>
    );
  }

  if (genericFallback) {
    return (
      <span
        className={`sb-tab-user-icon sb-tab-user-icon-generic${selfClass}`}
        title={title}
      >
        <span className="material-symbols-outlined">{GENERIC_AVATAR_ICON}</span>
      </span>
    );
  }

  return (
    <span
      className={`sb-tab-user-icon sb-tab-user-icon-animal${selfClass}`}
      title={title}
      style={{
        borderColor: visual.color,
        backgroundColor: visual.color,
      }}
    >
      <span className="material-symbols-outlined">{visual.defaultIcon}</span>
    </span>
  );
}

export function SessionUserAvatar({
  user,
  role,
  roleLabel,
  elsewherePassage,
  title: titleOverride,
  onClick,
}: {
  user: ConnectedSessionUser;
  role?: SessionRole | null;
  roleLabel?: string;
  /** Set when they're reading away from the group: where they are instead. */
  elsewherePassage?: string;
  /** Tooltip to show instead of their name, role and passage. */
  title?: string;
  /**
   * For an avatar inside another button, which can't hold a button of its
   * own. The same action must also be reachable by keyboard somewhere else.
   */
  onClick?: () => void;
}) {
  const { t } = useI18n();
  const title =
    titleOverride ??
    [getUserDisplayName(user, t), roleLabel, elsewherePassage]
      .filter(Boolean)
      .join(" · ");
  return (
    <span
      className={`sb-tab-user${elsewherePassage ? " sb-tab-user-away" : ""}`}
      onClick={onClick}
    >
      <Avatar
        imageUrl={user.profile?.pictureUrl ?? null}
        visual={user.visual}
        title={title}
        isSelf={user.isSelf}
      />
      {elsewherePassage && (
        <span className="sb-tab-user-away-badge" aria-hidden="true">
          <span className="material-symbols-outlined">arrow_forward</span>
        </span>
      )}
      {role && roleLabel && (
        <span
          className={`sb-tab-user-role sb-tab-user-role-${role === "co-host" ? "cohost" : "host"}`}
        >
          {roleLabel}
        </span>
      )}
    </span>
  );
}
