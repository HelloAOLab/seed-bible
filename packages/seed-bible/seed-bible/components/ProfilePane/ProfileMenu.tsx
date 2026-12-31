import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { useI18n } from "../../i18n";
import { MaterialIcon } from "../icons";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";
import { getPersonProfileUrl } from "../FriendsPane/friendLinks";

/**
 * The ⋮ in the corner of a profile card, your own or someone else's: share
 * the profile, copy the user ID, and, on a friend's, remove them.
 */
export function ProfileMenu(props: {
  state: Pick<SeedBibleState, "app" | "modals" | "navigation">;
  /** Whose profile it is. */
  userId: string;
  /** Their name, for the device share sheet. */
  name: string;
  /**
   * Offers the profile for websites, with this picture. Left out for someone
   * else's, which is theirs to put on a website.
   */
  own?: { pictureUrl: string | null };
  /** Offers Remove friend, which this runs. Left out when they aren't one. */
  onRemoveFriend?: () => void;
}) {
  const { state, userId, name, onRemoveFriend } = props;
  const { t } = useI18n();
  const toast = state.app.toast;

  const share = () =>
    openLinkShareModal({
      id: `share-person-${userId}`,
      modals: state.modals,
      app: state.app,
      url: getPersonProfileUrl(state.navigation, userId),
      title: name,
      kind: "profile",
      copyTitle: t("share-copy-profile-link", {
        defaultValue: "Copy profile link",
      }),
      copiedMessage: t("profile-link-copied", {
        defaultValue: "Profile link copied to clipboard",
      }),
      copyFailedMessage: t("profile-link-copy-failed", {
        defaultValue: "Couldn't copy the profile link",
      }),
      hideSession: true,
      website: props.own && {
        kind: "profile",
        name,
        // Their bio isn't offered: a website's copy would stay up after they
        // edit or remove it here.
        description: null,
        imageUrl: props.own.pictureUrl,
      },
    });

  const copyUserId = async () => {
    try {
      await navigator.clipboard.writeText(userId);
    } catch (error) {
      // Also covers no clipboard at all (an insecure origin, some webviews).
      console.error("Failed to copy the user ID.", error);
      toast(
        t("copy-failed", { defaultValue: "Couldn't copy to your clipboard." })
      );
      return;
    }
    toast(t("user-id-copied", { defaultValue: "User ID copied to clipboard" }));
  };

  return (
    <ContextMenuWithButton
      label={t("profile-options", { defaultValue: "Profile options" })}
      size="md"
    >
      <ContextMenuItem onClick={share}>
        <MaterialIcon className="sb-context-menu-item-icon">share</MaterialIcon>
        {t("share-profile", { defaultValue: "Share profile" })}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => void copyUserId()}>
        <MaterialIcon className="sb-context-menu-item-icon">
          content_copy
        </MaterialIcon>
        {t("copy-user-id-menu", { defaultValue: "Copy user ID" })}
      </ContextMenuItem>
      {onRemoveFriend ? (
        <ContextMenuItem
          className="sb-context-menu-item--danger"
          onClick={onRemoveFriend}
        >
          <MaterialIcon className="sb-context-menu-item-icon">
            person_remove
          </MaterialIcon>
          {t("remove-friend", { defaultValue: "Remove friend" })}
        </ContextMenuItem>
      ) : null}
    </ContextMenuWithButton>
  );
}
