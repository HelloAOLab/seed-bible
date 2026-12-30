import { signal, type ReadonlySignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { MaterialIcon } from "../icons";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { useI18n } from "../../i18n";
import { safeLocalStorage, type LocalStorageKey } from "../../app/localStorage";
import type { ActiveContentLibrary } from "../../managers/CustomContentManager";
import type {
  ContentEntryReference,
  ContentFeaturedEntry,
  ContentRecentEntry,
} from "../../managers/customContent/schema";
import {
  formatReadingPlanId,
  latestReadingPlanProgress,
  type ReadingPlan,
  type ReadingPlanProgress,
} from "../../managers/ReadingPlansManager";
import { parseRecordLocator } from "../../managers/SharedPagePath";
import type { TodayPassageTarget } from "../../managers/TodayManager";
import {
  liveSessionThumbnail,
  type LiveNowSession,
} from "../../managers/BrandingLiveSessionsManager";
import { WatchStreamButton } from "../SessionLiveStream/SessionLiveStream";
import {
  isAnnouncementCurrent,
  localDateKey,
  type AnnouncementTodaySection,
  type ChurchTodayGroup,
  type ChurchTodaySection,
  type LiveNowTodaySection,
  type FeaturedContentTodaySection,
  type ReadingPlanTodaySection,
  type RecentContentTodaySection,
} from "../../managers/todayLayout";
import { useTimeContext } from "./TimeContext";
import "./ChurchSections.css";

/** What the church's own Today sections read and do, beyond Today's own managers. */
export interface TodayChurchSources {
  /** The active branding's content library, as visitors read it. */
  contentLibrary: ReadonlySignal<ActiveContentLibrary | null>;
  /** A reading plan by its `recordName.address`; null while it loads or when it can't be read. */
  getReadingPlan: (locator: string) => ReadonlySignal<ReadingPlan | null>;
  /** The signed-in reader's progress through every plan they've started. */
  readingPlanProgresses: ReadonlySignal<readonly ReadingPlanProgress[]>;
  /** Opens a plan's page, where the reader can start it or carry on. */
  onOpenReadingPlan: (plan: ReadingPlan) => void;
  /** The active branding's running shared sessions, newest first. */
  liveSessions: ReadonlySignal<readonly LiveNowSession[]>;
  /** Leaves Today for a running session, joining it if this reader isn't in it yet. */
  onJoinLiveSession: (sessionId: string) => void;
  /** Leaves Today to play a running session's stream in the reader. */
  onWatchLiveStream: (stream: {
    title: string;
    streamUrl: string;
    sessionId?: string;
  }) => void;
  /**
   * Opens something the library features: a playlist or reading plan's page,
   * or an item beside its passage, playing its video there.
   */
  onOpenFeatured: (entry: ContentFeaturedEntry) => void;
}

/** How a church section is drawn: for visitors, or in the editor, which also shows empty and out-of-date sections. */
export type ChurchSectionMode = "view" | "edit";

interface ChurchSectionContext {
  sources: TodayChurchSources;
  bookNames: ReadonlySignal<Map<string, string>>;
  onOpenPassage: (target: TodayPassageTarget) => void;
  /** The branding, so a viewer's dismissals and folding are kept per branding. */
  customizationId: string;
  mode: ChurchSectionMode;
}

const DISMISSED_KEY = "sb-today-dismissed-announcements";
const COLLAPSED_KEY = "sb-today-collapsed-church-groups";

/**
 * Bumped on every write below, and read by every read, so whatever shows a
 * stored dismissal or fold redraws when it changes, including the group
 * around a dismissed announcement.
 */
const storedListsVersion = signal(0);

/**
 * Lists the browser had no room to save, so a dismissal or fold still holds
 * until the page is reloaded.
 */
const unsavedLists = new Map<string, string[]>();

function readStoredList(key: LocalStorageKey): string[] {
  void storedListsVersion.value;
  const unsaved = unsavedLists.get(key);
  if (unsaved) {
    return unsaved;
  }
  try {
    const parsed: unknown = JSON.parse(safeLocalStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

function setStoredListEntry(
  key: LocalStorageKey,
  entry: string,
  present: boolean
) {
  const rest = readStoredList(key).filter((value) => value !== entry);
  // Capped so a reader who sees many announcements doesn't grow it forever.
  const next = present ? [...rest, entry].slice(-50) : rest;
  if (safeLocalStorage.setItem(key, JSON.stringify(next))) {
    unsavedLists.delete(key);
  } else {
    unsavedLists.set(key, next);
  }
  storedListsVersion.value++;
}

/**
 * Dismissing hides this wording of the announcement. When the church changes
 * the title, it's news again, so it shows again.
 */
function dismissalKey(
  customizationId: string,
  section: AnnouncementTodaySection
) {
  return `${customizationId}:${section.id}:${section.title}`;
}

function planFor(
  section: ReadingPlanTodaySection,
  sources: TodayChurchSources
): ReadonlySignal<ReadingPlan | null> | null {
  if (!section.planLocator || !parseRecordLocator(section.planLocator)) {
    return null;
  }
  return sources.getReadingPlan(section.planLocator);
}

function recentEntriesFor(
  section: RecentContentTodaySection,
  library: ActiveContentLibrary | null
): readonly ContentRecentEntry[] {
  if (!library) {
    return [];
  }
  return library.recent
    .filter(
      (entry) =>
        !section.categoryId || entry.categoryIds.includes(section.categoryId)
    )
    .slice(0, section.count);
}

/** Whether a visitor would see anything of this section today. */
export function churchSectionHasContent(
  section: ChurchTodaySection,
  sources: TodayChurchSources,
  customizationId: string,
  today: string
): boolean {
  if (section.hidden) {
    return false;
  }
  switch (section.type) {
    case "announcement":
      return (
        section.title.trim() !== "" &&
        isAnnouncementCurrent(section, today) &&
        !readStoredList(DISMISSED_KEY).includes(
          dismissalKey(customizationId, section)
        )
      );
    case "recentContent":
      return recentEntriesFor(section, sources.contentLibrary.value).length > 0;
    case "featuredContent":
      return (sources.contentLibrary.value?.featured.length ?? 0) > 0;
    case "readingPlan":
      return planFor(section, sources)?.value != null;
    case "liveNow":
      return sources.liveSessions.value.length > 0;
  }
}

function formatReference(
  reference: ContentEntryReference,
  bookNames: Map<string, string>
): string {
  const book = bookNames.get(reference.book) ?? reference.book;
  let text = `${book} ${reference.chapter}`;
  if (reference.verse) {
    text += `:${reference.verse}`;
  }
  if (reference.endChapter && reference.endChapter !== reference.chapter) {
    text += `–${reference.endChapter}${reference.endVerse ? `:${reference.endVerse}` : ""}`;
  } else if (reference.endVerse && reference.endVerse !== reference.verse) {
    text += `–${reference.endVerse}`;
  }
  return text;
}

/** A note the editor shows on a section a visitor wouldn't see right now. */
function EditorNote(props: { children: ComponentChildren }) {
  return <p className="sb-today-church-editor-note">{props.children}</p>;
}

export function AnnouncementSection(props: {
  section: AnnouncementTodaySection;
  context: ChurchSectionContext;
}) {
  const { section, context } = props;
  const { t } = useI18n();
  const { tick } = useTimeContext();
  void tick;
  const editing = context.mode === "edit";
  const today = localDateKey(new Date());
  const current = isAnnouncementCurrent(section, today);
  if (
    !editing &&
    !churchSectionHasContent(
      section,
      context.sources,
      context.customizationId,
      today
    )
  ) {
    return null;
  }
  const dismiss = () => {
    setStoredListEntry(
      DISMISSED_KEY,
      dismissalKey(context.customizationId, section),
      true
    );
  };
  return (
    <div className="sb-today-announcement">
      <div className="sb-today-announcement-header">
        <span className="sb-today-announcement-kicker">
          {t("today-announcement", { defaultValue: "Announcement" })}
        </span>
        {!editing && (
          <IconButton
            icon="close"
            size="sm"
            label={t("today-dismiss-announcement", {
              defaultValue: "Dismiss announcement",
            })}
            className="sb-today-announcement-dismiss"
            onClick={dismiss}
          />
        )}
      </div>
      <h3 className="sb-today-announcement-title" dir="auto">
        {section.title ||
          (editing
            ? t("today-announcement-title-placeholder", {
                defaultValue: "Write your announcement",
              })
            : "")}
      </h3>
      {section.body && (
        <p className="sb-today-announcement-body" dir="auto">
          {section.body}
        </p>
      )}
      {section.buttonUrl && (
        <Button
          href={section.buttonUrl}
          target="_blank"
          size="sm"
          className="sb-today-announcement-button"
        >
          {section.buttonLabel ||
            t("today-announcement-button", { defaultValue: "Learn more" })}
        </Button>
      )}
      {editing && !current && (
        <EditorNote>
          {section.startDate && today < section.startDate
            ? t("today-announcement-not-started", {
                date: section.startDate,
                defaultValue: "Not showing yet: starts {{date}}",
              })
            : t("today-announcement-ended", {
                defaultValue: "Not showing: its end date has passed",
              })}
        </EditorNote>
      )}
    </div>
  );
}

export function RecentContentSection(props: {
  section: RecentContentTodaySection;
  context: ChurchSectionContext;
}) {
  const { section, context } = props;
  const { t } = useI18n();
  const library = context.sources.contentLibrary.value;
  const entries = recentEntriesFor(section, library);
  const editing = context.mode === "edit";
  if (entries.length === 0 && !editing) {
    return null;
  }
  const heading =
    section.heading ||
    library?.categories.find((category) => category.id === section.categoryId)
      ?.name ||
    t("today-recent-content", { defaultValue: "Recent" });
  return (
    <section className="sb-today-titled-section sb-today-recent-content">
      <div className="sb-today-titled-section-header">
        <h5 dir="auto">{heading}</h5>
      </div>
      {entries.length === 0 ? (
        <EditorNote>
          {library
            ? t("today-recent-content-empty", {
                defaultValue:
                  "Nothing published here yet. Items appear as soon as you publish them in your content library.",
              })
            : t("today-recent-content-no-library", {
                defaultValue:
                  "This branding has no content library yet. Make one under Content library.",
              })}
        </EditorNote>
      ) : (
        <ul className="sb-today-recent-content-list">
          {entries.map((entry) => (
            <li key={entry.itemId}>
              <RecentContentItem entry={entry} context={context} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A library entry's picture (or an icon in its place), title and a line under it. */
function ContentEntryBody(props: {
  image: string | undefined;
  icon: string;
  title: string;
  meta: string | undefined;
}) {
  return (
    <>
      {props.image ? (
        <img
          className="sb-today-recent-content-image"
          src={props.image}
          alt=""
        />
      ) : (
        <span className="sb-today-recent-content-image" aria-hidden="true">
          <MaterialIcon>{props.icon}</MaterialIcon>
        </span>
      )}
      <span className="sb-today-recent-content-text">
        <span className="sb-today-recent-content-title" dir="auto">
          {props.title}
        </span>
        {props.meta && (
          <span className="sb-today-recent-content-meta" dir="auto">
            {props.meta}
          </span>
        )}
      </span>
    </>
  );
}

function RecentContentItem(props: {
  entry: ContentRecentEntry;
  context: ChurchSectionContext;
}) {
  const { entry, context } = props;
  const reference = entry.reference;
  const body = (
    <ContentEntryBody
      image={entry.image}
      icon={entry.mediaKind === "link" ? "article" : "play_circle"}
      title={entry.title}
      meta={
        reference
          ? formatReference(reference, context.bookNames.value)
          : undefined
      }
    />
  );
  // An item about a passage opens there, where Discover shows it beside the
  // text; one about no passage can only open its own page.
  if (reference) {
    return (
      <button
        type="button"
        className="sb-today-recent-content-item sb-today-clickable"
        onClick={() =>
          context.onOpenPassage({
            bookId: reference.book,
            chapter: reference.chapter,
            verse: reference.verse,
          })
        }
      >
        {body}
      </button>
    );
  }
  return (
    <a
      className="sb-today-recent-content-item"
      href={entry.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {body}
    </a>
  );
}

export function FeaturedContentSection(props: {
  section: FeaturedContentTodaySection;
  context: ChurchSectionContext;
}) {
  const { section, context } = props;
  const { t } = useI18n();
  const library = context.sources.contentLibrary.value;
  const entries = library?.featured ?? [];
  const editing = context.mode === "edit";
  if (entries.length === 0 && !editing) {
    return null;
  }
  const heading =
    section.heading ||
    t("today-featured-content", { defaultValue: "Featured" });
  return (
    <section className="sb-today-titled-section sb-today-featured-content">
      <div className="sb-today-titled-section-header">
        <h5 dir="auto">{heading}</h5>
      </div>
      {entries.length === 0 ? (
        <EditorNote>
          {library
            ? t("today-featured-content-empty", {
                defaultValue:
                  "Nothing featured on Today yet. Choose “Feature on the Today screen” on links, videos, playlists or reading plans in your content library, and they appear here once published.",
              })
            : t("today-recent-content-no-library", {
                defaultValue:
                  "This branding has no content library yet. Make one under Content library.",
              })}
        </EditorNote>
      ) : (
        <ul className="sb-today-recent-content-list">
          {entries.map((entry) => (
            <li key={entry.itemId}>
              <button
                type="button"
                className="sb-today-recent-content-item sb-today-clickable"
                onClick={() => context.sources.onOpenFeatured(entry)}
              >
                <ContentEntryBody
                  image={entry.image}
                  icon={
                    entry.collection
                      ? "collections_bookmark"
                      : entry.mediaKind === "link"
                        ? "article"
                        : "play_circle"
                  }
                  title={
                    entry.title ||
                    (entry.collection?.kind === "readingPlan"
                      ? t("untitled-reading-plan", {
                          defaultValue: "Untitled plan",
                        })
                      : entry.collection?.kind === "playlist"
                        ? t("untitled-playlist", {
                            defaultValue: "Untitled playlist",
                          })
                        : "")
                  }
                  meta={
                    entry.reference
                      ? formatReference(
                          entry.reference,
                          context.bookNames.value
                        )
                      : entry.author
                  }
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ReadingPlanSection(props: {
  section: ReadingPlanTodaySection;
  context: ChurchSectionContext;
}) {
  const { section, context } = props;
  const { t } = useI18n();
  const plan = planFor(section, context.sources)?.value ?? null;
  const editing = context.mode === "edit";
  if (!plan && !editing) {
    return null;
  }
  const heading =
    section.heading ||
    t("today-reading-plan", { defaultValue: "Our reading plan" });
  const progress = plan
    ? latestReadingPlanProgress(
        context.sources.readingPlanProgresses.value,
        formatReadingPlanId(plan.recordName, plan.address)
      )
    : null;
  const percent = progress ? Math.round(progress.percentComplete * 100) : null;
  return (
    <section className="sb-today-titled-section sb-today-reading-plan">
      <div className="sb-today-titled-section-header">
        <h5 dir="auto">{heading}</h5>
      </div>
      {!plan ? (
        <EditorNote>
          {section.planLocator
            ? t("today-reading-plan-loading", {
                defaultValue: "Loading the plan…",
              })
            : t("today-reading-plan-unset", {
                defaultValue: "Choose which plan to feature.",
              })}
        </EditorNote>
      ) : (
        <div className="sb-today-reading-plan-card">
          {plan.heroImageUrl && (
            <img
              className="sb-today-reading-plan-image"
              src={plan.heroImageUrl}
              alt=""
            />
          )}
          <div className="sb-today-reading-plan-text">
            <h3 className="sb-today-reading-plan-title" dir="auto">
              {plan.title ||
                t("untitled-reading-plan", {
                  defaultValue: "Untitled reading plan",
                })}
            </h3>
            {plan.description && (
              <p className="sb-today-reading-plan-description" dir="auto">
                {plan.description}
              </p>
            )}
            {percent !== null && (
              <div
                className="sb-today-reading-plan-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-label={t("today-reading-plan-progress", {
                  percent,
                  defaultValue: "{{percent}}% read",
                })}
              >
                <span style={{ width: `${percent}%` }} />
              </div>
            )}
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => context.sources.onOpenReadingPlan(plan)}
          >
            {progress
              ? t("today-reading-plan-continue", {
                  defaultValue: "Continue the plan",
                })
              : t("today-reading-plan-start", {
                  defaultValue: "Start the plan",
                })}
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * The branding's running shared sessions, each with a way to join and its
 * stream. Draws nothing for visitors while nothing is live.
 */
export function LiveNowSection(props: {
  section: LiveNowTodaySection;
  context: ChurchSectionContext;
}) {
  const { section, context } = props;
  const { t } = useI18n();
  const sessions = context.sources.liveSessions.value;
  const editing = context.mode === "edit";
  if (sessions.length === 0 && !editing) {
    return null;
  }
  const heading =
    section.heading || t("today-live-now", { defaultValue: "Live now" });
  return (
    <section className="sb-today-titled-section sb-today-live-now">
      <div className="sb-today-titled-section-header">
        <h5 dir="auto">
          <span className="sb-today-live-now-dot" aria-hidden="true" />
          {heading}
        </h5>
      </div>
      {sessions.length === 0 ? (
        <EditorNote>
          {t("today-live-now-empty", {
            defaultValue:
              "Shows while a session started from Live is running. Nothing is live right now.",
          })}
        </EditorNote>
      ) : (
        <ul className="sb-today-live-now-list">
          {sessions.map((session) => (
            <li key={session.id} className="sb-today-live-now-card">
              {liveSessionThumbnail(session) && (
                <img
                  className="sb-today-live-now-image"
                  src={liveSessionThumbnail(session)!}
                  alt=""
                />
              )}
              <div className="sb-today-live-now-text">
                <h3 className="sb-today-live-now-title" dir="auto">
                  {session.title}
                </h3>
                {session.description && (
                  <p className="sb-today-live-now-description" dir="auto">
                    {session.description}
                  </p>
                )}
              </div>
              <div className="sb-today-live-now-actions">
                <Button
                  variant="primary"
                  size="sm"
                  icon="group"
                  onClick={() =>
                    context.sources.onJoinLiveSession(session.sessionId)
                  }
                >
                  {t("today-live-now-join", { defaultValue: "Join" })}
                </Button>
                <WatchStreamButton
                  session={session}
                  variant="ghost"
                  onWatch={context.sources.onWatchLiveStream}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ChurchSection(props: {
  section: ChurchTodaySection;
  context: ChurchSectionContext;
}) {
  const { section, context } = props;
  switch (section.type) {
    case "announcement":
      return <AnnouncementSection section={section} context={context} />;
    case "recentContent":
      return <RecentContentSection section={section} context={context} />;
    case "featuredContent":
      return <FeaturedContentSection section={section} context={context} />;
    case "readingPlan":
      return <ReadingPlanSection section={section} context={context} />;
    case "liveNow":
      return <LiveNowSection section={section} context={context} />;
  }
}

/** The group's heading: the church's own, or "From {name}". */
export function useChurchGroupHeading(
  group: ChurchTodayGroup,
  customizationName: string
): string {
  const { t } = useI18n();
  return (
    group.heading ||
    t("today-church-group-heading", {
      name: customizationName,
      defaultValue: "From {{name}}",
    })
  );
}

export function isChurchGroupCollapsed(customizationId: string): boolean {
  return readStoredList(COLLAPSED_KEY).includes(customizationId);
}

/**
 * The church group for visitors: its heading, a button to fold it away when
 * the church allows that, and its sections. Draws nothing when none of its
 * sections has anything to show, so an empty group leaves no stray heading.
 */
export function ChurchGroupSection(props: {
  group: ChurchTodayGroup;
  customizationName: string;
  context: ChurchSectionContext;
}) {
  const { group, context } = props;
  const { t } = useI18n();
  const heading = useChurchGroupHeading(group, props.customizationName);
  // Read on every render, so switching brandings shows the new one's state.
  const collapsed = isChurchGroupCollapsed(context.customizationId);
  const today = localDateKey(new Date());
  const visible = group.sections.filter((section) =>
    churchSectionHasContent(
      section,
      context.sources,
      context.customizationId,
      today
    )
  );
  if (visible.length === 0) {
    return null;
  }
  const isCollapsed = group.collapsible && collapsed;
  const toggle = () => {
    setStoredListEntry(COLLAPSED_KEY, context.customizationId, !collapsed);
  };
  const listId = `sb-today-church-group-${context.customizationId}`;
  return (
    <section className="sb-today-church-group" aria-label={heading}>
      <div className="sb-today-church-group-header">
        <h2 className="sb-today-church-group-heading" dir="auto">
          {heading}
        </h2>
        {group.collapsible && (
          <IconButton
            icon={isCollapsed ? "expand_more" : "expand_less"}
            label={
              isCollapsed
                ? t("today-church-group-expand", {
                    defaultValue: "Show church sections",
                  })
                : t("today-church-group-collapse", {
                    defaultValue: "Hide church sections",
                  })
            }
            aria-expanded={!isCollapsed}
            aria-controls={listId}
            onClick={toggle}
          />
        )}
      </div>
      {!isCollapsed && (
        <div className="sb-today-church-group-sections" id={listId}>
          {visible.map((section) => (
            <ChurchSection
              key={section.id}
              section={section}
              context={context}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export type { ChurchSectionContext };
