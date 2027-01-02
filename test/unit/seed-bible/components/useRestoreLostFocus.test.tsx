import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { useRestoreLostFocus } from "@packages/seed-bible/seed-bible/components/useRestoreLostFocus";

function Screen(props: { view: "list" | "detail"; loaded?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useRestoreLostFocus(ref, props.view);
  return (
    <div ref={ref}>
      {props.view === "list" ? (
        <button id="card">Open plan</button>
      ) : props.loaded === false ? (
        <p>Loading…</p>
      ) : (
        <>
          <h2>Plan</h2>
          <button id="day">Day 1</button>
        </>
      )}
    </div>
  );
}

describe("useRestoreLostFocus", () => {
  let root: HTMLElement;
  const draw = (node: preact.VNode) =>
    act(() => {
      render(node, root);
    });
  const key = () =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  const click = () =>
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    draw(<div />);
    render(null, root);
    root.remove();
  });

  it("moves focus into the new screen when opening it removed the focused card", () => {
    draw(<Screen view="list" />);
    document.getElementById("card")!.focus();
    key();
    draw(<Screen view="detail" />);
    expect(document.activeElement?.id).toBe("day");
  });

  it("leaves a mouse user's page alone", () => {
    draw(<Screen view="list" />);
    document.getElementById("card")!.focus();
    click();
    draw(<Screen view="detail" />);
    expect(document.activeElement).toBe(document.body);
  });

  it("waits for a screen that is still loading", async () => {
    draw(<Screen view="list" />);
    document.getElementById("card")!.focus();
    key();
    draw(<Screen view="detail" loaded={false} />);
    expect(document.activeElement).toBe(document.body);
    draw(<Screen view="detail" />);
    await flush();
    expect(document.activeElement?.id).toBe("day");
  });

  it("leaves focus alone when it is already somewhere real", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    draw(<Screen view="list" />);
    outside.focus();
    key();
    draw(<Screen view="detail" />);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("does not take focus back after the user has moved it", async () => {
    draw(<Screen view="list" />);
    document.getElementById("card")!.focus();
    key();
    draw(<Screen view="detail" loaded={false} />);
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    draw(<Screen view="detail" />);
    await flush();
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});
