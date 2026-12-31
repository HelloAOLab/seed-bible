import { render } from "preact";
import { act } from "preact/test-utils";
import { useDiscoverListNav } from "@packages/seed-bible/seed-bible/components/Discover/useDiscoverListNav";

const LIST_HTML = `
  <ul>
    <li class="sb-discover-item"><button class="sb-discover-item-open">One</button><button id="more1">Read more</button></li>
    <li class="sb-discover-item"><button class="sb-discover-item-open">Two</button><button id="chip">5:1</button><button id="chip2">5:12</button></li>
    <li class="sb-discover-item"><span>Three</span><input id="reply" /></li>
  </ul>`;

/** What the browser reports for `:focus-visible`: true for the keyboard. */
function mockFocusVisible(value: boolean) {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    selector: string
  ) {
    return selector === ":focus-visible" ? value : matches.call(this, selector);
  });
}

function Host(props: { inDialog?: boolean }) {
  const ref = useDiscoverListNav();
  const list = (
    <div id="list" ref={ref} dangerouslySetInnerHTML={{ __html: LIST_HTML }} />
  );
  return props.inDialog ? <div role="dialog">{list}</div> : list;
}

describe("useDiscoverListNav", () => {
  let root: HTMLElement;
  let container: HTMLElement;
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  const press = (target: HTMLElement, key: string, init = {}) => {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  };

  const card = (n: number) =>
    container.querySelectorAll<HTMLElement>(".sb-discover-item")[n]!;

  beforeEach(() => {
    mockFocusVisible(true);
    root = document.createElement("div");
    document.body.appendChild(root);
    act(() => {
      render(<Host />, root);
    });
    container = root.querySelector<HTMLElement>("#list")!;
  });

  afterEach(() => {
    act(() => {
      render(null, root);
    });
    root.remove();
    vi.restoreAllMocks();
  });

  it("leaves one Tab stop: the first card, with only its own controls tabbable", () => {
    expect(card(0).tabIndex).toBe(0);
    expect(card(1).tabIndex).toBe(-1);
    expect(
      container.querySelector("#more1")!.getAttribute("tabindex")
    ).toBeNull();
    expect(container.querySelector("#chip")!.getAttribute("tabindex")).toBe(
      "-1"
    );
    expect(container.querySelector("#reply")!.getAttribute("tabindex")).toBe(
      "-1"
    );
  });

  it("moves between cards with Up, Down, Home and End and never runs off the ends", () => {
    card(0).focus();
    expect(press(card(0), "ArrowDown").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(card(1));
    press(card(1), "End");
    expect(document.activeElement).toBe(card(2));
    expect(press(card(2), "ArrowDown").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(card(2));
    press(card(2), "Home");
    expect(press(card(0), "ArrowUp").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(card(0));
  });

  it("makes the focused card's controls tabbable and gives the old card's back to the list", () => {
    card(0).focus();
    press(card(0), "ArrowDown");
    expect(
      container.querySelector("#chip")!.getAttribute("tabindex")
    ).toBeNull();
    expect(container.querySelector("#more1")!.getAttribute("tabindex")).toBe(
      "-1"
    );
    expect(card(0).tabIndex).toBe(-1);
    expect(card(1).tabIndex).toBe(0);
  });

  it("moves from a control to the next card with ArrowDown", () => {
    const chip = container.querySelector<HTMLElement>("#chip")!;
    chip.focus();
    press(chip, "ArrowDown");
    expect(document.activeElement).toBe(card(2));
  });

  it("steps through a card's own controls with Left and Right", () => {
    card(1).focus();
    press(card(1), "ArrowRight");
    expect(document.activeElement).toBe(
      card(1).querySelector(".sb-discover-item-open")
    );
    press(document.activeElement as HTMLElement, "ArrowRight");
    expect(document.activeElement!.id).toBe("chip");
    press(document.activeElement as HTMLElement, "ArrowLeft");
    press(document.activeElement as HTMLElement, "ArrowLeft");
    expect(document.activeElement).toBe(card(1));
  });

  it("clicks a card's main button on Enter, and only when the card itself has focus", () => {
    const open = card(0).querySelector<HTMLElement>(".sb-discover-item-open")!;
    const onClick = vi.fn();
    open.addEventListener("click", onClick);
    press(card(0), "Enter");
    expect(onClick).toHaveBeenCalledTimes(1);
    press(open, "Enter");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("leaves arrow keys alone inside a text field", () => {
    const reply = container.querySelector<HTMLElement>("#reply")!;
    reply.focus();
    expect(press(reply, "ArrowUp").defaultPrevented).toBe(false);
    expect(press(reply, "ArrowLeft").defaultPrevented).toBe(false);
  });

  it("ignores keys another handler already took, and browser shortcuts", () => {
    card(0).addEventListener("keydown", (e) => e.preventDefault());
    card(0).focus();
    press(card(0), "ArrowDown");
    expect(document.activeElement).toBe(card(0));
    card(1).focus();
    press(card(1), "ArrowDown", { metaKey: true });
    expect(document.activeElement).toBe(card(1));
  });

  it("hands focus to a neighbour when the focused card is removed", async () => {
    card(1).focus();
    card(1).remove();
    await flush();
    expect(document.activeElement).toBe(card(1));
  });

  it("gives new cards the right tab stops and puts controls back on cleanup", async () => {
    const li = document.createElement("li");
    li.className = "sb-discover-item";
    li.innerHTML = '<button id="late">x</button>';
    container.querySelector("ul")!.appendChild(li);
    await flush();
    expect(li.tabIndex).toBe(-1);
    expect(li.querySelector("#late")!.getAttribute("tabindex")).toBe("-1");
    act(() => {
      render(null, root);
    });
    expect(li.querySelector("#late")!.getAttribute("tabindex")).toBeNull();
    expect(
      container.querySelector("#chip")!.getAttribute("tabindex")
    ).toBeNull();
    expect(card(0).hasAttribute("tabindex")).toBe(false);
  });

  it("still moves between cards when the whole list sits inside a dialog", () => {
    act(() => {
      render(<Host inDialog />, root);
    });
    container = root.querySelector<HTMLElement>("#list")!;
    card(0).focus();
    expect(press(card(0), "ArrowDown").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(card(1));
    press(card(1), "End");
    expect(document.activeElement).toBe(card(2));
    const open = card(0).querySelector<HTMLElement>(".sb-discover-item-open")!;
    const onClick = vi.fn();
    open.addEventListener("click", onClick);
    press(card(0), "Enter");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("steps over a control that is hidden until hover", () => {
    card(1).focus();
    const first = card(1).querySelector<HTMLElement>(".sb-discover-item-open")!;
    const hidden = container.querySelector<HTMLElement>("#chip")!;
    hidden.style.visibility = "hidden";
    press(card(1), "ArrowRight");
    press(first, "ArrowRight");
    expect(document.activeElement?.id).toBe("chip2");
    press(document.activeElement as HTMLElement, "ArrowLeft");
    expect(document.activeElement).toBe(first);
    press(first, "ArrowLeft");
    expect(document.activeElement).toBe(card(1));
  });

  it("keeps Tab on the first card when cards load in above it", async () => {
    const li = document.createElement("li");
    li.className = "sb-discover-item";
    li.innerHTML = '<button id="notes">Notes</button>';
    container.querySelector("ul")!.prepend(li);
    await flush();
    expect(li.tabIndex).toBe(0);
    expect(card(1).tabIndex).toBe(-1);
  });

  it("starts at the first card again after focus leaves the list", async () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    card(2).focus();
    expect(card(2).tabIndex).toBe(0);
    outside.focus();
    await flush();
    expect(card(0).tabIndex).toBe(0);
    expect(card(2).tabIndex).toBe(-1);
    outside.remove();
  });

  it("keeps the focused card as the Tab stop while focus moves inside the list", async () => {
    card(2).focus();
    container.querySelector<HTMLElement>("#reply")!.focus();
    await flush();
    expect(card(2).tabIndex).toBe(0);
  });

  describe("people cards", () => {
    function People() {
      const ref = useDiscoverListNav();
      return (
        <div
          ref={ref}
          id="people"
          dangerouslySetInnerHTML={{
            __html: `
              <div class="sb-theographic-card" id="p1"><button class="sb-theographic-card-header">Jesus</button><button id="j1">9:1</button><button id="j2">9:5</button></div>
              <div class="sb-theographic-card" id="p2"><button class="sb-theographic-card-header">Paul</button><button id="u1">9:1</button></div>
              <div class="sb-theographic-card" id="p3"><button class="sb-theographic-card-header">Ananias</button></div>`,
          }}
        />
      );
    }
    let people: HTMLElement;
    const person = (id: string) => people.querySelector<HTMLElement>(`#${id}`)!;
    beforeEach(() => {
      act(() => {
        render(<People />, root);
      });
      people = root.querySelector<HTMLElement>("#people")!;
    });

    it("makes the whole list one Tab stop", () => {
      expect(person("p1").tabIndex).toBe(0);
      expect(person("p2").tabIndex).toBe(-1);
      expect(person("p3").tabIndex).toBe(-1);
      expect(person("u1").getAttribute("tabindex")).toBe("-1");
      expect(person("j1").getAttribute("tabindex")).toBeNull();
    });

    it("moves between people with Down and Up, and into a card with Right", () => {
      person("p1").focus();
      press(person("p1"), "ArrowDown");
      expect(document.activeElement).toBe(person("p2"));
      press(person("p2"), "ArrowUp");
      expect(document.activeElement).toBe(person("p1"));
      press(person("p1"), "ArrowRight");
      expect(document.activeElement).toBe(
        person("p1").querySelector(".sb-theographic-card-header")
      );
      press(document.activeElement as HTMLElement, "ArrowRight");
      expect(document.activeElement).toBe(person("j1"));
    });

    it("opens or closes a person with Enter on the card", () => {
      const header = person("p1").querySelector<HTMLElement>(
        ".sb-theographic-card-header"
      )!;
      const onClick = vi.fn();
      header.addEventListener("click", onClick);
      press(person("p1"), "Enter");
      expect(onClick).toHaveBeenCalledTimes(1);
    });
  });

  describe("Tab at the end of a card", () => {
    it("goes to the next card, not on to the browser", () => {
      const last = container.querySelector<HTMLElement>("#chip2")!;
      card(1).focus();
      last.focus();
      const event = press(last, "Tab");
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(card(2));
    });

    it("leaves Tab alone while the card has controls still ahead", () => {
      card(0).focus();
      expect(press(card(0), "Tab").defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(card(0));
    });

    it("wraps to the first card at the end when nothing follows the list", () => {
      const reply = container.querySelector<HTMLElement>("#reply")!;
      card(2).focus();
      reply.focus();
      expect(press(reply, "Tab").defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(card(0));
    });

    it("lets Tab through to what follows the list", () => {
      const after = document.createElement("button");
      root.appendChild(after);
      const reply = container.querySelector<HTMLElement>("#reply")!;
      card(2).focus();
      reply.focus();
      expect(press(reply, "Tab").defaultPrevented).toBe(false);
      after.remove();
    });

    it("leaves Shift+Tab to the browser", () => {
      const open = card(1).querySelector<HTMLElement>(
        ".sb-discover-item-open"
      )!;
      card(1).focus();
      expect(press(open, "Tab", { shiftKey: true }).defaultPrevented).toBe(
        false
      );
    });
  });

  describe("after a mouse click", () => {
    beforeEach(() => mockFocusVisible(false));
    afterEach(() => vi.restoreAllMocks());

    it("leaves Left and Right to turn the chapter", () => {
      card(1).focus();
      expect(press(card(1), "ArrowRight").defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(card(1));
    });

    it("keeps leaving Left and Right alone when the browser later reports keyboard focus", () => {
      // Chrome starts saying "keyboard" as soon as any key goes down.
      card(1).focus();
      vi.restoreAllMocks();
      mockFocusVisible(true);
      expect(press(card(1), "ArrowRight").defaultPrevented).toBe(false);
      expect(container.hasAttribute("data-sb-mouse-focus")).toBe(true);
    });

    it("goes back to using the arrows once focus arrives by keyboard", () => {
      card(1).focus();
      vi.restoreAllMocks();
      mockFocusVisible(true);
      card(2).focus();
      expect(container.hasAttribute("data-sb-mouse-focus")).toBe(false);
      expect(press(card(2), "ArrowLeft").defaultPrevented).toBe(true);
    });

    it("does not hand focus to another card when the clicked one goes away", async () => {
      card(1).focus();
      card(1).remove();
      await flush();
      expect(document.activeElement).toBe(document.body);
    });
  });

  describe("a card taller than the view", () => {
    const rect = (top: number, bottom: number) =>
      ({
        top,
        bottom,
        left: 0,
        right: 0,
        width: 0,
        height: bottom - top,
      }) as DOMRect;

    it("lets Down scroll until its end shows, then moves on", () => {
      window.innerHeight = 600;
      container.getBoundingClientRect = () => rect(0, 600);
      card(0).getBoundingClientRect = () => rect(0, 900);
      card(0).focus();
      expect(press(card(0), "ArrowDown").defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(card(0));

      card(0).getBoundingClientRect = () => rect(-300, 600);
      expect(press(card(0), "ArrowDown").defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(card(1));
    });

    it("lets Up scroll back to its top first", () => {
      window.innerHeight = 600;
      container.getBoundingClientRect = () => rect(0, 600);
      card(1).getBoundingClientRect = () => rect(-300, 500);
      card(1).focus();
      expect(press(card(1), "ArrowUp").defaultPrevented).toBe(false);
      card(1).getBoundingClientRect = () => rect(0, 800);
      expect(press(card(1), "ArrowUp").defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(card(0));
    });
  });
});
