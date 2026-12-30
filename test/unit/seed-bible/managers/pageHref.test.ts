import { buildPageHref } from "@packages/seed-bible/seed-bible/managers/pageHref";

const href = (
  current: string,
  options: { basePath?: string; params?: Record<string, string | null> } = {}
) =>
  buildPageHref({
    currentUrl: new URL(current, "https://seedbible.org"),
    basePath: options.basePath ?? "",
    pathname: "/en/today",
    params: options.params,
  });

describe("buildPageHref", () => {
  it("keeps what sets the app up and drops what is open on this page", () => {
    expect(
      href(
        "/en/AAB/john/3?customization=rec.abc&verse=5&discover=open&sidebar=open&my-ext=1"
      )
    ).toBe("/en/today?customization=rec.abc&my-ext=1");
  });

  it("drops the reading position of an older address", () => {
    expect(href("/?book=JHN&chapter=3&translation=AAB&lang=en")).toBe(
      "/en/today"
    );
  });

  it("keeps an invite the app hasn't answered yet", () => {
    expect(href("/en/today?addFriend=user-2")).toBe(
      "/en/today?addFriend=user-2"
    );
  });

  it("drops a tour, the book selector and an extension's page", () => {
    expect(
      href(
        "/en/AAB/john/3?tutorial=search&tutorialStep=1&selector=open&extensions=open&extension=maps"
      )
    ).toBe("/en/today");
  });

  it("leaves out a param given as null", () => {
    expect(
      href("/en/today?sessionId=s1&my-ext=1", { params: { sessionId: null } })
    ).toBe("/en/today?my-ext=1");
  });

  it("adds the new page's params and the base path", () => {
    expect(
      href("/app/en/AAB/john/3?verse=5", {
        basePath: "/app",
        params: { verse: "16" },
      })
    ).toBe("/app/en/today?verse=16");
  });
});
