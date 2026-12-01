import "./CreateAnnotationForm.css";
import { lazy, Suspense, type ComponentType } from "preact/compat";
import { useRef, useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import {
  annotationVerseNumbers,
  findAnnotationChapterData,
  formatAnnotationVerseNumbers,
  type Annotation,
  type AnnotationsManager,
} from "../../managers/AnnotationsManager";
import { extractContentText } from "../../managers/ChapterText";
import {
  annotationLocationLabel,
  findAnnotationBookName,
} from "../Discover/AnnotationsSection";
import { DiscoverPanelLayout } from "../Discover/DiscoverPanelHeader";
import type { ChapterVerse } from "../../managers/FreeUseBibleAPI";
import type { TabsManager } from "../../managers/TabsManager";
import type { LoginManager } from "../../managers/LoginManager";
import { sanitize } from "../../managers/Sanitization";
import { captureEvent, isApplePlatform } from "../../managers/Utils";
import {
  PlainTextAnnotationEditor,
  type AnnotationEditorHandle,
  type AnnotationEditorProps,
} from "./PlainTextAnnotationEditor";
import { retryChunkImport } from "./retryChunkImport";
import { LocalSaveNotice } from "./LocalSaveNotice";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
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
}

/**
 * The draft's book name, kept when no open tab knows the book any more. A
 * translation switch can leave the draft on a book the reader's new
 * translation lacks (an NT-only one has no Leviticus), and the title and verse
 * reference would otherwise drop to the raw id. Only reused for the same book
 * id, and only while nothing current can name it.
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
    : editing.bookId;
}

/** Back button plus "Annotate {location}", for the form's header. */
function CreateAnnotationTitle(props: {
  annotations: AnnotationsManager;
  editing: Annotation;
  bookName: string;
  tabs: TabsManager;
}) {
  const { annotations, editing, bookName, tabs } = props;
  const { t } = useI18n();

  return (
    <div className="sb-discover-title-row">
      <IconButton
        icon="arrow_back"
        label={t("back", { defaultValue: "Back" })}
        onClick={() => annotations.cancelEditingAnnotation()}
      />
      <span className="sb-discover-title" dir="auto">
        {t("annotate-title", {
          location: annotationLocationLabel(editing, tabs, bookName),
          defaultValue: "Annotate {{location}}",
        })}
      </span>
    </div>
  );
}

/** Create/edit-annotation screen shown inside the discover pane. */
export function CreateAnnotationForm(props: CreateAnnotationFormProps) {
  const { annotations, login, tabs, toast, onClose } = props;
  const { t } = useI18n();
  const EditorComponent = useAnnotationEditor();
  const editorRef = useRef<AnnotationEditorHandle | null>(null);
  // Sync re-entry gate: React `saving` state is too late for Mod+Enter
  // (disabled only blocks the button; a second key event can land before
  // setSaving re-renders). Flip this before the first await.
  const savingRef = useRef(false);
  const editing = annotations.editingAnnotation.value;
  // Seeded content counts as non-empty so the submit button starts enabled.
  const [editorEmpty, setEditorEmpty] = useState(!editing?.data.html);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftBookName = useDraftBookName(editing, tabs);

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
        />
      }
      onClose={onClose}
    >
      {verseReference ? (
        <div className="sb-annotation-verse-quote">
          <p className="sb-annotation-verse-quote-reference">
            {verseReference}
          </p>
          {verseQuoteText ? (
            <p className="sb-annotation-verse-quote-text">{verseQuoteText}</p>
          ) : null}
        </div>
      ) : null}

      <LocalSaveNotice annotations={annotations} login={login} />

      <Suspense
        fallback={
          <div
            className="sb-text-input sb-annotation-editor sb-annotation-editor--loading"
            aria-busy="true"
          />
        }
      >
        <EditorComponent
          className="sb-text-input sb-annotation-editor"
          initialContent={editing.data.html}
          autofocus="end"
          onEditor={(editor) => {
            editorRef.current = editor;
          }}
          onEmptyChange={setEditorEmpty}
          onModEnter={() => {
            void doSave();
          }}
        />
      </Suspense>

      {error ? <p className="sb-playlist-add-error">{error}</p> : null}

      <div>
        <Button
          className="sb-reading-plans-back"
          onClick={() => annotations.cancelEditingAnnotation()}
        >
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
            : t("save", { defaultValue: "Save" })}
        </Button>
      </div>
    </DiscoverPanelLayout>
  );
}
