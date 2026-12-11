import type { ReadonlySignal } from "@preact/signals";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { BibleTheme } from "../../managers/ThemeManager";
import type { DiscoverManager } from "../../managers/DiscoverManager";
import type {
  TodayManager,
  TodayPassageTarget,
} from "../../managers/TodayManager";
import { TimeProvider } from "./TimeContext";
import { Welcome } from "./Welcome";
import { BrandLogo } from "../BrandAbout/BrandLogo";
import { Header } from "./Header";
import { ResumeReadingSection } from "./ResumeReadingSection";
import { BookmarksSection, type BookmarkStripItem } from "./BookmarksSection";
import { SearchSection } from "./SearchSection";
import { SocialSection } from "./SocialSection";
import { VerseOfTheDaySection } from "./VerseOfTheDaySection";
import { useI18n } from "../../i18n";
import "./TodayPane.css";

import { memo } from "preact/compat";
import { useLayoutEffect } from "preact/hooks";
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
  login: LoginManager;
  theme: ReadonlySignal<BibleTheme>;
  isMobile: ReadonlySignal<boolean>;
  /** The user's bookmarks, most recently moved first. */
  bookmarks: ReadonlySignal<BookmarkStripItem[]>;
  /** The active Custom Branding, if any. */
  customization: ReadonlySignal<SeedBibleCustomization | null>;
  /** The active Custom Branding's logo for the theme on screen, if it has one. */
  customizationLogoUrl: ReadonlySignal<string | null>;
  /** Opens a passage in the reader and leaves Today. */
  onOpenPassage: (target: TodayPassageTarget) => void;
  /** Opens the book selector over the reader. */
  onOpenBookSelector: () => void;
  /** Closes Today and starts the onboarding tour. */
  onTakeTour: () => void;
  /** Closes Today, back to the reader. */
  onClose: () => void;
}

export const TodayPane = memo<(props: TodayScreenProps) => preact.JSX.Element>(
  (props) => (
    <TimeProvider>
      <TodayContainer {...props} />
    </TimeProvider>
  )
);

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
  }, []);
  const showWelcome =
    !mounted.value || props.today.readingHistory.value.status === "empty";

  return (
    <div className="sb-today-pane">
      <div
        className="sb-today-container"
        style={{ alignItems: showWelcome ? "safe center" : "flex-start" }}
      >
        {showWelcome ? (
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
      <Header login={props.login} onClose={props.onClose} logo={logo} />
      {/* Unconditional: `TodayContainer` only reaches here while history is
          loading or ready, and the resume card renders a placeholder for the
          former. The `empty` case rendered Welcome instead. */}
      <ResumeReadingSection
        today={props.today}
        onOpenPassage={props.onOpenPassage}
      />
      {props.login.userId.value && (
        <VerseOfTheDaySection
          today={props.today}
          onOpenPassage={props.onOpenPassage}
        />
      )}
      {props.bookmarks.value.length > 0 && (
        <BookmarksSection
          today={props.today}
          bookmarks={props.bookmarks}
          onOpenPassage={props.onOpenPassage}
        />
      )}
      <SearchSection
        today={props.today}
        discover={props.discover}
        isMobile={props.isMobile}
        onOpenBookSelector={props.onOpenBookSelector}
        onOpenPassage={props.onOpenPassage}
      />
      <div className="sb-today-divider" />
      <SocialSection
        today={props.today}
        login={props.login}
        theme={props.theme}
        onOpenPassage={props.onOpenPassage}
      />
    </div>
  );
}
