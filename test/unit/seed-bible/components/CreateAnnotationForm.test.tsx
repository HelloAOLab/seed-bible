import { render } from "preact";
import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { CreateAnnotationForm } from "@packages/seed-bible/seed-bible/components/CreateAnnotationForm/CreateAnnotationForm";
import type {
  Annotation,
  AnnotationBranding,
  AnnotationsManager,
  LocalSaveReason,
} from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { TabsManager } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { createMockLogin } from "../testUtils/mockLogin";
import type { BibleDataManager } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type {
  TranslationBookChapter,
  TranslationBooks,
} from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";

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

function createMockAnnotationsManager(
  editing: Annotation | null,
  {
    isNewDraft = false,
    brandings = [],
    recordName = null,
  }: {
    isNewDraft?: boolean;
    brandings?: AnnotationBranding[];
    recordName?: string | null;
  } = {}
) {
  const editingAnnotation = signal(editing);
  const isDraftingNewAnnotation = signal(isNewDraft);
  const editingRecordName = signal<string | null>(recordName);
  const setEditingRecordName = vi.fn((next: string | null) => {
    editingRecordName.value = next;
  });
  const saveEditingAnnotation = vi.fn().mockResolvedValue(undefined);
  const cancelEditingAnnotation = vi.fn();
  const setAnnotationEditorDirtyCheck = vi.fn();
  const annotations = {
    editingAnnotation,
    isDraftingNewAnnotation,
    editingRecordName,
    setEditingRecordName,
    brandings: signal(brandings),
    localSaveReason: signal<LocalSaveReason | null>(null),
    saveEditingAnnotation,
    cancelEditingAnnotation,
    setAnnotationEditorDirtyCheck,
  } as unknown as AnnotationsManager;
  return {
    annotations,
    saveEditingAnnotation,
    cancelEditingAnnotation,
    setAnnotationEditorDirtyCheck,
    setEditingRecordName,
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

function createMockBibleData(
  translationBooks = new Map<string, TranslationBooks>()
): BibleDataManager {
  return {
    translationBooks: signal(translationBooks),
    getTranslationBooks: vi.fn(() => new Promise<TranslationBooks>(() => {})),
  } as unknown as BibleDataManager;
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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

    async function renderReply(
      visibleNotes: Annotation[],
      draft = reply,
      { isNewDraft = true }: { isNewDraft?: boolean } = {}
    ) {
      const mock = createMockAnnotationsManager(draft, { isNewDraft });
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
            bibleData={createMockBibleData()}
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

    it("names the reply's translation beside the author", async () => {
      await renderReply([parentBy("friend-user")], {
        ...reply,
        translationId: "BSB",
      });

      expect(headerTitle()).toBe("Reply to Ana • BSB");
    });

    it("says Save, not Reply, when editing a reply that was already posted", async () => {
      await renderReply(
        [parentBy("friend-user")],
        { ...reply, data: { ...reply.data, html: "<p>Agreed</p>" } },
        { isNewDraft: false }
      );

      expect(
        container.querySelector(".sb-settings-save-button")?.textContent
      ).toBe("Save");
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

  describe("Save to", () => {
    const grace: AnnotationBranding = {
      recordName: "seedbible-content-grace",
      name: "Grace Church",
    };

    async function renderForm(
      mock: ReturnType<typeof createMockAnnotationsManager>
    ) {
      await act(async () => {
        render(
          <CreateAnnotationForm
            onClose={vi.fn()}
            annotations={mock.annotations}
            tabs={createMockTabsManager()}
            login={createMockLogin()}
            bibleData={createMockBibleData()}
            toast={vi.fn()}
          />,
          container
        );
        await flushLazyLoad();
      });
    }

    const select = () =>
      container.querySelector<HTMLSelectElement>(
        ".sb-annotation-destination select"
      );

    it("offers the user's own notes and each branding they can write for", async () => {
      const mock = createMockAnnotationsManager(createAnnotation(), {
        isNewDraft: true,
        brandings: [grace],
      });
      await renderForm(mock);

      expect(container.textContent).toContain("Save to");
      expect(
        [...select()!.options].map((option) => [option.value, option.text])
      ).toEqual([
        ["", "Your notes"],
        [grace.recordName, "Grace Church"],
      ]);
      expect(select()!.value).toBe("");

      await act(async () => {
        select()!.value = grace.recordName;
        select()!.dispatchEvent(new Event("change", { bubbles: true }));
      });

      expect(mock.setEditingRecordName).toHaveBeenCalledWith(grace.recordName);
      expect(select()!.value).toBe(grace.recordName);
    });

    it("starts on the branding the note was started for", async () => {
      const mock = createMockAnnotationsManager(createAnnotation(), {
        isNewDraft: true,
        brandings: [grace],
        recordName: grace.recordName,
      });
      await renderForm(mock);

      expect(select()!.value).toBe(grace.recordName);
    });

    it("isn't offered to someone on no branding's team", async () => {
      const mock = createMockAnnotationsManager(createAnnotation(), {
        isNewDraft: true,
      });
      await renderForm(mock);

      expect(select()).toBeNull();
    });

    it("isn't offered for a reply or a note that's already saved", async () => {
      const reply = createMockAnnotationsManager(
        createAnnotation({
          data: { type: "comment", html: "", replyTo: "parent" },
        }),
        { isNewDraft: true, brandings: [grace] }
      );
      Object.assign(reply.annotations, {
        visibleAnnotationsForChapter: () => [],
      });
      await renderForm(reply);
      expect(select()).toBeNull();

      const saved = createMockAnnotationsManager(createAnnotation(), {
        brandings: [grace],
      });
      await renderForm(saved);
      expect(select()).toBeNull();
    });
  });

  describe("header", () => {
    async function renderForm(
      editing: Annotation,
      tabs = createMockTabsManager(
        createChapterData({ chapterNumber: editing.chapterNumber })
      ),
      onClose: () => void = vi.fn(),
      bibleData = createMockBibleData()
    ) {
      const mock = createMockAnnotationsManager(editing);
      await act(async () => {
        render(
          <CreateAnnotationForm
            annotations={mock.annotations}
            login={createMockLogin()}
            tabs={tabs}
            bibleData={bibleData}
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

    describe("when the reader switches to a translation without the draft's book", () => {
      /**
       * Starts a draft on Genesis 3:2, then moves the reader to an NT-only
       * translation: it lands on Matthew, and no open tab knows Genesis.
       */
      async function draftThenLoseTheBook() {
        const tabs = createMockTabsManager(
          createChapterData({ chapterNumber: 3 })
        );
        const mock = await renderForm(
          createAnnotation({ chapterNumber: 3, verseNumber: 2 }),
          tabs
        );
        expect(headerTitle()).toBe("Annotate Genesis 3:2");

        await act(async () => {
          tabs.tabs.value = createMockTabsManager(
            createChapterData({ bookId: "MAT", chapterNumber: 1 }),
            { books: [{ id: "MAT", name: "Matthew" }] }
          ).tabs.value;
        });
        return { tabs, mock };
      }

      it("keeps the book's name instead of dropping to its id", async () => {
        await draftThenLoseTheBook();

        expect(headerTitle()).toBe("Annotate Genesis 3:2");
      });

      it("names the book the same way in the verse quote as in the title", async () => {
        await draftThenLoseTheBook();

        expect(
          container.querySelector(".sb-annotation-verse-quote-reference")
            ?.textContent
        ).toBe("Genesis 3:2");
      });

      it("never lends that name to a different book", async () => {
        const { mock } = await draftThenLoseTheBook();

        await act(async () => {
          mock.annotations.editingAnnotation.value = createAnnotation({
            bookId: "LEV",
            chapterNumber: 3,
            verseNumber: 2,
          });
        });

        expect(headerTitle()).toBe("Annotate LEV 3:2");
      });

      it("uses the current name again as soon as an open tab knows the book", async () => {
        const { tabs } = await draftThenLoseTheBook();

        await act(async () => {
          tabs.tabs.value = createMockTabsManager(
            createChapterData({ bookId: "MAT", chapterNumber: 1 }),
            { books: [{ id: "GEN", name: "Génesis" }] }
          ).tabs.value;
        });

        expect(headerTitle()).toBe("Annotate Génesis 3:2");
      });
    });

    it("names the note's translation for a note on the whole chapter", async () => {
      await renderForm(
        createAnnotation({ chapterNumber: 3, translationId: "eng_kjv" }),
        undefined,
        undefined,
        createMockBibleData(
          new Map([
            [
              "eng_kjv",
              {
                translation: { id: "eng_kjv", shortName: "KJV" },
                books: [],
              } as unknown as TranslationBooks,
            ],
          ])
        )
      );

      expect(headerTitle()).toBe("Annotate Genesis 3 • KJV");
    });

    it("names the note's translation for a note on verses", async () => {
      await renderForm(
        createAnnotation({
          chapterNumber: 3,
          verseNumber: 5,
          translationId: "BSB",
        })
      );

      expect(headerTitle()).toBe("Annotate Genesis 3:5 • BSB");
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
          login={createMockLogin()}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    const cancelButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button")
    ).find((button) => button.textContent === "Cancel");
    if (!cancelButton) {
      throw new Error("Cancel button not rendered");
    }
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
    // A keyboard stop, so it needs a name for screen readers.
    expect(text?.getAttribute("role")).toBe("region");
    expect(text?.getAttribute("aria-label")).toBe("Genesis 1:2-3");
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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

  it("autofocuses the editor when creating a new annotation", async () => {
    const { annotations } = createMockAnnotationsManager(createAnnotation());
    const tabs = createMockTabsManager();

    await act(async () => {
      render(
        <CreateAnnotationForm
          onClose={vi.fn()}
          annotations={annotations}
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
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
          login={createMockLogin()}
          tabs={tabs}
          bibleData={createMockBibleData()}
          toast={vi.fn()}
        />,
        container
      );
      await flushLazyLoad();
    });

    expect(latestAutofocus).toBe("start");
  });

  describe("local save notice", () => {
    async function renderForm(
      reason: LocalSaveReason | null,
      { editingSavedNote = false } = {}
    ) {
      const { annotations } = createMockAnnotationsManager(createAnnotation(), {
        isNewDraft: !editingSavedNote,
      });
      annotations.localSaveReason = signal(reason);
      const login = createMockLogin();
      await act(async () => {
        render(
          <CreateAnnotationForm
            onClose={vi.fn()}
            annotations={annotations}
            login={login}
            tabs={createMockTabsManager()}
            bibleData={createMockBibleData()}
            toast={vi.fn()}
          />,
          container
        );
        await flushLazyLoad();
      });
      return { login };
    }

    function notice(): string | null {
      return (
        container.querySelector(".sb-annotation-local-save-notice")
          ?.textContent ?? null
      );
    }

    function signInButton(): HTMLButtonElement | undefined {
      return Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === "Log in"
      );
    }

    it("explains a signed-out save and offers a sign-in", async () => {
      const { login } = await renderForm("signed-out");

      expect(notice()).toContain("You're not logged in");
      expect(notice()).not.toMatch(/sign/i);
      expect(notice()).not.toContain("offline");
      await act(async () => {
        signInButton()!.click();
      });
      expect(login.login).toHaveBeenCalledTimes(1);
    });

    it("explains an offline save without mentioning signing in", async () => {
      await renderForm("offline");

      expect(notice()).toContain("You're offline");
      expect(notice()).toContain("added to your account");
      expect(notice()).not.toMatch(/sign|log/i);
      expect(signInButton()).toBeUndefined();
    });

    it("tells an offline edit that the changes will sync, not that the note will be added", async () => {
      await renderForm("offline", { editingSavedNote: true });

      expect(notice()).toContain("your changes are saved on this device");
      expect(notice()).not.toContain("added to your account");
      expect(notice()).not.toMatch(/sign|log/i);
      expect(signInButton()).toBeUndefined();
    });

    it("gives both reasons when offline and signed out, without a sign-in button that couldn't work", async () => {
      await renderForm("signed-out-offline");

      expect(notice()).toContain("You're offline and not logged in");
      expect(notice()).not.toMatch(/sign/i);
      expect(signInButton()).toBeUndefined();
    });

    it("is not shown when the note goes straight to the account", async () => {
      await renderForm(null);

      expect(notice()).toBeNull();
      expect(signInButton()).toBeUndefined();
    });
  });
});
