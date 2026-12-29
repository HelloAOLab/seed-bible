import "./DeletePhotoModal.css";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import type { ModalManager } from "../../managers/ModalManager";
import type { PlaylistManager } from "../../managers/PlaylistManager";
import type { ReadingPlansManager } from "../../managers/ReadingPlansManager";
import type {
  GalleryPhoto,
  PhotoLibrary,
  UserGalleryManager,
} from "../../managers/UserGalleryManager";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { UserPhoto } from "../UserPhoto/UserPhoto";
import { useOnAccountChange } from "../UserPhoto/useOnAccountChange";

/** The parts of the app a delete touches: the gallery and the two cover users. */
interface DeleteState {
  gallery: Pick<UserGalleryManager, "deletePhoto" | "readPhoto" | "userId">;
  playlists: Pick<PlaylistManager, "userPlaylists" | "clearHeroImage">;
  readingPlans: Pick<
    ReadingPlansManager,
    "userReadingPlans" | "clearHeroImage"
  >;
}

type CoverState = {
  playlists: Pick<PlaylistManager, "userPlaylists">;
  readingPlans: Pick<ReadingPlansManager, "userReadingPlans">;
};

/** Titles of the playlists and reading plans showing a photo as their cover. */
export interface PhotoUsage {
  playlists: (string | null)[];
  readingPlans: (string | null)[];
}

export function findPhotoUsage(state: CoverState, url: string): PhotoUsage {
  return {
    playlists: state.playlists.userPlaylists.value
      .filter((playlist) => playlist.heroImageUrl === url)
      .map((playlist) => playlist.title),
    readingPlans: state.readingPlans.userReadingPlans.value
      .filter((plan) => plan.heroImageUrl === url)
      .map((plan) => plan.title),
  };
}

/** The titles of the covers using a photo, with stand-ins for untitled ones. */
export function useCoverTitles(state: CoverState, url: string): string[] {
  const { t } = useI18n();
  const usage = findPhotoUsage(state, url);
  return [
    ...usage.playlists.map(
      (title) =>
        title ?? t("untitled-playlist", { defaultValue: "Untitled playlist" })
    ),
    ...usage.readingPlans.map(
      (title) =>
        title ?? t("untitled-reading-plan", { defaultValue: "Untitled plan" })
    ),
  ];
}

/**
 * Deletes a gallery photo everywhere it appears. The covers go first, so
 * nothing is left pointing at a file that is about to disappear; a cover that
 * cannot be cleared stops the delete, and the photo stays in the gallery.
 */
export async function deleteGalleryPhotoEverywhere(
  state: DeleteState,
  photo: GalleryPhoto
): Promise<void> {
  // A cover made from a private photo is a file of its own, so it stays.
  if (photo.visibility !== "private") {
    await Promise.all([
      state.playlists.clearHeroImage(photo.url),
      state.readingPlans.clearHeroImage(photo.url),
    ]);
  }
  await state.gallery.deletePhoto(photo);
}

function ConfirmDeleteImageModalContent(props: {
  state: DeleteState;
  photo: GalleryPhoto;
  toast: (message: string) => void;
  onClose: () => void;
}) {
  const { state, photo, toast, onClose } = props;
  const { t } = useI18n();
  const isDeleting = useSignal(false);
  useOnAccountChange(state.gallery.userId, onClose);
  const usedBy = useCoverTitles(state, photo.url);

  const confirm = async () => {
    isDeleting.value = true;
    try {
      await deleteGalleryPhotoEverywhere(state, photo);
      onClose();
    } catch (error) {
      console.error("Failed to delete image:", error);
      isDeleting.value = false;
      toast(
        t("delete-image-failed", { defaultValue: "Couldn't delete the image." })
      );
    }
  };

  return (
    <div className="sb-confirm-delete">
      <UserPhoto
        className="sb-delete-photo-thumb"
        photo={photo}
        readPhoto={state.gallery.readPhoto}
      />
      <p className="sb-confirm-delete-message">
        {t("delete-image-confirm-message", {
          defaultValue: "Delete this image? This can't be undone.",
        })}
      </p>
      <p className="sb-confirm-delete-message">
        {photo.visibility === "private"
          ? t("delete-private-image-covers", {
              defaultValue:
                "Covers you made from it are separate copies, so they'll stay.",
            })
          : t("delete-image-usage-warning", {
              defaultValue:
                "If you've used it as the cover of a playlist or reading plan, it will be removed from there too.",
            })}
      </p>
      {usedBy.length > 0 ? (
        <>
          <p className="sb-confirm-delete-message">
            {t("delete-image-used-by", {
              defaultValue: "It's currently the cover of:",
            })}
          </p>
          <ul className="sb-delete-photo-covers">
            {usedBy.map((title, index) => (
              <li key={index}>{title}</li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="sb-confirm-delete-actions">
        <Button
          className="sb-session-settings-cancel"
          onClick={onClose}
          disabled={isDeleting.value}
        >
          {t("cancel", { defaultValue: "Cancel" })}
        </Button>
        <Button
          variant="primary"
          tone="danger"
          icon="delete"
          className="sb-session-settings-end sb-delete-button"
          onClick={() => void confirm()}
          loading={isDeleting.value}
        >
          {t("delete", { defaultValue: "Delete" })}
        </Button>
      </div>
    </div>
  );
}

/** Opens the delete-image confirmation, with the warning about covers. */
export function openDeleteImageConfirm(
  modals: ModalManager,
  state: DeleteState,
  photo: GalleryPhoto,
  toast: (message: string) => void
): string {
  const modalId = `delete-image-confirm-${photo.id}`;
  modals.openModal({
    id: modalId,
    title: {
      key: "delete-image-confirm-title",
      defaultValue: "Delete image?",
    },
    mobileSheet: true,
    content: () => (
      <ConfirmDeleteImageModalContent
        state={state}
        photo={photo}
        toast={toast}
        onClose={() => modals.closeModal(modalId)}
      />
    ),
  });
  return modalId;
}

/**
 * What a photo picker's delete button does, or undefined where the managers it
 * needs aren't at hand, and the picker then has no such button.
 */
export function photoDeleter(context: {
  gallery?: PhotoLibrary;
  playlists?: DeleteState["playlists"];
  readingPlans?: DeleteState["readingPlans"];
  modals?: ModalManager;
  toast?: (message: string) => void;
}): ((photo: GalleryPhoto) => void) | undefined {
  const { gallery, playlists, readingPlans, modals, toast } = context;
  const { deletePhoto, readPhoto, userId } = gallery ?? {};
  if (!deletePhoto || !readPhoto || !userId) return undefined;
  if (!playlists || !readingPlans || !modals) return undefined;
  const state = {
    gallery: { deletePhoto, readPhoto, userId },
    playlists,
    readingPlans,
  };
  return (photo) => {
    openDeleteImageConfirm(modals, state, photo, (message) => toast?.(message));
  };
}

/**
 * The bin in the top corner of a photo's tile. The tile has to be positioned,
 * and this goes beside the tile's own button, not in it.
 */
export function DeletePhotoButton(props: {
  photo: GalleryPhoto;
  onDelete: (photo: GalleryPhoto) => void;
}) {
  const { photo, onDelete } = props;
  const { t, language } = useI18n();
  return (
    <IconButton
      icon="delete"
      size="sm"
      className="sb-delete-photo-button"
      label={t("delete-image-from-date", {
        defaultValue: "Delete image from {{date}}",
        date: new Date(photo.createdAtMs).toLocaleString(language, {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      })}
      onClick={() => onDelete(photo)}
    />
  );
}
