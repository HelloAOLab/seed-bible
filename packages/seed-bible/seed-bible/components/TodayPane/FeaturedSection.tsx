import { useEffect } from "preact/hooks";
import type {
  TodayFeaturedEntry,
  TodayFeaturedManager,
} from "../../managers/TodayFeaturedManager";
import { useI18n } from "../../i18n";
import { ContentEntryBody, type ChurchSectionMode } from "./ChurchSections";
import { TitledSection } from "./TitledSection";

/**
 * The playlists and reading plans the Seed Bible team features, from the Admin
 * page. Draws nothing until they've loaded, or when nothing is featured, except
 * a note in the Today editor, so the section can be seen and hidden there.
 */
export function FeaturedSection(props: {
  featured: Pick<TodayFeaturedManager, "entries" | "load">;
  onOpen: (entry: TodayFeaturedEntry) => void;
  mode: ChurchSectionMode;
}) {
  const { featured, onOpen, mode } = props;
  const { t } = useI18n();

  useEffect(() => {
    void featured.load();
  }, [featured]);

  const entries = featured.entries.value;
  if (!entries?.length) {
    return mode === "edit" ? (
      <p className="sb-today-church-editor-note">
        {t("today-editor-seed-bible-featured-placeholder", {
          defaultValue:
            "Playlists and reading plans featured by Seed Bible show here, when there are any.",
        })}
      </p>
    ) : null;
  }
  return (
    <TitledSection
      title={t("today-section-seed-bible-featured", {
        defaultValue: "Featured by Seed Bible",
      })}
    >
      <ul className="sb-today-recent-content-list">
        {entries.map((entry) => {
          const isPlan = entry.kind === "readingPlan";
          return (
            <li key={entry.locator}>
              <button
                type="button"
                className="sb-today-recent-content-item sb-today-clickable"
                onClick={() => onOpen(entry)}
              >
                <ContentEntryBody
                  image={entry.image}
                  icon={isPlan ? "event_note" : "playlist_play"}
                  title={
                    entry.title ??
                    (isPlan
                      ? t("untitled-reading-plan", {
                          defaultValue: "Untitled plan",
                        })
                      : t("untitled-playlist", {
                          defaultValue: "Untitled playlist",
                        }))
                  }
                  meta={
                    isPlan
                      ? t("today-featured-reading-plan", {
                          defaultValue: "Reading plan",
                        })
                      : t("today-featured-playlist", {
                          defaultValue: "Playlist",
                        })
                  }
                  description={entry.description}
                />
              </button>
            </li>
          );
        })}
      </ul>
    </TitledSection>
  );
}
