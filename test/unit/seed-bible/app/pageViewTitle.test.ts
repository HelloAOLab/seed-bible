import {
  replacePageViewTitle,
  setPageViewTitleSource,
} from "@packages/seed-bible/seed-bible/app/pageViewTitle";

describe("replacePageViewTitle", () => {
  const pageView = () => ({
    event: "$pageview",
    properties: { title: "Ada | Seed Bible", $pathname: "/en/BSB/genesis/1" },
  });

  it("titles page views for analytics once there's a title to use", () => {
    expect(replacePageViewTitle(pageView())).toEqual(pageView());

    setPageViewTitleSource(() => "Friend profile | Seed Bible");

    expect(replacePageViewTitle(pageView())).toEqual({
      event: "$pageview",
      properties: {
        title: "Friend profile | Seed Bible",
        $pathname: "/en/BSB/genesis/1",
      },
    });
  });

  it("uses the title as it stands when the page view is recorded", () => {
    let title = "Friend profile | Seed Bible";
    setPageViewTitleSource(() => title);

    title = "Exodus 2 BSB | Seed Bible";

    expect(replacePageViewTitle(pageView())?.properties.title).toBe(title);
  });

  it("leaves other events, and ones already dropped, alone", () => {
    setPageViewTitleSource(() => "Friend profile | Seed Bible");
    const other = { event: "playlist_started", properties: { title: "Kept" } };

    expect(replacePageViewTitle(other)).toBe(other);
    expect(replacePageViewTitle(null)).toBeNull();
  });
});
