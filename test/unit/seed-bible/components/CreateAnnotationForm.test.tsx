import { render } from "preact";
import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { CreateAnnotationForm } from "@packages/seed-bible/seed-bible/components/CreateAnnotationForm/CreateAnnotationForm";
import type {
  Annotation,
  AnnotationsManager,
} from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { TabsManager } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { TranslationBookChapter } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        let str = (options?.defaultValue as string | undefined) ?? key;
        for (const [optionKey, value] of Object.entries(options ?? {})) {
          if (optionKey === "defaultValue") continue;
          str = str.replaceAll(`{{${optionKey}}}`, String(value));
        }
        return str;
      },
      language: "en",
    }),
  };
});

vi.mock("@packages/seed-bible/seed-bible/managers/Sanitization", () => ({
  sanitize: vi.fn(async (html: string) => html),
  setSafeHtml: vi.fn(async (html: string, element: HTMLElement) => {
    element.innerHTML = html;
  }),
}));

/**
 * A minimal stand-in for the live TipTap `Editor` instance, mirroring the
 * approach in `TextItemInput.test.tsx`: `CreateAnnotationForm` lazily loads
 * the real `TipTapEditor`, so this replaces that module entirely.
 */
let fakeEditor:
  | {
      isEmpty: boolean;
      getHTML: () => string;
    }
  | undefined;
let latestOnEmptyChange: ((isEmpty: boolean) => void) | null = null;
let latestOnModEnter: (() => void) | undefined;
let latestAutofocus: unknown;

vi.mock(
  "@packages/seed-bible/seed-bible/components/TipTapEditor/TipTapEditor",
  () => ({
    default: (props: {
      initialContent?: string;
      autofocus?: unknown;
      onEditor: (editor: NonNullable<typeof fakeEditor>) => void;
      onEmptyChange: (isEmpty: boolean) => void;
      onModEnter?: () => void;
    }) => {
      latestOnEmptyChange = props.onEmptyChange;
      latestOnModEnter = props.onModEnter;
      latestAutofocus = props.autofocus;
      if (!fakeEditor) {
        fakeEditor = {
          isEmpty: !props.initialContent,
          getHTML: () => "<p>Great verse</p>",
        };
      }
      // Mirror TipTapEditor and PlainTextAnnotationEditor: report the editor
      // instance from an effect, not synchronously during render.
      const editor = fakeEditor;
      const onEditor = props.onEditor;
      useEffect(() => {
        onEditor(editor);
        return () => {
          onEditor(null as unknown as NonNullable<typeof fakeEditor>);
        };
      }, []);
      return <div className="stub-tiptap-editor" />;
    },
  })
);

/** Simulates the user typing into the (stubbed) editor. */
function typeIntoEditor() {
  fakeEditor!.isEmpty = false;
  latestOnEmptyChange?.(false);
}

/**
 * Waits for the lazily-loaded TipTap editor to mount. Preact's `lazy()`
 * resolves the dynamic import and schedules a re-render on a real timer
 * tick, not just microtasks, so this needs an actual `setTimeout`.
 */
async function flushLazyLoad() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function flushSave() {
  await Promise.resolve();
  await Promise.resolve();
}

function createAnnotation(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: "ann-1",
    bookId: "GEN",
    chapterNumber: 1,
    verseNumber: null,
    endVerseNumber: null,
    data: { type: "comment", html: "" },
    ...overrides,
  };
}

function createMockAnnotationsManager(editing: Annotation | null) {
  const editingAnnotation = signal(editing);
  const saveEditingAnnotation = vi.fn().mockResolvedValue(undefined);
  const cancelEditingAnnotation = vi.fn();
  const setAnnotationEditorDirtyCheck = vi.fn();
  const annotations = {
    editingAnnotation,
    saveEditingAnnotation,
    cancelEditingAnnotation,
    setAnnotationEditorDirtyCheck,
  } as unknown as AnnotationsManager;
  return {
    annotations,
    saveEditingAnnotation,
    cancelEditingAnnotation,
    setAnnotationEditorDirtyCheck,
  };
}

function createChapterVerse(number: number, text: string) {
  return { type: "verse", number, content: [text] };
}

function createChapterData(
  overrides: { bookId?: string; chapterNumber?: number; verses?: number[] } = {}
): TranslationBookChapter {
  const { bookId = "GEN", chapterNumber = 1, verses = [1, 2, 3] } = overrides;
  return {
    translation: { id: "engwebp" },
    book: { id: bookId, name: "Genesis", commonName: "Genesis" },
    chapter: {
      number: chapterNumber,
      content: verses.map((n) => createChapterVerse(n, `Verse ${n} text.`)),
      footnotes: [],
    },
  } as unknown as TranslationBookChapter;
}

function createMockTabsManager(
  chapterData: TranslationBookChapter | null = null,
  translationBooks: { books: { id: string; name: string }[] } | null = null
): TabsManager {
  return {
    tabs: signal(
      chapterData
        ? [
            {
              id: "tab-1",
              readingState: {
                chapterData: signal(chapterData),
                translationBooks: signal(translationBooks),
              },
            },
          ]
        : []
    ),
    selectedTabId: signal("tab-1"),
  } as unknown as TabsManager;
}

function createMockLoginManager(): LoginManager {
  return {
    userId: signal<string | null>(null),
    getUserProfile: vi.fn().mockResolvedValue({}),
  } as unknown as LoginManager;
}

describe("CreateAnnotationForm", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    fakeEditor = undefined;
    latestOnEmptyChange = null;
    latestOnModEnter = undefined;
    latestAutofocus = undefined;
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders nothing when there is no annotation being edited", async () => {
    const { annotations } = createMockAnnotationsManager(null);
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    expect(container.innerHTML).toBe("");
  });

  describe("replying", () => {
    const reply = createAnnotation({
      id: "reply-draft",
      verseNumber: 2,
      data: {
        type: "comment",
        html: "",
        replyTo: "parent",
        userId: "user-1",
      },
    });
    const parentBy = (userId: string) =>
      createAnnotation({
        id: "parent",
        verseNumber: 2,
        data: { type: "comment", html: "<p>The parent note</p>", userId },
      });

    async function renderReply(visibleNotes: Annotation[], draft = reply) {
      const mock = createMockAnnotationsManager(draft);
      Object.assign(mock.annotations, {
        visibleAnnotationsForChapter: () => visibleNotes,
      });
      const login = {
        userId: signal<string | null>("user-1"),
        getUserProfile: vi.fn().mockResolvedValue({ name: "Ana" }),
      } as unknown as LoginManager;
      await act(async () => {
        render(
          <CreateAnnotationForm
            annotations={mock.annotations}
            tabs={createMockTabsManager(createChapterData())}
            toast={vi.fn()}
            onClose={vi.fn()}
            login={login}
          />,
          container
        );
        await flushLazyLoad();
      });
    }

    const headerTitle = () =>
      container.querySelector(".sb-discover-panel-header .sb-discover-title")
        ?.textContent;

    it("names the author of the note being answered, and shows that note", async () => {
      await renderReply([parentBy("friend-user")]);

      expect(headerTitle()).toBe("Reply to Ana");
      const preview = container.querySelector(".sb-reply-parent-preview");
      expect(
        preview?.querySelector(".sb-annotation-item-preview")?.textContent
      ).toBe("The parent note");
      expect(
        preview?.querySelector(".sb-annotation-comment-author-name")
          ?.textContent
      ).toBe("Ana");
      expect(
        container.querySelector(".sb-settings-save-button")?.textContent
      ).toBe("Reply");
    });

    it("is just 'Reply' when answering your own note", async () => {
      await renderReply([parentBy("user-1")]);

      expect(headerTitle()).toBe("Reply");
    });

    it("is just 'Reply', with nothing quoted, when the note being answered is no longer shown", async () => {
      await renderReply([]);

      expect(headerTitle()).toBe("Reply");
      expect(container.querySelector(".sb-reply-parent-preview")).toBeNull();
    });

    it("names the author the reply itself records when the note being answered isn't loaded", async () => {
      await renderReply([], {
        ...reply,
        data: { ...reply.data, replyToUserId: "friend-user" },
      });

      expect(headerTitle()).toBe("Reply to Ana");
      expect(container.querySelector(".sb-reply-parent-preview")).toBeNull();
    });

    it("shows the reply being answered, not the thread's note, when replying to a reply", async () => {
      const friendReply = createAnnotation({
        id: "friend-reply",
        verseNumber: 2,
        data: {
          type: "comment",
          html: "<p>The friend's reply</p>",
          replyTo: "parent",
          userId: "friend-user",
        },
      });
      await renderReply([parentBy("user-1"), friendReply], {
        ...reply,
        data: {
          ...reply.data,
          replyToUserId: "user-1",
          replyToReply: "friend-reply",
          replyToReplyUserId: "friend-user",
        },
      });

      expect(headerTitle()).toBe("Reply to Ana");
      expect(
        container.querySelector(
          ".sb-reply-parent-preview .sb-annotation-item-preview"
        )?.textContent
      ).toBe("The friend's reply");
    });
  });

  describe("header", () => {
    async function renderForm(
      editing: Annotation,
      tabs = createMockTabsManager(
        createChapterData({ chapterNumber: editing.chapterNumber })
      ),
      onClose: () => void = vi.fn()
    ) {
      const mock = createMockAnnotationsManager(editing);
      await act(async () => {
        render(
          <CreateAnnotationForm
            annotations={mock.annotations}
            tabs={tabs}
            login={createMockLoginManager()}
            toast={vi.fn()}
            onClose={onClose}
          />,
          container
        );
        await flushLazyLoad();
      });
      return mock;
    }

    function headerTitle() {
      return container.querySelector(
        ".sb-discover-panel-header .sb-discover-title"
      )?.textContent;
    }

    it("shows 'Annotate {book} {chapter}' when no verses are selected", async () => {
      await renderForm(createAnnotation({ chapterNumber: 3 }));

      expect(headerTitle()).toBe("Annotate Genesis 3");
    });

    it("shows 'Annotate {book} {chapter}:{verse}' when a single verse is selected", async () => {
      await renderForm(createAnnotation({ chapterNumber: 3, verseNumber: 5 }));

      expect(headerTitle()).toBe("Annotate Genesis 3:5");
    });

    it("shows 'Annotate {book} {chapter}:{verse}-{endVerse}' when a range is selected", async () => {
      await renderForm(
        createAnnotation({
          chapterNumber: 3,
          verseNumber: 3,
          endVerseNumber: 5,
        })
      );

      expect(headerTitle()).toBe("Annotate Genesis 3:3-5");
    });

    it("shows a range plus a non-contiguous verse when the selection has a gap", async () => {
      await renderForm(
        createAnnotation({
          chapterNumber: 3,
          verseNumber: 3,
          endVerseNumber: 7,
          verseNumbers: [3, 4, 5, 7],
        })
      );

      expect(headerTitle()).toBe("Annotate Genesis 3:3-5,7");
    });

    it("names the book from the translation's book list while the chapter is still downloading", async () => {
      // The reader has moved on to John 5, but its loaded chapter is still
      // the Genesis 1 it just left.
      await renderForm(
        createAnnotation({ bookId: "JHN", chapterNumber: 5 }),
        createMockTabsManager(createChapterData(), {
          books: [{ id: "JHN", name: "John" }],
        })
      );

      expect(headerTitle()).toBe("Annotate John 5");
    });

    it("goes back from the back button", async () => {
      const { cancelEditingAnnotation } = await renderForm(createAnnotation());

      act(() => {
        container
          .querySelector(".sb-discover-panel-header .sb-icon-button")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(cancelEditingAnnotation).toHaveBeenCalledTimes(1);
    });

    it("closes the pane from the close button", async () => {
      const onClose = vi.fn();
      await renderForm(createAnnotation(), undefined, onClose);

      act(() => {
        container
          .querySelector(".sb-discover-panel-header-close")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("registers a dirty check while mounted and clears it on unmount", async () => {
    const { annotations, setAnnotationEditorDirtyCheck } =
      createMockAnnotationsManager(
        createAnnotation({ data: { type: "comment", html: "<p>Saved</p>" } })
      );
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          toast={vi.fn()}
          login={createMockLoginManager()}
        />,
        container
      );
      await flushLazyLoad();
    });

    expect(setAnnotationEditorDirtyCheck).toHaveBeenCalled();
    const check = setAnnotationEditorDirtyCheck.mock.calls.find(
      (call) => typeof call[0] === "function"
    )?.[0];
    expect(typeof check).toBe("function");
    // Untouched editor matches the baseline snapshot taken on mount.
    expect(check!()).toBe(false);
    // Mutate the stub the same way TipTap would after typing.
    fakeEditor!.getHTML = () => "<p>Changed</p>";
    expect(check!()).toBe(true);

    await act(async () => {
      render(null, container);
    });
    expect(setAnnotationEditorDirtyCheck).toHaveBeenLastCalledWith(null);
  });

  it("detects typing as dirty on a second open, after the editor code is already loaded", async () => {
    // First open: lazily loads the editor; baseline seeds from onEditor.
    const { annotations, setAnnotationEditorDirtyCheck } =
      createMockAnnotationsManager(
        createAnnotation({
          id: "ann-first",
          data: { type: "comment", html: "" },
        })
      );
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          toast={vi.fn()}
          login={createMockLoginManager()}
        />,
        container
      );
      await flushLazyLoad();
    });

    // Switch to a second note — editor code is already loaded, so the editor
    // mounts immediately and its effect runs before the form's effect.
    annotations.editingAnnotation.value = createAnnotation({
      id: "ann-second",
      data: { type: "comment", html: "" },
    });
    await act(async () => {
      await flushLazyLoad();
    });

    const check = setAnnotationEditorDirtyCheck.mock.calls
      .filter((call) => typeof call[0] === "function")
      .at(-1)?.[0];
    expect(typeof check).toBe("function");
    // Fresh note: untouched editor should report clean.
    expect(check!()).toBe(false);
    // User types something into the second note.
    fakeEditor!.getHTML = () => "<p>Draft on second note</p>";
    // Must report dirty — this was broken before the fix.
    expect(check!()).toBe(true);
  });

  it("disables Save while the editor is empty, and enables it once typed", async () => {
    const { annotations } = createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    const saveButton = container.querySelector(
      ".sb-settings-save-button"
    ) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    act(() => {
      typeIntoEditor();
    });
    expect(saveButton.disabled).toBe(false);
  });

  it("Save writes the sanitized HTML into the draft, then saves", async () => {
    const { annotations, saveEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();
    const toast = vi.fn();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={toast}
        />,
        container
      );
      await flushLazyLoad();
    });

    act(() => {
      typeIntoEditor();
    });

    const saveButton = container.querySelector(
      ".sb-settings-save-button"
    ) as HTMLButtonElement;
    await act(async () => {
      saveButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushSave();
    });

    expect(saveEditingAnnotation).toHaveBeenCalledTimes(1);
    expect(annotations.editingAnnotation.value?.data.html).toBe(
      "<p>Great verse</p>"
    );
    expect(toast).toHaveBeenCalledWith("Annotation saved");
  });

  it("Cancel calls cancelEditingAnnotation", async () => {
    const { annotations, cancelEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    const cancelButton = container.querySelector(
      ".sb-reading-plans-back"
    ) as HTMLButtonElement;
    act(() => {
      cancelButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(cancelEditingAnnotation).toHaveBeenCalledTimes(1);
  });

  it("shows the verse reference and quoted text when the annotated chapter is open in a tab", async () => {
    const { annotations } = createMockAnnotationsManager(
      createAnnotation({ verseNumbers: [2, 3] })
    );
    const tabs = createMockTabsManager(createChapterData());

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    const reference = container.querySelector(
      ".sb-annotation-verse-quote-reference"
    );
    const text = container.querySelector(".sb-annotation-verse-quote-text");
    expect(reference?.textContent).toBe("Genesis 1:2-3");
    expect(text?.textContent).toBe("Verse 2 text. Verse 3 text.");
  });

  it("shows the reference only when no open tab has the annotated chapter loaded", async () => {
    const { annotations } = createMockAnnotationsManager(
      createAnnotation({ verseNumbers: [2, 3] })
    );
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    const reference = container.querySelector(
      ".sb-annotation-verse-quote-reference"
    );
    const text = container.querySelector(".sb-annotation-verse-quote-text");
    expect(reference?.textContent).toBe("GEN 1:2-3");
    expect(text).toBeNull();
  });

  it("renders no quote box for a whole-chapter annotation", async () => {
    const { annotations } = createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager(createChapterData());

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    expect(container.querySelector(".sb-annotation-verse-quote")).toBeNull();
  });

  it("Cmd/Ctrl+Enter saves the annotation the same way the Save button does", async () => {
    const { annotations, saveEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();
    const toast = vi.fn();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={toast}
        />,
        container
      );
      await flushLazyLoad();
    });

    act(() => {
      typeIntoEditor();
    });

    expect(latestOnModEnter).toBeTypeOf("function");
    await act(async () => {
      latestOnModEnter?.();
      await flushSave();
    });

    expect(saveEditingAnnotation).toHaveBeenCalledTimes(1);
    expect(annotations.editingAnnotation.value?.data.html).toBe(
      "<p>Great verse</p>"
    );
    expect(toast).toHaveBeenCalledWith("Annotation saved");
  });

  it("Cmd/Ctrl+Enter does not save while the editor is empty", async () => {
    const { annotations, saveEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();
    const toast = vi.fn();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={toast}
        />,
        container
      );
      await flushLazyLoad();
    });

    await act(async () => {
      latestOnModEnter?.();
      await flushSave();
    });

    expect(saveEditingAnnotation).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("Cmd/Ctrl+Enter saves only once when invoked twice before the first save settles", async () => {
    const { annotations, saveEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();
    const toast = vi.fn();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={toast}
        />,
        container
      );
      await flushLazyLoad();
    });

    act(() => {
      typeIntoEditor();
    });

    await act(async () => {
      // Two Mod+Enter events in the same turn — second lands during the
      // await sanitize(...) window, before React can re-render from setSaving.
      latestOnModEnter?.();
      latestOnModEnter?.();
      await flushSave();
    });

    expect(saveEditingAnnotation).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("shows an error and does not toast when save fails", async () => {
    const { annotations, saveEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    saveEditingAnnotation.mockRejectedValue(new Error("nope"));
    const tabs = createMockTabsManager();
    const toast = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={toast}
        />,
        container
      );
      await flushLazyLoad();
    });

    act(() => {
      typeIntoEditor();
    });

    const saveButton = container.querySelector(
      ".sb-settings-save-button"
    ) as HTMLButtonElement;
    await act(async () => {
      saveButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushSave();
    });

    expect(toast).not.toHaveBeenCalled();
    expect(container.querySelector(".sb-playlist-add-error")?.textContent).toBe(
      "Couldn't save the annotation."
    );
    expect(saveButton.disabled).toBe(false);
    expect(saveButton.textContent).toBe("Save");
  });

  it("labels the Save button with the platform save shortcut", async () => {
    const { annotations } = createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    const saveButton = container.querySelector(
      ".sb-settings-save-button"
    ) as HTMLButtonElement;
    const isMac = /Mac/.test(navigator.platform);
    expect(saveButton.getAttribute("aria-keyshortcuts")).toBe(
      isMac ? "Meta+Enter" : "Control+Enter"
    );
    expect(saveButton.title).toBe(
      isMac ? "Save (⌘Enter)" : "Save (Ctrl+Enter)"
    );
  });

  it("cancels editing when Escape is pressed", async () => {
    const { annotations, cancelEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          toast={vi.fn()}
          login={createMockLoginManager()}
        />,
        container
      );
      await flushLazyLoad();
    });

    // The Escape listener is scoped to the form root so only keypresses inside
    // the form cancel it — not an Escape from an overlaid search/chat panel.
    act(() => {
      container
        .querySelector<HTMLElement>(".sb-discover-panel-layout")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        );
    });

    expect(cancelEditingAnnotation).toHaveBeenCalledTimes(1);
  });

  it("does not cancel on Escape while saving", async () => {
    const { annotations, cancelEditingAnnotation } =
      createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          toast={vi.fn()}
          login={createMockLoginManager()}
        />,
        container
      );
      await flushLazyLoad();
    });

    // Flush the empty-change state so the save button is enabled.
    act(() => {
      typeIntoEditor();
    });
    // Start a save so savingRef is set before Escape fires.
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".sb-settings-save-button")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    act(() => {
      container
        .querySelector<HTMLElement>(".sb-discover-panel-layout")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        );
    });

    expect(cancelEditingAnnotation).not.toHaveBeenCalled();
  });

  it("returns focus to the trigger element when the form closes", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(
      (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      }
    );

    const trigger = document.createElement("button");
    trigger.textContent = "Open annotation";
    document.body.appendChild(trigger);
    trigger.focus();

    const { annotations } = createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          toast={vi.fn()}
          login={createMockLoginManager()}
        />,
        container
      );
      await flushLazyLoad();
    });

    // Unmount the form — DiscoverPane removes it when editingAnnotation becomes
    // null; focus return runs in the cleanup, not in an effect watching the signal.
    act(() => {
      render(null, container);
    });

    expect(document.activeElement).toBe(trigger);
    trigger.remove();
    vi.restoreAllMocks();
  });

  describe("focus when the form closes", () => {
    const added: HTMLElement[] = [];

    // Stands in for a control that exists on the page once the form is gone
    // (the Discover panel's Create button, a note's ⋮ button, ...).
    function addButton(attrs: {
      className?: string;
      wrapperAttrs?: Record<string, string>;
    }): HTMLButtonElement {
      const parent = document.createElement("div");
      for (const [key, value] of Object.entries(attrs.wrapperAttrs ?? {})) {
        parent.setAttribute(key, value);
      }
      const button = document.createElement("button");
      if (attrs.className) button.className = attrs.className;
      parent.appendChild(button);
      document.body.appendChild(parent);
      added.push(parent);
      return button;
    }

    async function mountThenClose(
      returnFocus: AnnotationsManager["editorReturnFocus"],
      whileOpen?: () => void
    ) {
      vi.spyOn(window, "requestAnimationFrame").mockImplementation(
        (callback: FrameRequestCallback) => {
          callback(0);
          return 1;
        }
      );
      const { annotations } = createMockAnnotationsManager(createAnnotation());
      Object.assign(annotations, { editorReturnFocus: returnFocus });
      await act(async () => {
        render(
          <CreateAnnotationForm
            onClose={vi.fn()}
            annotations={annotations}
            tabs={createMockTabsManager()}
            toast={vi.fn()}
            login={createMockLoginManager()}
          />,
          container
        );
        await flushLazyLoad();
      });
      whileOpen?.();
      act(() => {
        render(null, container);
      });
    }

    afterEach(() => {
      added.splice(0).forEach((element) => element.remove());
    });

    it("goes to the Create button when the form was opened from it", async () => {
      const create = addButton({ className: "sb-dcp-create-btn" });
      await mountThenClose({ kind: "create" });
      expect(document.activeElement).toBe(create);
    });

    it("goes to the edited note's ⋮ button when opened from a row's Edit", async () => {
      const other = addButton({
        className: "sb-annotation-item-menu",
        wrapperAttrs: { "data-annotation-id": "ann-2" },
      });
      const menu = addButton({
        className: "sb-annotation-item-menu",
        wrapperAttrs: { "data-annotation-id": "ann-1" },
      });
      await mountThenClose({ kind: "row", id: "ann-1" });
      expect(document.activeElement).toBe(menu);
      expect(document.activeElement).not.toBe(other);
    });

    it("goes back to the verse toolbar's Note button when opened from there", async () => {
      const note = addButton({
        className: "sb-verse-toolbar-action",
        wrapperAttrs: { "data-verse-tool-id": "annotate-verse" },
      });
      await mountThenClose({ kind: "verse-toolbar" });
      expect(document.activeElement).toBe(note);
    });

    it("leaves focus alone when the user moved it elsewhere before the form closed", async () => {
      const create = addButton({ className: "sb-dcp-create-btn" });
      const clicked = addButton({ className: "something-else" });
      await mountThenClose({ kind: "create" }, () => clicked.focus());
      expect(document.activeElement).toBe(clicked);
      expect(document.activeElement).not.toBe(create);
    });
  });

  it("autofocuses the editor when creating a new annotation", async () => {
    const { annotations } = createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    expect(latestAutofocus).toBe("start");
  });

  it("autofocuses the editor when editing an existing annotation", async () => {
    const { annotations } = createMockAnnotationsManager(
      createAnnotation({
        data: { type: "comment", html: "<p>Already written</p>" },
      })
    );
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          tabs={tabs}
          login={createMockLoginManager()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    expect(latestAutofocus).toBe("start");
  });
});
