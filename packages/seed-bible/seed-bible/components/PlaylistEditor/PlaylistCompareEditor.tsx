import "./PlaylistEditor.css";
import "../PlaylistStepPage/PlaylistStepPage.css";
import "../PlaylistCompareStep/PlaylistCompareStep.css";
import { useI18n } from "../../i18n/I18nManager";
import {
  comparePassages,
  withComparePassages,
  type PlaylistItemData,
} from "../../managers/PlaylistManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ScriptureChapterLoader } from "../PlaylistItemInlinePreview/PlaylistItemInlinePreview";
import { playlistItemLabel } from "../playlistItemLabel";
import { PlaylistStepNoteSheet } from "./PlaylistStepNoteSheet";
import { Button } from "../Button/Button";
import { compareColumnsClass } from "../PlaylistCompareStep/PlaylistCompareStep";
import {
  ComparePassageColumn,
  ComparePickBar,
  keysByReference,
  useComparePassagePick,
} from "./ComparePassageEditor";

type ScriptureItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

/**
 * A compare step's editor: the page readers see when it plays (its title,
 * then each passage under its reference), made editable. A passage's
 * reference opens the book selector for a new chapter; tapping its first and
 * last verse sets which verses it covers, as in a scripture step. More
 * passages can be added, and any taken out again while two would remain. The
 * note rides along the bottom, as a scripture step's does.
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
  const passages = comparePassages(item);
  const pick = useComparePassagePick({
    passages,
    resolveBookName,
    onChange: (which, ref) => {
      const next = [...passages];
      next[which] = ref;
      playlists.updateEditingPlaylistItem(
        index,
        withComparePassages(item, next)
      );
    },
  });
  const passageKeys = keysByReference(passages);

  return (
    <div
      className={`sb-pe-compare-editor${
        compact ? " sb-pe-compare-editor--mobile" : ""
      }`}
    >
      <div className="sb-pe-compare-scroll">
        <article
          className={`sb-playlist-step-page sb-playlist-compare sb-pe-compare-page${
            passages.length > 2 ? " sb-pe-compare-page--wide" : ""
          }`}
        >
          <h2 className="sb-playlist-step-page-title" dir="auto">
            {playlistItemLabel(item, t, resolveBookName)}
          </h2>
          <p className="sb-pe sb-pe-compare-hint">
            {t("playlist-editor-compare-hint", {
              defaultValue:
                "Tap a passage's first verse, then its last, to choose it. Its reference opens the book selector.",
            })}
          </p>
          <div className={compareColumnsClass(passages.length)}>
            {passages.map((passage, which) => (
              <ComparePassageColumn
                key={passageKeys[which]}
                passage={passage}
                translationId={item.translationId}
                loadChapter={loadChapter}
                resolveBookName={resolveBookName}
                firstPicked={pick.firstPicked(which)}
                onVerse={(verse) => pick.tapVerse(which, verse)}
                onChangeChapter={() => {
                  pick.cancel();
                  playlists.pickEditorComparePassage(index, which);
                }}
                onRemove={
                  passages.length > 2
                    ? () => {
                        pick.cancel();
                        playlists.removeEditorComparePassage(index, which);
                      }
                    : undefined
                }
              />
            ))}
          </div>
          <Button
            variant="ghost"
            size="sm"
            icon="add"
            className="sb-pe-compare-add"
            onClick={() => {
              pick.cancel();
              playlists.addEditorComparePassage(index);
            }}
          >
            {t("playlist-editor-compare-add", {
              defaultValue: "Add a passage",
            })}
          </Button>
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
