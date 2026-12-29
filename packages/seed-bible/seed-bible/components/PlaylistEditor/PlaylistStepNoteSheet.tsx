import "../ScriptureNote/ScriptureNote.css";
import "./PlaylistEditor.css";
import { useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import {
  hasScriptureNote,
  type PlaylistItemData,
} from "../../managers/PlaylistManager";
import { hasUnplayableVideo } from "../../managers/playlistStepVideo";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { MaterialIcon } from "../icons";
import { compareLabel } from "../playlistItemLabel";
import { NoteHeading } from "../ScriptureNote/ScriptureNote";
import { PlaylistNoteComposer } from "./PlaylistNoteComposer";
import { keepLinkBoxFocus, PlaylistStepVideoRow } from "./PlaylistStepVideoRow";
import { Button } from "../Button/Button";
import { TextInput } from "../TextField/TextField";

type ScriptureItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

/**
 * Phone: the open scripture step's note and video, in a sheet riding on the
 * chapter pill and dressed like the note playback shows there. Each has a
 * row of its own: collapsed, the note's reads like the player's (or "Add
 * note") and the video's gives its title (or "Add video"); opened, one at a
 * time, each edits its own, with its Remove button at the bottom.
 */
export function PlaylistStepNoteSheet(props: {
  state: SeedBibleState;
  index: number;
  item: ScriptureItem;
  resolveBookName: (bookId: string) => string;
}) {
  const { state, index, item, resolveBookName } = props;
  const { playlists } = state;
  const { t, isRtl } = useI18n();
  // A link that can't play opens on its row, where the box says why.
  const [open, setOpen] = useState<"note" | "video" | null>(() =>
    hasUnplayableVideo(item) ? "video" : null
  );
  const { video } = item;
  const hasNote = hasScriptureNote(item);
  // Its passages, since its title (a compare step's) is shown beside them.
  const label = compareLabel(item, t, resolveBookName);
  const toggle = (row: "note" | "video") => setOpen(open === row ? null : row);

  // Re-read at each edit: the title and the text are typed separately.
  const update = (changes: Partial<ScriptureItem>) => {
    const current = playlists.editingPlaylist.peek()?.items[index];
    if (current?.type === "bible-verse") {
      playlists.updateEditingPlaylistItem(index, { ...current, ...changes });
    }
  };

  return (
    <div
      // The nav it rides on follows the Bible translation's direction; the
      // sheet's frame is part of the UI.
      dir={isRtl ? "rtl" : "ltr"}
      className={`sb-scripture-note-sheet sb-pe-note-sheet${
        open ? " sb-pe-note-sheet--open" : " sb-scripture-note-sheet--collapsed"
      }`}
    >
      <section
        className={`sb-pe-step-row${
          open === "note" ? " sb-pe-step-row--open" : ""
        }`}
        aria-label={t("playlist-scripture-note-aria", {
          defaultValue: "Note on {{passage}}",
          passage: label,
        })}
      >
        <div className="sb-scripture-note-sheet-bar">
          <button
            type="button"
            className="sb-scripture-note-sheet-header"
            aria-expanded={open === "note"}
            onMouseDown={keepLinkBoxFocus}
            onClick={() => toggle("note")}
          >
            <MaterialIcon className="sb-scripture-note-sheet-icon">
              sticky_note_2
            </MaterialIcon>
            {hasNote ? (
              <NoteHeading title={item.noteTitle} passage={label} as="span" />
            ) : (
              <span className="sb-scripture-note-title">
                {t("playlist-editor-note-add", { defaultValue: "Add note" })}
              </span>
            )}
            <MaterialIcon className="sb-scripture-note-sheet-chevron">
              {open === "note" ? "expand_more" : "expand_less"}
            </MaterialIcon>
          </button>
        </div>
        {open === "note" ? (
          <div className="sb-scripture-note-body sb-pe sb-pe-note-sheet-body">
            <div className="sb-pe-field">
              <label
                className="sb-pe-field-label"
                htmlFor="sb-pe-note-sheet-title"
              >
                {t("playlist-editor-title", { defaultValue: "Title" })}
              </label>
              <TextInput
                id="sb-pe-note-sheet-title"
                dir="auto"
                value={item.noteTitle ?? ""}
                placeholder={t("playlist-editor-note-title", {
                  defaultValue: "Note title",
                })}
                onValueInput={(value) => {
                  update({ noteTitle: value.trim() ? value : undefined });
                }}
              />
            </div>
            <PlaylistNoteComposer
              key={index}
              initialHtml={item.note ?? ""}
              autofocus={!hasNote}
              boxed
              formatting
              placeholder={t("playlist-editor-scripture-note-placeholder", {
                defaultValue:
                  "Add a note readers see with this passage (optional)",
              })}
              steps={[]}
              onChange={(html) => update({ note: html || undefined })}
            />
            {hasNote ? (
              <Button
                variant="ghost"
                size="sm"
                tone="danger"
                className="sb-pe-note-remove"
                onClick={() => {
                  update({ note: undefined, noteTitle: undefined });
                  setOpen(null);
                }}
              >
                {t("playlist-editor-note-remove", {
                  defaultValue: "Remove note",
                })}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
      <PlaylistStepVideoRow
        video={video}
        passage={label}
        open={open === "video"}
        onToggle={() => toggle("video")}
        onLink={(url) => {
          const current = playlists.editingPlaylist.peek()?.items[index];
          if (current?.type !== "bible-verse") return;
          if (url && url === current.video?.url) return;
          update({ video: url ? { url } : undefined });
        }}
        onRemove={() => {
          update({ video: undefined });
          setOpen(null);
        }}
        holdPendingLink={playlists.holdPendingStepEdit}
      />
    </div>
  );
}
