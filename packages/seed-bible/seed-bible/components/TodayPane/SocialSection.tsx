import { EmptyState } from "../EmptyState/EmptyState";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";
import {
  useSignal,
  useSignalEffect,
  type ReadonlySignal,
} from "@preact/signals";
import { useMemo, useEffect, useCallback, useId } from "preact/hooks";
import { Fragment, type ComponentChildren } from "preact";
import {
  SocialSectionProvider,
  useSocialSectionContext,
  type SocialSectionUserProfile,
} from "./SocialSectionContext";
import { TitledSection } from "./TitledSection";
import { Tooltip, type TooltipAnchor } from "../Tooltip/Tooltip";
import {
  useReadingHistoryTimeline,
  type TimelineTooltipContent,
} from "./useReadingHistoryTimeline";
import { Avatar } from "../Avatar/Avatar";
import { ResultMarks } from "../FiveVerses/ResultMarks";
import { ScoreList } from "../FiveVerses/ScoreList";
import { ReadingHistoryTimeline } from "../ReadingHistoryTimeline/ReadingHistoryTimeline";
import { FilterPills } from "../FilterPills/FilterPills";
import { useTimeContext } from "./TimeContext";
import { useI18n } from "../../i18n";
import {
  getTimelineYearTimespan,
  type Timespan,
} from "../../managers/TodayReadingHistory";
import { FEED_PAGE_SIZE } from "../../managers/TodayCommunityFeedPager";
import type {
  CommunityFeedItem,
  CommunityFeedKind,
  CrossedPathsFeedItem,
  GameFeedItem,
  NoteFeedItem,
  ReadingFeedItem,
} from "../../managers/TodayCommunityFeed";
import { formatAnnotationVerseNumbers } from "../../managers/AnnotationsManager";
import { getUserAnimalVisual } from "../../managers/SessionsManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { BibleTheme } from "../../managers/ThemeManager";
import type {
  TodayManager,
  TodayPassageTarget,
} from "../../managers/TodayManager";
import {
  formatGameDate,
  bonusIn,
  fullScore,
  scoreOf,
  scoringOf,
} from "../../managers/fiveVerses/game";
import { displayNameOf, trimmedOrNull } from "../../managers/Utils";
import { htmlToPlainText } from "../CreateAnnotationForm/PlainTextAnnotationEditor";
import { MaterialIcon } from "../icons";
import { IconButton } from "../IconButton/IconButton";
import { useTranslationShortName } from "../useTranslationShortName";
import { formatListParts } from "../../i18n/I18nContext";

const FEED_KINDS = ["all", "notes", "reading", "games"] as const;

/** How many avatars a crossed-paths row shows before collapsing to "+N". */
const MAX_AVATARS = 4;

/**
 * Placeholders a translated sentence carries where a name or a passage goes,
 * so each can be rendered as its own emphasised element. Private-use code
 * points, so they can't collide with anything a translator would type.
 */
const NAME_PLACEHOLDER = "";
const REFERENCE_PLACEHOLDER = "";

export const SocialSection = (props: {
  today: TodayManager;
  login: Pick<LoginManager, "userId" | "profile">;
  theme: ReadonlySignal<BibleTheme>;
  onOpenPassage: (target: TodayPassageTarget) => void;
  /**
   * Opens someone's profile card, from their name or picture in the feed.
   * Left out, names and pictures open nothing.
   */
  onOpenProfile?: (userId: string) => void;
  /** Opens a day's game, from a result in the feed. Left out, it isn't a link. */
  onOpenFiveVerses?: (date: string) => void;
}) => {
  const { communityMembers } = props.today;
  const { t } = useI18n();
  const userId = props.login.userId.value;
  const profile = props.login.profile.value;

  // Read during render on purpose: reading the signal subscribes this
  // component, so a friend's profile arriving re-renders the section.
  const friendReaders = props.today.friendReaders.value;
  // Keyed on content rather than the array's identity, so the map below (and
  // the filters effect that stores a new Map whenever it changes) only re-runs
  // when a friend's name or picture actually changes.
  const friendsKey = friendReaders
    .map((f) => `${f.userId}\u0000${f.name ?? ""}\u0000${f.pictureUrl ?? ""}`)
    .join("\u0001");

  // Profiles for the member list: the signed-in user's own from `login`, their
  // friends' from the friends list. Derived rather than held in state: every
  // input is already to hand during render, so an effect writing it would only
  // make the map lag a render behind its own inputs.
  const userProfileMap = useMemo(() => {
    const friendsById = new Map(friendReaders.map((f) => [f.userId, f]));
    const map = new Map<string, SocialSectionUserProfile>();
    for (const memberId of communityMembers.value) {
      const visual = getUserAnimalVisual(memberId);
      const isSelf = memberId === userId;
      const friend = friendsById.get(memberId);
      map.set(memberId, {
        name: isSelf
          ? (trimmedOrNull(profile?.name) ??
            t("anonymous", { defaultValue: "Anonymous" }))
          : displayNameOf(friend ?? { userId: memberId }, t),
        pictureUrl: isSelf ? profile?.pictureUrl : friend?.pictureUrl,
        color: visual.color,
        icon: visual.defaultIcon,
      });
    }
    return map;
  }, [
    communityMembers.value,
    userId,
    profile?.name,
    profile?.pictureUrl,
    friendsKey,
    t,
  ]);

  // Held by the manager, not here: the card is gone while Today is closed,
  // and coming back should show what was there.
  const {
    historyOpen,
    year,
    timespan,
    kind,
    history,
    pager,
    olderShown,
    showRecent,
    showHistory,
  } = props.today.communityFeed;
  const seeMoreBusy = useSignal(false);

  // While it's mounted, friends' notes it asked for are still wanted.
  useEffect(() => props.today.communityFeed.beginShowing(), []);

  // Stable identities, and that is load-bearing rather than tidiness: the
  // timeline hook memoises ~370 grid items against `selectDay`, so a fresh
  // function each render made that memo recompute every time. These close over
  // nothing but signals, whose own identities never change, so an empty
  // dependency list is correct.
  const selectYear = useCallback((selectedYear: number) => {
    year.value = selectedYear;
    timespan.value = undefined;
  }, []);

  const selectDay = useCallback((selectedTimespan: Timespan | undefined) => {
    timespan.value = selectedTimespan;
  }, []);

  const toggleHistory = useCallback(() => {
    // History opens on the current year with no day picked.
    if (!historyOpen.peek()) {
      year.value = new Date().getFullYear();
      timespan.value = undefined;
    }
    historyOpen.value = !historyOpen.peek();
  }, []);

  const selectKind = useCallback((next: CommunityFeedKind) => {
    kind.value = next;
    olderShown.value = 0;
  }, []);

  // The default view: recent rows up front, older ones as "See more" asks.
  // Started afresh when the member list changes, so signing in fills the feed,
  // and refreshed whenever the card appears or history closes, so coming back
  // to it is up to date.
  useSignalEffect(() => {
    if (historyOpen.value) return;
    showRecent(communityMembers.value);
  });

  // The history view: the day picked in the timeline, else the whole timeline
  // year. Crossed paths are left out here; they're for recent reading (#1848).
  useSignalEffect(() => {
    if (!historyOpen.value) return;
    const span = timespan.value ?? getTimelineYearTimespan(year.value);
    return showHistory(span, communityMembers.value);
  });

  const seeMore = async () => {
    const current = pager.peek();
    if (!current || seeMoreBusy.peek()) return;
    const kindAtClick = kind.peek();
    const target = olderShown.peek() + FEED_PAGE_SIZE;
    seeMoreBusy.value = true;
    try {
      await current.loadOlder(target, kindFilter(kindAtClick));
    } finally {
      seeMoreBusy.value = false;
    }
    if (pager.peek() === current && kind.peek() === kindAtClick) {
      olderShown.value = target;
    }
  };

  // The timeline hook reads this to know whose history to draw. Everyone in
  // the member list is shown; there is no per-person filter in this design.
  const userFilters = useSignal<Map<string, boolean>>(new Map());
  useEffect(() => {
    userFilters.value = new Map(
      [...userProfileMap.keys()].map((id) => [id, true])
    );
  }, [userProfileMap]);

  const accept = kindFilter(kind.value);
  let items: CommunityFeedItem[] = [];
  let ready = false;
  let showSeeMore = false;
  if (historyOpen.value) {
    items = history.value.items.filter(accept);
    ready = history.value.status === "ready";
  } else if (pager.value) {
    const current = pager.value;
    const older = current.older.value.filter(accept);
    items = [
      ...current.recent.value.filter(accept),
      ...older.slice(0, olderShown.value),
    ];
    ready = !current.loadingRecent.value;
    // Hidden while the pager looks ahead on its own, so the link doesn't
    // flash up only to vanish when there turns out to be nothing older.
    showSeeMore =
      ready &&
      (older.length > olderShown.value || current.mayHaveOlder.value) &&
      (seeMoreBusy.value || !current.loadingOlder.value);
  }

  return (
    <SocialSectionProvider
      value={{
        userFilters: userFilters.value,
        userProfileMap,
        year: year.value,
        timespan: timespan.value,
        selectYear,
        selectDay,
      }}
    >
      <TitledSection title={t("community", { defaultValue: "COMMUNITY" })}>
        <FeedCard
          today={props.today}
          theme={props.theme}
          selfUserId={userId}
          historyOpen={historyOpen.value}
          onToggleHistory={toggleHistory}
          kind={kind.value}
          onSelectKind={selectKind}
          items={items}
          ready={ready}
          seeMore={
            showSeeMore
              ? { busy: seeMoreBusy.value, onClick: () => void seeMore() }
              : undefined
          }
          onOpenPassage={props.onOpenPassage}
          onOpenProfile={props.onOpenProfile}
          onOpenFiveVerses={props.onOpenFiveVerses}
        />
      </TitledSection>
    </SocialSectionProvider>
  );
};

/** Whether a row belongs under the selected kind pill. */
function kindFilter(
  kind: CommunityFeedKind
): (item: CommunityFeedItem) => boolean {
  if (kind === "notes") return (item) => item.type === "note";
  if (kind === "games") return (item) => item.type === "game";
  if (kind === "reading") {
    return (item) => item.type === "reading" || item.type === "crossed-paths";
  }
  return () => true;
}

function FeedCard(props: {
  today: TodayManager;
  theme: ReadonlySignal<BibleTheme>;
  selfUserId: string | null;
  historyOpen: boolean;
  onToggleHistory: () => void;
  kind: CommunityFeedKind;
  onSelectKind: (kind: CommunityFeedKind) => void;
  /** The rows to show, already filtered to the selected kind. */
  items: CommunityFeedItem[];
  /** False while the first rows are still loading. */
  ready: boolean;
  /** Present while there may be older rows to reveal. */
  seeMore?: { busy: boolean; onClick: () => void };
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenProfile?: (userId: string) => void;
  onOpenFiveVerses?: (date: string) => void;
}) {
  const { t, language } = useI18n();
  const { timespan } = useSocialSectionContext();

  const kindLabels: Record<CommunityFeedKind, string> = {
    all: t("all", { defaultValue: "All" }),
    notes: t("notes", { defaultValue: "Notes" }),
    reading: t("feed-reading", { defaultValue: "Reading" }),
    games: t("feed-games", { defaultValue: "Games" }),
  };
  const historyLabel = t("feed-history", { defaultValue: "History" });

  const dateLabel =
    props.historyOpen && timespan
      ? new Intl.DateTimeFormat(language, {
          month: "short",
          day: "numeric",
          year: "numeric",
        }).format(new Date(timespan.to * 1000))
      : undefined;

  return (
    <div className="sb-today-feed-card">
      <div className="sb-today-feed-toolbar">
        <FilterPills
          className="sb-today-feed-kind-filter"
          aria-label={t("feed-filters", { defaultValue: "Filter activity" })}
          options={FEED_KINDS.map((id) => ({
            value: id,
            label: kindLabels[id],
          }))}
          value={props.kind}
          onChange={props.onSelectKind}
        />
        <IconButton
          icon="history"
          label={historyLabel}
          pressed={props.historyOpen}
          onClick={props.onToggleHistory}
          className="sb-today-feed-history-button"
        />
      </div>
      {props.historyOpen && (
        <Fragment>
          <ReadingHistoryTimelineSection
            today={props.today}
            theme={props.theme}
          />
          {dateLabel && (
            <span className="sb-today-date-label">{dateLabel}</span>
          )}
        </Fragment>
      )}
      {/* Above the list, not at its foot: late rows land anywhere in it. */}
      {!props.ready && props.items.length > 0 && (
        <LoadingStatus size="pill" className="sb-today-feed-loading">
          {t("feed-loading-more", {
            defaultValue: "Loading more activity…",
          })}
        </LoadingStatus>
      )}
      {props.items.length > 0 ? (
        <ul className="sb-today-feed-list">
          {props.items.map((item) => (
            <FeedRow
              key={item.id}
              item={item}
              selfUserId={props.selfUserId}
              today={props.today}
              onOpenPassage={props.onOpenPassage}
              onOpenProfile={props.onOpenProfile}
              onOpenFiveVerses={props.onOpenFiveVerses}
            />
          ))}
        </ul>
      ) : props.ready ? (
        <EmptyState className="sb-today-feed-empty">
          {props.kind === "notes"
            ? t("feed-empty-notes", {
                defaultValue: "No notes in this time frame yet.",
              })
            : props.kind === "reading"
              ? t("feed-empty-reading", {
                  defaultValue: "No reading in this time frame yet.",
                })
              : props.kind === "games"
                ? t("feed-empty-games", {
                    defaultValue: "No games in this time frame yet.",
                  })
                : t("feed-empty", {
                    defaultValue: "No activity in this time frame yet.",
                  })}
        </EmptyState>
      ) : (
        <FeedSkeleton />
      )}
      {props.seeMore && (
        <button
          type="button"
          className="sb-today-feed-see-more"
          onClick={props.seeMore.onClick}
          disabled={props.seeMore.busy}
          aria-busy={props.seeMore.busy}
        >
          {t("see-more", { defaultValue: "See more" })}
        </button>
      )}
    </div>
  );
}

/**
 * Rows shaped like the feed's, while it has nothing to show yet. Every other
 * row has a quote line, as a note does.
 */
function FeedSkeleton() {
  const { t } = useI18n();
  return (
    <SkeletonContainer
      className="sb-today-feed-skeleton"
      label={t("feed-loading", { defaultValue: "Loading activity…" })}
    >
      {[0, 1, 2].map((row) => (
        <div key={row} className="sb-today-feed-skeleton-row">
          <Skeleton shape="circle" width="2.25rem" height="2.25rem" />
          <div className="sb-today-feed-skeleton-body">
            <Skeleton shape="line" width={row === 1 ? "55%" : "75%"} />
            {row !== 1 && <Skeleton shape="line" width="45%" />}
          </div>
          <Skeleton shape="line" width="2rem" />
        </div>
      ))}
    </SkeletonContainer>
  );
}

/**
 * Adapts the shared `Tooltip` to the shape `ReadingHistoryTimeline` injects:
 * the timeline hands its renderer a `contentsData` array, the shell takes
 * children.
 */
function TimelineTooltip(props: {
  contentsData: TimelineTooltipContent[];
  anchor: TooltipAnchor;
  offsetY?: number;
}) {
  return (
    <Tooltip anchor={props.anchor} offsetY={props.offsetY}>
      {props.contentsData.map((data) => data.content)}
    </Tooltip>
  );
}

function ReadingHistoryTimelineSection(props: {
  today: TodayManager;
  theme: ReadonlySignal<BibleTheme>;
}) {
  const { itemsData, timelineRef, footer } = useReadingHistoryTimeline(props);

  return (
    <ReadingHistoryTimeline
      itemsData={itemsData}
      timelineRef={timelineRef}
      footer={footer}
      Tooltip={TimelineTooltip}
    />
  );
}

// ─── rows ──────────────────────────────────────────────────────────────────

function FeedRow(props: {
  item: CommunityFeedItem;
  selfUserId: string | null;
  today: TodayManager;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenProfile?: (userId: string) => void;
  onOpenFiveVerses?: (date: string) => void;
}) {
  const { item } = props;
  switch (item.type) {
    case "game":
      return <GameRow {...props} item={item} />;
    case "note":
      return <NoteRow {...props} item={item} />;
    case "crossed-paths":
      return <CrossedPathsRow {...props} item={item} />;
    case "reading":
      return <ReadingRow {...props} item={item} />;
  }
}

function NoteRow(props: {
  item: NoteFeedItem;
  selfUserId: string | null;
  today: TodayManager;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenProfile?: (userId: string) => void;
}) {
  const { item } = props;
  const { t } = useI18n();
  const bookName = props.today.bookNames.value.get(item.bookId) ?? item.bookId;
  const translation = useTranslationShortName(props.today, item.translationId);
  const passage =
    item.verses.length > 0
      ? `${bookName} ${item.chapter}:${formatAnnotationVerseNumbers(item.verses)}`
      : `${bookName} ${item.chapter}`;
  const reference = translation
    ? t("with-translation", {
        label: passage,
        translation,
        defaultValue: "{{label}} • {{translation}}",
      })
    : passage;
  const sentence = item.isReply
    ? t("feed-replied-on", {
        name: NAME_PLACEHOLDER,
        reference: REFERENCE_PLACEHOLDER,
        defaultValue: "{{name}} replied on {{reference}}",
      })
    : t("feed-noted-on", {
        name: NAME_PLACEHOLDER,
        reference: REFERENCE_PLACEHOLDER,
        defaultValue: "{{name}} noted on {{reference}}",
      });
  // Flattened to text: the feed quotes a note, it doesn't host its formatting,
  // and a note is somebody else's markup.
  const text = useMemo(() => htmlToPlainText(item.html).trim(), [item.html]);

  return (
    <li className="sb-today-feed-row sb-today-feed-row-note">
      <FeedAvatars
        userIds={[item.userId]}
        selfUserId={props.selfUserId}
        onOpenProfile={props.onOpenProfile}
      />
      <div className="sb-today-feed-row-body">
        <FeedSentence
          sentence={sentence}
          userIds={[item.userId]}
          selfUserId={props.selfUserId}
          onOpenProfile={props.onOpenProfile}
          reference={reference}
          onOpenReference={() =>
            props.onOpenPassage({
              bookId: item.bookId,
              chapter: item.chapter,
              verse: item.verses[0],
              ...(item.translationId
                ? { translationId: item.translationId }
                : {}),
            })
          }
        />
        {text && (
          <blockquote className="sb-today-feed-note-text">{text}</blockquote>
        )}
      </div>
      <FeedTime seconds={item.time} />
    </li>
  );
}

function CrossedPathsRow(props: {
  item: CrossedPathsFeedItem;
  selfUserId: string | null;
  today: TodayManager;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenProfile?: (userId: string) => void;
}) {
  const { item } = props;
  const { t } = useI18n();
  const bookName = props.today.bookNames.value.get(item.bookId) ?? item.bookId;
  const reference = `${bookName} ${formatAnnotationVerseNumbers(item.chapters)}`;

  // "You" leads, the way the sentence is read.
  const orderedIds = [
    ...item.userIds.filter((id) => id === props.selfUserId),
    ...item.userIds.filter((id) => id !== props.selfUserId),
  ];
  const sentence =
    orderedIds.length > 2
      ? t("feed-all-read", {
          names: NAME_PLACEHOLDER,
          reference: REFERENCE_PLACEHOLDER,
          defaultValue: "{{names}} all read {{reference}}",
        })
      : t("feed-both-read", {
          names: NAME_PLACEHOLDER,
          reference: REFERENCE_PLACEHOLDER,
          defaultValue: "{{names}} both read {{reference}}",
        });

  return (
    <li className="sb-today-feed-row sb-today-feed-row-crossed-paths">
      <FeedAvatars
        userIds={orderedIds}
        selfUserId={props.selfUserId}
        onOpenProfile={props.onOpenProfile}
      />
      <div className="sb-today-feed-row-body">
        <FeedSentence
          sentence={sentence}
          userIds={orderedIds}
          selfUserId={props.selfUserId}
          onOpenProfile={props.onOpenProfile}
          reference={reference}
          onOpenReference={() =>
            props.onOpenPassage({
              bookId: item.bookId,
              chapter: item.chapters[0] ?? 1,
            })
          }
        />
      </div>
      <FeedTime seconds={item.time} />
    </li>
  );
}

function ReadingRow(props: {
  item: ReadingFeedItem;
  selfUserId: string | null;
  today: TodayManager;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenProfile?: (userId: string) => void;
}) {
  const { item } = props;
  const { t } = useI18n();
  const bookName = props.today.bookNames.value.get(item.bookId) ?? item.bookId;
  const reference = `${bookName} ${formatAnnotationVerseNumbers(item.chapters)}`;

  return (
    <li className="sb-today-feed-row sb-today-feed-row-reading">
      <FeedAvatars
        userIds={[item.userId]}
        selfUserId={props.selfUserId}
        onOpenProfile={props.onOpenProfile}
      />
      <div className="sb-today-feed-row-body">
        <FeedSentence
          sentence={t("feed-read", {
            name: NAME_PLACEHOLDER,
            reference: REFERENCE_PLACEHOLDER,
            defaultValue: "{{name}} read {{reference}}",
          })}
          userIds={[item.userId]}
          selfUserId={props.selfUserId}
          onOpenProfile={props.onOpenProfile}
          reference={reference}
          onOpenReference={() =>
            props.onOpenPassage({
              bookId: item.bookId,
              chapter: item.chapters[0] ?? 1,
            })
          }
        />
      </div>
      <FeedTime seconds={item.time} />
    </li>
  );
}

/**
 * One day of the game: who's ahead, or who won, over a list of everyone's
 * scores that opens and closes.
 */
function GameRow(props: {
  item: GameFeedItem;
  selfUserId: string | null;
  onOpenProfile?: (userId: string) => void;
  onOpenFiveVerses?: (date: string) => void;
}) {
  const { item, selfUserId, onOpenFiveVerses } = props;
  const { t, language } = useI18n();
  const { userProfileMap } = useSocialSectionContext();
  const isOpen = useSignal(false);
  const listId = useId();
  const [best] = item.scores;
  if (!best) return null;

  const scoring = scoringOf(item.date);
  const score = scoreOf(best.points);
  const bonus = bonusIn(best.points, scoring);
  // Everyone level at the top shares it.
  const leaders = item.scores
    .filter(({ points }) => scoreOf(points) === score)
    .map(({ userId }) => userId);
  const isAlone = item.scores.length === 1;
  const placeholders = {
    names: NAME_PLACEHOLDER,
    game: REFERENCE_PLACEHOLDER,
    score,
  };
  const sentence = isAlone
    ? bonus
      ? t("feed-played-bonus", {
          name: NAME_PLACEHOLDER,
          game: REFERENCE_PLACEHOLDER,
          score,
          max: fullScore(scoring),
          bonus,
          defaultValue:
            "{{name}} scored {{score}} of {{max}} in the {{game}}, with {{bonus}} in bonuses",
        })
      : t("feed-played", {
          name: NAME_PLACEHOLDER,
          game: REFERENCE_PLACEHOLDER,
          score,
          max: fullScore(scoring),
          defaultValue: "{{name}} scored {{score}} of {{max}} in the {{game}}",
        })
    : item.isOver
      ? t("feed-game-won", {
          ...placeholders,
          date: formatGameDate(item.date, language),
          defaultValue: "{{names}} won {{date}} with {{score}} in the {{game}}",
        })
      : t("feed-game-leading", {
          ...placeholders,
          defaultValue:
            "Best score so far: {{names}}, with {{score}} in the {{game}}",
        });

  return (
    <li className="sb-today-feed-row sb-today-feed-row-game">
      <FeedAvatars
        userIds={
          isAlone || item.isOver
            ? leaders
            : item.scores.map((each) => each.userId)
        }
        selfUserId={selfUserId}
        onOpenProfile={props.onOpenProfile}
      />
      <div className="sb-today-feed-row-body">
        <FeedSentence
          sentence={sentence}
          userIds={leaders}
          selfUserId={selfUserId}
          onOpenProfile={props.onOpenProfile}
          reference={t("five-verses", {
            defaultValue: "Chapter and Verse Guessing Game",
          })}
          onOpenReference={() => onOpenFiveVerses?.(item.date)}
        />
        {isAlone ? (
          <ResultMarks points={best.points} scoring={scoring} />
        ) : (
          <button
            type="button"
            className="sb-today-feed-scores-toggle sb-today-clickable"
            aria-expanded={isOpen.value}
            aria-controls={listId}
            onClick={() => (isOpen.value = !isOpen.value)}
          >
            {t("feed-game-scores", {
              count: item.scores.length,
              defaultValue: "See all {{count}} scores",
            })}
            <MaterialIcon aria-hidden="true">expand_more</MaterialIcon>
          </button>
        )}
      </div>
      <FeedTime seconds={item.time} />
      {!isAlone && (
        <div
          id={listId}
          className="sb-today-feed-scores"
          hidden={!isOpen.value}
        >
          <ScoreList
            scoring={scoring}
            selfUserId={selfUserId}
            scores={item.scores.map(({ userId, points }) => {
              const profile = userProfileMap.get(userId);
              return {
                userId,
                points,
                name: displayName(userId, selfUserId, profile, t),
                pictureUrl: profile?.pictureUrl ?? null,
              };
            })}
          />
        </div>
      )}
    </li>
  );
}

// ─── pieces ────────────────────────────────────────────────────────────────

/**
 * A translated sentence with its names and passage rendered as emphasised
 * elements, in whatever order the translation put them. The passage is a
 * button that opens it in the reader, and so is each name but the user's own,
 * which opens that person's profile card.
 */
function FeedSentence(props: {
  sentence: string;
  /** Who the sentence is about, in the order they're named. */
  userIds: string[];
  selfUserId: string | null;
  onOpenProfile?: ((userId: string) => void) | undefined;
  reference: string;
  onOpenReference: () => void;
}) {
  const names = <FeedNames {...props} />;
  const parts: ComponentChildren[] = [];
  const pattern = new RegExp(`[${NAME_PLACEHOLDER}${REFERENCE_PLACEHOLDER}]`);
  let rest = props.sentence;
  let key = 0;
  while (rest.length > 0) {
    const match = pattern.exec(rest);
    if (!match) {
      parts.push(rest);
      break;
    }
    if (match.index > 0) {
      parts.push(rest.slice(0, match.index));
    }
    parts.push(
      match[0] === NAME_PLACEHOLDER ? (
        <Fragment key={key++}>{names}</Fragment>
      ) : (
        <button
          key={key++}
          type="button"
          className="sb-today-feed-reference sb-today-clickable"
          onClick={props.onOpenReference}
        >
          {props.reference}
        </button>
      )
    );
    rest = rest.slice(match.index + 1);
  }
  return <p className="sb-today-feed-sentence">{parts}</p>;
}

/**
 * The people a sentence names, joined the way the language lists them. Each
 * one but the user is a button that opens their profile card.
 */
function FeedNames(props: {
  userIds: string[];
  selfUserId: string | null;
  onOpenProfile?: ((userId: string) => void) | undefined;
}) {
  const { t, language } = useI18n();
  const { userProfileMap } = useSocialSectionContext();
  const names = props.userIds.map((id) =>
    displayName(id, props.selfUserId, userProfileMap.get(id), t)
  );
  const { onOpenProfile } = props;
  return (
    <>
      {formatListParts(names, language).map((part, i) => {
        if (part.type === "literal") {
          return part.value;
        }
        const userId = props.userIds[part.index]!;
        const name = names[part.index]!;
        if (userId === props.selfUserId || !onOpenProfile) {
          return (
            <strong key={i} className="sb-today-feed-name">
              {name}
            </strong>
          );
        }
        return (
          <button
            key={i}
            type="button"
            className="sb-today-feed-name sb-today-feed-person sb-today-clickable"
            aria-label={t("view-profile-of", {
              name,
              defaultValue: "View {{name}}'s profile",
            })}
            onClick={() => onOpenProfile(userId)}
          >
            {name}
          </button>
        );
      })}
    </>
  );
}

/** One avatar, or an overlapping stack for a crossed-paths row. */
function FeedAvatars(props: {
  userIds: string[];
  selfUserId: string | null;
  onOpenProfile?: ((userId: string) => void) | undefined;
}) {
  const { userProfileMap } = useSocialSectionContext();
  const { onOpenProfile } = props;
  const shown = props.userIds.slice(0, MAX_AVATARS);
  const extra = props.userIds.length - shown.length;
  return (
    <div className="sb-today-feed-avatars">
      {shown.map((id) => {
        const profile = userProfileMap.get(id);
        // A reader can appear in the feed before their profile has loaded;
        // their colour and icon are a hash of their id, so those still show.
        const icon = (
          <Avatar
            imageUrl={profile?.pictureUrl ?? null}
            visual={getUserAnimalVisual(id)}
            title={profile?.name ?? ""}
          />
        );
        if (id === props.selfUserId || !onOpenProfile) {
          return (
            <span key={id} className="sb-today-feed-avatar-slot">
              {icon}
            </span>
          );
        }
        // The name in the sentence already opens this profile for the
        // keyboard and screen readers, so the picture stays out of their way
        // rather than being a second stop on every row.
        return (
          <button
            key={id}
            type="button"
            className="sb-today-feed-avatar-slot sb-today-feed-avatar-button"
            tabIndex={-1}
            aria-hidden="true"
            // Keeps a press from moving focus onto something hidden from
            // screen readers.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onOpenProfile(id)}
          >
            {icon}
          </button>
        );
      })}
      {extra > 0 && (
        <span className="sb-today-feed-avatars-extra">{`+${extra}`}</span>
      )}
    </div>
  );
}

/**
 * When something happened, the way a feed says it: the clock time if today,
 * "Yesterday" if yesterday, otherwise the date. Re-renders with the shared
 * tick so a row written at 23:59 becomes "Yesterday" without a reload.
 */
function FeedTime(props: { seconds: number }) {
  const { t, language } = useI18n();
  const { tick } = useTimeContext();
  const label = useMemo(
    () => formatFeedTime(props.seconds * 1000, language, t, Date.now()),
    // `tick` is the clock; see above.
    [props.seconds, language, t, tick]
  );
  return (
    <time
      className="sb-today-feed-time"
      dateTime={new Date(props.seconds * 1000).toISOString()}
    >
      {label}
    </time>
  );
}

export function formatFeedTime(
  timeMs: number,
  language: string,
  t: (key: string, options: { defaultValue: string }) => string,
  nowMs: number
): string {
  const time = new Date(timeMs);
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (time >= today) {
    return new Intl.DateTimeFormat(language, {
      hour: "numeric",
      minute: "2-digit",
    }).format(time);
  }
  if (time >= yesterday) {
    return t("yesterday", { defaultValue: "Yesterday" });
  }
  return new Intl.DateTimeFormat(language, {
    month: "short",
    day: "numeric",
    ...(time.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  }).format(time);
}

function displayName(
  userId: string,
  selfUserId: string | null,
  profile: SocialSectionUserProfile | undefined,
  t: (key: string, options: { defaultValue: string }) => string
): string {
  if (userId === selfUserId) {
    return t("you", { defaultValue: "You" });
  }
  return profile?.name ?? t("anonymous", { defaultValue: "Anonymous" });
}
