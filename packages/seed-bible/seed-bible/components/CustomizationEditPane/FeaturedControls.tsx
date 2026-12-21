import { useI18n } from "../../i18n/I18nManager";
import type { FeaturedPlace } from "../../managers/customContent/schema";
import { ContextMenuItem } from "../ContextMenu/ContextMenu";

/** Where a library item, playlist or reading plan is featured, as a badge for each. */
export function FeaturedBadges(props: {
  featured?: boolean;
  featuredOnToday?: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      {props.featured && (
        <span className="sb-ccl-status sb-ccl-featured">
          {t("custom-content-featured", { defaultValue: "Featured" })}
        </span>
      )}
      {props.featuredOnToday && (
        <span className="sb-ccl-status sb-ccl-featured">
          {t("custom-content-featured-today", { defaultValue: "On Today" })}
        </span>
      )}
    </>
  );
}

/** A row menu's two feature switches: the top of the reader, and Today. */
export function FeatureMenuItems(props: {
  featured?: boolean;
  featuredOnToday?: boolean;
  disabled?: boolean;
  onToggle: (place: FeaturedPlace) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <ContextMenuItem
        disabled={props.disabled}
        onClick={() => props.onToggle("reader")}
      >
        {props.featured
          ? t("custom-content-unfeature", {
              defaultValue: "Stop featuring at the top of the reader",
            })
          : t("custom-content-feature", {
              defaultValue: "Feature at the top of the reader",
            })}
      </ContextMenuItem>
      <ContextMenuItem
        disabled={props.disabled}
        onClick={() => props.onToggle("today")}
      >
        {props.featuredOnToday
          ? t("custom-content-unfeature-today", {
              defaultValue: "Stop featuring on the Today screen",
            })
          : t("custom-content-feature-today", {
              defaultValue: "Feature on the Today screen",
            })}
      </ContextMenuItem>
    </>
  );
}
