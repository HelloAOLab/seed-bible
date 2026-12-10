import { useEffect, useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { TabsManager } from "../../managers/TabsManager";
import {
  isRecordedPlaylist,
  type PlaylistManager,
} from "../../managers/PlaylistManager";
import type { ModalManager } from "../../managers/ModalManager";
import { useDragReorder } from "../useDragReorder";
import "../visuallyHidden.inline.css";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Spinner } from "../Spinner/Spinner";
import { IconButton } from "../IconButton/IconButton";
import {
  openSaveModalForPlaylist,
  SaveStarIcon,
  savePlaylistLabel,
} from "../Tabs/Tabs";
import { openPlaylistShareModal } from "../Discover/PlaylistRow";
import {
  PlaylistOverview,
  PlaylistStepRow,
} from "../PlaylistOverview/PlaylistOverview";

interface PlayPlaylistViewProps {
  playlists: PlaylistManager;
  tabs: TabsManager;
  modals: ModalManager;
  state: SeedBibleState;
}

/**
 * The list of steps of the playlist that's playing, shown in the Discover
 * pane: the same overview as the playlist's own page, with each step opening
 * it, a drag handle to reorder it, and the current step highlighted. On a
 * phone, where this fills the screen, Continue Reading goes back to the step,
 * and Start over goes to the first one.
 * The header has the page's save star and Share, since the reader's own are
 * hidden while a playlist plays. A queue with no stored playlist behind it,
 * like a reading plan's day, has nothing to save or link to.
 */
export function PlayPlaylistView(props: PlayPlaylistViewProps) {
  const { playlists, tabs, state } = props;
  const { t } = useI18n();

  // Reading `.value` during render subscribes the component to updates.
  const playing = playlists.playing.value;
  const queue = playing?.queue.value ?? [];

  const [reorderAnnouncement, setReorderAnnouncement] = useState("");
  // Called unconditionally (before the `!playing` early return below) so the
  // hook's own hooks aren't called conditionally across renders.
  const { getRowClassName, getHandleProps } = useDragReorder({
    itemCount: queue.length,
    onReorder: (from, to) => playing?.reorderQueue(from, to),
    onKeyboardMove: (_, to, total) => {
      setReorderAnnouncement(
        t("reorder-step-announcement", {
          position: to + 1,
          total,
          defaultValue: "Step moved to position {{position}} of {{total}}",
        })
      );
    },
  });

  // Focus moves to the list when a playlist starts playing, however it was
  // started (a mouse click on Play leaves focus on a button that goes away),
  // so Tab carries on from the steps. It lands on the current step.
  useEffect(() => {
    if (!playing) return;
    const panel = document.querySelector<HTMLElement>(".sb-play-playlist");
    const target =
      panel?.querySelector<HTMLElement>(
        ".sb-playlist-step-row--current .sb-playlist-step-row-button"
      ) ??
      panel?.querySelector<HTMLElement>(".sb-playlist-step-row-button") ??
      panel?.querySelector<HTMLElement>("button");
    target?.focus({ preventScroll: true });
  }, [playing, queue.length > 0]);

  // While a playlist plays, Tab past the list's last control goes straight to
  // the reader toolbar's first button, not through everything between.
  useEffect(() => {
    if (!playing) return;
    const panel = document.querySelector<HTMLElement>(".sb-play-playlist");
    if (!panel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Tab" || event.shiftKey) {
        return;
      }
      const controls = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (document.activeElement !== controls[controls.length - 1]) return;
      const toolbar =
        document.querySelector<HTMLElement>(
          ".sb-pane-shell-active .sb-reader-toolbar"
        ) ?? document.querySelector<HTMLElement>(".sb-reader-toolbar");
      const target = toolbar?.querySelector<HTMLElement>(
        'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      );
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    panel.addEventListener("keydown", onKeyDown);
    return () => panel.removeEventListener("keydown", onKeyDown);
  }, [playing]);

  if (!playing) {
    return null;
  }

  const currentIndex = playing.currentIndex.value;
  const playlist = playing.playlists.value[0];
  const saveTarget = playlist && isRecordedPlaylist(playlist) ? playlist : null;
  const isSaved = saveTarget
    ? state.saves.isPlaylistSaved(saveTarget.recordName, saveTarget.id)
    : false;

  // Resolve verse book IDs to full book names using the selected tab's loaded
  // translation, when available. Falls back to the raw book ID otherwise.
  const selectedTab =
    tabs.tabs.value.find((tab) => tab.id === tabs.selectedTabId.value) ?? null;
  const books = selectedTab?.readingState.translationBooks.value?.books ?? [];
  const resolveBookName = (bookId: string): string => {
    const book = books.find((b) => b.id === bookId);
    return book?.name ?? book?.commonName ?? bookId;
  };

  return (
    <>
      {/* Screen-reader announcement for keyboard reorders. */}
      <span
        className="sb-visually-hidden"
        aria-live="polite"
        aria-atomic="true"
      >
        {reorderAnnouncement}
      </span>
      <PlaylistOverview
        className="sb-play-playlist"
        title={
          playlist?.title ??
          t("untitled-playlist", { defaultValue: "Untitled playlist" })
        }
        backLabel={t("close-playlist", { defaultValue: "Close playlist" })}
        onBack={() => playlists.goBackFromPlayingView()}
        headerActions={
          saveTarget ? (
            <>
              <IconButton
                size="lg"
                className={`sb-playlist-page-back sb-playlist-page-save${
                  isSaved ? " sb-playlist-page-save-saved" : ""
                }`}
                icon={<SaveStarIcon isSaved={isSaved} size={24} />}
                label={savePlaylistLabel(t, isSaved)}
                onClick={() => openSaveModalForPlaylist(state, saveTarget)}
              />
              <IconButton
                size="lg"
                className="sb-playlist-page-back sb-playlist-page-share"
                icon="share"
                label={t("share", { defaultValue: "Share" })}
                onClick={() =>
                  openPlaylistShareModal({
                    playlist: saveTarget,
                    playlists,
                    modals: props.modals,
                    app: state.app,
                  })
                }
              />
            </>
          ) : null
        }
        titleAccessory={
          playlists.openingPlayback.value ? <Spinner size="1rem" /> : null
        }
        heroImageUrl={playlist?.heroImageUrl ?? null}
        authorName={playlists.playingAuthorName.value}
        description={playlist?.description?.trim() || null}
        items={queue}
        // Only a phone needs this: the list fills its screen, hiding the
        // reader. Wider screens show the step beside the list already.
        action={
          playlists.isMobile.value && queue.length > 0
            ? {
                label: t("continue-reading", {
                  defaultValue: "Continue Reading",
                }),
                onClick: () =>
                  playlists.openQueueItem(Math.max(currentIndex, 0)),
              }
            : null
        }
        // As on the playlist's page: once past the first step, a way back to it.
        secondaryAction={
          playlists.isMobile.value && currentIndex > 0
            ? {
                label: t("playlist-page-start-over", {
                  defaultValue: "Start over",
                }),
                onClick: () => playlists.openQueueItem(0),
              }
            : null
        }
      >
        {queue.map((item, index) => (
          <PlaylistStepRow
            key={index}
            item={item}
            resolveBookName={resolveBookName}
            current={index === currentIndex}
            ariaCurrent={index === currentIndex}
            className={`sb-play-playlist-item${getRowClassName(index)}`}
            dragHandleProps={getHandleProps(index)}
            dragLabel={t("drag-to-reorder-playlist-item", {
              defaultValue: "Drag to reorder",
            })}
            onOpen={() => playlists.openQueueItem(index)}
          />
        ))}
      </PlaylistOverview>
    </>
  );
}
