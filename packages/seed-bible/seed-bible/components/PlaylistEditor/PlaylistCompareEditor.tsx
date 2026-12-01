import "./PlaylistEditor.css";
import "../PlaylistStepPage/PlaylistStepPage.css";
import "../PlaylistCompareStep/PlaylistCompareStep.css";
import { useI18n } from "../../i18n/I18nManager";
import type {
  PlaylistItemData,
  VerseRef,
} from "../../managers/PlaylistManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ScriptureChapterLoader } from "../PlaylistItemInlinePreview/PlaylistItemInlinePreview";
import { playlistItemLabel } from "../playlistItemLabel";
import { PlaylistStepNoteSheet } from "./PlaylistStepNoteSheet";
import {
  ComparePassageColumn,
  ComparePickBar,
  useComparePassagePick,
} from "./ComparePassageEditor";

type ScriptureItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

/**
 * A compare step's editor: the page readers see when it plays (its title,
 * then each passage under its reference), made editable. A passage's
 * reference opens the book selector for a new chapter; tapping its first and
 * last verse sets which verses it covers, as in a scripture step. The note
 * rides along the bottom, as a scripture step's does.
 */
export function PlaylistCompareEditor(props: {
  state: SeedBibleState;
  index: number;
  item: ScriptureItem;
  loadChapter: ScriptureChapterLoader;
  resolveBookName: (bookId: string) => string;
  compact: boolean;
}) {
  const { state, index, item, loadChapter, resolveBookName, compact } = props;
  const { playlists } = state;
  const { t } = useI18n();
  const compare = item.compare ?? { ref: item.ref };
  const passages = [item.ref, compare.ref];
  const which = (passage: number) => (passage === 0 ? "first" : "second");

  const setPassage = (passage: number, ref: VerseRef) => {
    playlists.updateEditingPlaylistItem(
      index,
      passage === 0
        ? { ...item, ref }
        : { ...item, compare: { ...compare, ref } }
    );
  };
  const pick = useComparePassagePick({
    passages,
    resolveBookName,
    onChange: setPassage,
  });

  return (
    <div
      className={`sb-pe-compare-editor${
        compact ? " sb-pe-compare-editor--mobile" : ""
      }`}
    >
      <div className="sb-pe-compare-scroll">
        <article className="sb-playlist-step-page sb-playlist-compare sb-pe-compare-page">
          <h2 className="sb-playlist-step-page-title" dir="auto">
            {playlistItemLabel(item, t, resolveBookName)}
          </h2>
          <p className="sb-pe sb-pe-compare-hint">
            {t("playlist-editor-compare-hint", {
              defaultValue:
                "Tap a passage's first verse, then its last, to choose it. Its reference opens the book selector.",
            })}
          </p>
          <div className="sb-playlist-compare-columns">
            {passages.map((passage, passageIndex) => (
              <ComparePassageColumn
                key={which(passageIndex)}
                passage={passage}
                translationId={item.translationId}
                loadChapter={loadChapter}
                resolveBookName={resolveBookName}
                firstPicked={pick.firstPicked(passageIndex)}
                onVerse={(verse) => pick.tapVerse(passageIndex, verse)}
                onChangeChapter={() => {
                  pick.cancel();
                  playlists.pickEditorComparePassage(
                    index,
                    which(passageIndex)
                  );
                }}
              />
            ))}
          </div>
        </article>
      </div>
      <div className="sb-pe-compare-dock">
        {pick.picking ? (
          <ComparePickBar
            reference={pick.picking.reference}
            onCancel={pick.cancel}
            onJustThis={pick.justThis}
          />
        ) : null}
        <PlaylistStepNoteSheet
          key={index}
          state={state}
          index={index}
          item={item}
          resolveBookName={resolveBookName}
        />
      </div>
    </div>
  );
}
