import { Fragment } from "preact";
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
  FIRST_GAME_DATE,
  gameDateToday,
  emojiFor,
  EXACT_BONUS,
  formatGameDate,
  hitsIn,
  isPracticeGame,
  pointsToEmoji,
  MAX_SCORE,
  newPracticeGame,
  playedOnTheDay,
  scoreOf,
  shiftGameDate,
  VERSE_POINTS,
  type GameResult,
} from "../../managers/fiveVerses/game";
import {
  ORIGINAL_VERSE_POINTS,
  originalPointsOf,
} from "../../managers/fiveVerses/originalScoring";
import type { PuzzleVerse } from "../../managers/fiveVerses/puzzle";
import { toFriendProfile } from "../../managers/FriendsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { displayNameOf } from "../../managers/Utils";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";
import { SharingSetting } from "./FiveVersesSettings";
import { ScoreList } from "./ScoreList";

/** The score to beat, above a game opened from someone's link. */
export function ChallengeBanner(props: {
  state: SeedBibleState;
  challenger: { score: number; userId: string | null };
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
      ownScore={ownScore}
    />
  );
}

function ChallengeMessage(props: {
  /** Null when there's only a score to go by. */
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
            ? score === MAX_SCORE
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
  ownScore: number | null
): string {
  if (ownScore === null) {
    return score === MAX_SCORE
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
  const score = scoreOf(result.points);
  const today = gameDateToday();
  const isPractice = isPracticeGame(date);
  const streak = fiveVerses.streak(today);
  const previousDate = shiftGameDate(date, -1);
  // Only on a branch's preview build, while the new scoring is tried out.
  const original =
    state.navigation.basePath && props.guesses.length === props.puzzle.length
      ? originalPointsOf(props.guesses, props.puzzle)
      : null;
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
        score,
        max: MAX_SCORE,
        defaultValue:
          "Seed Bible Chapter and Verse Guessing Game, {{date}}: {{score}}/{{max}}",
      })}\n${pointsToEmoji(result.points)}`,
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

      <p className="sb-five-verses-hits">
        <Hits points={result.points} />
      </p>
      {original && (
        <p className="sb-five-verses-read-on sb-five-verses-compare">
          {t("five-verses-original-score", {
            score: scoreOf(original),
            defaultValue:
              "Test build: the original game's scoring would give you {{score}} out of 1000 for the same guesses. Which one feels fairer?",
          })}
        </p>
      )}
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
                {emojiFor(result.points[index]!)}
              </span>
              <span className="sb-five-verses-answers-reference">
                <span dir="auto">{referenceOf(verse)}</span>
                {props.guesses[index] && (
                  <small>
                    {result.points[index] === VERSE_POINTS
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
                  count: result.points[index],
                  defaultValue: "{{count}} points",
                })}
                {result.points[index] === VERSE_POINTS && (
                  <small>
                    {t("five-verses-bonus", {
                      bonus: EXACT_BONUS,
                      defaultValue: "Includes {{bonus}} bonus points",
                    })}
                  </small>
                )}
                {original && (
                  <small>
                    {t("five-verses-original-percent", {
                      percent: Math.round(
                        (original[index]! / ORIGINAL_VERSE_POINTS[index]!) * 100
                      ),
                      defaultValue: "Original: {{percent}}%",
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
        {!isPractice && (
          <div className="sb-five-verses-end-days">
            {date < today && (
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
            {previousDate >= FIRST_GAME_DATE && (
              <Button
                variant="ghost"
                shape="pill"
                onClick={() => props.onOpenDate(previousDate)}
              >
                {t("five-verses-previous-day", {
                  defaultValue: "Play the day before",
                })}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** "4 correct books · 3 correct chapters · 1 exact verse". */
function Hits(props: { points: readonly number[] }) {
  const { t } = useI18n();
  const { books, chapters, verses } = hitsIn(props.points);
  return (
    <>
      {[
        t("five-verses-hits-books", {
          count: books,
          defaultValue: "{{count}} correct books",
        }),
        t("five-verses-hits-chapters", {
          count: chapters,
          defaultValue: "{{count}} correct chapters",
        }),
        t("five-verses-hits-verses", {
          count: verses,
          defaultValue: "{{count}} exact verses",
        }),
      ].map((hit, index) => (
        <Fragment key={index}>
          {index > 0 && " · "}
          <span>{hit}</span>
        </Fragment>
      ))}
    </>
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
              "Sign in or create an account to save your progress and share daily scores with your friends automatically.",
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
      <ScoreList scores={rows} selfUserId={userId} />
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
