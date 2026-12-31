import { render } from "preact";
import { act } from "preact/test-utils";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { groupTranslationsByLanguage } from "@packages/seed-bible/seed-bible/managers/translationGrouping";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nContext", async () => {
  const { mockI18nContext } = await import("../testUtils/mockI18n");
  return mockI18nContext();
});

const { TranslationList } =
  await import("@packages/seed-bible/seed-bible/components/TranslationList/TranslationList");
const { TranslationViewModeMenu } =
  await import("@packages/seed-bible/seed-bible/components/TranslationList/TranslationViewModeMenu");

function translations(count: number): Translation[] {
  return Array.from(
    { length: count },
    (_, index) =>
      ({
        id: `t${index}`,
        name: `Translation ${index}`,
        englishName: `Translation ${index}`,
        shortName: `T${index}`,
        language: `l${index}`,
        languageEnglishName: `Lang ${index}`,
        languageName: `Lang ${index}`,
        numberOfBooks: 66,
        textDirection: "ltr",
      }) as Translation
  );
}

describe("TranslationList load-more control", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  const groups = groupTranslationsByLanguage(translations(50));

  function mount(props: Record<string, unknown> = {}) {
    act(() => {
      render(
        <TranslationList
          groups={groups}
          query=""
          viewMode="all"
          selectedTranslationIds={[]}
          onPick={() => undefined}
          onShowAllTranslations={() => undefined}
          {...props}
        />,
        container
      );
    });
  }

  it("is a real button with a readable name, not a bare chevron", () => {
    mount({
      canLoadMore: true,
      onLoadMore: () => undefined,
      totalGroupCount: 120,
    });

    const button = container.querySelector<HTMLButtonElement>(
      ".sb-translation-list-load-more"
    )!;
    expect(button).not.toBeNull();
    expect(button.tagName).toBe("BUTTON");
    expect(button.textContent).toContain("Show more languages");
    // The icon is decorative — the label is what carries the meaning.
    expect(
      button
        .querySelector(".sb-translation-list-chevron")!
        .getAttribute("aria-hidden")
    ).toBe("true");
  });

  it("says how much of the catalog is showing", () => {
    mount({
      canLoadMore: true,
      onLoadMore: () => undefined,
      totalGroupCount: 120,
    });

    expect(
      container.querySelector(".sb-translation-list-load-more-count")!
        .textContent
    ).toBe("Showing 50 of 120");
  });

  it("omits the count when no total is supplied", () => {
    mount({ canLoadMore: true, onLoadMore: () => undefined });

    expect(
      container.querySelector(".sb-translation-list-load-more-count")
    ).toBeNull();
    expect(
      container.querySelector(".sb-translation-list-load-more")
    ).not.toBeNull();
  });

  it("reveals more when pressed", () => {
    const onLoadMore = vi.fn();
    mount({ canLoadMore: true, onLoadMore, totalGroupCount: 120 });

    act(() => {
      container
        .querySelector<HTMLButtonElement>(".sb-translation-list-load-more")!
        .click();
    });

    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("is absent when everything already fits", () => {
    mount({
      canLoadMore: false,
      onLoadMore: () => undefined,
      totalGroupCount: 50,
    });

    expect(
      container.querySelector(".sb-translation-list-load-more")
    ).toBeNull();
  });
});

describe("TranslationViewModeMenu", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function mountMenu(
    viewMode: "complete" | "all" | "popular",
    onChange = vi.fn()
  ) {
    act(() => {
      render(
        <TranslationViewModeMenu viewMode={viewMode} onChange={onChange} />,
        container
      );
    });
    return onChange;
  }

  const options = () => [
    ...container.querySelectorAll<HTMLButtonElement>(
      ".sb-translation-view-mode-option"
    ),
  ];

  it("offers the three catalog filters as radio menu items", () => {
    mountMenu("complete");

    expect(options().map((option) => option.textContent)).toEqual([
      "Complete translations",
      "All translations",
      "Popular translations",
    ]);
    for (const option of options()) {
      expect(option.getAttribute("role")).toBe("menuitemradio");
    }
  });

  it("marks the active filter as checked", () => {
    mountMenu("popular");

    expect(
      options().map((option) => option.getAttribute("aria-checked"))
    ).toEqual(["false", "false", "true"]);
    expect(
      options()[2]!.classList.contains(
        "sb-translation-view-mode-option--selected"
      )
    ).toBe(true);
  });

  it("reports the chosen filter", () => {
    const onChange = mountMenu("complete");

    act(() => {
      options()[1]!.click();
    });

    expect(onChange).toHaveBeenCalledWith("all");
  });
});

describe("TranslationList translation names", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("shows the short name in brackets only when there is one", () => {
    const [abbreviated, other] = translations(2);
    const { shortName: _shortName, ...unabbreviated } = other!;
    act(() => {
      render(
        <TranslationList
          groups={groupTranslationsByLanguage([abbreviated!, unabbreviated])}
          query="translation"
          viewMode="all"
          selectedTranslationIds={[]}
          onPick={() => undefined}
          onShowAllTranslations={() => undefined}
        />,
        container
      );
    });

    expect(
      Array.from(
        container.querySelectorAll(".sb-translation-pick"),
        (button) => button.textContent
      )
    ).toEqual(["Translation 0 (T0)", "Translation 1"]);
  });
});

describe("TranslationList canon-coverage ring", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function mountWith(
    books: number,
    viewMode: "complete" | "all" | "popular" = "all",
    selectedTranslationIds: string[] = []
  ) {
    const partial = translations(1).map((entry) => ({
      ...entry,
      numberOfBooks: books,
    }));
    act(() => {
      render(
        <TranslationList
          groups={groupTranslationsByLanguage(partial)}
          query=""
          viewMode={viewMode}
          selectedTranslationIds={selectedTranslationIds}
          onPick={() => undefined}
          onShowAllTranslations={() => undefined}
        />,
        container
      );
    });
    return container.querySelector<HTMLSpanElement>(
      ".sb-translation-completion"
    )!;
  }

  it("fills the arc in proportion to the books the translation has", () => {
    const ring = mountWith(33);

    expect(ring.classList.contains("sb-translation-completion--ring")).toBe(
      true
    );
    // 33 of 66 books.
    expect(ring.style.getPropertyValue("--sb-completion-percent")).toBe("50");
  });

  it("carries a label saying what it measures", () => {
    const ring = mountWith(27);

    expect(ring.getAttribute("role")).toBe("img");
    expect(ring.getAttribute("aria-label")).toBe("27 of 66 books");
    expect(ring.getAttribute("title")).toBe("27 of 66 books");
  });

  it("does not claim more than a full canon", () => {
    const ring = mountWith(80);

    expect(ring.style.getPropertyValue("--sb-completion-percent")).toBe("100");
    expect(ring.getAttribute("aria-label")).toBe("66 of 66 books");
  });

  it("renders a silent blank in complete mode, keeping rows aligned", () => {
    const ring = mountWith(66, "complete");

    expect(ring.classList.contains("sb-translation-completion--ring")).toBe(
      false
    );
    expect(ring.getAttribute("aria-hidden")).toBe("true");
    expect(ring.getAttribute("aria-label")).toBeNull();
  });

  it("gives way to the tick once a translation is chosen", () => {
    mountWith(33, "all", ["t0"]);

    expect(container.querySelector(".sb-translation-completion")).toBeNull();
  });
});

describe("TranslationList keyboard use", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // jsdom has no layout, so every element reads as hidden; the arrow keys
    // skip hidden items.
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body
    );
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  const english = translations(3).map(
    (item) =>
      ({
        ...item,
        language: "eng",
        languageName: "English",
        languageEnglishName: "English",
      }) as Translation
  );

  function mount(onPick = vi.fn()) {
    act(() => {
      render(
        <TranslationList
          groups={groupTranslationsByLanguage(english)}
          query=""
          viewMode="all"
          selectedTranslationIds={[]}
          onPick={onPick}
          onShowAllTranslations={() => undefined}
          renderActions={() => <button type="button">Share</button>}
        />,
        container
      );
    });
    return onPick;
  }

  const press = (key: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      );
    });
  const picks = () =>
    Array.from(container.querySelectorAll<HTMLElement>(".sb-translation-pick"));

  it("lets the keyboard select a translation, not just share it", () => {
    const onPick = mount();
    const [first] = picks();
    expect(first!.tagName).toBe("BUTTON");

    // Enter and Space on a button are delivered as a click.
    act(() => first!.click());

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ id: english[0]!.id })
    );
  });

  it("moves between headings and translations with Up and Down", () => {
    mount();
    const heading = container.querySelector<HTMLElement>(
      ".sb-translation-list-language"
    )!;
    act(() => heading.focus());

    press("ArrowDown");
    expect(document.activeElement).toBe(picks()[0]);
    press("ArrowDown");
    expect(document.activeElement).toBe(picks()[1]);
    press("ArrowUp");
    expect(document.activeElement).toBe(picks()[0]);
    press("ArrowUp");
    expect(document.activeElement).toBe(heading);
  });

  it("moves to the next row from a row's own action button", () => {
    mount();
    const share = container.querySelector<HTMLElement>(
      ".sb-translation-list-actions button"
    )!;
    act(() => share.focus());

    press("ArrowDown");

    expect(document.activeElement).toBe(picks()[1]);
  });

  it("keeps Left and Right to itself on a heading, so the reader does not change chapter", () => {
    mount();
    const heading = container.querySelector<HTMLElement>(
      ".sb-translation-list-language"
    )!;
    act(() => heading.focus());
    const pressed = (key: string) => {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        heading.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };

    expect(pressed("ArrowLeft")).toBe(true);
    // Already closed: nothing left to close, still not passed on.
    expect(pressed("ArrowLeft")).toBe(true);
    expect(pressed("ArrowRight")).toBe(true);
    // Already open.
    expect(pressed("ArrowRight")).toBe(true);
  });

  it("collapses and expands a language with Left, Right and Enter", () => {
    mount();
    const heading = container.querySelector<HTMLElement>(
      ".sb-translation-list-language"
    )!;
    act(() => heading.focus());
    expect(heading.getAttribute("aria-expanded")).toBe("true");

    press("ArrowLeft");
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    expect(picks()).toHaveLength(0);

    press("ArrowRight");
    expect(picks()).toHaveLength(3);

    press("Enter");
    expect(picks()).toHaveLength(0);
  });
});
