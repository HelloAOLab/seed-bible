import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { Annotation } from "../../managers/AnnotationsManager";
import { toFriendProfile, type Friend } from "../../managers/FriendsManager";
import type { FriendContent } from "../../managers/FriendContentManager";
import type { Playlist } from "../../managers/PlaylistManager";
import {
  latestReadingPlanProgress,
  parseReadingPlanId,
  type ReadingPlan,
} from "../../managers/ReadingPlansManager";
import type { TodayPassageTarget } from "../../managers/TodayManager";
import type { ContentFilter } from "../../managers/YourContentManager";
import { useI18n } from "../../i18n";
import { ExpandableText } from "../ExpandableText/ExpandableText";
import { MaterialIcon } from "../icons";
import { Spinner } from "../Spinner/Spinner";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";
import { Button } from "../Button/Button";
import { SearchBar } from "../SearchBar/SearchBar";
import { Select } from "../Select/Select";
import { PlaylistRow } from "../Discover/PlaylistRow";
import { openRemoveFriendConfirm } from "../FriendsPane/friendActions";
import { parseUserId } from "../FriendsPane/friendLinks";
import { ProfileMenu } from "../ProfilePane/ProfileMenu";
import { ProfileAvatar } from "../ProfileAvatar/ProfileAvatar";
import { pickActivePlan, ReadingPlansCard } from "../ProfilePane/ProfilePane";
import {
  findKnownPerson,
  FriendshipActions,
  personIdentityName,
  type PersonProfileDeps,
  type ProfileLookup,
} from "../FriendsPane/PersonCard";
import {
  AnnotationCard,
  contentFilterLabel,
  contentMatcher,
  contentSections,
  HighlightRow,
  searchAnnotations,
  searchHighlights,
  SectionHeader,
} from "../YourContentPane/ContentParts";
import "../ProfilePane/ProfilePane.css";
import "./FriendProfilePane.css";

export const FRIEND_PROFILE_PANE_ID = "friend-profile-pane";

/** Saves stay private, so a friend's content has no Saves filter. */
const FRIEND_CONTENT_FILTERS: ContentFilter[] = [
  "all",
  "annotations",
  "highlights",
  "playlists",
];

export interface FriendProfileScreenProps {
  state: SeedBibleState;
  /** Whose profile this is. */
  userId: string;
  /** Opens a passage in the reader and leaves this screen. */
  onOpenPassage: (target: TodayPassageTarget) => void;
  /** Opens a reply in Discover, under the note it answers, and leaves. */
  onOpenAnnotationThread: (annotation: Annotation) => void;
  /** Starts a playlist and leaves this screen. */
  onPlayPlaylist: (playlist: Playlist) => void;
  /**
   * Opens one of their reading plans and leaves this screen. Left out when a
   * plan can't be opened (there's no reader to open it beside), and then
   * their plan card shows the plan without offering to open it.
   */
  onOpenReadingPlan?: (plan: ReadingPlan) => void;
}

/**
 * Their profile, kept up to date: the friends lists' copy while it's all
 * there is, then a fresh read, which may have a newer description. `known`
 * says whether there's anything real to show yet: someone the friends lists
 * don't have is only a guessed name until the read comes back.
 */
function useFriendProfile(
  state: SeedBibleState,
  userId: string
): {
  person: Friend;
  lookup: ProfileLookup;
  known: boolean;
  retry: () => void;
} {
  const fetched = useSignal<Friend | null>(null);
  const lookup = useSignal<ProfileLookup>("loading");
  // Bumped by Try again, to read the profile once more.
  const attempt = useSignal(0);

  useEffect(() => {
    let cancelled = false;
    fetched.value = null;
    // A link cut short or mangled in copying can't name an account, so it's
    // answered without asking the server, as a friend link is.
    if (!parseUserId(userId)) {
      lookup.value = "no_account";
      return;
    }
    lookup.value = "loading";
    state.login.getPublicProfile(userId).then(
      (profile) => {
        if (cancelled) return;
        if (profile) {
          fetched.value = { userId, ...toFriendProfile(profile) };
          lookup.value = "found";
        } else {
          lookup.value = "no_account";
        }
      },
      (error) => {
        console.warn(`Could not load the profile for ${userId}:`, error);
        if (!cancelled) {
          lookup.value = "failed";
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [userId, attempt.value]);

  const listed = findKnownPerson(state.friends, userId);
  const person = fetched.value ??
    listed ?? {
      userId,
      name: null,
      pictureUrl: null,
      location: null,
      description: null,
    };
  return {
    person,
    lookup: lookup.value,
    known: !!(fetched.value ?? listed),
    retry: () => {
      attempt.value++;
    },
  };
}

/** The card at the top of the page, on its own: loading, or no one there. */
function ProfileTopOnly(props: { children: ComponentChildren }) {
  return (
    <div className="sb-content-screen sb-friend-profile">
      <div className="sb-profile-screen sb-friend-profile-top">
        <div className="sb-profile-content">{props.children}</div>
      </div>
    </div>
  );
}

/**
 * What a person's page is called, in its header and the browser tab: their
 * name once the friends lists have their profile, "Profile" until then, as
 * the card below shows a loading card rather than a stand-in name. Someone
 * the lists don't have keeps "Profile": the page's own read of their profile
 * isn't shared with the title, and their name is in the card just below.
 */
export function friendProfileTitle(
  friends: Parameters<typeof findKnownPerson>[0],
  userId: string,
  t: ReturnType<typeof useI18n>["t"]
): string {
  const listed = findKnownPerson(friends, userId);
  return listed
    ? personIdentityName(listed, t)
    : t("profile", { defaultValue: "Profile" });
}

/** Pane header title. A component so it can call `useI18n`. */
export function FriendProfilePaneTitle(props: {
  state: SeedBibleState;
  userId: string;
}) {
  const { t } = useI18n();
  return <>{friendProfileTitle(props.state.friends, props.userId, t)}</>;
}

/**
 * A friend's full profile (issue #2004): their picture, name, location and
 * description, what they're reading, your friendship with them, and their
 * notes, highlights and playlists to search through. The same layout as your
 * own profile, without anything only the owner can do.
 *
 * Their content only shows while they're your friend: removing them here, or
 * anywhere else, takes it off the page.
 */
export function FriendProfilePane(props: FriendProfileScreenProps) {
  const { state, userId } = props;
  const { friends, login } = state;
  const { t } = useI18n();
  const { person, lookup, known, retry } = useFriendProfile(state, userId);
  const name = personIdentityName(person, t);
  const signedIn = !!login.userId.value;
  const isFriend = friends.friendIds.value.includes(userId);
  // A removal started from the menu, still saving.
  const removing = useSignal(false);
  const removeFriend = () =>
    openRemoveFriendConfirm(
      { friends, modals: state.modals, toast: state.app.toast },
      person,
      async (run) => {
        removing.value = true;
        try {
          await run();
        } finally {
          removing.value = false;
        }
      }
    );

  // The friendship card's own deps, without the way to this page it would
  // otherwise offer.
  const deps: PersonProfileDeps = {
    login,
    friends,
    modals: state.modals,
    navigation: state.navigation,
    app: state.app,
  };

  // A link with a mistyped or made-up ID: say so, rather than drawing a
  // made-up person with nothing to do about them.
  if (lookup === "no_account") {
    return (
      <ProfileTopOnly>
        <div className="sb-profile-identity">
          <span className="sb-profile-avatar" aria-hidden="true">
            <MaterialIcon>person_off</MaterialIcon>
          </span>
          <p className="sb-profile-description">
            {t("person-profile-no-account", {
              defaultValue:
                "We couldn't find anyone with this user ID. It may have been copied incorrectly.",
            })}
          </p>
        </div>
      </ProfileTopOnly>
    );
  }

  // Their profile couldn't be read, and the friends lists don't have them:
  // anything shown would be a guessed name. Offer to read it again instead.
  if (lookup === "failed" && !known) {
    return (
      <ProfileTopOnly>
        <div className="sb-profile-identity">
          <span className="sb-profile-avatar" aria-hidden="true">
            <MaterialIcon>cloud_off</MaterialIcon>
          </span>
          <p className="sb-profile-description">
            {t("person-profile-load-failed", {
              defaultValue:
                "Couldn't load this profile. Check your connection and try again.",
            })}
          </p>
          <Button shape="pill" onClick={retry}>
            {t("try-again", { defaultValue: "Try again" })}
          </Button>
        </div>
      </ProfileTopOnly>
    );
  }

  // Someone the friends lists don't have: a guessed name would be shown,
  // then swapped for theirs, or for "no one has this ID".
  if (lookup === "loading" && !known) {
    return (
      <ProfileTopOnly>
        <SkeletonContainer
          className="sb-profile-identity"
          label={t("loading", { defaultValue: "Loading…" })}
        >
          <Skeleton shape="circle" width="4.75rem" height="4.75rem" />
          <Skeleton shape="line" width="10rem" height="1.5rem" />
        </SkeletonContainer>
      </ProfileTopOnly>
    );
  }

  return (
    <div className="sb-content-screen sb-friend-profile">
      <div className="sb-profile-screen sb-friend-profile-top">
        <div className="sb-profile-content">
          <div className="sb-profile-identity">
            <div className="sb-profile-card-actions">
              <ProfileMenu
                state={state}
                userId={userId}
                name={name}
                onRemoveFriend={isFriend ? removeFriend : undefined}
              />
            </div>
            <ProfileAvatar
              pictureUrl={person.pictureUrl}
              name={name}
              userId={userId}
            />
            <span className="sb-profile-name">{name}</span>
            {person.description ? (
              <ExpandableText
                className="sb-profile-description"
                readMoreLabel={t("read-more", { defaultValue: "Read more" })}
                readLessLabel={t("read-less", { defaultValue: "Read less" })}
              >
                {person.description}
              </ExpandableText>
            ) : null}
            {person.location ? (
              <p className="sb-profile-contact">
                <span className="sb-profile-location">
                  <MaterialIcon aria-hidden="true">location_on</MaterialIcon>
                  {person.location}
                </span>
              </p>
            ) : null}
            <div className="sb-friend-profile-friendship">
              <FriendshipActions
                person={person}
                lookup={lookup}
                deps={deps}
                quietWhenFriends
                removing={removing.value}
              />
            </div>
          </div>

          {isFriend ? (
            <FriendReadingPlans
              state={state}
              userId={userId}
              name={name}
              onOpen={props.onOpenReadingPlan}
            />
          ) : null}
        </div>
      </div>

      {!signedIn ? (
        <p className="sb-content-status">
          {t("friend-profile-signed-out", {
            defaultValue: "Sign in to see what your friends share.",
          })}
        </p>
      ) : !friends.hasLoaded.value ? (
        <p className="sb-content-status sb-content-status--loading">
          <Spinner />
        </p>
      ) : isFriend ? (
        <FriendContentList
          state={state}
          userId={userId}
          name={name}
          content={state.friendContent.getFriendContent(userId)}
          onOpenPassage={props.onOpenPassage}
          onOpenAnnotationThread={props.onOpenAnnotationThread}
          onPlayPlaylist={props.onPlayPlaylist}
        />
      ) : (
        <p className="sb-content-status">
          {t("friend-profile-not-friends", {
            name,
            defaultValue:
              "You'll see {{name}}'s notes, highlights and playlists here once you're friends.",
          })}
        </p>
      )}
    </div>
  );
}

/** Their furthest-along plan, like your own My reading plans card. */
function FriendReadingPlans(props: {
  state: SeedBibleState;
  userId: string;
  name: string;
  onOpen?: (plan: ReadingPlan) => void;
}) {
  const { readingPlans } = props.state;
  const { t } = useI18n();
  const progresses = readingPlans.getUserReadingPlanProgresses(
    props.userId
  ).value;
  // Restarting a plan adds a progress and keeps the old one, so only the
  // latest per plan says where they are now.
  const started = [...new Set(progresses.map((p) => p.planId))].flatMap(
    (planId) => {
      const locator = parseReadingPlanId(planId);
      const progress = latestReadingPlanProgress(progresses, planId);
      if (!locator || !progress) {
        return [];
      }
      const plan = readingPlans.getReadingPlanByLocator(
        locator.recordName,
        locator.address
      ).value;
      return plan ? [{ plan, progress }] : [];
    }
  );
  const active = pickActivePlan(started);

  return (
    <ReadingPlansCard
      plan={active}
      title={t("friend-reading-plans", {
        name: props.name,
        defaultValue: "{{name}}'s reading plans",
      })}
      linkLabel={t("view-plan", { defaultValue: "View plan" })}
      emptyMessage={t("friend-no-active-reading-plan", {
        name: props.name,
        defaultValue: "{{name}} isn't reading a plan right now.",
      })}
      onOpen={
        active && props.onOpen ? () => props.onOpen?.(active.plan) : undefined
      }
    />
  );
}

/**
 * Their notes, highlights and playlists, searched and filtered like Your
 * content. Read-only: opening a note or highlight goes to its verse, and a
 * playlist plays.
 */
function FriendContentList(props: {
  state: SeedBibleState;
  userId: string;
  name: string;
  content: FriendContent;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenAnnotationThread: (annotation: Annotation) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
}) {
  const { state, content, name } = props;
  const { t } = useI18n();
  const query = useSignal("");
  const filter = useSignal<ContentFilter>("all");
  const searching = query.value.trim().length > 0;

  // As on Your content: highlights are searched by their words only once
  // someone searches, which reads their chapters back. Again when more
  // arrive mid-search, which reads only the new ones.
  const highlightList = content.highlights.value;
  useEffect(() => {
    if (searching) {
      void content.highlightVerseText.read();
    }
  }, [searching, content, highlightList]);

  const selected = filter.value;

  const bookNames = state.today.bookNames.value;
  const matches = contentMatcher(query.value);
  const annotations = searchAnnotations(
    content.annotations.value,
    matches,
    bookNames
  );
  const highlights = searchHighlights(
    content.highlights.value,
    matches,
    bookNames,
    content.highlightVerseText.text.value
  );
  const playlists = state.playlists
    .getUserPlaylists(props.userId)
    .value.filter((p) => matches(p.title, p.description));

  const status = content.status.value;
  const stillSearching =
    searching && content.highlightVerseText.isReading.value;
  const { showing, limit, seeAll } = contentSections(selected, (section) => {
    filter.value = section;
  });

  const counts: Partial<Record<ContentFilter, number>> = {
    annotations: annotations.length,
    highlights: highlights.length,
    playlists: playlists.length,
  };
  const empty =
    status === "ready" &&
    !stillSearching &&
    (selected === "all"
      ? Object.values(counts).every((count) => count === 0)
      : counts[selected] === 0);
  // Their playlists are a read of their own: until it's back, an empty list
  // there doesn't yet mean they have none.
  const waitingOnPlaylists =
    (selected === "all" || selected === "playlists") &&
    !state.playlists.hasReadUserPlaylists(props.userId).value;
  const nothingToShow = empty && !waitingOnPlaylists;
  const gathering =
    status === "loading" || stillSearching || (empty && waitingOnPlaylists);

  const emptyMessage = (): string => {
    if (searching) {
      return t("your-content-no-matches", {
        defaultValue: "Nothing matches that search.",
      });
    }
    switch (selected) {
      case "annotations":
        return t("friend-content-empty-annotations", {
          name,
          defaultValue: "{{name}} hasn't written any notes yet.",
        });
      case "highlights":
        return t("friend-content-empty-highlights", {
          name,
          defaultValue: "{{name}} hasn't highlighted any verses yet.",
        });
      case "playlists":
        return t("friend-content-empty-playlists", {
          name,
          defaultValue: "{{name}} hasn't made any playlists yet.",
        });
      default:
        return t("friend-content-empty", {
          name,
          defaultValue:
            "{{name}} hasn't shared any notes, highlights or playlists yet.",
        });
    }
  };

  return (
    <div className="sb-content-inner sb-friend-profile-content">
      <SearchBar
        className="sb-content-search"
        value={query.value}
        onInput={(value) => {
          query.value = value;
        }}
        placeholder={t("search-placeholder", { defaultValue: "Search..." })}
        aria-label={t("search-friend-content", {
          name,
          defaultValue: "Search {{name}}'s content",
        })}
      />

      <div className="sb-content-toolbar">
        <Select
          size="sm"
          className="sb-content-filters"
          aria-label={t("friend-content-filters", {
            name,
            defaultValue: "Filter {{name}}'s content",
          })}
          value={selected}
          onValueChange={(value) => {
            filter.value = value as ContentFilter;
          }}
        >
          {FRIEND_CONTENT_FILTERS.map((value) => (
            <option key={value} value={value}>
              {contentFilterLabel(value, t)}
            </option>
          ))}
        </Select>
      </div>

      {gathering ? (
        <LoadingStatus size="pill" className="sb-content-loading">
          {t("loading-friend-content", {
            name,
            defaultValue: "Gathering {{name}}'s content…",
          })}
        </LoadingStatus>
      ) : null}

      {status === "error" ? (
        <div className="sb-content-status">
          <p>
            {t("friend-content-load-failed", {
              name,
              defaultValue:
                "{{name}}'s notes and highlights couldn't be loaded.",
            })}
          </p>
          <Button
            shape="pill"
            className="sb-content-retry"
            onClick={content.retry}
          >
            {t("try-again", { defaultValue: "Try again" })}
          </Button>
        </div>
      ) : null}

      {nothingToShow ? (
        <p className="sb-content-status">{emptyMessage()}</p>
      ) : null}

      {showing("annotations") && annotations.length > 0 ? (
        <section className="sb-content-section">
          <SectionHeader
            title={t("annotations", { defaultValue: "Annotations" })}
            onSeeAll={seeAll("annotations", annotations)}
          />
          <div className="sb-content-annotations">
            {annotations.slice(0, limit(annotations)).map((annotation) => (
              <AnnotationCard
                key={annotation.id}
                state={state}
                annotation={annotation}
                onOpenThread={() => props.onOpenAnnotationThread(annotation)}
              />
            ))}
          </div>
        </section>
      ) : null}

      {showing("highlights") && highlights.length > 0 ? (
        <section className="sb-content-section">
          <SectionHeader
            title={t("highlights", { defaultValue: "Highlights" })}
            onSeeAll={seeAll("highlights", highlights)}
          />
          <div className="sb-content-highlights">
            {highlights.slice(0, limit(highlights)).map((stored, index) => (
              <HighlightRow
                key={`${stored.translationId}/${stored.bookId}/${stored.chapterNumber}/${index}`}
                state={state}
                stored={stored}
                onOpenPassage={props.onOpenPassage}
              />
            ))}
          </div>
        </section>
      ) : null}

      {showing("playlists") && playlists.length > 0 ? (
        <section className="sb-content-section">
          <SectionHeader
            title={t("playlists", { defaultValue: "Playlists" })}
            onSeeAll={seeAll("playlists", playlists)}
          />
          <ul className="sb-discover-list">
            {playlists.slice(0, limit(playlists)).map((playlist) => (
              <PlaylistRow
                key={playlist.id}
                playlist={playlist}
                playlists={state.playlists}
                modals={state.modals}
                app={state.app}
                embedThemes={state.theme?.themes}
                onPlay={props.onPlayPlaylist}
                readOnly
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
