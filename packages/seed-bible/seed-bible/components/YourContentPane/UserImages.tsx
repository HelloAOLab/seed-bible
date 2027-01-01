import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ModalManager } from "../../managers/ModalManager";
import type {
  GalleryPhoto,
  UserGalleryManager,
} from "../../managers/UserGalleryManager";
import { useI18n } from "../../i18n";
import { download } from "../../app/utils";
import "./YourContentPane.css";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import { UserPhoto } from "../UserPhoto/UserPhoto";
import { useOnAccountChange } from "../UserPhoto/useOnAccountChange";
import {
  DeletePhotoButton,
  openDeleteImageConfirm,
  useCoverTitles,
} from "../DeletePhotoModal/DeletePhotoModal";

/** The last part of a URL's path ("a photo.jpg"), decoded, if it has one. */
function urlFileName(url: string): string | null {
  try {
    const last = new URL(url, window.location.href).pathname.split("/").pop();
    return last ? decodeURIComponent(last) : null;
  } catch {
    // Not a parseable URL, or a malformed escape.
    return null;
  }
}

/**
 * A name for the saved file: the URL's own file name when it has one,
 * otherwise a generic one with an extension for the image's type (`gif`,
 * `webp`, `svg`…), or none for a type that isn't an image.
 */
function photoFileName(url: string, type: string): string {
  const name = urlFileName(url);
  if (name && /\.\w+$/.test(name)) {
    return name;
  }
  // "image/svg+xml" → "svg"; "image/jpeg" → the more familiar "jpg".
  const subtype = type.startsWith("image/")
    ? type.slice("image/".length).split("+")[0]
    : "";
  const extension = subtype === "jpeg" ? "jpg" : subtype;
  return extension ? `seed-bible-image.${extension}` : "seed-bible-image";
}

/**
 * Saves the full-size image to disk. It's read rather than linked because a
 * link's `download` attribute is ignored for another origin's file. If it
 * can't be read, the image opens in a new tab instead, where it can still be
 * saved by hand. That tab opens after the read, so a popup blocker may stop
 * it; `onFailed` then lets the user know nothing happened.
 */
async function downloadPhoto(
  readPhoto: UserGalleryManager["readPhoto"],
  photo: GalleryPhoto,
  onFailed: () => void
): Promise<void> {
  try {
    const blob = await readPhoto(photo);
    download(blob, photoFileName(photo.url, blob.type));
  } catch (error) {
    if (photo.visibility === "private") {
      console.error("Couldn't download a private image.", error);
      onFailed();
      return;
    }
    console.warn("Couldn't download the image; opening it instead.", error);
    // Not "noopener": with it, `window.open` returns null even when the tab
    // opens, so a blocked tab couldn't be told apart.
    const tab = window.open(photo.url, "_blank");
    if (tab) {
      tab.opener = null;
    } else {
      onFailed();
    }
  }
}

/** The image format named by a URL's file extension ("JPEG"), if it has one. */
function photoFormat(url: string): string | null {
  const extension = /\.(\w+)$/.exec(urlFileName(url) ?? "")?.[1]?.toUpperCase();
  if (!extension) {
    return null;
  }
  return extension === "JPG" ? "JPEG" : extension;
}

/** The image's details, under it in the preview. */
function ImagePreviewDetails(props: {
  state: Pick<SeedBibleState, "playlists" | "readingPlans">;
  photo: GalleryPhoto;
  size: { width: number; height: number } | null;
}) {
  const { state, photo, size } = props;
  const { t, language } = useI18n();
  const uploaded = formatUploadDateTime(photo.createdAtMs, language);
  const format = photoFormat(photo.url);
  const coverOf = useCoverTitles(state, photo.url);

  return (
    <dl className="sb-images-preview-details">
      {uploaded ? (
        <div>
          <dt>{t("image-details-uploaded", { defaultValue: "Uploaded" })}</dt>
          <dd>{uploaded}</dd>
        </div>
      ) : null}
      {size ? (
        <div>
          <dt>
            {t("image-details-dimensions", { defaultValue: "Dimensions" })}
          </dt>
          <dd>
            {t("image-details-dimensions-value", {
              width: size.width,
              height: size.height,
              defaultValue: "{{width}} × {{height}} px",
            })}
          </dd>
        </div>
      ) : null}
      {format ? (
        <div>
          <dt>{t("image-details-type", { defaultValue: "Type" })}</dt>
          <dd>{format}</dd>
        </div>
      ) : null}
      <div>
        <dt>
          {t("image-details-visibility", { defaultValue: "Who can see it" })}
        </dt>
        <dd>
          {photo.visibility === "private"
            ? t("image-details-only-you", { defaultValue: "Only you" })
            : t("image-details-anyone", {
                defaultValue: "Anyone with the link",
              })}
        </dd>
      </div>
      {photo.visibility !== "private" ? (
        <div>
          <dt>{t("image-details-cover-of", { defaultValue: "Cover of" })}</dt>
          <dd>
            {coverOf.length > 0
              ? coverOf.join(", ")
              : t("image-details-not-a-cover", {
                  defaultValue: "Not used as a cover",
                })}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function ImagePreviewModalContent(props: {
  state: Pick<SeedBibleState, "gallery" | "playlists" | "readingPlans">;
  photo: GalleryPhoto;
  onClose: () => void;
}) {
  const { t } = useI18n();
  useOnAccountChange(props.state.gallery.userId, props.onClose);
  // Read off the image once it has loaded, so it costs no extra request.
  const size = useSignal<{ width: number; height: number } | null>(null);
  return (
    <div className="sb-images-preview">
      <UserPhoto
        className="sb-images-preview-img"
        photo={props.photo}
        readPhoto={props.state.gallery.readPhoto}
        fullSize
        alt={t("uploaded-image", { defaultValue: "Uploaded image" })}
        onLoad={(event) => {
          const img = event.currentTarget as HTMLImageElement;
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            size.value = { width: img.naturalWidth, height: img.naturalHeight };
          }
        }}
      />
      <ImagePreviewDetails
        state={props.state}
        photo={props.photo}
        size={size.value}
      />
    </div>
  );
}

/**
 * The preview's buttons. They're the modal's footer, outside its scrolling
 * area, so a tall image and its details can't push them out of view.
 */
function ImagePreviewActions(props: {
  readPhoto: UserGalleryManager["readPhoto"];
  toast: (message: string) => void;
  photo: GalleryPhoto;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const isDownloading = useSignal(false);
  return (
    <div className="sb-confirm-delete-actions">
      <Button
        icon="download"
        className="sb-images-preview-download"
        loading={isDownloading.value}
        onClick={async () => {
          isDownloading.value = true;
          try {
            await downloadPhoto(props.readPhoto, props.photo, () =>
              props.toast(
                t("download-image-failed", {
                  defaultValue: "Couldn't download the image.",
                })
              )
            );
          } finally {
            isDownloading.value = false;
          }
        }}
      >
        {t("download", { defaultValue: "Download" })}
      </Button>
      <Button className="sb-session-settings-cancel" onClick={props.onClose}>
        {t("close", { defaultValue: "Close" })}
      </Button>
      <Button
        variant="primary"
        tone="danger"
        icon="delete"
        className="sb-session-settings-end sb-delete-button"
        onClick={props.onDelete}
      >
        {t("delete", { defaultValue: "Delete" })}
      </Button>
    </div>
  );
}

/**
 * Shows one image at full size with its details, and ways to download it and
 * to delete it from there.
 */
export function openImagePreview(
  modals: ModalManager,
  state: Pick<SeedBibleState, "app" | "gallery" | "playlists" | "readingPlans">,
  photo: GalleryPhoto,
  onDelete: () => void
): string {
  const modalId = `image-preview-${photo.id}`;
  const close = () => modals.closeModal(modalId);
  modals.openModal({
    id: modalId,
    title: { key: "uploaded-image", defaultValue: "Uploaded image" },
    mobileSheet: true,
    content: () => (
      <ImagePreviewModalContent state={state} photo={photo} onClose={close} />
    ),
    footer: () => (
      <ImagePreviewActions
        readPhoto={state.gallery.readPhoto}
        toast={state.app.toast}
        photo={photo}
        onClose={close}
        onDelete={() => {
          close();
          onDelete();
        }}
      />
    ),
  });
  return modalId;
}

/** "Nov 02, 2025"; an empty string for a photo with no usable timestamp. */
function formatUploadDate(ms: number, language: string): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return "";
  }
  return new Date(ms).toLocaleDateString(language, {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

/** "Sunday, November 2, 2025 at 3:14 PM"; empty for no usable timestamp. */
function formatUploadDateTime(ms: number, language: string): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return "";
  }
  return new Date(ms).toLocaleString(language, {
    dateStyle: "full",
    timeStyle: "short",
  });
}

/**
 * Tiles for the images the user has uploaded (issue #1748), each of which can
 * be viewed at full size or deleted. "Your content" decides which photos to
 * pass: its first few, or all of them under the Images filter.
 */
export function UserImagesGrid(props: {
  state: SeedBibleState;
  photos: GalleryPhoto[];
}) {
  const { state, photos } = props;
  const { modals } = state;
  const { t, language } = useI18n();

  const requestDelete = (photo: GalleryPhoto) =>
    openDeleteImageConfirm(modals, state, photo, state.app.toast);

  return (
    <ul className="sb-images-grid">
      {photos.map((photo) => (
        <li key={photo.id} className="sb-images-item">
          <button
            type="button"
            className="sb-images-tile"
            onClick={() =>
              openImagePreview(modals, state, photo, () => requestDelete(photo))
            }
            aria-label={t("view-image", { defaultValue: "View image" })}
          >
            <UserPhoto photo={photo} readPhoto={state.gallery.readPhoto} />
          </button>
          <DeletePhotoButton photo={photo} onDelete={requestDelete} />
          <span className="sb-images-date">
            {formatUploadDate(photo.createdAtMs, language)}
          </span>
          <span className="sb-images-visibility">
            <MaterialIcon aria-hidden="true">
              {photo.visibility === "private" ? "lock" : "public"}
            </MaterialIcon>
            {photo.visibility === "private"
              ? t("image-private", { defaultValue: "Private" })
              : t("image-public", { defaultValue: "Public" })}
          </span>
        </li>
      ))}
    </ul>
  );
}
