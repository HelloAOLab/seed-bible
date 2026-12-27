// @vitest-environment jsdom
import { download } from "@packages/seed-bible/seed-bible/app/utils";

describe("download()", () => {
  let released: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    released = [];
    URL.createObjectURL = () => "blob:image";
    URL.revokeObjectURL = (url) => released.push(url);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("clicks a link to the file, without the page's own click handlers seeing it", () => {
    const clicked: { href: string; name: string }[] = [];
    const onPageClick = vi.fn();
    const onLinkClick = (event: Event) => {
      const link = event.target as HTMLAnchorElement;
      clicked.push({ href: link.href, name: link.download });
      // jsdom can't follow the link.
      event.preventDefault();
    };
    document.addEventListener("click", onLinkClick, { capture: true });
    document.body.addEventListener("click", onPageClick);

    download(new Blob(["image"]), "PSA-23-1.png");

    document.removeEventListener("click", onLinkClick, { capture: true });
    document.body.removeEventListener("click", onPageClick);
    expect(clicked).toEqual([{ href: "blob:image", name: "PSA-23-1.png" }]);
    expect(onPageClick).not.toHaveBeenCalled();
    expect(document.querySelector("a")).toBeNull();
  });

  it("keeps the file around while Safari asks whether to download it", () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue(undefined);
    download(new Blob(["image"]), "PSA-23-1.png");

    vi.advanceTimersByTime(30_000);
    expect(released).toEqual([]);

    vi.advanceTimersByTime(60_000);
    expect(released).toEqual(["blob:image"]);
  });
});
