import "./CreateAnnotationForm.css";
import { lazy, Suspense, type ComponentType } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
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
  annotationBookName,
  annotationLocationLabel,
  AnnotationPreview,
} from "../Discover/AnnotationsSection";
import { DiscoverPanelLayout } from "../Discover/DiscoverPanelHeader";
import type { ChapterVerse } from "../../managers/FreeUseBibleAPI";
import type { TabsManager } from "../../managers/TabsManager";
import { sanitize } from "../../managers/Sanitization";
import { captureEvent, isApplePlatform } from "../../managers/Utils";
import {
  PlainTextAnnotationEditor,
  type AnnotationEditorHandle,
  type AnnotationEditorProps,
} from "./PlainTextAnnotationEditor";
import { retryChunkImport } from "./retryChunkImport";
import { requestRowFocus } from "../Discover/rowFocusRequest";
import { useReplyToLabel } from "../Discover/useReplyToLabel";
import type { LoginManager } from "../../managers";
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
  tabs: TabsManager;
  toast: (message: string) => void;
  onClose: () => void;
  login: LoginManager;
}

/** Back button plus "Annotate {location}", for the form's header. */
function CreateAnnotationTitle(props: {
  annotations: AnnotationsManager;
  editing: Annotation;
  tabs: TabsManager;
  login: LoginManager;
  parent?: Annotation | undefined;
}) {
  const { annotations, editing, tabs, login, parent } = props;
  const { t } = useI18n();
  const replyLabel = useReplyToLabel(
    answeredNote(editing.data)?.userId ?? parent?.data.userId,
    login
  );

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
        {editing.data.replyTo
          ? replyLabel
          : t("annotate-title", {
              location: annotationLocationLabel(editing, tabs),
              defaultValue: "Annotate {{location}}",
            })}
      </span>
    </div>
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
  const { annotations, tabs, toast, onClose, login } = props;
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
  // The verses this note covers, as of the latest render (see the focus-return
  // effect below). Kept when `editing` goes null as the form closes.
  const verseNumsRef = useRef<number[]>([]);
  if (editing) {
    const nums = annotationVerseNumbers(editing);
    if (nums.length > 0) verseNumsRef.current = nums;
  }
  // Seeded content counts as non-empty so the submit button starts enabled.
  const [editorEmpty, setEditorEmpty] = useState(!editing?.data.html);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ref to the form's root element, used to scope the Escape listener.
  const formRootRef = useRef<HTMLDivElement | null>(null);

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

  // The form has key={editing.id}, so it mounts once per note and unmounts
  // when editing ends. Return focus to whoever opened the form.
  //
  // When the editor is opened from inside the Discover panel (the Create
  // button or a ⋮ → Edit row), those buttons are removed when the panel
  // switches to the form view, so `document.activeElement` is already
  // `<body>` by mount time. `annotations.editorReturnFocus` records the
  // intent before the panel switches, so we can re-query the right element
  // after the form closes and the original content is back in the DOM.
  //
  // When the editor is opened from the verse toolbar, the toolbar itself hides
  // while the form is open (isDraftingNewAnnotation hides it), so the trigger
  // button is gone by mount time too. editorReturnFocus is "verse-toolbar" for
  // this case, and the cleanup re-queries: on cancel the toolbar reappears and
  // the Note button can be focused; on save the verse number is now annotated.
  useEffect(() => {
    const externalTrigger =
      document.activeElement !== document.body
        ? (document.activeElement as HTMLElement)
        : null;
    const returnFocus = annotations.editorReturnFocus;
    // Read when the form closes, not now: a new note's verses are filled in
    // from the reader's selection just after the form mounts, and the editing
    // draft is cleared by then. Remembered from the latest render instead.
    const getVerseNums = () => verseNumsRef.current;
    // Closing the form can leave focus on the body or parked on a plain panel
    // container; neither is a choice the user made. A control they landed on
    // (a button, a field) is, and is left alone.
    const focusIsOnAControl = () => {
      const active = document.activeElement;
      return (
        !!active &&
        active !== document.body &&
        active.isConnected &&
        active.matches(
          'a[href], button, input, select, textarea, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="menuitem"]'
        )
      );
    };
    // The Discover list is rebuilt after the form closes, so its buttons can
    // be a few frames late. Retry until one turns up, unless the user has
    // moved focus somewhere in the meantime.
    const focusWhenPresent = (
      find: () => HTMLElement | null,
      fallback?: () => HTMLElement | null
    ) => {
      let framesLeft = 30;
      const attempt = () => {
        if (focusIsOnAControl()) return;
        const target =
          find() ?? (framesLeft <= 0 ? (fallback?.() ?? null) : null);
        if (target) {
          target.focus({ preventScroll: true });
        } else if (framesLeft-- > 0) {
          requestAnimationFrame(attempt);
        }
      };
      attempt();
    };
    return () => {
      requestAnimationFrame(() => {
        // Save, Cancel, Back and Escape all remove the focused control, which
        // leaves focus on the body. If focus is somewhere else, the form was
        // closed by a click elsewhere (another tab or Discover view), and
        // pulling focus away from what the user chose would be wrong.
        if (focusIsOnAControl()) return;
        if (returnFocus?.kind === "create") {
          focusWhenPresent(() =>
            document.querySelector<HTMLElement>(".sb-dcp-create-btn")
          );
        } else if (returnFocus?.kind === "row") {
          requestRowFocus(returnFocus.id);
        } else if (returnFocus?.kind === "verse-toolbar") {
          // Cancel: verse toolbar reappears (selection still active) → Note button
          const noteBtn = document.querySelector<HTMLElement>(
            '[data-verse-tool-id="annotate-verse"] .sb-verse-toolbar-action'
          );
          if (noteBtn) {
            noteBtn.focus({ preventScroll: true });
            return;
          }
          // Save: toolbar gone. The note's verse number becomes a focusable
          // button once the saved note reaches the reader, which can be a few
          // frames after the form closes, so retry briefly. Look in the tab
          // the note was started from first (with two tabs open, the same
          // verse number exists in both), then the whole page. If the number
          // never turns up, land on the verse itself rather than the page top.
          const tabEl = returnFocus.tabId
            ? Array.from(
                document.querySelectorAll<HTMLElement>("[data-tab-id]")
              ).find((el) => el.dataset.tabId === returnFocus.tabId)
            : undefined;
          const scopes: ParentNode[] = tabEl ? [tabEl, document] : [document];
          const verseNums = getVerseNums();
          const find = (selector: (vn: number) => string) => {
            for (const scope of scopes) {
              for (const vn of verseNums) {
                const el = scope.querySelector<HTMLElement>(selector(vn));
                if (el) return el;
              }
            }
            return null;
          };
          focusWhenPresent(
            () =>
              find(
                (vn) => `[data-verse-number="${vn}"] .sb-verse-number-annotated`
              ),
            () => find((vn) => `.sb-verse[data-verse-number="${vn}"]`)
          );
        } else if (externalTrigger?.isConnected) {
          externalTrigger.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  // Escape cancels without saving — but only when focus is inside this form.
  // Listening on the form root (not window) means an Escape pressed in a
  // search panel, chat panel, or context menu that is overlaid on top of
  // the reader does NOT also discard the note being written here.
  useEffect(() => {
    const root = formRootRef.current;
    if (!root) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && !savingRef.current) {
        e.preventDefault();
        annotations.cancelEditingAnnotation();
      }
    };
    root.addEventListener("keydown", handleKeyDown);
    return () => root.removeEventListener("keydown", handleKeyDown);
  }, []);

  if (!editing) {
    return null;
  }

  const verseNumbers = annotationVerseNumbers(editing);
  const chapterData =
    verseNumbers.length > 0 ? findAnnotationChapterData(editing, tabs) : null;
  const verseReference =
    verseNumbers.length > 0
      ? `${annotationBookName(editing, tabs)} ${editing.chapterNumber}:${formatAnnotationVerseNumbers(verseNumbers)}`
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
      ref={formRootRef}
      title={
        <CreateAnnotationTitle
          annotations={annotations}
          editing={editing}
          tabs={tabs}
          parent={parent}
          login={login}
        />
      }
      onClose={onClose}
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
            <p className="sb-annotation-verse-quote-text">{verseQuoteText}</p>
          ) : null}
        </div>
      ) : null}

      {replyTo && (
        <span className="sb-reply-editor-label">
          {t("your-reply", { defaultValue: "Your reply" })}
        </span>
      )}

      <Suspense
        fallback={
          <div
            className="sb-text-input sb-annotation-editor sb-annotation-editor--loading"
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

      {error ? <p className="sb-playlist-add-error">{error}</p> : null}

      <div className="sb-annotation-form-actions">
        <Button
          className="sb-reading-plans-back"
          onClick={() => {
            annotations.cancelEditingAnnotation();
          }}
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
            : replyTo
              ? t("reply", { defaultValue: "Reply" })
              : t("save", { defaultValue: "Save" })}
        </Button>
      </div>
    </DiscoverPanelLayout>
  );
}
