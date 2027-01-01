import { EmptyState } from "../EmptyState/EmptyState";
import "./PhotoChooser.css";
import "../ProfilePictureModal/ProfilePictureModal.css";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import type { ModalManager } from "../../managers/ModalManager";
import {
  MAX_RECENT_GALLERY_PHOTOS,
  mergeGalleryPhotos,
  type GalleryPhoto,
  type PhotoLibrary,
} from "../../managers/UserGalleryManager";
import { MaterialIcon } from "../icons";
import { Button } from "../Button/Button";
import { PrivatePhotosFailed } from "../UserPhoto/PrivatePhotosFailed";
import { DeletePhotoButton } from "../DeletePhotoModal/DeletePhotoModal";
import { Spinner } from "../Spinner/Spinner";
import { UserPhoto } from "../UserPhoto/UserPhoto";
import { useOnAccountChange } from "../UserPhoto/useOnAccountChange";

/** The parts of the gallery the picker uses; private photos are optional. */
type ChooserGallery = Omit<
  PhotoLibrary,
  "savePhoto" | "rememberPhoto" | "savePrivatePhoto"
>;

export type PhotoChooserPhoto = { id: string; url: string };

/** A snapshot list, or a signal so Recent uploads stays current after a save. */
export type PhotoChooserPhotos =
  | readonly PhotoChooserPhoto[]
  | { readonly value: readonly PhotoChooserPhoto[] };

export function readPhotoChooserPhotos(
  photos?: PhotoChooserPhotos | null
): readonly PhotoChooserPhoto[] {
  if (!photos) {
    return [];
  }
  // `Array.isArray` does not narrow `readonly T[]` (TS sees it as `any[]`),
  // so discriminate on the signal's `.value` instead.
  return "value" in photos ? photos.value : photos;
}

function isPrivatePhoto(
  photo: PhotoChooserPhoto & Partial<GalleryPhoto>
): photo is GalleryPhoto {
  return photo.visibility === "private";
}

/** Whether it came from the gallery, not a bare list of links. */
function isDeletable(
  photo: PhotoChooserPhoto & Partial<GalleryPhoto>
): photo is GalleryPhoto {
  return photo.createdAtMs !== undefined;
}

/**
 * Two-option image picker used by features that need a photo: reuse one from
 * Recent uploads, or upload a new file. Call {@link openPhotoChooser} to show
 * it in a modal. Any feature can use this; the gallery is not cover-specific.
 *
 * A private photo is handed to `onFileChosen`, as if it had been picked from
 * the device: what's made from it is a new, public file, and the private one
 * is left alone.
 */
export function PhotoChooserContent(props: {
  photos?: PhotoChooserPhotos;
  gallery?: ChooserGallery;
  currentUrl?: string | null;
  onSelectPhoto?: (url: string) => void;
  onFileChosen: (file: File) => void;
  /** Asks to delete a photo. Without it there's no delete button. */
  onDeletePhoto?: (photo: GalleryPhoto) => void;
}) {
  const { currentUrl, onSelectPhoto, onFileChosen, gallery, onDeletePhoto } =
    props;
  const { t } = useI18n();
  const step = useSignal<"source" | "gallery">("source");
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** The private photo being read, which takes a moment. */
  const opening = useSignal<string | null>(null);
  const openFailed = useSignal(false);
  const latestOpen = useRef(0);
  // Read `.value` here (not in the parent) so Recent uploads re-renders when
  // a common upload path prepends a photo while this dialog is open.
  const privatePhotos = gallery?.readPhoto
    ? (gallery.privatePhotos?.value ?? [])
    : [];
  const photos: readonly (PhotoChooserPhoto & Partial<GalleryPhoto>)[] = gallery
    ? mergeGalleryPhotos(gallery.photos.value, privatePhotos)
    : readPhotoChooserPhotos(props.photos);

  const privateStatus = gallery?.privatePhotosStatus?.value;

  /** Drops a photo still being read: the person has moved on. */
  const stopOpening = () => {
    latestOpen.current++;
    opening.value = null;
    openFailed.value = false;
  };

  useEffect(() => {
    void gallery?.syncPrivatePhotos?.();
    return stopOpening;
  }, []);
  useOnAccountChange(gallery?.userId, stopOpening);

  const choosePrivatePhoto = async (photo: GalleryPhoto) => {
    if (!gallery?.readPhoto || opening.peek() === photo.id) return;
    stopOpening();
    const thisOpen = latestOpen.current;
    opening.value = photo.id;
    try {
      const file = await gallery.readPhoto(photo);
      if (thisOpen !== latestOpen.current) return;
      void gallery.markPhotoUsed?.(photo);
      onFileChosen(new File([file], "photo", { type: file.type }));
    } catch (error) {
      if (thisOpen !== latestOpen.current) return;
      console.error("Failed to open a private photo.", error);
      openFailed.value = true;
    }
    opening.value = null;
  };

  const handleFileSelected = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = "";
    if (!file) {
      return;
    }
    stopOpening();
    onFileChosen(file);
  };

  const recent = photos.slice(0, MAX_RECENT_GALLERY_PHOTOS);

  return (
    <div className="sb-photo-chooser">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={handleFileSelected}
      />
      {step.value === "gallery" ? (
        <>
          <h3 className="sb-photo-chooser-heading">
            {t("recent-uploads", { defaultValue: "Recent uploads" })}
          </h3>
          {recent.length === 0 ? (
            privateStatus === "loading" ? (
              <Spinner
                size="1.5rem"
                className="sb-photo-chooser-loading"
                label={t("loading", { defaultValue: "Loading…" })}
              />
            ) : privateStatus === "failed" ? null : (
              <EmptyState>
                {t("no-photos-yet", {
                  defaultValue:
                    "No photos yet. Upload a picture to get started.",
                })}
              </EmptyState>
            )
          ) : (
            <div className="sb-photo-gallery-grid">
              {recent.map((photo) => (
                <div key={photo.id} className="sb-photo-gallery-cell">
                  {isPrivatePhoto(photo) ? (
                    <button
                      type="button"
                      className="sb-photo-gallery-item"
                      onClick={() => void choosePrivatePhoto(photo)}
                      aria-busy={opening.value === photo.id}
                      aria-label={t("choose-private-photo", {
                        defaultValue: "Choose a private image",
                      })}
                    >
                      <UserPhoto photo={photo} readPhoto={gallery?.readPhoto} />
                      {opening.value === photo.id && (
                        <Spinner
                          size="1.5rem"
                          className="sb-photo-gallery-opening"
                        />
                      )}
                      <MaterialIcon
                        className="sb-photo-gallery-lock"
                        aria-hidden="true"
                      >
                        lock
                      </MaterialIcon>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={
                        "sb-photo-gallery-item" +
                        (photo.url === currentUrl
                          ? " sb-photo-gallery-item--current"
                          : "")
                      }
                      onClick={() => onSelectPhoto?.(photo.url)}
                      disabled={!onSelectPhoto}
                      aria-label={t("choose-from-gallery", {
                        defaultValue: "Choose from gallery",
                      })}
                      aria-pressed={photo.url === currentUrl}
                    >
                      <img src={photo.url} alt="" loading="lazy" />
                    </button>
                  )}
                  {onDeletePhoto && isDeletable(photo) && (
                    <DeletePhotoButton photo={photo} onDelete={onDeletePhoto} />
                  )}
                </div>
              ))}
            </div>
          )}
          {privateStatus === "failed" && privatePhotos.length === 0 && (
            <PrivatePhotosFailed
              onRetry={() => void gallery?.syncPrivatePhotos?.()}
            />
          )}
          {recent.some(isPrivatePhoto) && (
            <p className="sb-photo-chooser-note">
              {t("choose-private-photo-note", {
                defaultValue:
                  "Images with a lock are private. Choosing one makes a copy that other people can see.",
              })}
            </p>
          )}
          {openFailed.value && (
            <p className="sb-photo-chooser-note" role="alert">
              {t("private-photo-failed", {
                defaultValue: "Couldn't load this image.",
              })}
            </p>
          )}
          <div className="sb-photo-modal-actions">
            <Button
              variant="secondary"
              onClick={() => {
                stopOpening();
                step.value = "source";
              }}
            >
              {t("back", { defaultValue: "Back" })}
            </Button>
          </div>
        </>
      ) : (
        <div className="sb-photo-choice-list">
          <button
            type="button"
            className="sb-photo-choice-button"
            onClick={() => {
              step.value = "gallery";
            }}
          >
            <MaterialIcon>photo_library</MaterialIcon>
            <span>
              {t("choose-from-gallery", {
                defaultValue: "Choose from gallery",
              })}
            </span>
          </button>
          <button
            type="button"
            className="sb-photo-choice-button"
            onClick={() => fileInputRef.current?.click()}
          >
            <MaterialIcon>upload_file</MaterialIcon>
            <span>
              {t("upload-a-picture", { defaultValue: "Upload a picture" })}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Opens the shared gallery-or-upload picker in a modal. */
export function openPhotoChooser(
  modals: ModalManager,
  options: {
    photos?: PhotoChooserPhotos;
    gallery?: ChooserGallery;
    currentUrl?: string | null;
    onSelectPhoto?: (url: string) => void;
    onFileChosen: (file: File) => void;
    onDeletePhoto?: (photo: GalleryPhoto) => void;
    title?: { key: string; defaultValue: string };
  }
): string {
  const modalId = modals.openModal({
    title: options.title ?? {
      key: "recent-uploads",
      defaultValue: "Recent uploads",
    },
    mobileSheet: true,
    content: () => (
      <PhotoChooserContent
        photos={options.photos}
        gallery={options.gallery}
        currentUrl={options.currentUrl}
        onDeletePhoto={options.onDeletePhoto}
        onSelectPhoto={
          options.onSelectPhoto
            ? (url) => {
                options.onSelectPhoto?.(url);
                modals.closeModal(modalId);
              }
            : undefined
        }
        onFileChosen={(file) => {
          modals.closeModal(modalId);
          options.onFileChosen(file);
        }}
      />
    ),
  });
  return modalId;
}
