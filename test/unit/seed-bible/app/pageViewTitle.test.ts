import {
  replacePageViewTitle,
  setPageViewTitle,
} from "@packages/seed-bible/seed-bible/app/pageViewTitle";

describe("replacePageViewTitle", () => {
  const pageView = () => ({
    event: "$pageview",
    properties: { title: "Ada | Seed Bible", $pathname: "/en/BSB/genesis/1" },
  });

  it("titles page views for analytics once there's a title to use", () => {
    expect(replacePageViewTitle(pageView())).toEqual(pageView());

    setPageViewTitle("Friend profile | Seed Bible");

    expect(replacePageViewTitle(pageView())).toEqual({
      event: "$pageview",
      properties: {
        title: "Friend profile | Seed Bible",
        $pathname: "/en/BSB/genesis/1",
      },
    });
  });

  it("leaves other events, and ones already dropped, alone", () => {
    setPageViewTitle("Friend profile | Seed Bible");
    const other = { event: "playlist_started", properties: { title: "Kept" } };

    expect(replacePageViewTitle(other)).toBe(other);
    expect(replacePageViewTitle(null)).toBeNull();
  });
});
