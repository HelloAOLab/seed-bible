import "./FeaturedContent.css";
import { useI18n } from "../../i18n/I18nManager";
import {
  playsInline,
  type DiscoverContentResult,
} from "../../managers/DiscoverManager";
import { MaterialIcon } from "../icons";

/** What a featured item opens: a video plays beside the text, a link opens in a pop-up, anything else in Seed Bible. */
function itemIcon(result: DiscoverContentResult): string {
  if (!result.media) {
    return "collections_bookmark";
  }
  return playsInline(result.media) ? "play_circle" : "open_in_new";
}

/**
 * The active Custom Branding's featured content for the chapter on screen,
 * shown at the top of the reader above the chapter heading. Clicking an item
 * does what clicking it in Discover does: a video plays in the reader's
 * inline player, a playlist or reading plan opens its page, and a link opens
 * in a pop-up.
 */
export function FeaturedContent(props: {
  results: readonly DiscoverContentResult[];
  /** The branding's name, for the "From …" heading. */
  from: string | null | undefined;
  className?: string;
}) {
  const { results, from, className } = props;
  const { t } = useI18n();
  if (results.length === 0) {
    return null;
  }
  const name = from?.trim();
  const heading = name
    ? t("featured-content-from", { name, defaultValue: "From {{name}}" })
    : t("featured-content", { defaultValue: "Featured" });

  return (
    <section
      className={`sb-featured-content${className ? ` ${className}` : ""}`}
      aria-label={heading}
    >
      <p className="sb-featured-content-heading" dir="auto" aria-hidden="true">
        {heading}
      </p>
      <ul className="sb-featured-content-list">
        {results.map((result, index) => {
          const icon = itemIcon(result);
          const author = result.author?.trim();
          return (
            <li key={`${result.title}:${index}`}>
              <button
                type="button"
                className="sb-featured-content-item"
                onClick={result.onClick}
                disabled={!result.onClick}
              >
                <span className="sb-featured-content-media" aria-hidden="true">
                  {result.image ? (
                    <img
                      className="sb-featured-content-image"
                      src={result.image}
                      alt=""
                      loading="lazy"
                    />
                  ) : null}
                  {/* Over a picture, only a video's play button is drawn. */}
                  {!result.image || icon === "play_circle" ? (
                    <MaterialIcon
                      className={`sb-featured-content-icon${
                        result.image ? " sb-featured-content-icon--over" : ""
                      }`}
                    >
                      {icon}
                    </MaterialIcon>
                  ) : null}
                </span>
                <span className="sb-featured-content-text">
                  <span className="sb-featured-content-title" dir="auto">
                    {result.title}
                  </span>
                  {author ? (
                    <span className="sb-featured-content-author" dir="auto">
                      {author}
                    </span>
                  ) : null}
                  {result.description ? (
                    <span
                      className="sb-featured-content-description"
                      dir="auto"
                    >
                      {result.description}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
