import "./LibraryCollectionsSection.css";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { Playlist } from "../../managers/PlaylistManager";
import type { ReadingPlanMetadata } from "../../managers/ReadingPlansManager";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon } from "../icons";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { openPlaylistShareModal } from "../Discover/PlaylistRow";
import { openReadingPlanShareModal } from "../ReadingPlansPane/ReadingPlanOptionsMenu";
import { formatUpdated } from "./formatUpdated";

type Run = (action: () => Promise<unknown>) => Promise<boolean>;

/** One row: a playlist or a reading plan, with what it takes to show and act on it. */
type Entry =
  | { kind: "playlist"; playlist: Playlist }
  | { kind: "readingPlan"; plan: ReadingPlanMetadata };

function entryKey(entry: Entry): string {
  return entry.kind === "playlist"
    ? `playlist:${entry.playlist.id}`
    : `plan:${entry.plan.address}`;
}

function entryTitle(entry: Entry): string | null {
  return entry.kind === "playlist" ? entry.playlist.title : entry.plan.title;
}

function entryPublished(entry: Entry): boolean {
  return entry.kind === "playlist"
    ? !entry.playlist.draft
    : entry.plan.status === "complete";
}

function entryUpdatedAt(entry: Entry): number {
  return entry.kind === "playlist"
    ? entry.playlist.updatedAtMs
    : entry.plan.updatedAtMs;
}

/**
 * The content library's playlists and reading plans. They're made in the
 * same editors as a person's own, saved to the library as drafts only its
 * owner can open, then published, which gives each a page anyone with its
 * link can open.
 */
export function LibraryCollectionsSection(props: {
  state: SeedBibleState;
  run: Run;
}) {
  const { state, run } = props;
  const { customContent } = state;
  const { t, language } = useI18n();
  const status = customContent.collectionsStatus.value;
  const entries: Entry[] = [
    ...customContent.playlists.value.map(
      (playlist): Entry => ({ kind: "playlist", playlist })
    ),
    ...customContent.readingPlans.value.map(
      (plan): Entry => ({ kind: "readingPlan", plan })
    ),
  ].sort((a, b) => entryUpdatedAt(b) - entryUpdatedAt(a));
  const now = Date.now();

  return (
    <div className="sb-cz-group">
      <div className="sb-ccl-heading-row">
        <h3 className="sb-settings-subheading">
          {t("custom-content-collections", {
            defaultValue: "Playlists & reading plans",
          })}
        </h3>
        <div className="sb-ccl-collections-create">
          <Button icon="queue_music" onClick={state.createLibraryPlaylist}>
            {t("custom-content-new-playlist", {
              defaultValue: "New playlist",
            })}
          </Button>
          <Button icon="menu_book" onClick={state.createLibraryReadingPlan}>
            {t("custom-content-new-reading-plan", {
              defaultValue: "New reading plan",
            })}
          </Button>
        </div>
      </div>
      <p className="sb-cz-hint">
        {t("custom-content-collections-hint", {
          defaultValue:
            "Drafts are only visible to you. Publish one to get a link you can share.",
        })}
      </p>
      {status === "loading" ? (
        <p className="sb-cz-hint" role="status">
          {t("custom-content-collections-loading", {
            defaultValue: "Loading…",
          })}
        </p>
      ) : status === "error" ? (
        <div className="sb-ccl-collections-error" role="alert">
          <p className="sb-cz-hint">
            {t("custom-content-collections-load-failed", {
              defaultValue:
                "Your playlists and reading plans couldn't be loaded.",
            })}
          </p>
          <Button onClick={() => void customContent.reloadCollections()}>
            {t("custom-content-retry", { defaultValue: "Try again" })}
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <p className="sb-cz-hint">
          {t("custom-content-collections-empty", {
            defaultValue: "No playlists or reading plans yet.",
          })}
        </p>
      ) : (
        <ul className="sb-ccl-collections">
          {entries.map((entry) => (
            <CollectionRow
              key={entryKey(entry)}
              state={state}
              entry={entry}
              run={run}
              updated={formatUpdated(entryUpdatedAt(entry), language, now)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function CollectionRow(props: {
  state: SeedBibleState;
  entry: Entry;
  run: Run;
  updated: string;
}) {
  const { state, entry, run, updated } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const published = entryPublished(entry);
  const title =
    entryTitle(entry)?.trim() ||
    (entry.kind === "playlist"
      ? t("untitled-playlist", { defaultValue: "Untitled playlist" })
      : t("untitled-reading-plan", { defaultValue: "Untitled plan" }));

  const edit = () => {
    if (entry.kind === "playlist") {
      state.editLibraryPlaylist(entry.playlist);
    } else {
      state.editLibraryReadingPlan(entry.plan);
    }
  };

  const setPublished = (next: boolean) =>
    void run(async () => {
      if (entry.kind === "playlist") {
        await customContent.setPlaylistPublished(entry.playlist.id, next);
      } else {
        await customContent.setReadingPlanPublished(entry.plan.address, next);
      }
      state.app.toast(
        next
          ? t("custom-content-collection-published", {
              title,
              defaultValue: "Published “{{title}}”",
            })
          : t("custom-content-collection-unpublished", {
              title,
              defaultValue: "“{{title}}” is a draft again",
            })
      );
    });

  const share = () => {
    if (entry.kind === "playlist") {
      openPlaylistShareModal({
        playlist: entry.playlist,
        playlists: state.playlists,
        modals: state.modals,
        app: state.app,
      });
    } else {
      openReadingPlanShareModal(
        state.modals,
        state.app,
        entry.plan,
        state.readingPlans.getReadingPlanShareUrl(entry.plan)
      );
    }
  };

  const remove = () =>
    openConfirmDeleteModal(state.modals, {
      id: `delete-library-${entryKey(entry)}`,
      title:
        entry.kind === "playlist"
          ? {
              key: "custom-content-delete-playlist-title",
              defaultValue: "Delete playlist?",
            }
          : {
              key: "delete-reading-plan-confirm-title",
              defaultValue: "Delete reading plan?",
            },
      message: (translate) =>
        translate("custom-content-delete-collection-message", {
          title,
          defaultValue:
            "Delete “{{title}}”? Its link will stop working. This can't be undone.",
        }),
      onConfirm: () =>
        entry.kind === "playlist"
          ? customContent.deletePlaylist(entry.playlist.id)
          : customContent.deleteReadingPlan(entry.plan.address),
      failedMessage: (translate) =>
        translate("custom-content-delete-collection-failed", {
          defaultValue: "Couldn't delete it. Please try again.",
        }),
      toast: state.app.toast,
    });

  return (
    <li className="sb-ccl-collection">
      <MaterialIcon className="sb-ccl-collection-icon" aria-hidden="true">
        {entry.kind === "playlist" ? "queue_music" : "menu_book"}
      </MaterialIcon>
      <div className="sb-ccl-collection-text">
        <button
          type="button"
          className="sb-ccl-collection-title"
          dir="auto"
          onClick={edit}
        >
          {title}
        </button>
        <span className="sb-ccl-item-meta">
          <span
            className={`sb-ccl-status${published ? " sb-ccl-status-published" : ""}`}
          >
            {published
              ? t("custom-content-status-published", {
                  defaultValue: "Published",
                })
              : t("custom-content-status-draft", { defaultValue: "Draft" })}
          </span>{" "}
          {entry.kind === "playlist"
            ? t("custom-content-playlist-steps", {
                count: entry.playlist.items.length,
                defaultValue: "Playlist · {{count}} steps",
              })
            : t("custom-content-reading-plan-kind", {
                defaultValue: "Reading plan",
              })}
          {" · "}
          {updated}
        </span>
      </div>
      <div className="sb-ccl-collection-actions">
        {published ? (
          <Button icon="share" onClick={share}>
            {t("share", { defaultValue: "Share" })}
          </Button>
        ) : (
          <Button variant="primary" onClick={() => setPublished(true)}>
            {t("custom-content-publish", { defaultValue: "Publish" })}
          </Button>
        )}
        <ContextMenuWithButton
          label={t("custom-content-item-more", {
            title,
            defaultValue: "More for {{title}}",
          })}
          icon="more_horiz"
          size="md"
        >
          <ContextMenuItem onClick={edit}>
            {t("custom-content-edit-item", { defaultValue: "Edit" })}
          </ContextMenuItem>
          {published && (
            <ContextMenuItem onClick={() => setPublished(false)}>
              {t("custom-content-unpublish", { defaultValue: "Unpublish" })}
            </ContextMenuItem>
          )}
          <ContextMenuItem onClick={remove}>
            <span className="sb-ccl-menu-danger">
              {t("custom-content-delete-item", { defaultValue: "Delete" })}
            </span>
          </ContextMenuItem>
        </ContextMenuWithButton>
      </div>
    </li>
  );
}
