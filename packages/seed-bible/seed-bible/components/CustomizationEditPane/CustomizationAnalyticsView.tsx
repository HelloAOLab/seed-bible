import "./CustomizationAnalyticsView.css";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  CUSTOMIZATION_ANALYTICS_RANGES,
  CustomizationAnalyticsError,
  type CustomizationAnalytics,
  type CustomizationAnalyticsDay,
  type CustomizationAnalyticsRange,
  type CustomizationContentItem,
  type CustomizationReading,
} from "../../managers/CustomizationsManager";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { FilterPills } from "../FilterPills/FilterPills";
import { MaterialIcon } from "../icons";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";
import { AnalyticsTrendChart, type TrendPoint } from "./AnalyticsTrendChart";

type Translate = ReturnType<typeof useI18n>["t"];

/** "45s", "3m 20s" or "1h 5m". */
export function formatSessionDuration(t: Translate, seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) {
    return t("customization-analytics-duration-seconds", {
      seconds: whole,
      defaultValue: "{{seconds}}s",
    });
  }
  if (whole < 3600) {
    return t("customization-analytics-duration-minutes", {
      minutes: Math.floor(whole / 60),
      seconds: whole % 60,
      defaultValue: "{{minutes}}m {{seconds}}s",
    });
  }
  return t("customization-analytics-duration-hours", {
    hours: Math.floor(whole / 3600),
    minutes: Math.floor((whole % 3600) / 60),
    defaultValue: "{{hours}}h {{minutes}}m",
  });
}

function analyticsErrorMessage(t: Translate, error: unknown): string {
  const code = error instanceof CustomizationAnalyticsError ? error.code : null;
  if (code === "not_configured") {
    return t("customization-analytics-not-configured", {
      defaultValue: "Analytics aren't available on this server yet.",
    });
  }
  if (code === "not_logged_in") {
    return t("customization-analytics-not-logged-in", {
      defaultValue: "Sign in again to see analytics.",
    });
  }
  if (code === "not_authorized") {
    return t("customization-analytics-not-authorized", {
      defaultValue:
        "Only people who can edit this Custom Branding can see its analytics.",
    });
  }
  return t("customization-analytics-failed", {
    defaultValue: "Couldn't load analytics. Please try again.",
  });
}

/**
 * The editor's "Analytics" screen: how many people opened the Custom
 * Branding's link, and how long they stayed.
 */
export function CustomizationAnalyticsView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const record = state.customizations.editingCustomization.value;
  const days = useSignal<CustomizationAnalyticsRange>(30);
  const analytics = useSignal<CustomizationAnalytics | null>(null);
  const error = useSignal<unknown>(null);
  const loading = useSignal(true);
  const attempt = useSignal(0);
  const showTable = useSignal(false);

  const recordId = record?.id;
  // Moving into a studio changes where the numbers are looked up.
  const studioId = record?.studioId;

  useEffect(() => {
    if (!record) {
      return;
    }
    let cancelled = false;
    // The last numbers stay up, dimmed, while a new range loads.
    loading.value = true;
    error.value = null;
    state.customizations.getAnalytics(record, days.value).then(
      (result) => {
        if (!cancelled) {
          analytics.value = result;
          loading.value = false;
        }
      },
      (failure: unknown) => {
        if (!cancelled) {
          error.value = failure;
          loading.value = false;
        }
      }
    );
    return () => {
      cancelled = true;
    };
    // `record` changes on every edit; only its identity matters here.
  }, [recordId, studioId, days.value, attempt.value]);

  if (!record) {
    return null;
  }

  const language = state.i18n.language.value;
  const numberFormat = new Intl.NumberFormat(language);
  const compactFormat = new Intl.NumberFormat(language, {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  // Dates arrive as plain calendar days, so they're formatted in UTC to keep
  // the browser's own zone from moving them.
  const dateFormat = new Intl.DateTimeFormat(language, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const formatDate = (date: string) =>
    dateFormat.format(new Date(`${date}T00:00:00Z`));
  const formatDuration = (seconds: number) => formatSessionDuration(t, seconds);
  const noVisits = t("customization-analytics-no-visits", {
    defaultValue: "No visits",
  });
  const rangeOptions = CUSTOMIZATION_ANALYTICS_RANGES.map((range) => ({
    value: String(range) as `${CustomizationAnalyticsRange}`,
    label: t("customization-analytics-range-days", {
      days: range,
      defaultValue: "Last {{days}} days",
    }),
  }));

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body sb-cz-analytics">
        <p className="sb-cz-analytics-intro">
          {t("customization-analytics-intro", {
            defaultValue:
              "Visits from people who opened this Custom Branding's link.",
          })}
        </p>
        <FilterPills
          options={rangeOptions}
          value={String(days.value) as `${CustomizationAnalyticsRange}`}
          onChange={(value) => {
            days.value = Number(value) as CustomizationAnalyticsRange;
          }}
          aria-label={t("customization-analytics-range-label", {
            defaultValue: "Time range",
          })}
        />
        {error.value ? (
          <div className="sb-cz-analytics-error" role="alert">
            <p>{analyticsErrorMessage(t, error.value)}</p>
            <Button
              icon="refresh"
              onClick={() => {
                attempt.value += 1;
              }}
            >
              {t("try-again", { defaultValue: "Try again" })}
            </Button>
          </div>
        ) : analytics.value ? (
          <AnalyticsResults
            state={state}
            analytics={analytics.value}
            dimmed={loading.value}
            showTable={showTable.value}
            onToggleTable={() => {
              showTable.value = !showTable.value;
            }}
            formatCount={(value) => numberFormat.format(value)}
            formatCountTick={(value) => compactFormat.format(value)}
            formatDuration={formatDuration}
            formatDate={formatDate}
            noVisits={noVisits}
          />
        ) : (
          <SkeletonContainer
            label={t("customization-analytics-loading", {
              defaultValue: "Loading analytics…",
            })}
            className="sb-cz-analytics-stats"
          >
            {[0, 1, 2].map((index) => (
              <Skeleton
                key={index}
                height="9rem"
                className="sb-cz-analytics-skeleton"
              />
            ))}
          </SkeletonContainer>
        )}
        <p className="sb-cz-analytics-note">
          {t("customization-analytics-note", {
            defaultValue:
              "Your own previews while editing aren't counted. Numbers can take up to 20 minutes to update.",
          })}
        </p>
        <p className="sb-cz-analytics-note">
          {t("customization-analytics-daily-note", {
            defaultValue:
              "Days follow your time zone, and a visit counts on the day it started. Someone who visits on several days counts once in the unique users total, so the daily numbers can add up to more.",
          })}
        </p>
      </section>
    </div>
  );
}

type DailyKey = Exclude<keyof CustomizationAnalyticsDay, "date" | "sessions">;

function trend(
  daily: CustomizationAnalyticsDay[],
  key: DailyKey
): TrendPoint[] {
  return daily.map((day) => ({ date: day.date, value: day[key] }));
}

/**
 * The book visitors spent the most time in and the translation most of them
 * read, as two more cards in the list of numbers.
 */
function ReadingStats(props: {
  state: SeedBibleState;
  reading: CustomizationReading;
  formatCount: (value: number) => string;
  formatDuration: (seconds: number) => string;
}) {
  const { t } = useI18n();
  const { bibleData, today } = props.state;
  const { topBook, favoriteTranslation } = props.reading;
  const translationId = favoriteTranslation?.translationId;

  useEffect(() => {
    if (translationId) {
      // Also brings in the translation's name, which the app only knows for
      // translations it has opened. Until then, or if it fails, the ID shows.
      bibleData.getTranslationBooks(translationId).catch(() => undefined);
    }
  }, [translationId]);

  const bookId = topBook?.bookId;
  // The editor's own translation names the book in their language; the
  // visitors' one covers a book theirs doesn't have.
  const bookName =
    bookId &&
    (today.bookNames.value.get(bookId) ??
      bibleData.translationBooks.value
        .get(translationId ?? "")
        ?.books.find((book) => book.id === bookId)?.name ??
      bookId);
  const translationName =
    translationId &&
    (bibleData.availableTranslations.value.find(
      (translation) => translation.id === translationId
    )?.name ??
      translationId);

  return (
    <>
      <div className="sb-cz-analytics-stat">
        <dt>
          {t("customization-analytics-top-book", {
            defaultValue: "Most time spent in",
          })}
        </dt>
        <dd>{bookName ?? "—"}</dd>
        {topBook && (
          <dd className="sb-cz-analytics-stat-detail">
            {t("customization-analytics-top-book-time", {
              duration: props.formatDuration(topBook.seconds),
              defaultValue: "{{duration}} of reading",
            })}
          </dd>
        )}
      </div>
      <div className="sb-cz-analytics-stat">
        <dt>
          {t("customization-analytics-favorite-translation", {
            defaultValue: "Favorite translation",
          })}
        </dt>
        <dd>{translationName ?? "—"}</dd>
        {favoriteTranslation && (
          <dd className="sb-cz-analytics-stat-detail">
            {t("customization-analytics-favorite-translation-readers", {
              count: favoriteTranslation.readers,
              formattedCount: props.formatCount(favoriteTranslation.readers),
              defaultValue_one: "Read by {{formattedCount}} person",
              defaultValue_other: "Read by {{formattedCount}} people",
            })}
          </dd>
        )}
      </div>
    </>
  );
}

const CONTENT_ICONS: Record<string, string> = {
  video: "play_circle",
  playlist: "collections_bookmark",
  readingPlan: "collections_bookmark",
};

/** The library items the most people opened, and how long videos were watched. */
function TopContent(props: {
  items: CustomizationContentItem[];
  formatCount: (value: number) => string;
  formatDuration: (seconds: number) => string;
}) {
  const { t } = useI18n();
  const { items, formatCount, formatDuration } = props;
  return (
    <section className="sb-cz-analytics-content">
      <h3>
        {t("customization-analytics-top-content", {
          defaultValue: "Top content",
        })}
      </h3>
      {items.length === 0 ? (
        <p className="sb-cz-analytics-note">
          {t("customization-analytics-top-content-empty", {
            defaultValue:
              "Nothing from your content library has been opened in this time.",
          })}
        </p>
      ) : (
        <ol className="sb-cz-analytics-content-list">
          {items.map((item) => (
            <li key={item.itemId} className="sb-cz-analytics-content-item">
              <MaterialIcon>
                {CONTENT_ICONS[item.kind] ?? "article"}
              </MaterialIcon>
              <div>
                <div className="sb-cz-analytics-content-title" dir="auto">
                  {item.title ||
                    t("customization-analytics-untitled-content", {
                      defaultValue: "Untitled",
                    })}
                </div>
                <div className="sb-cz-analytics-note">
                  {t("customization-analytics-content-opened", {
                    count: item.openedBy,
                    formattedCount: formatCount(item.openedBy),
                    defaultValue_one: "Opened by {{formattedCount}} person",
                    defaultValue_other: "Opened by {{formattedCount}} people",
                  })}
                </div>
                {item.watchedSeconds > 0 && (
                  <div className="sb-cz-analytics-note">
                    {t("customization-analytics-content-watched", {
                      count: item.watchedBy,
                      formattedCount: formatCount(item.watchedBy),
                      duration: formatDuration(item.watchedSeconds),
                      defaultValue_one:
                        "Watched for {{duration}} by {{formattedCount}} person",
                      defaultValue_other:
                        "Watched for {{duration}} by {{formattedCount}} people",
                    })}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function AnalyticsResults(props: {
  state: SeedBibleState;
  analytics: CustomizationAnalytics;
  dimmed: boolean;
  showTable: boolean;
  onToggleTable: () => void;
  formatCount: (value: number) => string;
  formatCountTick: (value: number) => string;
  formatDuration: (seconds: number) => string;
  formatDate: (date: string) => string;
  noVisits: string;
}) {
  const { t } = useI18n();
  const { analytics, formatCount, formatDuration, formatDate } = props;
  const { daily } = analytics;
  const durationTick = (seconds: number) =>
    seconds === 0 ? "0" : formatDuration(seconds);

  const stats: {
    key: DailyKey;
    label: string;
    chartLabel: string;
    value: string;
    formatValue: (value: number) => string;
    formatTick: (value: number) => string;
  }[] = [
    {
      key: "pageViews",
      label: t("customization-analytics-page-views", {
        defaultValue: "Page views",
      }),
      chartLabel: t("customization-analytics-page-views-chart", {
        defaultValue: "Page views by day",
      }),
      value: formatCount(analytics.pageViews),
      formatValue: formatCount,
      formatTick: props.formatCountTick,
    },
    {
      key: "uniqueUsers",
      label: t("customization-analytics-unique-users", {
        defaultValue: "Unique users",
      }),
      chartLabel: t("customization-analytics-unique-users-chart", {
        defaultValue: "Unique users by day",
      }),
      value: formatCount(analytics.uniqueUsers),
      formatValue: formatCount,
      formatTick: props.formatCountTick,
    },
    {
      key: "averageSessionSeconds",
      label: t("customization-analytics-average-session", {
        defaultValue: "Average session",
      }),
      chartLabel: t("customization-analytics-average-session-chart", {
        defaultValue: "Average session by day",
      }),
      value:
        analytics.sessions > 0
          ? formatDuration(analytics.averageSessionSeconds)
          : "—",
      formatValue: formatDuration,
      formatTick: durationTick,
    },
  ];

  return (
    <div
      className={`sb-cz-analytics-results${props.dimmed ? " sb-cz-analytics-dimmed" : ""}`}
      aria-busy={props.dimmed}
    >
      <dl className="sb-cz-analytics-stats">
        {stats.map((stat) => (
          <div key={stat.key} className="sb-cz-analytics-stat">
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
            {daily.length > 0 && !props.showTable && (
              <AnalyticsTrendChart
                points={trend(daily, stat.key)}
                label={stat.chartLabel}
                formatValue={stat.formatValue}
                formatTick={stat.formatTick}
                formatDate={formatDate}
                emptyValue={props.noVisits}
              />
            )}
          </div>
        ))}
        {analytics.reading && (
          <ReadingStats
            state={props.state}
            reading={analytics.reading}
            formatCount={formatCount}
            formatDuration={formatDuration}
          />
        )}
      </dl>
      {daily.length > 0 && (
        <>
          <Button
            variant="ghost"
            icon={props.showTable ? "show_chart" : "table_rows"}
            aria-pressed={props.showTable}
            onClick={props.onToggleTable}
            className="sb-cz-analytics-table-toggle"
          >
            {props.showTable
              ? t("customization-analytics-show-charts", {
                  defaultValue: "Show as charts",
                })
              : t("customization-analytics-show-table", {
                  defaultValue: "Show as table",
                })}
          </Button>
          {props.showTable && (
            <div className="sb-cz-analytics-table-wrap">
              <table className="sb-cz-analytics-table">
                <thead>
                  <tr>
                    <th scope="col">
                      {t("customization-analytics-date", {
                        defaultValue: "Date",
                      })}
                    </th>
                    {stats.map((stat) => (
                      <th key={stat.key} scope="col">
                        {stat.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...daily].reverse().map((day) => (
                    <tr key={day.date}>
                      <th scope="row">{formatDate(day.date)}</th>
                      <td>{formatCount(day.pageViews)}</td>
                      <td>{formatCount(day.uniqueUsers)}</td>
                      <td>
                        {day.averageSessionSeconds === null
                          ? "—"
                          : formatDuration(day.averageSessionSeconds)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {analytics.topContent && (
        <TopContent
          items={analytics.topContent}
          formatCount={formatCount}
          formatDuration={formatDuration}
        />
      )}
    </div>
  );
}
