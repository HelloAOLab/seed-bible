import type { ReadonlySignal } from "@preact/signals";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { NotificationsManager } from "../../managers/NotificationsManager";
import type { BibleTheme } from "../../managers/ThemeManager";
import type { DiscoverManager } from "../../managers/DiscoverManager";
import type {
  TodayManager,
  TodayPassageTarget,
} from "../../managers/TodayManager";
import { TimeProvider } from "./TimeContext";
import { Welcome } from "./Welcome";
import { BrandLogo } from "../BrandAbout/BrandLogo";
import { SampleNotice } from "../SampleClaim/SampleNotice";
import { Header } from "./Header";
import { ResumeReadingSection } from "./ResumeReadingSection";
import { BookmarksSection, type BookmarkStripItem } from "./BookmarksSection";
import { SearchSection } from "./SearchSection";
import { SocialSection } from "./SocialSection";
import { VerseOfTheDaySection } from "./VerseOfTheDaySection";
import { FiveVersesSection } from "../FiveVerses/FiveVersesSection";
import type { FiveVersesManager } from "../../managers/fiveVerses/FiveVersesManager";
import { useI18n } from "../../i18n";
import {
  ChurchGroupSection,
  ChurchSection,
  type ChurchSectionContext,
  type ChurchSectionMode,
  type TodayChurchSources,
} from "./ChurchSections";
import {
  CHURCH_GROUP_ID,
  isChurchTodayGroup,
  isPersonalTodaySection,
  resolveTodayLayout,
  type PersonalTodaySectionType,
} from "../../managers/todayLayout";
import { NotificationsButton } from "./NotificationsButton";
import "./TodayPane.inline.css";
import "./TodayPane.css";

import { memo } from "preact/compat";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useTodayScrollMemory } from "./useTodayScrollMemory";
import { useSignal } from "@preact/signals";

/**
 * What the Today screen needs from the rest of the app: the managers its cards
 * read, and the three actions that reach outside Today's own domain.
 *
 * Passed down whole through the two layout components below; each leaf section
 * takes only the subset it uses.
 */
export interface TodayScreenProps {
  today: TodayManager;
  /** The search providers and content types search results are laid out by. */
  discover: Pick<DiscoverManager, "providers" | "contentTypes">;
  /** The reader Today greets and whose community it shows. */
  login: TodayLogin;
  /**
   * Behind the bell, which opens the notifications list. Without it there's no
   * bell.
   */
  notifications?: Pick<NotificationsManager, "unreadCount" | "openFeed">;
  theme: ReadonlySignal<BibleTheme>;
  isMobile: ReadonlySignal<boolean>;
  /** The user's bookmarks, most recently moved first. */
  bookmarks: ReadonlySignal<BookmarkStripItem[]>;
  /** The active Custom Branding, if any. */
  customization: ReadonlySignal<SeedBibleCustomization | null>;
  /** The active Custom Branding's logo for the theme on screen, if it has one. */
  customizationLogoUrl: ReadonlySignal<string | null>;
  /**
   * True while the branding's link is still loading, so `customization` may
   * not be the one that should decide which sections show yet.
   */
  customizationPending: ReadonlySignal<boolean>;
  /** Opens a passage in the reader and leaves Today. */
  onOpenPassage: (target: TodayPassageTarget) => void;
  /** Opens someone's profile card over Today; without it, names aren't links. */
  onOpenProfile?: (userId: string) => void;
  /** Opens the book selector over the reader. */
  onOpenBookSelector: () => void;
  /** Closes Today and starts the onboarding tour. */
  onTakeTour: () => void;
  /** Closes Today, back to the reader. Without it there's no close button. */
  onClose?: () => void;
  /**
   * Opens the dialog for claiming the active branding when it's a sample.
   * Without it, Today shows no sample card.
   */
  onClaimSample?: () => void;
  /** What the active branding's own sections read and open. */
  church: TodayChurchSources;
  /** The daily game. Without it and its action, Today has no card for it. */
  fiveVerses?: FiveVersesManager;
  /** Opens a day's game, `YYYY-MM-DD`, over the reader. */
  onOpenFiveVerses?: (date: string) => void;
}

/** What Today reads of the signed-in reader. */
export type TodayLogin = Pick<
  LoginManager,
  "userId" | "profile" | "cachedProfile"
>;

export const TodayPane = memo<(props: TodayScreenProps) => preact.JSX.Element>(
  (props) => (
    <TimeProvider>
      <TodayContainer {...props} />
    </TimeProvider>
  )
);

/**
 * Set on `<html>` by index.html's early script when the page opens on Today
 * for a signed-in reader, whom the server can't recognize and draws the
 * guest's Welcome screen for. `"ready"` means their last visit had something
 * to resume, so Welcome isn't the screen they are about to get and
 * TodayPane.inline.css draws placeholders in its place; `"signed-in"` only
 * hides the guests' logo. Removed once Today can tell for itself.
 */
export const EARLY_TODAY_ATTR = "data-sb-early-today";

/** Pane header title. A component so it can call `useI18n`. */
export function TodayPaneTitle() {
  const { t } = useI18n();
  return <>{t("today", { defaultValue: "Today" })}</>;
}

/**
 * Chooses between the Welcome page and the personalized layout.
 *
 * Welcome is a definite state — shown only when the user is known to have no
 * reading history (`empty`). `loading` and `ready` both render the personalized
 * layout (`loading` shows placeholders), so a returning user never flashes
 * Welcome while their history loads.
 *
 * The first render always shows Welcome. The server can't see the session
 * (it lives in `localStorage`), so it renders the signed-out state, and the
 * client's first pass has to match it: `hydrate()` keeps the server's
 * attributes, so the personalized layout would otherwise inherit Welcome's.
 * The layout effect swaps in the real state before the browser paints.
 */
function TodayContainer(props: TodayScreenProps) {
  const mounted = useSignal(false);
  useLayoutEffect(() => {
    mounted.value = true;
    document.documentElement.removeAttribute(EARLY_TODAY_ATTR);
  }, []);
  const showWelcome =
    !mounted.value || props.today.readingHistory.value.status === "empty";
  const scroller = useRef<HTMLDivElement>(null);
  useTodayScrollMemory(scroller, props.today);

  return (
    <div
      className="sb-today-pane"
      // Today's styles follow this rather than the app's layout on `<html>`,
      // so a computer's Today can be drawn inside a phone's page and back.
      data-sb-today-layout={props.isMobile.value ? "mobile" : "desktop"}
    >
      <div
        ref={scroller}
        className="sb-today-container"
        style={{ alignItems: showWelcome ? "safe center" : "flex-start" }}
      >
        {/* Only while something is unread, so a new visitor's first screen
            stays clear of it. */}
        {showWelcome &&
          mounted.value &&
          props.notifications &&
          props.notifications.unreadCount.value > 0 && (
            <div className="sb-today-welcome-bell">
              <NotificationsButton notifications={props.notifications} />
            </div>
          )}
        {showWelcome ? (
          <div className="sb-today-welcome-stack">
            {/* After mounting, like the church sections below: the server
                render can't be sure which branding is active yet. */}
            {mounted.value && (
              <TodaySampleNotice props={props} variant="compact" />
            )}
            <Welcome
              today={props.today}
              login={props.login}
              customization={props.customization}
              customizationLogoUrl={props.customizationLogoUrl}
              isMobile={props.isMobile}
              onOpenBookSelector={props.onOpenBookSelector}
              onOpenPassage={props.onOpenPassage}
              onTakeTour={props.onTakeTour}
            />
            {mounted.value && <WelcomeGame {...props} />}
            {/* After mounting: what a visitor dismissed or folded away is in
                this browser's storage, which the server render can't see. */}
            {mounted.value && <WelcomeChurchSections {...props} />}
          </div>
        ) : (
          <TodayContent {...props} />
        )}
      </div>
    </div>
  );
}

function TodayContent(props: TodayScreenProps) {
  const customization = props.customization.value;
  const logoUrl = props.customizationLogoUrl.value;
  // Phones only: on a wider screen the sidebar beside Today already shows it.
  const logo =
    props.isMobile.value && customization && logoUrl ? (
      <BrandLogo
        customization={customization}
        logoUrl={logoUrl}
        isMobile
        className="sb-today-header-logo"
      />
    ) : undefined;
  return (
    <div className="sb-today-content">
      <Header
        login={props.login}
        notifications={props.notifications}
        onClose={props.onClose}
        logo={logo}
      />
      <TodaySampleNotice props={props} variant="full" />
      <TodayLayoutSections props={props} />
    </div>
  );
}

function TodaySampleNotice(props: {
  props: TodayScreenProps;
  variant: "compact" | "full";
}) {
  const onClaim = props.props.onClaimSample;
  return onClaim ? (
    <SampleNotice
      customization={props.props.customization.value}
      variant={props.variant}
      onClaim={onClaim}
    />
  ) : null;
}

/**
 * The sections of the Today screen, in the Custom Branding's order. Also the
 * Today editor's preview.
 */
export function TodayLayoutSections(props: { props: TodayScreenProps }) {
  const screen = props.props;
  // Drawing the default sections now would show ones the branding hides
  // until its layout arrives.
  if (screen.customizationPending.value) {
    return null;
  }
  const customization = screen.customization.value;
  const layout = resolveTodayLayout(customization?.todayLayout);
  const context = customization
    ? churchSectionContext(screen, customization, "view")
    : null;
  return (
    <>
      {layout.map((entry) => {
        if (isPersonalTodaySection(entry)) {
          return entry.hidden ? null : (
            <PersonalTodaySectionView
              key={entry.type}
              type={entry.type}
              props={screen}
              mode="view"
            />
          );
        }
        if (!context || !customization) {
          return null;
        }
        if (isChurchTodayGroup(entry)) {
          return (
            <ChurchGroupSection
              key={CHURCH_GROUP_ID}
              group={entry}
              customizationName={customization.name}
              context={context}
            />
          );
        }
        return entry.hidden ? null : (
          <ChurchSection key={entry.id} section={entry} context={context} />
        );
      })}
    </>
  );
}

/**
 * The day's game on the Welcome screen, for visitors who have yet to read
 * anything here. Follows the Custom Branding's choice to hide it.
 */
function WelcomeGame(props: TodayScreenProps) {
  if (props.customizationPending.value) {
    return null;
  }
  const layout = resolveTodayLayout(props.customization.value?.todayLayout);
  const isShown = layout.some(
    (entry) => entry.type === "fiveVerses" && !entry.hidden
  );
  return isShown ? (
    <div className="sb-today-welcome-game">
      <PersonalTodaySectionView type="fiveVerses" props={props} mode="view" />
    </div>
  ) : null;
}

/**
 * The church's sections on the Welcome screen, so a first-time visitor
 * arriving through the church's link sees them too. Built-in sections stay
 * on the layout they're part of.
 */
function WelcomeChurchSections(props: TodayScreenProps) {
  const customization = props.customization.value;
  if (!customization?.todayLayout) {
    return null;
  }
  const context = churchSectionContext(props, customization, "view");
  return (
    <div className="sb-today-content sb-today-welcome-church">
      {resolveTodayLayout(customization.todayLayout).map((entry) => {
        if (isPersonalTodaySection(entry)) {
          return null;
        }
        if (isChurchTodayGroup(entry)) {
          return (
            <ChurchGroupSection
              key={CHURCH_GROUP_ID}
              group={entry}
              customizationName={customization.name}
              context={context}
            />
          );
        }
        return entry.hidden ? null : (
          <ChurchSection key={entry.id} section={entry} context={context} />
        );
      })}
    </div>
  );
}

/** What the church sections need, from the Today screen's props. */
export function churchSectionContext(
  props: TodayScreenProps,
  customization: SeedBibleCustomization,
  mode: ChurchSectionMode
): ChurchSectionContext {
  return {
    sources: props.church,
    bookNames: props.today.bookNames,
    onOpenPassage: props.onOpenPassage,
    customizationId: customization.id,
    mode,
  };
}

/**
 * One of Seed Bible's own sections. In the editor (`edit`) a section that
 * would be empty for the owner still shows, as a placeholder, so it can be
 * seen and moved.
 */
export function PersonalTodaySectionView(props: {
  type: PersonalTodaySectionType;
  props: TodayScreenProps;
  mode: ChurchSectionMode;
}) {
  const screen = props.props;
  const { t } = useI18n();
  switch (props.type) {
    case "resume":
      // Unconditional: `TodayContainer` only reaches here while history is
      // loading or ready, and the resume card renders a placeholder for the
      // former. The `empty` case rendered Welcome instead.
      return (
        <ResumeReadingSection
          today={screen.today}
          onOpenPassage={screen.onOpenPassage}
        />
      );
    case "verseOfTheDay":
      return screen.login.userId.value ? (
        <VerseOfTheDaySection
          today={screen.today}
          onOpenPassage={screen.onOpenPassage}
        />
      ) : null;
    case "fiveVerses":
      return screen.fiveVerses && screen.onOpenFiveVerses ? (
        <FiveVersesSection
          fiveVerses={screen.fiveVerses}
          onOpen={screen.onOpenFiveVerses}
        />
      ) : null;
    case "bookmarks":
      if (screen.bookmarks.value.length > 0) {
        return (
          <BookmarksSection
            today={screen.today}
            bookmarks={screen.bookmarks}
            onOpenPassage={screen.onOpenPassage}
          />
        );
      }
      return props.mode === "edit" ? (
        <p className="sb-today-church-editor-note">
          {t("today-editor-bookmarks-placeholder", {
            defaultValue:
              "Each person's bookmarks show here, once they have some.",
          })}
        </p>
      ) : null;
    case "search":
      return (
        <SearchSection
          today={screen.today}
          discover={screen.discover}
          isMobile={screen.isMobile}
          onOpenBookSelector={screen.onOpenBookSelector}
          onOpenPassage={screen.onOpenPassage}
        />
      );
    case "friends":
      return (
        <>
          <div className="sb-today-divider" />
          <SocialSection
            today={screen.today}
            login={screen.login}
            theme={screen.theme}
            onOpenPassage={screen.onOpenPassage}
            onOpenProfile={screen.onOpenProfile}
            onOpenFiveVerses={screen.onOpenFiveVerses}
          />
        </>
      );
  }
}
