import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  TodayFeaturedError,
  type TodayFeaturedEntry,
} from "../../managers/TodayFeaturedManager";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { TextInput } from "../TextField/TextField";
import { EmptyState } from "../EmptyState/EmptyState";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";

type Translate = ReturnType<typeof useI18n>["t"];

function errorMessage(t: Translate, error: unknown): string {
  switch (error instanceof TodayFeaturedError ? error.code : "failed") {
    case "invalid_link":
      return t("admin-today-error-link", {
        defaultValue: "That isn't a link to a playlist or reading plan.",
      });
    case "not_found":
      return t("admin-today-error-not-found", {
        defaultValue:
          "Couldn't find that playlist or reading plan. It may have been deleted.",
      });
    case "not_published":
      return t("admin-today-error-not-published", {
        defaultValue:
          "That one is a draft, so readers couldn't open it. Publish it first.",
      });
    case "failed":
      return t("admin-error-failed", {
        defaultValue: "Something went wrong. Please try again.",
      });
  }
}

function entryTitle(t: Translate, entry: TodayFeaturedEntry): string {
  return (
    entry.title ??
    (entry.kind === "readingPlan"
      ? t("untitled-reading-plan", { defaultValue: "Untitled plan" })
      : t("untitled-playlist", { defaultValue: "Untitled playlist" }))
  );
}

/** Where the team chooses the playlists and reading plans Today features. */
export function TodayFeaturedSection(props: { state: SeedBibleState }) {
  const { state } = props;
  const featured = state.todayFeatured;
  const { t } = useI18n();
  const link = useSignal("");
  const adding = useSignal(false);
  const moving = useSignal(false);
  const addError = useSignal<string | null>(null);
  const entries = featured.entries.value;

  useEffect(() => {
    void featured.load();
  }, [featured]);

  const add = async (event: Event) => {
    event.preventDefault();
    if (adding.value || !link.value.trim()) {
      return;
    }
    adding.value = true;
    addError.value = null;
    try {
      const entry = await featured.add(link.value);
      link.value = "";
      state.app.toast(
        t("admin-today-added", {
          title: entryTitle(t, entry),
          defaultValue: "Featured {{title}} on Today",
        })
      );
    } catch (error) {
      addError.value = errorMessage(t, error);
    } finally {
      adding.value = false;
    }
  };

  const move = async (entry: TodayFeaturedEntry, by: -1 | 1) => {
    moving.value = true;
    try {
      await featured.move(entry.locator, by);
    } catch (error) {
      state.app.toast(errorMessage(t, error));
    } finally {
      moving.value = false;
    }
  };

  const confirmRemove = (entry: TodayFeaturedEntry) => {
    openConfirmDeleteModal(state.modals, {
      id: `remove-today-featured-${entry.locator}`,
      title: {
        key: "admin-today-remove-title",
        defaultValue: "Stop featuring this on Today?",
      },
      message: (t) =>
        t("admin-today-remove-message", {
          title: entryTitle(t, entry),
          defaultValue:
            "{{title}} will no longer show on everyone's Today screen. It isn't deleted.",
        }),
      onConfirm: () => featured.remove(entry.locator),
      failedMessage: (t) => errorMessage(t, null),
      toast: state.app.toast,
    });
  };

  return (
    <>
      <p className="sb-admin-page-intro">
        {t("admin-today-intro", {
          defaultValue:
            "Playlists and reading plans added here show under Featured by Seed Bible on everyone's Today screen, in this order. Custom Brandings show them too, unless they hide that section.",
        })}
      </p>

      <form className="sb-admin-add" onSubmit={(e) => void add(e)}>
        <label className="sb-admin-add-label" htmlFor="sb-admin-today-link">
          {t("admin-today-add", {
            defaultValue: "Feature a playlist or reading plan",
          })}
        </label>
        <div className="sb-admin-add-row">
          <TextInput
            id="sb-admin-today-link"
            className="sb-admin-add-id"
            autoComplete="off"
            spellcheck={false}
            placeholder={t("admin-today-link-placeholder", {
              defaultValue: "Paste its share link",
            })}
            invalid={addError.value !== null}
            aria-describedby="sb-admin-today-hint"
            value={link.value}
            onValueInput={(value) => {
              link.value = value;
              addError.value = null;
            }}
          />
          <Button
            type="submit"
            variant="primary"
            icon="add"
            loading={adding.value}
            disabled={!link.value.trim()}
          >
            {t("admin-add-button", { defaultValue: "Add" })}
          </Button>
        </div>
        <p
          id="sb-admin-today-hint"
          className="sb-admin-add-hint"
          data-invalid={addError.value !== null || undefined}
          aria-live="polite"
        >
          {addError.value ??
            t("admin-today-link-hint", {
              defaultValue:
                "Titles and pictures are copied when you add it. If they change later, add the same link again to update them.",
            })}
        </p>
      </form>

      {entries === null ? (
        featured.loadFailed.value ? (
          <EmptyState
            role="alert"
            action={
              <Button onClick={() => void featured.load()}>
                {t("try-again", { defaultValue: "Try again" })}
              </Button>
            }
          >
            {t("admin-today-load-failed", {
              defaultValue: "Couldn't load what's featured on Today.",
            })}
          </EmptyState>
        ) : (
          <LoadingStatus>
            {t("admin-today-loading", {
              defaultValue: "Loading what's featured…",
            })}
          </LoadingStatus>
        )
      ) : entries.length === 0 ? (
        <EmptyState icon="today">
          {t("admin-today-empty", {
            defaultValue: "Nothing is featured on Today yet.",
          })}
        </EmptyState>
      ) : (
        <ul
          className="sb-admin-users"
          aria-label={t("admin-section-today", {
            defaultValue: "Today screen",
          })}
        >
          {entries.map((entry, index) => {
            const title = entryTitle(t, entry);
            return (
              <li key={entry.locator} className="sb-admin-user">
                {entry.image && (
                  <img
                    className="sb-admin-featured-image"
                    src={entry.image}
                    alt=""
                  />
                )}
                <span className="sb-admin-user-text">
                  <span className="sb-admin-user-name" dir="auto">
                    {title}
                  </span>
                  <span className="sb-admin-user-email">
                    {entry.kind === "readingPlan"
                      ? t("today-featured-reading-plan", {
                          defaultValue: "Reading plan",
                        })
                      : t("today-featured-playlist", {
                          defaultValue: "Playlist",
                        })}
                  </span>
                </span>
                <IconButton
                  icon="arrow_upward"
                  label={t("admin-today-move-up", {
                    title,
                    defaultValue: "Move {{title}} up",
                  })}
                  disabled={moving.value || index === 0}
                  onClick={() => void move(entry, -1)}
                />
                <IconButton
                  icon="arrow_downward"
                  label={t("admin-today-move-down", {
                    title,
                    defaultValue: "Move {{title}} down",
                  })}
                  disabled={moving.value || index === entries.length - 1}
                  onClick={() => void move(entry, 1)}
                />
                <IconButton
                  icon="close"
                  label={t("admin-remove", {
                    name: title,
                    defaultValue: "Remove {{name}}",
                  })}
                  onClick={() => confirmRemove(entry)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
