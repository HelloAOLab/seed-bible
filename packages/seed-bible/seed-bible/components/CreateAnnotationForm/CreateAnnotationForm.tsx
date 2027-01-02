import "./CreateAnnotationForm.css";
import { lazy, Suspense, type ComponentType } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { useRestoreLostFocus } from "../useRestoreLostFocus";
import { useI18n } from "../../i18n/I18nManager";
import {
  annotationVerseNumbers,
  answeredNote,
  findAnnotationChapterData,
  formatAnnotationVerseNumbers,
  type Annotation,
  type AnnotationsManager,
} from "../../managers/AnnotationsManager";
import { extractContentText } from "../../managers/ChapterText";
import {
  AnnotationAuthor,
  annotationLocationLabel,
  AnnotationPreview,
  findAnnotationBookName,
} from "../Discover/AnnotationsSection";
import { DiscoverPanelLayout } from "../Discover/DiscoverPanelHeader";
import type { ChapterVerse } from "../../managers/FreeUseBibleAPI";
import type { TabsManager } from "../../managers/TabsManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { BibleDataManager } from "../../managers/BibleDataManager";
import { useTranslationShortName } from "../useTranslationShortName";
import { sanitize } from "../../managers/Sanitization";
import { captureEvent, isApplePlatform } from "../../managers/Utils";
import {
  PlainTextAnnotationEditor,
  type AnnotationEditorHandle,
  type AnnotationEditorProps,
} from "./PlainTextAnnotationEditor";
import { retryChunkImport } from "./retryChunkImport";
import { LocalSaveNotice } from "./LocalSaveNotice";
import { useReplyToLabel } from "../Discover/useReplyToLabel";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { SelectField } from "../Select/Select";
import "../TextField/TextField.css";

// Load TipTap lazily so its (sizeable) bundle is only fetched when the user
// actually opens the annotation composer. If that fetch fails (e.g. offline
// and not yet cached), fall back to a plain textarea so the note isn't lost.
function loadAnnotationEditor(isRetry: boolean) {
  // The composer is never server-rendered; the SSR guard keeps TipTap (~800 KB)
  // out of the single-file SSR bundle.
  const load = () =>
    import.meta.env.SSR
      ? Promise.resolve({ default: PlainTextAnnotationEditor })
      : import("../TipTapEditor/TipTapEditor");
  return lazy<ComponentType<AnnotationEditorProps>>(() =>
    (isRetry ? retryChunkImport(load) : load()).catch((err: unknown) => {
      console.error("Failed to load the rich text editor:", err);
      // A failure while online is likely a broken deploy rather than a lost
      // connection, and would otherwise only show up as users quietly getting
      // the plain-text editor.
      captureEvent("annotation_editor_load_failed", {
        online: navigator.onLine,
        retry: isRetry,
        error: err instanceof Error ? err.message : String(err),
      });
      editorLoadFailed = true;
      return { default: PlainTextAnnotationEditor };
    })
  );
}

let editorLoadFailed = false;
let AnnotationEditor = loadAnnotationEditor(false);

/**
 * The editor component for this mount of the form. `lazy()` caches its
 * result, so after a failed load a fresh one is made to retry TipTap the next
 * time the form opens while the browser reports being online. It's captured
 * once per mount so a retry never swaps editors under text being typed.
 *
 * `navigator.onLine` only says a network interface is up, not that the
 * network works (a captive portal or flaky Wi-Fi still reads as online), so
 * the retry is a guess. If it fails, the user sees the loading box and then
 * the textarea again, and the failure is reported with `retry: true`.
 */
function useAnnotationEditor(): ComponentType<AnnotationEditorProps> {
  const [editor] = useState(() => {
    if (editorLoadFailed && navigator.onLine) {
      editorLoadFailed = false;
      AnnotationEditor = loadAnnotationEditor(true);
    }
    return AnnotationEditor;
  });
  return editor;
}

interface CreateAnnotationFormProps {
  annotations: AnnotationsManager;
  login: LoginManager;
  tabs: TabsManager;
  toast: (message: string) => void;
  onClose: () => void;
  bibleData: BibleDataManager;
}

/**
 * The draft's book name, kept when no open tab knows the book any more. A
 * translation switch can leave the draft on a book the reader's new
 * translation lacks (an NT-only one has no Leviticus), and the title and verse
 * reference would otherwise drop to the raw id. Only reused for the same book
 * id, and only while nothing current can name it. Null when nothing names the
 * book, so the caller picks what to show instead.
 */
function useDraftBookName(
  editing: Annotation | null,
  tabs: TabsManager
): string | null {
  const remembered = useRef<{ bookId: string; name: string } | null>(null);
  if (!editing) {
    return null;
  }
  const found = findAnnotationBookName(editing, tabs);
  if (found) {
    remembered.current = { bookId: editing.bookId, name: found };
    return found;
  }
  return remembered.current?.bookId === editing.bookId
    ? remembered.current.name
    : null;
}

/**
 * Back button plus "Annotate {location} • {translation}", for the form's
 * header.
 */
function CreateAnnotationTitle(props: {
  annotations: AnnotationsManager;
  editing: Annotation;
  bookName: string;
  tabs: TabsManager;
  login: LoginManager;
  translation: string | null;
  parent?: Annotation | undefined;
}) {
  const { annotations, editing, bookName, tabs, login, translation, parent } =
    props;
  const { t } = useI18n();
  const replyLabel = useReplyToLabel(
    answeredNote(editing.data)?.userId ?? parent?.data.userId,
    login
  );

  const label = editing.data.replyTo
    ? replyLabel
    : t("annotate-title", {
        location: annotationLocationLabel(editing, tabs, bookName),
        defaultValue: "Annotate {{location}}",
      });

  return (
    <div className="sb-discover-title-row">
      <IconButton
        icon="arrow_back"
        label={t("back", { defaultValue: "Back" })}
        onClick={() => {
          annotations.cancelEditingAnnotation();
        }}
      />
      <span className="sb-discover-title" dir="auto">
        {translation
          ? t("with-translation", {
              label,
              translation,
              defaultValue: "{{label}} • {{translation}}",
            })
          : label}
      </span>
    </div>
  );
}

/**
 * "Save to": the user's own notes or one of the Custom Brandings they can
 * write notes for. Only offered for a new note, and only to someone on a
 * branding's team; a reply or a saved note stays where it is.
 */
function AnnotationDestinationField(props: {
  annotations: AnnotationsManager;
}) {
  const { annotations } = props;
  const { t } = useI18n();
  const brandings = annotations.brandings.value;
  const recordName = annotations.editingRecordName.value;
  const editing = annotations.editingAnnotation.value;
  if (
    !editing ||
    editing.data.replyTo ||
    !annotations.isDraftingNewAnnotation.value ||
    (brandings.length === 0 && !recordName)
  ) {
    return null;
  }
  // A branding the draft was started for may be missing from the list while
  // it's still loading.
  const known = brandings.some((b) => b.recordName === recordName);
  return (
    <SelectField
      className="sb-annotation-destination"
      label={t("annotation-save-to", { defaultValue: "Save to" })}
      size="sm"
      value={recordName ?? ""}
      onValueChange={(value) => {
        annotations.setEditingRecordName(value || null);
      }}
    >
      <option value="">
        {t("annotation-save-to-own", { defaultValue: "Your notes" })}
      </option>
      {brandings.map((branding) => (
        <option key={branding.recordName} value={branding.recordName}>
          {branding.name}
        </option>
      ))}
      {recordName && !known ? (
        <option value={recordName}>
          {t("annotation-save-to-branding", {
            defaultValue: "Custom Branding",
          })}
        </option>
      ) : null}
    </SelectField>
  );
}

function ParentPreview(props: {
  parent: Annotation;
  login: LoginManager;
  verseReference: string | null;
}) {
  const { parent, login, verseReference } = props;

  return (
    <div className="sb-reply-parent-preview">
      <div className="sb-reply-parent-preview-header">
        <AnnotationAuthor login={login} userId={parent.data.userId} />
        {verseReference && (
          <span className="sb-reply-parent-preview-reference">
            {verseReference}
          </span>
        )}
      </div>
      <AnnotationPreview html={parent.data.html} />
    </div>
  );
}

/** Create/edit-annotation screen shown inside the discover pane. */
export function CreateAnnotationForm(props: CreateAnnotationFormProps) {
  const { annotations, login, tabs, toast, onClose, bibleData } = props;
  const { t } = useI18n();
  const EditorComponent = useAnnotationEditor();
  const editorRef = useRef<AnnotationEditorHandle | null>(null);
  // TipTap may normalize HTML on load; compare against the editor's own first
  // snapshot so an untouched existing note isn't treated as dirty.
  const baselineHtmlRef = useRef<string | null>(null);
  // Sync re-entry gate: React `saving` state is too late for Mod+Enter
  // (disabled only blocks the button; a second key event can land before
  // setSaving re-renders). Flip this before the first await.
  const savingRef = useRef(false);
  const editing = annotations.editingAnnotation.value;
  // Choosing Edit removes the note that had focus, which would otherwise
  // leave the next Tab starting in the browser's own toolbar.
  const bodyRef = useRef<HTMLDivElement>(null);
  useRestoreLostFocus(bodyRef, editing?.id);
  const translation = useTranslationShortName(
    bibleData,
    editing?.translationId
  );
  // Seeded content counts as non-empty so the submit button starts enabled.
  const [editorEmpty, setEditorEmpty] = useState(!editing?.data.html);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftBookName = useDraftBookName(editing, tabs);

  // Tell AnnotationsManager how to detect unsaved text for this mount, so
  // other entry points (verse-number clicks, cancel, opening another note)
  // can ask before throwing the draft away. Baseline is seeded lazily on
  // first check (and in onEditor) so a Strict Mode effect re-run that
  // clears it still recovers once the editor is up.
  useEffect(() => {
    if (!editing) {
      annotations.setAnnotationEditorDirtyCheck(null);
      return;
    }
    annotations.setAnnotationEditorDirtyCheck(() => {
      const editor = editorRef.current;
      if (!editor) {
        return false;
      }
      if (baselineHtmlRef.current === null) {
        baselineHtmlRef.current = editor.getHTML();
        return false;
      }
      return editor.getHTML() !== baselineHtmlRef.current;
    });
    return () => {
      annotations.setAnnotationEditorDirtyCheck(null);
    };
  }, [annotations, editing?.id]);

  if (!editing) {
    return null;
  }

  const bookName = draftBookName ?? editing.bookId;
  const verseNumbers = annotationVerseNumbers(editing);
  const chapterData =
    verseNumbers.length > 0 ? findAnnotationChapterData(editing, tabs) : null;
  const verseReference =
    verseNumbers.length > 0
      ? `${bookName} ${editing.chapterNumber}:${formatAnnotationVerseNumbers(verseNumbers)}`
      : null;
  const verseQuoteText = chapterData
    ? chapterData.chapter.content
        .filter(
          (c): c is ChapterVerse =>
            c.type === "verse" && verseNumbers.includes(c.number)
        )
        .map((verse) => extractContentText(verse.content))
        .join(" ")
    : null;

  const replyTo = editing.data.replyTo;
  const parentId = answeredNote(editing.data)?.id;
  const parent = parentId
    ? annotations
        .visibleAnnotationsForChapter(editing.bookId, editing.chapterNumber)
        .find((curr) => curr.id === parentId)
    : undefined;

  const doSave = async () => {
    if (savingRef.current || editorEmpty) {
      return;
    }
    const editor = editorRef.current;
    if (!editor || editor.isEmpty) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const html = await sanitize(editor.getHTML());
      annotations.editingAnnotation.value = {
        ...editing,
        data: { ...editing.data, html },
      };
      await annotations.saveEditingAnnotation();
      toast(
        t("annotation-saved", {
          defaultValue: "Annotation saved",
        })
      );
      // Leave savingRef true on success — the form unmounts when editing
      // clears. Resetting here would reopen a Mod+Enter race before unmount.
    } catch (err) {
      console.error("Failed to save annotation:", err);
      setError(
        t("save-annotation-failed", {
          defaultValue: "Couldn't save the annotation.",
        })
      );
      setSaving(false);
      savingRef.current = false;
    }
  };

  return (
    <DiscoverPanelLayout
      title={
        <CreateAnnotationTitle
          annotations={annotations}
          editing={editing}
          bookName={bookName}
          tabs={tabs}
          parent={parent}
          login={login}
          translation={translation}
        />
      }
      onClose={onClose}
      bodyRef={bodyRef}
    >
      {parent && (
        <ParentPreview
          login={login}
          parent={parent}
          verseReference={verseReference}
        />
      )}
      {verseReference ? (
        <div className="sb-annotation-verse-quote">
          <p className="sb-annotation-verse-quote-reference">
            {verseReference}
          </p>
          {verseQuoteText ? (
            // Focusable so a long passage can be scrolled from the keyboard;
            // named so a screen reader says what the stop is.
            <p
              className="sb-annotation-verse-quote-text"
              tabIndex={0}
              role="region"
              aria-label={verseReference}
            >
              {verseQuoteText}
            </p>
          ) : null}
        </div>
      ) : null}

      <LocalSaveNotice annotations={annotations} login={login} />

      {replyTo && (
        <span className="sb-reply-editor-label">
          {t("your-reply", { defaultValue: "Your reply" })}
        </span>
      )}

      <Suspense
        fallback={
          <div
            className="sb-text-input sb-annotation-editor"
            aria-busy="true"
          />
        }
      >
        <EditorComponent
          key={editing.id}
          className="sb-text-input sb-annotation-editor"
          initialContent={editing.data.html}
          autofocus="start"
          onEditor={(editor) => {
            editorRef.current = editor;
            baselineHtmlRef.current = editor ? editor.getHTML() : null;
          }}
          onEmptyChange={setEditorEmpty}
          onModEnter={() => {
            void doSave();
          }}
        />
      </Suspense>

      <AnnotationDestinationField annotations={annotations} />

      {error ? <p className="sb-playlist-add-error">{error}</p> : null}

      <div className="sb-discover-actions">
        <Button onClick={() => annotations.cancelEditingAnnotation()}>
          {t("cancel", { defaultValue: "Cancel" })}
        </Button>
        <Button
          variant="primary"
          className="sb-settings-save-button"
          onClick={() => void doSave()}
          disabled={editorEmpty}
          loading={saving}
          title={
            isApplePlatform()
              ? t("save-annotation-shortcut-mac", {
                  defaultValue: "Save (⌘Enter)",
                })
              : t("save-annotation-shortcut", {
                  defaultValue: "Save (Ctrl+Enter)",
                })
          }
          aria-keyshortcuts={isApplePlatform() ? "Meta+Enter" : "Control+Enter"}
        >
          {saving
            ? t("saving", { defaultValue: "Saving…" })
            : replyTo && annotations.isDraftingNewAnnotation.value
              ? t("reply", { defaultValue: "Reply" })
              : t("save", { defaultValue: "Save" })}
        </Button>
      </div>
    </DiscoverPanelLayout>
  );
}
