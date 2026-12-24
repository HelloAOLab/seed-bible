import "./LibraryCollectionsList.css";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { Playlist } from "../../managers/PlaylistManager";
import type { ReadingPlanMetadata } from "../../managers/ReadingPlansManager";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import {
  formatContentReference,
  parsePassages,
} from "../../managers/customContent/passages";
import {
  FEATURED_FIELDS,
  type ContentPassage,
  type FeaturedPlace,
} from "../../managers/customContent/schema";
import { FeatureMenuItems, FeaturedBadges } from "./FeaturedControls";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { TextField } from "../TextField/TextField";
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

function entryPassages(entry: Entry): readonly ContentPassage[] {
  return (
    (entry.kind === "playlist"
      ? entry.playlist.passages
      : entry.plan.passages) ?? []
  );
}

/** The passages a playlist goes through, as a starting point for its own. */
function playlistReadings(playlist: Playlist): ContentPassage[] {
  return playlist.items.flatMap((item) =>
    item.type === "bible-verse"
      ? [
          {
            book: item.ref.bookId,
            chapter: item.ref.chapter,
            ...(item.ref.endChapter !== undefined
              ? { endChapter: item.ref.endChapter }
              : {}),
            ...(item.ref.verse !== undefined ? { verse: item.ref.verse } : {}),
            ...(item.ref.endVerse !== undefined
              ? { endVerse: item.ref.endVerse }
              : {}),
          },
        ]
      : []
  );
}

function entryFeatured(entry: Entry): {
  featured?: boolean;
  featuredOnToday?: boolean;
} {
  return entry.kind === "playlist" ? entry.playlist : entry.plan;
}

function entryUpdatedAt(entry: Entry): number {
  return entry.kind === "playlist"
    ? entry.playlist.updatedAtMs
    : entry.plan.updatedAtMs;
}

/**
 * The content library's playlists and reading plans, listed with its links.
 * They're made in the same editors as a person's own (started from "Add
 * content"), saved to the library as drafts only its owner can open, then
 * published, which gives each a page anyone with its link can open, and
 * shows it in Discover beside the passages it's given. Lists nothing until
 * there's one.
 */
export function LibraryCollectionsList(props: {
  state: SeedBibleState;
  run: Run;
  /** The open translation's books, so passages can be typed and shown in it. */
  books: TranslationBook[] | undefined;
}) {
  const { state, run, books } = props;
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

  if (status === "error") {
    return (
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
    );
  }
  if (entries.length === 0) {
    return null;
  }

  return (
    <div className="sb-ccl-collections-group">
      <h4 className="sb-ccl-list-heading">
        {t("custom-content-collections", {
          defaultValue: "Playlists & reading plans",
        })}
      </h4>
      <ul className="sb-ccl-collections">
        {entries.map((entry) => (
          <CollectionRow
            key={entryKey(entry)}
            state={state}
            entry={entry}
            run={run}
            books={books}
            updated={formatUpdated(entryUpdatedAt(entry), language, now)}
          />
        ))}
      </ul>
    </div>
  );
}

function CollectionRow(props: {
  state: SeedBibleState;
  entry: Entry;
  run: Run;
  books: TranslationBook[] | undefined;
  updated: string;
}) {
  const { state, entry, run, books, updated } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const published = entryPublished(entry);
  const featured = entryFeatured(entry);
  const passages = entryPassages(entry);
  const editingPassages = useSignal(false);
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

  const toggleFeatured = (place: FeaturedPlace) =>
    void run(async () => {
      const next = !featured[FEATURED_FIELDS[place]];
      if (entry.kind === "playlist") {
        await customContent.setPlaylistFeatured(entry.playlist.id, place, next);
      } else {
        await customContent.setReadingPlanFeatured(
          entry.plan.address,
          place,
          next
        );
      }
      state.app.toast(
        place === "today"
          ? next
            ? published
              ? t("custom-content-collection-featured-today", {
                  title,
                  defaultValue: "“{{title}}” now shows on the Today screen",
                })
              : t("custom-content-collection-featured-today-draft", {
                  title,
                  defaultValue:
                    "“{{title}}” will show on the Today screen once it's published",
                })
            : t("custom-content-collection-unfeatured-today", {
                title,
                defaultValue: "“{{title}}” no longer shows on the Today screen",
              })
          : next
            ? passages.length > 0
              ? published
                ? t("custom-content-collection-featured", {
                    title,
                    defaultValue:
                      "“{{title}}” now shows at the top of the reader on its passages",
                  })
                : t("custom-content-collection-featured-draft", {
                    title,
                    defaultValue:
                      "“{{title}}” will show at the top of the reader on its passages once it's published",
                  })
              : t("custom-content-collection-featured-no-passages", {
                  title,
                  defaultValue:
                    "Featured “{{title}}”. Give it passages so readers see it at the top of the reader.",
                })
            : t("custom-content-collection-unfeatured", {
                title,
                defaultValue:
                  "“{{title}}” no longer shows at the top of the reader",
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
        embedThemes: state.theme.themes,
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
      <div className="sb-ccl-collection-row">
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
            {(featured.featured || featured.featuredOnToday) && (
              <>
                <FeaturedBadges {...featured} />{" "}
              </>
            )}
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
          <button
            type="button"
            className="sb-ccl-collection-passages"
            aria-expanded={editingPassages.value}
            onClick={() => {
              editingPassages.value = !editingPassages.value;
            }}
          >
            <MaterialIcon aria-hidden="true">menu_book</MaterialIcon>
            {passages.length > 0
              ? t("custom-content-collection-shown-beside", {
                  passages: passages
                    .map((passage) => formatContentReference(passage, books))
                    .join("; "),
                  defaultValue: "In Discover beside {{passages}}",
                })
              : t("custom-content-collection-add-passages", {
                  defaultValue: "Show it in Discover beside passages",
                })}
          </button>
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
            <ContextMenuItem
              onClick={() => {
                editingPassages.value = true;
              }}
            >
              {t("custom-content-collection-passages-menu", {
                defaultValue: "Passages for Discover",
              })}
            </ContextMenuItem>
            <FeatureMenuItems {...featured} onToggle={toggleFeatured} />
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
      </div>
      {editingPassages.value && (
        <PassagesForm
          id={entryKey(entry).replace(":", "-")}
          passages={passages}
          suggested={
            entry.kind === "playlist" ? playlistReadings(entry.playlist) : []
          }
          published={published}
          books={books}
          onCancel={() => {
            editingPassages.value = false;
          }}
          onSave={async (next) => {
            const saved = await run(() =>
              entry.kind === "playlist"
                ? customContent.setPlaylistPassages(entry.playlist.id, next)
                : customContent.setReadingPlanPassages(entry.plan.address, next)
            );
            if (saved) {
              editingPassages.value = false;
            }
          }}
        />
      )}
    </li>
  );
}

/**
 * The passages a playlist or reading plan is shown beside in Discover, typed
 * as they are for a link ("John 10:1-18; Psalm 23").
 */
function PassagesForm(props: {
  id: string;
  passages: readonly ContentPassage[];
  /** What it reads, offered when it has no passages yet. */
  suggested: readonly ContentPassage[];
  published: boolean;
  books: TranslationBook[] | undefined;
  onCancel: () => void;
  onSave: (passages: ContentPassage[]) => Promise<void>;
}) {
  const { id, passages, suggested, published, books, onCancel, onSave } = props;
  const { t } = useI18n();
  const format = (list: readonly ContentPassage[]) =>
    list.map((passage) => formatContentReference(passage, books)).join("; ");
  const text = useSignal(format(passages));
  const saving = useSignal(false);
  const parsed = parsePassages(text.value, books);
  const fieldId = `sb-ccl-passages-${id}`;

  return (
    <div className="sb-ccl-collection-passages-form">
      <TextField
        id={fieldId}
        className="sb-ccl-field"
        label={t("custom-content-collection-passages", {
          defaultValue: "Passages to show it beside in Discover",
        })}
        hint={t("custom-content-verses-hint", {
          defaultValue:
            "Separate passages with a semicolon, e.g. John 10:1-18; Psalm 23",
        })}
        value={text.value}
        onValueInput={(value) => {
          text.value = value;
        }}
        invalid={parsed.unrecognized.length > 0}
        aria-describedby={`${fieldId}-status`}
      />
      <p id={`${fieldId}-status`} className="sb-cz-hint" aria-live="polite">
        {parsed.unrecognized.length > 0 ? (
          <span className="sb-ccl-error">
            {t("custom-content-verses-unrecognized", {
              passages: parsed.unrecognized.join("; "),
              defaultValue: "Not a passage we recognize: {{passages}}",
            })}
          </span>
        ) : parsed.references.length > 0 ? (
          published ? (
            t("custom-content-verses-recognized", {
              passages: format(parsed.references),
              defaultValue: "Shows on: {{passages}}",
            })
          ) : (
            t("custom-content-collection-shows-once-published", {
              passages: format(parsed.references),
              defaultValue: "Shows on {{passages}} once it's published.",
            })
          )
        ) : null}
      </p>
      <div className="sb-ccl-import-actions">
        <Button
          variant="primary"
          disabled={saving.value || parsed.unrecognized.length > 0}
          onClick={async () => {
            saving.value = true;
            try {
              await onSave(
                parsed.references.map(
                  ({ source: _source, confidence: _confidence, ...passage }) =>
                    passage
                )
              );
            } finally {
              saving.value = false;
            }
          }}
        >
          {t("save", { defaultValue: "Save" })}
        </Button>
        {passages.length === 0 &&
          suggested.length > 0 &&
          !text.value.trim() && (
            <Button
              onClick={() => {
                text.value = format(suggested);
              }}
            >
              {t("custom-content-collection-use-readings", {
                defaultValue: "Use the passages it reads",
              })}
            </Button>
          )}
        <Button disabled={saving.value} onClick={onCancel}>
          {t("cancel", { defaultValue: "Cancel" })}
        </Button>
      </div>
    </div>
  );
}
