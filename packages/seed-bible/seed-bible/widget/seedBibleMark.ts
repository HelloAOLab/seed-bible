/**
 * The book-and-sapling mark from the Seed Bible logo, traced from
 * `img/SeedBibleLogoWithTitleBlack.png`. Drawn inline because the widget is
 * a single file, and so it takes the color of the text beside it.
 */
const MARK_VIEW_BOX = "87 14 1381 748";
const MARK_PATH =
  "M 572 22 C 298 53, 173 55, 90 31 L 87 30 88 98 L 88 166 101 168 C 200 185, 330 182, 548 157 C 605 151, 620 152, 646 165 C 688 187, 711 226, 711 278 L 711 296 698 291 C 651 268, 613 264, 530 273 C 311 298, 183 300, 101 280 C 95 279, 89 278, 88 278 C 88 278, 88 304, 88 345 L 88 412 92 413 C 180 432, 318 429, 541 405 C 592 399, 593 399, 605 400 C 666 406, 711 456, 711 519 L 711 532 399 532 L 88 532 88 597 L 88 663 399 663 L 711 663 711 712 L 711 762 776 762 L 842 762 843 712 L 843 663 1155 663 L 1467 662 1467 597 L 1467 532 1154 532 L 842 532 843 516 C 845 452, 891 403, 953 400 C 961 399, 972 400, 1018 405 C 1234 429, 1360 432, 1458 414 L 1467 412 1467 345 L 1467 277 1455 280 C 1374 300, 1243 298, 1024 273 C 939 264, 899 268, 850 293 L 843 297 843 280 C 843 233, 858 200, 891 175 C 920 154, 942 150, 1005 157 C 1202 180, 1318 184, 1415 173 C 1431 172, 1461 167, 1465 166 C 1466 165, 1468 31, 1466 31 C 1466 31, 1460 32, 1453 33 C 1370 54, 1248 52, 1025 27 C 958 19, 936 20, 900 28 C 859 38, 819 60, 788 90 L 777 101 768 92 C 716 41, 640 14, 572 22";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/** A decorative one-path icon in the current text color. */
function createIcon(
  doc: Document,
  className: string,
  viewBox: string,
  pathAttributes: Record<string, string>
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NAMESPACE, "path");
  for (const [name, value] of Object.entries(pathAttributes)) {
    path.setAttribute(name, value);
  }
  svg.append(path);
  return svg;
}

export const createSeedBibleMark = (doc: Document) =>
  createIcon(doc, "mark", MARK_VIEW_BOX, {
    d: MARK_PATH,
    fill: "currentColor",
  });

export const createArrow = (doc: Document) =>
  createIcon(doc, "arrow", "0 0 18 18", {
    d: "M3 9 H15 M10 4 L15 9 L10 14",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });
