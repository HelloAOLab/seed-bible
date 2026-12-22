import { createCommunityFeedSession } from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeedSession";
import type { GetCommunityFeed } from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeedPager";
import type { CommunityFeedItem } from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeed";
import { SkippedFriendRead } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";

const NOW_SECONDS = Math.floor(Date.now() / 1000);
const DAY = 24 * 60 * 60;
/** Older years end before this; the recent rows end after it. */
const RECENT = NOW_SECONDS - 13 * DAY;

const reading = (time: number): CommunityFeedItem => ({
  type: "reading",
  id: `reading:${time}`,
  userId: "me",
  bookId: "JHN",
  chapters: [1],
  time,
});

/** One reading a year, back forever, and the recent rows from `recent`. */
function yearlyFeed(recent: () => Promise<CommunityFeedItem[]>) {
  const getFeed = vi.fn<GetCommunityFeed>(async (span, options) => {
    if (options.notesOnly) return [];
    return span.to > RECENT ? recent() : [reading(span.to)];
  });
  const yearsAsked = () =>
    getFeed.mock.calls.filter(
      ([span, options]) => !options.notesOnly && span.to <= RECENT
    ).length;
  return { getFeed, yearsAsked };
}

/** Long enough for every promise the stubbed feed sets off to settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createCommunityFeedSession topping up", () => {
  it("goes back three years at most without being asked", async () => {
    const { getFeed, yearsAsked } = yearlyFeed(async () => []);
    const session = createCommunityFeedSession(getFeed);
    session.beginShowing();
    session.showRecent(["me"]);
    await settle();

    expect(yearsAsked()).toBe(3);
    expect(session.pager.value!.loadingOlder.value).toBe(false);
    expect(session.pager.value!.mayHaveOlder.value).toBe(true);
    session.dispose();
  });

  it("stops once the card is gone, and carries on when it's back", async () => {
    let finish: (items: CommunityFeedItem[]) => void = () => {};
    const { getFeed, yearsAsked } = yearlyFeed(
      () => new Promise((resolve) => (finish = resolve))
    );
    const session = createCommunityFeedSession(getFeed);
    const stopShowing = session.beginShowing();
    session.showRecent(["me"]);
    await settle();
    const lookAhead = yearsAsked();

    stopShowing();
    finish([]);
    await settle();
    expect(yearsAsked()).toBe(lookAhead);

    session.beginShowing();
    await settle();
    expect(yearsAsked()).toBe(3);
    session.dispose();
  });

  it("doesn't take a recent load that was skipped for a quiet feed", async () => {
    let skipping = true;
    const { getFeed, yearsAsked } = yearlyFeed(async () => {
      if (skipping) throw new SkippedFriendRead();
      return [reading(NOW_SECONDS)];
    });
    const session = createCommunityFeedSession(getFeed);
    session.beginShowing();
    session.showRecent(["me"]);
    await settle();
    expect(session.pager.value!.loadingRecent.value).toBe(false);
    // Only the look-ahead behind "See more".
    expect(yearsAsked()).toBe(1);

    skipping = false;
    session.showRecent(["me"]);
    expect(session.pager.value!.loadingRecent.value).toBe(true);
    await settle();
    expect(session.pager.value!.recent.value).toHaveLength(1);
    expect(session.pager.value!.older.value).toHaveLength(3);
    session.dispose();
  });
});
