import { useSignal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import { toNewestPreview } from "../../app/publicLinks";
import { useI18n } from "../../i18n";
import {
  FIVE_VERSES_CHALLENGER_PARAM,
  FIVE_VERSES_PARAM,
  formatChallenger,
} from "../../managers/fiveVerses/FiveVersesManager";
import {
  gameDateToday,
  emojiFor,
  bonusIn,
  formatGameDate,
  isPracticeGame,
  pointsToEmoji,
  exactPoints,
  newPracticeGame,
  playedOnTheDay,
  scoreOf,
  scoringOf,
  type GameResult,
} from "../../managers/fiveVerses/game";
import type { PuzzleVerse } from "../../managers/fiveVerses/puzzle";
import { toFriendProfile } from "../../managers/FriendsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { displayNameOf } from "../../managers/Utils";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";
import { ScoreBreakdown, scoreBreakdown } from "./ScoreBreakdown";
import { SharingSetting } from "./FiveVersesSettings";
import { ScoreList } from "./ScoreList";

/** The score to beat, above a game opened from someone's link. */
export function ChallengeBanner(props: {
  state: SeedBibleState;
  challenger: { score: number; userId: string | null };
  /** Nobody can beat the score, only match it. */
  isPerfect: boolean;
  /** The player's own score, once they've finished. */
  ownScore: number | null;
}) {
  const { state, challenger, ownScore } = props;
  const { score, userId } = challenger;
  const { t } = useI18n();
  const fetchedName = useSignal<string | null>(null);
  const friend = state.friends.friends.value.find(
    (candidate) => candidate.userId === userId
  );
  useEffect(() => {
    if (!userId) return;
    let isActive = true;
    state.login.getPublicProfile(userId).then(
      (profile) => {
        if (isActive) fetchedName.value = toFriendProfile(profile).name;
      },
      (error: unknown) => {
        console.warn("[FiveVerses] Could not load the challenger.", error);
      }
    );
    return () => {
      isActive = false;
      fetchedName.value = null;
    };
  }, [userId]);

  const name = friend?.name ?? fetchedName.value;
  return (
    <ChallengeMessage
      name={userId && name ? displayNameOf({ userId, name }, t) : null}
      score={score}
      isPerfect={props.isPerfect}
      ownScore={ownScore}
    />
  );
}

function ChallengeMessage(props: {
  /** Null when there's only a score to go by. */
  name: string | null;
  score: number;
  isPerfect: boolean;
  ownScore: number | null;
}) {
  const { name, score, isPerfect, ownScore } = props;
  const { t } = useI18n();
  return (
    <div className="sb-five-verses-challenge" role="status">
      <MaterialIcon aria-hidden="true">emoji_events</MaterialIcon>
      <span>
        {name === null
          ? unnamedChallenge(t, score, isPerfect, ownScore)
          : ownScore === null
            ? isPerfect
              ? t("five-verses-challenge-perfect", {
                  name,
                  score,
                  defaultValue: "{{name}} scored {{score}}. Can you match it?",
                })
              : t("five-verses-challenge", {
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
  isPerfect: boolean,
  ownScore: number | null
): string {
  if (ownScore === null) {
    return isPerfect
      ? t("five-verses-unnamed-challenge-perfect", {
          score,
          defaultValue: "Your friend scored {{score}}. Can you match it?",
        })
      : t("five-verses-unnamed-challenge", {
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
  /** Ends the game, taking its tab with it. */
  onDone: () => void;
}) {
  const { state, date, result } = props;
  const { fiveVerses, login } = state;
  const { t, language } = useI18n();
  const userId = login.userId.value;
  const scoring = scoringOf(date);
  const score = scoreOf(result.points);
  const today = gameDateToday();
  const isPractice = isPracticeGame(date);
  const streak = fiveVerses.streak(today);
  const referenceOf = (verse: PuzzleVerse) =>
    `${props.bookName(verse.bookId)} ${verse.chapter}:${verse.verse}`;

  const share = () => {
    const url = toNewestPreview(
      state.navigation.toShareableUrl(
        state.navigation.linkToBareRoot({
          [FIVE_VERSES_PARAM]: date,
          [FIVE_VERSES_CHALLENGER_PARAM]: formatChallenger(
            score,
            // Someone who keeps their scores from friends isn't named either.
            fiveVerses.sharing.peek() ? userId : null
          ),
        })
      )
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
        defaultValue: "Seed Bible Chapter and Verse Guessing Game, {{date}}",
      })}\n${t("five-verses-points", {
        count: score,
        defaultValue: "{{count}} points",
      })}\n${scoreBreakdown(
        t,
        language,
        result.points,
        scoring
      )}\n\n${pointsToEmoji(result.points, scoring)}`,
      kind: "game",
      copyTitle: t("five-verses-copy", { defaultValue: "Copy result" }),
      note: t("five-verses-share-note", {
        defaultValue: "Anyone with this link can see your score.",
      }),
      copiedMessage: t("five-verses-copied", {
        defaultValue: "Result copied. Paste it anywhere to share.",
      }),
      copyFailedMessage: t("five-verses-copy-failed", {
        defaultValue: "Couldn't copy your result",
      }),
      hideSession: true,
    });
  };

  return (
    <div className="sb-five-verses-results">
      <div className="sb-five-verses-total">
        <strong>{score}</strong>
        <span>
          {t("five-verses-total-points", {
            count: score,
            defaultValue: "points",
          })}
        </span>
        <ScoreBreakdown points={result.points} scoring={scoring} />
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
            {t("five-verses-share", { defaultValue: "Share your results" })}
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
                {emojiFor(result.points[index]!, scoring)}
              </span>
              <span className="sb-five-verses-answers-reference">
                <span dir="auto">{referenceOf(verse)}</span>
                {props.guesses[index] && (
                  <small>
                    {result.points[index] === exactPoints(scoring)
                      ? t("five-verses-exact-match", {
                          defaultValue: "Exact match",
                        })
                      : t("five-verses-you-said", {
                          guess: referenceOf(props.guesses[index]),
                          defaultValue: "You said {{guess}}",
                        })}
                  </small>
                )}
              </span>
              <span className="sb-five-verses-answers-score">
                {t("five-verses-points", {
                  count:
                    result.points[index]! -
                    bonusIn([result.points[index]!], scoring),
                  defaultValue: "{{count}} points",
                })}
                {result.points[index] === exactPoints(scoring) && (
                  <small>
                    {t("five-verses-bonus", {
                      bonus: scoring.bonus,
                      defaultValue: "Bonus +{{bonus}}",
                    })}
                  </small>
                )}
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

      {userId && !isPractice ? <SharingSetting state={state} /> : null}

      <div className="sb-five-verses-end">
        {!isPractice && date >= today && (
          <p>
            {t("five-verses-tomorrow", {
              defaultValue: "Five new verses tomorrow.",
            })}
          </p>
        )}
        <Button variant="primary" size="lg" shape="pill" onClick={props.onDone}>
          {t("done", { defaultValue: "Done" })}
        </Button>
        {!isPractice && date < today && (
          <Button
            variant="ghost"
            shape="pill"
            onClick={() => props.onOpenDate(today)}
          >
            {t("five-verses-play-today", {
              defaultValue: "Play today's verses",
            })}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * How the player's friends did on the same verses, best first. Like the feed's
 * list, only of those who played on the day; a player who caught up later sees
 * themselves under it.
 */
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
        if (isActive && result && playedOnTheDay(date, result)) {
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

  const isLate = !playedOnTheDay(date, ownResult);
  const rows = useMemo(() => {
    const played = friends.flatMap((friend) => {
      const result = friendResults.value.get(friend.userId);
      return result
        ? [{ ...friend, name: displayNameOf(friend, t), points: result.points }]
        : [];
    });
    const own = {
      userId: userId ?? "",
      name: t("you", { defaultValue: "You" }),
      pictureUrl: state.login.profile.value?.pictureUrl ?? null,
      points: ownResult.points,
    };
    const best = (a: typeof own, b: typeof own) =>
      scoreOf(b.points) - scoreOf(a.points);
    return isLate ? [...played.sort(best), own] : [own, ...played].sort(best);
  }, [friends, friendResults.value, ownResult, isLate, userId, t]);

  if (!userId) {
    return (
      <div className="sb-five-verses-notice">
        <p>
          {t("five-verses-signed-out", {
            defaultValue:
              "You can share your results without an account. Sign in to save your progress and let friends see your daily scores automatically.",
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
      <ScoreList scores={rows} selfUserId={userId} scoring={scoringOf(date)} />
      {isLate && (
        <p className="sb-five-verses-read-on">
          {t("five-verses-late", {
            defaultValue:
              "You played this one after the day was over, so your score isn't ranked.",
          })}
        </p>
      )}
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
