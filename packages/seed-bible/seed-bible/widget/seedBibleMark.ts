/**
 * The Seed Bible icon and the arrow, drawn inline because the widget is a
 * single file, and so they take the color of the text beside them.
 */
import {
  SEED_BIBLE_ICON_BRANCHES,
  SEED_BIBLE_ICON_HEIGHT,
  SEED_BIBLE_ICON_PAGE_SIDES,
  SEED_BIBLE_ICON_PATH,
  SEED_BIBLE_ICON_SEED,
  SEED_BIBLE_ICON_TRUNK,
  SEED_BIBLE_ICON_WIDTH,
} from "../components/seedBibleIconShape";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

type Attributes = Record<string, string | number>;

function svgElement<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  name: K,
  attributes: Attributes,
  children: Element[] = []
): SVGElementTagNameMap[K] {
  const element = doc.createElementNS(SVG_NAMESPACE, name);
  for (const [attribute, value] of Object.entries(attributes)) {
    element.setAttribute(attribute, String(value));
  }
  element.append(...children);
  return element;
}

/** A decorative icon in the current text color. */
const createIcon = (
  doc: Document,
  className: string,
  viewBox: string,
  children: Element[]
) =>
  svgElement(
    doc,
    "svg",
    { class: className, viewBox, fill: "currentColor", "aria-hidden": "true" },
    children
  );

/** Each animated mark needs its own ids for its clip paths. */
let markCount = 0;

/**
 * The pieces the mark grows from, as the app's `SeedBibleIcon` does: a seed,
 * the trunk, then the branches unfolding like pages. `MARK_ANIMATION_CSS`
 * moves them, and swaps in the whole mark at the end.
 */
function createGrowingPieces(doc: Document): SVGGElement {
  const prefix = `mark-${markCount++}`;
  const clip = (id: string, shape: Element) =>
    svgElement(doc, "clipPath", { id: `${prefix}-${id}` }, [shape]);
  const clipped = (id: string, child: Element) =>
    svgElement(doc, "g", { "clip-path": `url(#${prefix}-${id})` }, [child]);
  const mark = () => svgElement(doc, "path", { d: SEED_BIBLE_ICON_PATH });

  const defs = svgElement(doc, "defs", {}, [
    clip(
      "trunk",
      svgElement(doc, "rect", {
        class: "grow-trunk",
        ...SEED_BIBLE_ICON_TRUNK,
        y: 0,
        height: SEED_BIBLE_ICON_HEIGHT,
      })
    ),
    ...SEED_BIBLE_ICON_BRANCHES.map(({ id, points }) =>
      clip(id, svgElement(doc, "polygon", { points }))
    ),
    ...Object.entries(SEED_BIBLE_ICON_PAGE_SIDES).flatMap(([side, page]) =>
      (["inner", "outer"] as const).map((half) =>
        clip(
          `${side}-${half}`,
          svgElement(doc, "rect", {
            x: page[half][0],
            y: 0,
            width: page[half][1] - page[half][0],
            height: SEED_BIBLE_ICON_HEIGHT,
          })
        )
      )
    ),
  ]);
  const pages = SEED_BIBLE_ICON_BRANCHES.map(({ id, side, hingeY, delay }) => {
    const { hinge, fold } = SEED_BIBLE_ICON_PAGE_SIDES[side];
    const piece = (half: "inner" | "outer") =>
      clipped(`${side}-${half}`, clipped(id, mark()));
    const edge = svgElement(doc, "g", { class: `grow-edge ${side}` }, [
      piece("outer"),
    ]);
    const page = svgElement(doc, "g", { class: "grow-page" }, [
      piece("inner"),
      edge,
    ]);
    page.style.transformOrigin = `${hinge}px ${hingeY}px`;
    edge.style.transformOrigin = `${fold}px ${hingeY}px`;
    page.style.animationDelay = edge.style.animationDelay = `${delay}s`;
    return page;
  });
  return svgElement(doc, "g", { class: "grow-pieces" }, [
    defs,
    svgElement(doc, "ellipse", { class: "grow-seed", ...SEED_BIBLE_ICON_SEED }),
    ...pages,
    // Above the pages, so their hinge ends tuck behind the trunk.
    clipped("trunk", mark()),
  ]);
}

export const createSeedBibleMark = (doc: Document, animated: boolean) =>
  createIcon(
    doc,
    "mark",
    `0 0 ${SEED_BIBLE_ICON_WIDTH} ${SEED_BIBLE_ICON_HEIGHT}`,
    [
      ...(animated ? [createGrowingPieces(doc)] : []),
      svgElement(doc, "path", { class: "whole", d: SEED_BIBLE_ICON_PATH }),
    ]
  );

/** The app's timings, from `components/icons.inline.css`. */
export const MARK_ANIMATION_CSS = `
.grow-pieces {
  animation: grow-pieces 0.9s step-end both;
}
.grow-pieces + .whole {
  animation: grow-whole 0.9s step-end both;
}
.grow-seed {
  transform-box: fill-box;
  transform-origin: center;
  animation: grow-seed 0.18s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
.grow-trunk {
  transform-box: fill-box;
  transform-origin: bottom;
  animation: grow-trunk 0.3s cubic-bezier(0.2, 0.9, 0.3, 1) 0.12s both;
}
.grow-page,
.grow-edge {
  transform-box: view-box;
  animation: 0.42s both;
}
.grow-page {
  animation-name: grow-page;
  animation-timing-function: cubic-bezier(0.25, 0.8, 0.4, 1);
}
.grow-edge.left {
  --lift: 20deg;
  animation-name: grow-edge;
}
.grow-edge.right {
  --lift: -20deg;
  animation-name: grow-edge;
}
@keyframes grow-pieces {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes grow-whole {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes grow-seed {
  from { transform: scale(0); }
}
@keyframes grow-trunk {
  from { transform: scaleY(0); }
}
@keyframes grow-page {
  0% { opacity: 0; transform: scaleX(0); }
  10% { opacity: 1; }
  70%, 100% { opacity: 1; transform: scaleX(1); }
}
@keyframes grow-edge {
  0%, 25% { transform: scaleX(0.2) skewY(var(--lift)); }
  75% { transform: scaleX(1.06) skewY(calc(var(--lift) / -5)); }
  100% { transform: none; }
}
`;

export const createArrow = (doc: Document) =>
  createIcon(doc, "arrow", "0 0 18 18", [
    svgElement(doc, "path", {
      d: "M3 9 H15 M10 4 L15 9 L10 14",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  ]);
