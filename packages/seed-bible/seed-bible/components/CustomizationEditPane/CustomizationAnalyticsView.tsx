import "./CustomizationAnalyticsView.css";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  CUSTOMIZATION_ANALYTICS_RANGES,
  CustomizationAnalyticsError,
  type CustomizationAnalytics,
  type CustomizationAnalyticsRange,
} from "../../managers/CustomizationsManager";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { FilterPills } from "../FilterPills/FilterPills";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";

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
  const attempt = useSignal(0);

  const recordId = record?.id;
  // Moving into a studio changes where the numbers are looked up.
  const studioId = record?.studioId;

  useEffect(() => {
    if (!record) {
      return;
    }
    let cancelled = false;
    analytics.value = null;
    error.value = null;
    state.customizations.getAnalytics(record, days.value).then(
      (result) => {
        if (!cancelled) {
          analytics.value = result;
        }
      },
      (failure: unknown) => {
        if (!cancelled) {
          error.value = failure;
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

  const numberFormat = new Intl.NumberFormat(state.i18n.language.value);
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
          <dl className="sb-cz-analytics-stats">
            <AnalyticsStat
              label={t("customization-analytics-page-views", {
                defaultValue: "Page views",
              })}
              value={numberFormat.format(analytics.value.pageViews)}
            />
            <AnalyticsStat
              label={t("customization-analytics-unique-users", {
                defaultValue: "Unique users",
              })}
              value={numberFormat.format(analytics.value.uniqueUsers)}
            />
            <AnalyticsStat
              label={t("customization-analytics-average-session", {
                defaultValue: "Average session",
              })}
              value={
                analytics.value.sessions > 0
                  ? formatSessionDuration(
                      t,
                      analytics.value.averageSessionSeconds
                    )
                  : "—"
              }
            />
          </dl>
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
                height="4.5rem"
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
      </section>
    </div>
  );
}

function AnalyticsStat(props: { label: string; value: string }) {
  return (
    <div className="sb-cz-analytics-stat">
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
    </div>
  );
}
