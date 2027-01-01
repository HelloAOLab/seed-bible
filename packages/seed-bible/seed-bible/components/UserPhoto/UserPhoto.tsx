import "./UserPhoto.css";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type {
  GalleryPhoto,
  UserGalleryManager,
} from "../../managers/UserGalleryManager";
import { MaterialIcon } from "../icons";

/** Keeps PostHog's session recordings from including private photos. */
export const NOT_RECORDED_CLASS = "ph-no-capture";

const MAX_READS_AT_ONCE = 3;
let reading = 0;
const waiting: (() => void)[] = [];

/** Runs `read` once fewer than `MAX_READS_AT_ONCE` others are running. */
async function inTurn<T>(read: () => Promise<T>): Promise<T> {
  if (reading < MAX_READS_AT_ONCE) reading++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await read();
  } finally {
    // The next one takes over this one's place, or gives it up.
    const next = waiting.shift();
    if (next) next();
    else reading--;
  }
}

/** Calls `onNear` once `element` is on screen or about to be. */
function whenNearScreen(element: Element, onNear: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    onNear();
    return () => {};
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      onNear();
    },
    { rootMargin: "200px" }
  );
  observer.observe(element);
  return () => observer.disconnect();
}

/**
 * One of the user's photos. A private one can't be loaded by an `<img>`, so
 * its small copy is shown, or its file is read as the signed-in user.
 */
export function UserPhoto(props: {
  photo: GalleryPhoto;
  readPhoto?: UserGalleryManager["readPhoto"];
  /** Show the photo itself, not the small copy. */
  fullSize?: boolean;
  alt?: string;
  className?: string;
  onLoad?: (event: Event) => void;
}) {
  const { photo, readPhoto, fullSize, alt = "", className, onLoad } = props;
  const { t } = useI18n();
  const isPrivate = photo.visibility === "private";
  const readyUrl = isPrivate
    ? fullSize
      ? undefined
      : photo.thumbnail
    : photo.url;
  const readUrl = useSignal<string | null>(null);
  const failed = useSignal(false);
  const placeholderRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const placeholder = placeholderRef.current;
    if (readyUrl || !readPhoto || !placeholder) return;
    let current = true;
    let url: string | null = null;
    failed.value = false;
    const load = async () => {
      try {
        const file = fullSize
          ? await readPhoto(photo)
          : await inTurn(async () => (current ? readPhoto(photo) : null));
        if (!current || !file) return;
        url = URL.createObjectURL(file);
        readUrl.value = url;
      } catch (error) {
        console.error("Failed to load a private photo.", error);
        if (current) failed.value = true;
      }
    };
    const stopWaiting = fullSize
      ? void load()
      : whenNearScreen(placeholder, () => void load());
    return () => {
      current = false;
      stopWaiting?.();
      readUrl.value = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo.id, readyUrl]);

  const src = readyUrl ?? readUrl.value;
  if (src) {
    return (
      <img
        className={[className, isPrivate && NOT_RECORDED_CLASS]
          .filter(Boolean)
          .join(" ")}
        src={src}
        alt={alt}
        loading={isPrivate ? undefined : "lazy"}
        onLoad={onLoad}
      />
    );
  }
  return (
    <span ref={placeholderRef} className="sb-user-photo-missing">
      {failed.value ? (
        <>
          <MaterialIcon aria-hidden="true">broken_image</MaterialIcon>
          {fullSize && (
            <span role="status">
              {t("private-photo-failed", {
                defaultValue: "Couldn't load this image.",
              })}
            </span>
          )}
        </>
      ) : null}
    </span>
  );
}
