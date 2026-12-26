import { useSignal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import { useI18n } from "../../i18n";
import {
  FIVE_VERSES_CHALLENGER_PARAM,
  FIVE_VERSES_PARAM,
} from "../../managers/fiveVerses/FiveVersesManager";
import {
  FIRST_GAME_DATE,
  gameDateToday,
  emojiFor,
  isPracticeGame,
  pointsToEmoji,
  MAX_SCORE,
  newPracticeGame,
  percentOf,
  scoreOf,
  shiftGameDate,
  VERSE_POINTS,
  type GameResult,
} from "../../managers/fiveVerses/game";
import type { PuzzleVerse } from "../../managers/fiveVerses/puzzle";
import { toFriendProfile } from "../../managers/FriendsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { getUserAnimalVisual } from "../../managers/SessionsManager";
import { displayNameOf } from "../../managers/Utils";
import { Avatar } from "../Avatar/Avatar";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import { SettingRow } from "../SettingRow/SettingRow";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";
import { Switch } from "../Switch/Switch";
import { formatGameDate } from "./FiveVersesPage";
import { ResultMarks } from "./ResultMarks";

/** Someone's result for `date`: undefined while loading, null if there's none to see. */
function useResultOf(state: SeedBibleState, userId: string, date: string) {
  const result = useSignal<GameResult | null | undefined>(undefined);
  useEffect(() => {
    let isActive = true;
    result.value = undefined;
    void state.fiveVerses.getResults(userId).then((results) => {
      if (isActive) result.value = results[date] ?? null;
    });
    return () => {
      isActive = false;
    };
  }, [userId, date]);
  return result.value;
}

/** The score to beat, above a game opened from someone's link. */
export function ChallengeBanner(props: {
  state: SeedBibleState;
  /** From the link: who it is, or just their score if they weren't signed in. */
  challenger: string;
  date: string;
  /** The player's own score, once they've finished. */
  ownScore: number | null;
}) {
  const { challenger, ownScore } = props;
  if (/^\d{1,4}$/.test(challenger)) {
    const score = Number(challenger);
    return score <= MAX_SCORE ? (
      <ChallengeMessage name={null} score={score} ownScore={ownScore} />
    ) : null;
  }
  return (
    <MemberChallenge
      state={props.state}
      challengerId={challenger}
      date={props.date}
      ownScore={ownScore}
    />
  );
}

function MemberChallenge(props: {
  state: SeedBibleState;
  challengerId: string;
  date: string;
  ownScore: number | null;
}) {
  const { state, challengerId, ownScore } = props;
  const { t } = useI18n();
  const result = useResultOf(state, challengerId, props.date);
  const fetchedName = useSignal<string | null>(null);
  const friend = state.friends.friends.value.find(
    (candidate) => candidate.userId === challengerId
  );
  useEffect(() => {
    let isActive = true;
    state.login.getPublicProfile(challengerId).then(
      (profile) => {
        if (isActive) fetchedName.value = toFriendProfile(profile).name;
      },
      (error: unknown) => {
        console.warn("[FiveVerses] Could not load the challenger.", error);
      }
    );
    return () => {
      isActive = false;
    };
  }, [challengerId]);

  if (!result) return null;
  const score = scoreOf(result.points);
  const name = displayNameOf(
    { userId: challengerId, name: friend?.name ?? fetchedName.value },
    t
  );
  return <ChallengeMessage name={name} score={score} ownScore={ownScore} />;
}

function ChallengeMessage(props: {
  /** Null when all the link said was the score. */
  name: string | null;
  score: number;
  ownScore: number | null;
}) {
  const { name, score, ownScore } = props;
  const { t } = useI18n();
  return (
    <div className="sb-five-verses-challenge" role="status">
      <MaterialIcon aria-hidden="true">emoji_events</MaterialIcon>
      <span>
        {name === null
          ? unnamedChallenge(t, score, ownScore)
          : ownScore === null
            ? t("five-verses-challenge", {
                name,
                score,
                defaultValue: "{{name}} scored {{score}}. Can you beat it?",
              })
            : ownScore > score
              ? t("five-verses-challenge-won", {
                  name,
                  score,
                  defaultValue: "You beat {{name}}, who scored {{score}}!",
                })
              : ownScore === score
                ? t("five-verses-challenge-tied", {
                    name,
                    score,
                    defaultValue: "You and {{name}} both scored {{score}}.",
                  })
                : t("five-verses-challenge-lost", {
                    name,
                    score,
                    defaultValue: "{{name}} scored {{score}} and stays ahead.",
                  })}
      </span>
    </div>
  );
}

function unnamedChallenge(
  t: ReturnType<typeof useI18n>["t"],
  score: number,
  ownScore: number | null
): string {
  if (ownScore === null) {
    return t("five-verses-unnamed-challenge", {
      score,
      defaultValue: "Your friend scored {{score}}. Can you beat it?",
    });
  }
  if (ownScore > score) {
    return t("five-verses-unnamed-challenge-won", {
      score,
      defaultValue: "You beat your friend, who scored {{score}}!",
    });
  }
  return ownScore === score
    ? t("five-verses-unnamed-challenge-tied", {
        score,
        defaultValue: "You and your friend both scored {{score}}.",
      })
    : t("five-verses-unnamed-challenge-lost", {
        score,
        defaultValue: "Your friend scored {{score}} and stays ahead.",
      });
}

export function FiveVersesResults(props: {
  state: SeedBibleState;
  date: string;
  puzzle: readonly PuzzleVerse[];
  /** Empty for a day played on another device, where the guesses stayed. */
  guesses: readonly PuzzleVerse[];
  result: GameResult;
  bookName: (bookId: string) => string;
  onOpenVerse: (verse: PuzzleVerse) => void;
  onOpenDate: (date: string) => void;
}) {
  const { state, date, result } = props;
  const { fiveVerses, login } = state;
  const { t, language } = useI18n();
  const userId = login.userId.value;
  const score = scoreOf(result.points);
  const today = gameDateToday();
  const isPractice = isPracticeGame(date);
  const streak = fiveVerses.streak(today);
  const previousDate = shiftGameDate(date, -1);
  const referenceOf = (verse: PuzzleVerse) =>
    `${props.bookName(verse.bookId)} ${verse.chapter}:${verse.verse}`;

  const share = () => {
    // Others can only see a member's score to beat when results are shared.
    const challenger = !userId
      ? String(score)
      : fiveVerses.sharing.value
        ? userId
        : null;
    const url = state.navigation.toShareableUrl(
      state.navigation.linkToBareRoot({
        [FIVE_VERSES_PARAM]: date,
        [FIVE_VERSES_CHALLENGER_PARAM]: challenger,
      })
    );
    openLinkShareModal({
      id: "share-five-verses",
      modals: state.modals,
      app: state.app,
      url: url.toString(),
      title: t("five-verses", {
        defaultValue: "Chapter and Verse Guessing Game",
      }),
      text: `${t("five-verses-share-text", {
        date: formatGameDate(date, language),
        score,
        max: MAX_SCORE,
        defaultValue:
          "Seed Bible Chapter and Verse Guessing Game, {{date}}: {{score}}/{{max}}",
      })}\n${pointsToEmoji(result.points)}`,
      kind: "game",
      copyTitle: t("five-verses-copy", { defaultValue: "Copy result" }),
      copiedMessage: t("five-verses-copied", {
        defaultValue: "Result copied. Paste it anywhere to share.",
      }),
      copyFailedMessage: t("five-verses-copy-failed", {
        defaultValue: "Couldn't copy your result",
      }),
      hideSession: true,
    });
  };

  const changeSharing = async (sharing: boolean) => {
    if (!(await fiveVerses.setSharing(sharing))) {
      state.app.toast(
        t("five-verses-sharing-failed", {
          defaultValue: "Couldn't change who sees your results",
        })
      );
    }
  };

  return (
    <div className="sb-five-verses-results">
      <div className="sb-five-verses-total">
        <strong>{score}</strong>
        <span>
          {t("five-verses-out-of", {
            max: MAX_SCORE,
            defaultValue: "out of {{max}}",
          })}
        </span>
        {!isPractice && streak > 1 && (
          <span className="sb-five-verses-streak">
            <MaterialIcon aria-hidden="true">
              local_fire_department
            </MaterialIcon>
            {t("five-verses-streak", {
              count: streak,
              defaultValue: "{{count}} days in a row",
            })}
          </span>
        )}
        {isPractice ? (
          <Button
            variant="primary"
            size="lg"
            shape="pill"
            onClick={() => props.onOpenDate(newPracticeGame())}
          >
            {t("five-verses-new-round", { defaultValue: "New round" })}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="lg"
            shape="pill"
            icon="ios_share"
            onClick={share}
          >
            {t("five-verses-share", { defaultValue: "Challenge a friend" })}
          </Button>
        )}
      </div>

      <p className="sb-five-verses-read-on">
        {t("five-verses-read-on", {
          defaultValue: "Tap a verse to read it in its chapter.",
        })}
      </p>
      <ol className="sb-five-verses-answers">
        {props.puzzle.map((verse, index) => (
          <li key={index}>
            <button type="button" onClick={() => props.onOpenVerse(verse)}>
              <span className="sb-five-verses-answers-emoji" aria-hidden="true">
                {emojiFor(percentOf(result.points[index]!, index))}
              </span>
              <span className="sb-five-verses-answers-reference">
                <span dir="auto">{referenceOf(verse)}</span>
                {props.guesses[index] && (
                  <small>
                    {t("five-verses-you-said", {
                      guess: referenceOf(props.guesses[index]),
                      defaultValue: "You said {{guess}}",
                    })}
                  </small>
                )}
              </span>
              <span className="sb-five-verses-answers-score">
                {percentOf(result.points[index]!, index)}%
                <small>
                  {t("five-verses-points-of", {
                    points: result.points[index],
                    max: VERSE_POINTS[index],
                    defaultValue: "{{points}} of {{max}} points",
                  })}
                </small>
              </span>
              <MaterialIcon aria-hidden="true" className="rtl-mirror">
                chevron_right
              </MaterialIcon>
            </button>
          </li>
        ))}
      </ol>

      {!isPractice && (
        <Leaderboard state={state} date={date} ownResult={result} />
      )}

      {userId && !isPractice ? (
        <SettingRow
          label={t("five-verses-sharing", {
            defaultValue: "Share my results",
          })}
          description={t("five-verses-sharing-description", {
            defaultValue:
              "Friends see your scores here and on their Today page. Never which verses they were.",
          })}
        >
          <Switch
            checked={fiveVerses.sharing.value}
            onToggled={(sharing) => void changeSharing(sharing)}
          />
        </SettingRow>
      ) : null}

      {!isPractice && (
        <div className="sb-five-verses-more">
          <span>
            {date >= today
              ? t("five-verses-tomorrow", {
                  defaultValue: "Five new verses tomorrow.",
                })
              : null}
          </span>
          {date < today && (
            <Button onClick={() => props.onOpenDate(today)}>
              {t("five-verses-play-today", {
                defaultValue: "Play today's verses",
              })}
            </Button>
          )}
          {previousDate >= FIRST_GAME_DATE && (
            <Button
              variant="ghost"
              onClick={() => props.onOpenDate(previousDate)}
            >
              {t("five-verses-previous-day", {
                defaultValue: "The day before",
              })}
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => props.onOpenDate(newPracticeGame())}
          >
            {t("five-verses-practice", { defaultValue: "Practice" })}
          </Button>
        </div>
      )}
    </div>
  );
}

/** How the player's friends did on the same verses, best first. */
function Leaderboard(props: {
  state: SeedBibleState;
  date: string;
  ownResult: GameResult;
}) {
  const { state, date, ownResult } = props;
  const { t } = useI18n();
  const userId = state.login.userId.value;
  const friends = state.friends.friends.value;
  const friendResults = useSignal<ReadonlyMap<string, GameResult>>(new Map());
  const friendIds = friends.map((friend) => friend.userId).join(" ");

  useEffect(() => {
    let isActive = true;
    friendResults.value = new Map();
    for (const friendId of friendIds ? friendIds.split(" ") : []) {
      void state.fiveVerses.getResults(friendId).then((results) => {
        const result = results[date];
        if (isActive && result) {
          friendResults.value = new Map(friendResults.peek()).set(
            friendId,
            result
          );
        }
      });
    }
    return () => {
      isActive = false;
    };
  }, [friendIds, date]);

  const rows = useMemo(() => {
    const played = friends.flatMap((friend) => {
      const result = friendResults.value.get(friend.userId);
      return result
        ? [{ ...friend, name: displayNameOf(friend, t), result }]
        : [];
    });
    const own = {
      userId: userId ?? "",
      name: t("you", { defaultValue: "You" }),
      pictureUrl: state.login.profile.value?.pictureUrl ?? null,
      result: ownResult,
    };
    return [own, ...played].sort(
      (a, b) => scoreOf(b.result.points) - scoreOf(a.result.points)
    );
  }, [friends, friendResults.value, ownResult, userId, t]);

  if (!userId) {
    return (
      <div className="sb-five-verses-notice">
        <p>
          {t("five-verses-signed-out", {
            defaultValue:
              "Your results are saved on this device. Sign in to compare with friends and keep your streak everywhere.",
          })}
        </p>
        <Button onClick={() => void state.login.login()}>
          {t("sign-in", { defaultValue: "Sign in" })}
        </Button>
      </div>
    );
  }

  return (
    <section className="sb-five-verses-board">
      <h3>{t("friends", { defaultValue: "Friends" })}</h3>
      <ol>
        {rows.map((row) => (
          <li key={row.userId} data-self={row.userId === userId}>
            <Avatar
              imageUrl={row.pictureUrl}
              visual={getUserAnimalVisual(row.userId)}
              title={row.name}
            />
            <span className="sb-five-verses-board-name" dir="auto">
              {row.name}
            </span>
            <ResultMarks points={row.result.points} />
            <strong>{scoreOf(row.result.points)}</strong>
          </li>
        ))}
      </ol>
      {rows.length === 1 && (
        <div className="sb-five-verses-notice">
          <p>
            {friends.length > 0
              ? t("five-verses-friends-pending", {
                  defaultValue:
                    "None of your friends have played this one yet.",
                })
              : t("five-verses-no-friends", {
                  defaultValue: "Add friends to compare scores.",
                })}
          </p>
          {friends.length === 0 && (
            <Button icon="person_add" onClick={() => state.openFriends()}>
              {t("five-verses-add-friends", { defaultValue: "Add friends" })}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
