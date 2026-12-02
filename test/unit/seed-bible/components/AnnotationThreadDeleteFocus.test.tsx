import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { AnnotationThread } from "@packages/seed-bible/seed-bible/components/Discover/AnnotationsSection";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { AnnotationsManager } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { ModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";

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

function note(id: string): Annotation {
  return {
    id,
    bookId: "GEN",
    chapterNumber: 1,
    verseNumber: 1,
    endVerseNumber: null,
    data: { type: "comment", html: `<p>${id}</p>` },
  } as Annotation;
}

describe("focus after deleting a note from the notes list", () => {
  let container: HTMLDivElement;
  let modalContainer: HTMLDivElement;
  let notes: Signal<Annotation[]>;
  let openedModal: { content: () => preact.ComponentChildren } | null;

  function List() {
    const list = notes.value;
    const modals = {
      openModal: (modal: { content: () => preact.ComponentChildren }) => {
        openedModal = modal;
      },
      closeModal: vi.fn(),
    } as unknown as ModalManager;
    const annotations = {
      openThreadIds: signal(new Set<string>()),
      setThreadOpen: vi.fn(),
      deleteAnnotationAndRefresh: async (annotation: Annotation) => {
        notes.value = notes.value.filter((a) => a.id !== annotation.id);
      },
    } as unknown as AnnotationsManager;
    const login = {
      userId: signal<string | null>("me"),
      getUserProfile: vi.fn().mockResolvedValue({}),
    } as unknown as LoginManager;
    return (
      <div>
        <h3 className="sb-discover-section-title">Notes</h3>
        {list.length === 0 ? (
          <button className="sb-discover-empty-action">Create a note</button>
        ) : (
          <ul>
            {list.map((annotation) => (
              <AnnotationThread
                key={annotation.id}
                thread={{ annotation, replies: [] }}
                groupAnnotations={list}
                label="Genesis 1:1"
                annotations={annotations}
                modals={modals}
                toast={vi.fn()}
                login={login}
                ownAnnotations={new Set(list)}
              />
            ))}
          </ul>
        )}
      </div>
    );
  }

  async function deleteNote(id: string) {
    await act(async () => {
      container
        .querySelector<HTMLElement>(
          `[data-annotation-id="${id}"] .sb-annotation-item-menu`
        )!
        .click();
    });
    await act(async () => {
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find((item) => item.textContent?.includes("Delete"))!
        .click();
    });
    await act(async () => {
      render(openedModal!.content(), modalContainer);
    });
    await act(async () => {
      modalContainer.querySelector<HTMLElement>(".sb-delete-button")!.click();
    });
    await vi.waitFor(() =>
      expect(container.querySelector(`[data-annotation-id="${id}"]`)).toBeNull()
    );
  }

  function menuOf(id: string) {
    return container.querySelector<HTMLElement>(
      `[data-annotation-id="${id}"] .sb-annotation-item-menu`
    );
  }

  async function mountWith(ids: string[]) {
    notes = signal(ids.map(note));
    await act(async () => {
      render(<List />, container);
    });
  }

  beforeEach(() => {
    openedModal = null;
    container = document.createElement("div");
    modalContainer = document.createElement("div");
    document.body.append(container, modalContainer);
  });

  afterEach(() => {
    render(null, container);
    render(null, modalContainer);
    container.remove();
    modalContainer.remove();
  });

  it("moves focus to the next note's menu", async () => {
    await mountWith(["a", "b", "c"]);
    await deleteNote("b");
    await vi.waitFor(() => expect(document.activeElement).toBe(menuOf("c")));
  });

  it("moves focus to the previous note's menu when the last note is deleted", async () => {
    await mountWith(["a", "b", "c"]);
    await deleteNote("c");
    await vi.waitFor(() => expect(document.activeElement).toBe(menuOf("b")));
  });

  it("moves focus to the Create a note button when the only note is deleted", async () => {
    await mountWith(["a"]);
    await deleteNote("a");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        container.querySelector(".sb-discover-empty-action")
      )
    );
  });
});
