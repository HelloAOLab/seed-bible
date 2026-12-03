import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import { Editor, Extension, type FocusPosition } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "./TextAlign";
import VerseReferenceMark from "./VerseReferenceMark";
import "./TipTapEditor.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import { MaterialIcon } from "../icons";
import { handleHorizontalListKeyNav } from "../../app/keyboardNav";

export interface TipTapEditorProps {
  className?: string;
  /** HTML the editor starts with, e.g. when editing an existing item. */
  initialContent?: string;
  /** Receives the editor instance once it's ready, and null when torn down. */
  onEditor: (editor: Editor | null) => void;
  /** Called whenever the editor transitions between empty and non-empty. */
  onEmptyChange: (isEmpty: boolean) => void;
  /**
   * Cmd+Enter on Mac / Ctrl+Enter on Windows and Linux. Enter alone still
   * inserts a new line (TipTap's default). Unset in editors that should ignore
   * the shortcut, such as the playlist text item composer.
   */
  onModEnter?: () => void;
  /**
   * Where to put the caret when the editor mounts. Unset (or false) leaves
   * it unfocused so a nearby field, such as a playlist item title, can keep
   * focus.
   */
  autofocus?: FocusPosition;
}

/**
 * The TipTap editor itself, built directly on `@tiptap/core`. It's loaded
 * lazily (see `TextItemInput`) so the TipTap bundle stays out of the initial
 * download and only arrives when the user actually opens the text editor. The
 * editor instance is handed up to the parent, which owns reading and clearing
 * its contents.
 */
export default function TipTapEditor(props: TipTapEditorProps) {
  const {
    className,
    initialContent,
    onEditor,
    onEmptyChange,
    onModEnter,
    autofocus = false,
  } = props;
  const elementRef = useRef<HTMLDivElement>(null);
  // Captured once so the mount-only effect starts the editor with this content
  // without re-creating it if the prop identity changes.
  const initialContentRef = useRef(initialContent);
  const autofocusRef = useRef(autofocus);
  // Rendered so the menu bar can appear once the editor is ready; the parent
  // still receives the instance through `onEditor`.
  const [editor, setEditor] = useState<Editor | null>(null);

  // Keep the latest callbacks in refs so the editor — created once on mount —
  // always calls through to the current props without being re-created.
  const onEditorRef = useRef(onEditor);
  onEditorRef.current = onEditor;
  const onEmptyChangeRef = useRef(onEmptyChange);
  onEmptyChangeRef.current = onEmptyChange;
  const onModEnterRef = useRef(onModEnter);
  onModEnterRef.current = onModEnter;

  // Mount the editor on the client only; the server renders an empty container,
  // so there's no DOM to hydrate and no mismatch.
  useEffect(() => {
    if (!elementRef.current) {
      return;
    }
    const editor = new Editor({
      element: elementRef.current,
      content: initialContentRef.current,
      extensions: [
        StarterKit,
        Underline,
        TextAlign.configure({ types: ["heading", "paragraph"] }),
        VerseReferenceMark,
        Extension.create({
          name: "modEnter",
          addKeyboardShortcuts() {
            return {
              // TipTap's `Mod` is Cmd on Apple platforms and Ctrl elsewhere.
              "Mod-Enter": () => {
                const handler = onModEnterRef.current;
                if (!handler) {
                  return false;
                }
                handler();
                return true;
              },
            };
          },
        }),
      ],
      onUpdate: ({ editor }) => onEmptyChangeRef.current(editor.isEmpty),
    });
    const autofocusPosition = autofocusRef.current;
    if (autofocusPosition !== false && autofocusPosition != null) {
      editor.commands.focus(autofocusPosition, { scrollIntoView: false });
    }
    onEditorRef.current(editor);
    setEditor(editor);
    return () => {
      onEditorRef.current(null);
      setEditor(null);
      editor.destroy();
    };
  }, []);

  // Focusing with `scrollIntoView: false` keeps the surrounding page still,
  // but where the content area scrolls on its own (a height-capped box) a long
  // note would open on its top lines with the cursor out of sight below, so
  // that box alone is scrolled to the end. Not at mount: the toolbar renders
  // only once `editor` is set and shortens the box, which would push the last
  // lines back out of view, and TipTap places the caret on the next frame.
  useEffect(() => {
    const scroller = elementRef.current;
    if (!editor || autofocusRef.current !== "end" || !scroller) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      scroller.scrollTop = scroller.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  return (
    <div className={className}>
      <EditorMenuBar editor={editor} />
      <div ref={elementRef} className="sb-editor-content" />
    </div>
  );
}

/**
 * Formatting toolbar for the editor. Re-renders on every editor transaction so
 * each button reflects the current selection's active marks and alignment.
 *
 * The toolbar is a single Tab stop (roving-tabindex pattern): only one button
 * has tabIndex=0 at a time, and ArrowLeft/ArrowRight (plus Home/End) move
 * between buttons. Tab exits the toolbar in one press.
 */
function EditorMenuBar({ editor }: { editor: Editor | null }) {
  const { t } = useI18n();
  // Bump on each transaction to re-read `isActive` for the current selection.
  const [, setVersion] = useState(0);
  // Index (0–6) of the button that owns tabIndex=0. Starts on Bold.
  const [rovingIndex, setRovingIndex] = useState(0);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editor) {
      return;
    }
    const update = () => setVersion((version) => version + 1);
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  }, [editor]);

  if (!editor) {
    return null;
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    // Up/Down have no role in a horizontal toolbar. Swallow them so they don't
    // bubble to the page-level handler that opens the search panel on ArrowUp.
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      return;
    }
    if (handleHorizontalListKeyNav(event, toolbarRef.current)) {
      // Sync rovingIndex to whichever button just received focus.
      const toolbar = toolbarRef.current;
      if (!toolbar) return;
      const buttons = Array.from(
        toolbar.querySelectorAll<HTMLElement>("button:not([disabled])")
      );
      const newIndex = buttons.indexOf(document.activeElement as HTMLElement);
      if (newIndex >= 0) setRovingIndex(newIndex);
    }
  };

  // Keeps rovingIndex in sync when a button gains focus from the keyboard or
  // assistive tech. onFocusIn (not onFocus) is used so the event bubbles on
  // plain Preact without relying on preact/compat's synthetic-event mapping.
  const handleFocusIn = (event: FocusEvent) => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !(event.target instanceof HTMLButtonElement)) return;
    const buttons = Array.from(
      toolbar.querySelectorAll<HTMLElement>("button:not([disabled])")
    );
    const index = buttons.indexOf(event.target);
    if (index >= 0) setRovingIndex(index);
  };

  // Flat button index used for the roving-tabindex calculation below.
  // nextTabIndex() increments it; makeSelectHandler() captures the same value
  // for the click callback — JSX evaluates props left-to-right, so calling
  // makeSelectHandler() right after nextTabIndex() captures the correct index.
  let buttonIndex = -1;
  const nextTabIndex = () => {
    buttonIndex += 1;
    return buttonIndex === rovingIndex ? 0 : -1;
  };
  // Returns a stable-enough callback that moves the Tab stop to this button
  // when it is clicked (mousedown keeps focus in the editor, so focusin never
  // fires on a click; onSelect on the button is the only reliable signal).
  const makeSelectHandler = () => {
    const i = buttonIndex;
    return () => setRovingIndex(i);
  };

  return (
    <div
      ref={toolbarRef}
      className="sb-editor-toolbar"
      role="toolbar"
      aria-label={t("editor-toolbar-label", { defaultValue: "Formatting" })}
      onKeyDown={handleKeyDown}
      onFocusIn={handleFocusIn}
    >
      <div className="sb-editor-toolbar-group">
        <MenuButton
          icon="format_bold"
          label={t("editor-format-bold", { defaultValue: "Bold" })}
          active={editor.isActive("bold")}
          onClick={() => editor.chain().focus().toggleBold().run()}
          tabIndex={nextTabIndex()}
          onSelect={makeSelectHandler()}
        />
        <MenuButton
          icon="format_italic"
          label={t("editor-format-italic", { defaultValue: "Italic" })}
          active={editor.isActive("italic")}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          tabIndex={nextTabIndex()}
          onSelect={makeSelectHandler()}
        />
        <MenuButton
          icon="format_underlined"
          label={t("editor-format-underline", { defaultValue: "Underline" })}
          active={editor.isActive("underline")}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          tabIndex={nextTabIndex()}
          onSelect={makeSelectHandler()}
        />
      </div>
      <div className="sb-editor-toolbar-group">
        <MenuButton
          icon="format_align_left"
          label={t("editor-align-left", { defaultValue: "Align left" })}
          active={editor.isActive({ textAlign: "left" })}
          onClick={() => editor.chain().focus().setTextAlign("left").run()}
          tabIndex={nextTabIndex()}
          onSelect={makeSelectHandler()}
        />
        <MenuButton
          icon="format_align_center"
          label={t("editor-align-center", { defaultValue: "Align center" })}
          active={editor.isActive({ textAlign: "center" })}
          onClick={() => editor.chain().focus().setTextAlign("center").run()}
          tabIndex={nextTabIndex()}
          onSelect={makeSelectHandler()}
        />
        <MenuButton
          icon="format_align_right"
          label={t("editor-align-right", { defaultValue: "Align right" })}
          active={editor.isActive({ textAlign: "right" })}
          onClick={() => editor.chain().focus().setTextAlign("right").run()}
          tabIndex={nextTabIndex()}
          onSelect={makeSelectHandler()}
        />
        <MenuButton
          icon="format_align_justify"
          label={t("editor-align-justify", { defaultValue: "Justify" })}
          active={editor.isActive({ textAlign: "justify" })}
          onClick={() => editor.chain().focus().setTextAlign("justify").run()}
          tabIndex={nextTabIndex()}
          onSelect={makeSelectHandler()}
        />
      </div>
    </div>
  );
}

interface MenuButtonProps {
  icon: string;
  label: string;
  active: boolean;
  onClick: () => void;
  tabIndex: number;
  /** Called on click to move the roving Tab stop to this button. */
  onSelect: () => void;
}

function MenuButton({
  icon,
  label,
  active,
  onClick,
  tabIndex,
  onSelect,
}: MenuButtonProps) {
  return (
    <TooltipTrigger>
      <button
        type="button"
        className={
          "sb-editor-toolbar-button" +
          (active ? " sb-editor-toolbar-button--active" : "")
        }
        onClick={() => {
          // Move the Tab stop to this button so Shift+Tab after a mouse click
          // returns to the button the user last interacted with.
          onSelect();
          onClick();
        }}
        // Keep focus in the document (the editor) so the command applies to the
        // current selection rather than blurring it away.
        onMouseDown={(event) => event.preventDefault()}
        aria-label={label}
        aria-pressed={active}
        tabIndex={tabIndex}
      >
        <MaterialIcon>{icon}</MaterialIcon>
      </button>
    </TooltipTrigger>
  );
}
