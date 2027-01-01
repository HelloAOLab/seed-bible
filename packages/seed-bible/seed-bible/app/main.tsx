import { I18nProvider, useI18n } from "../i18n/I18nManager";
import { CustomIconsProvider } from "../components/CustomizableIcon/CustomizableIcon";
import { TabsLayout } from "../components/TabsLayout";
import {
  PaneLayout,
  SidePane,
  FullscreenPane,
} from "../components/PaneLayout/PaneLayout";
import { BibleSelector } from "../components/BibleSelector/BibleSelector";
import { BibleReaderToolbar } from "../components/BibleReaderToolbar/BibleReaderToolbar";
import { FloatingReaderPanels } from "../components/FloatingReaderPanels/FloatingReaderPanels";
import { Sidebar, SharedSessionsToasts } from "../components/Tabs/Tabs";
import { createSeedBibleState } from "../managers/SeedBibleStateManager";
import { Suspense } from "preact/compat";
import { useEffect } from "preact/hooks";
import { useSignalEffect, type ReadonlySignal } from "@preact/signals";
import { closeContextMenus } from "../components/ContextMenu/ContextMenu";
import type { BibleTheme } from "../managers/ThemeManager";
import { ModalHost } from "../components/ModalHost/ModalHost";
import { ToastHost } from "../components/ToastHost/ToastHost";
import { ChristmasDecorations } from "../components/ChristmasDecorations/ChristmasDecorations";
import { ChristmasThemePrompt } from "../components/ChristmasDecorations/ChristmasThemePrompt";
import { LoginModal } from "../components/LoginModal/LoginModal";
import { LegalDialog } from "../components/LegalDialog/LegalDialog";
import { useMemo } from "preact/hooks";
import {
  AppConfigProvider,
  DEFAULT_APP_CONFIG,
  useAppConfig,
  type AppConfig,
} from "./appConfig";
import { isWebKit } from "./ssrEnv";
import { setPageViewTitleSource } from "./pageViewTitle";
import { installWebKitTabNavigation } from "./webkitTabNavigation";
import { useCustomizationLinkOverrides } from "./customizationLinkOverrides";
// Foundation stylesheets — must load before any component's co-located CSS.
// `variables` (the :root tokens) and `base` (html/body reset) come first so
// every component rule resolves against them.
import "./styles/base.inline.css";
import "./styles/earlyIcons.inline.css";
import "./styles/utilities.inline.css";
import {
  OnboardingModals,
  LanguageUnavailableModal,
  UiLanguageSwitchModal,
} from "../components/Onboarding/Onboarding";
import { Tutorial } from "../components/Tutorial/Tutorial";
import { TutorialPrompt } from "../components/TutorialPrompt/TutorialPrompt";
import { TutorialSkipPrompt } from "../components/TutorialSkipPrompt/TutorialSkipPrompt";
import { DisplayNamePrompt } from "../components/DisplayNamePrompt/DisplayNamePrompt";
import { OfflineDownloadPrompt } from "../components/OfflineDownloadPrompt/OfflineDownloadPrompt";
import { OfflineUpdatePrompt } from "../components/OfflineDownloadPrompt/OfflineUpdatePrompt";
import { OfflineRecoveryToast } from "../components/OfflineDownloadPrompt/OfflineRecoveryToast";
import { SampleClaim } from "../components/SampleClaim/SampleClaim";
import { FiveVersesReturn } from "../components/FiveVerses/FiveVersesTab";
import { ShowcasePage } from "../components/ShowcasePage/ShowcasePage";
import { customFontStylesheet } from "./fontStylesheets";
import { JoiningSessionModal } from "../components/JoinSessionModal/JoinSessionModal";

/**
 * Font `<link>`s, plus the CSS for the active Customization layered on top
 * of the real theme (see `SeedBibleStateManager`'s `theme`/`themeCssVariables`/
 * `themeCssClasses`). The unblended preset+settings theme writes directly to
 * `document.head` from a `ThemeManager` effect instead (see `ThemeManager.tsx`'s
 * `createTheme`) — that target is never diffed by Preact, so it carries no
 * hydration-mismatch risk the way an in-tree `<style>` would; this one still
 * needs to be in-tree so a shared `?customization=` link's colors are part of
 * the SSR'd HTML.
 *
 * With no Customization active the tags stay empty. Their `body` rule sits
 * later in the document than `#sb-theme-styles`, so it wins — and the server
 * can only render the Light default. Filled in, it would paint over the
 * device's saved or System theme that `index.html`'s pre-hydration script
 * put in `#sb-theme-styles`, and the page would show Light until the first
 * post-mount theme change. The empty tags still render so the SSR'd and
 * client trees keep the same shape. `dangerouslySetInnerHTML` (rather than a plain text child)
 * is what keeps it safe: raw CSS can contain characters like `&` or quotes
 * (e.g. in font-family values), which a plain JSX text child would HTML-escape on
 * the server but not on the client, causing a hydration mismatch; Preact also
 * never diffs `dangerouslySetInnerHTML` during hydration, so this stays
 * inert even if the two sides' CSS text does legitimately differ.
 *
 * The SSR suspend below is deliberately scoped to just this component rather
 * than gating `MainContent` as a whole: `_renderToString`'s array-of-children
 * traversal doesn't block later siblings on an earlier one suspending, so
 * gating only here keeps everything else's first-render timing (most notably
 * `BibleReader`'s own chapter-load suspend) exactly as it is without a
 * `?customization=` link in play.
 */
export function ExternalResourceDependencies({
  activeCustomizationTheme,
  themeCssVariables,
  themeCssClasses,
  googleFontFamilies,
  initialCustomizationLoadPromise,
  initialCustomizationLoadSettled,
}: {
  activeCustomizationTheme: ReadonlySignal<BibleTheme | null>;
  themeCssVariables: ReadonlySignal<string>;
  themeCssClasses: ReadonlySignal<string>;
  googleFontFamilies: ReadonlySignal<string[]>;
  initialCustomizationLoadPromise: Promise<void>;
  initialCustomizationLoadSettled: ReadonlySignal<boolean>;
}) {
  if (import.meta.env.SSR && !initialCustomizationLoadSettled.value) {
    throw initialCustomizationLoadPromise;
  }

  const hasCustomization = activeCustomizationTheme.value !== null;

  return (
    <>
      {googleFontFamilies.value.length > 0 && (
        // A customization variant can name any Google Font by typing its
        // exact name — this loads whatever isn't already covered by the
        // static presets, which `index.html` links without blocking paint.
        <link
          rel="stylesheet"
          href={customFontStylesheet(googleFontFamilies.value)!}
        />
      )}
      <style
        dangerouslySetInnerHTML={{
          __html: hasCustomization
            ? `body {\n${themeCssVariables.value}\n}`
            : "",
        }}
      />
      <style
        dangerouslySetInnerHTML={{
          __html: hasCustomization ? themeCssClasses.value : "",
        }}
      />
    </>
  );
}

export function Main({
  config: appConfig = DEFAULT_APP_CONFIG,
  initialHref,
  initialState,
}: {
  /** Deployment config (base path + asset host) injected by the host server. */
  config?: AppConfig;
  /** Full initial URL — passed during SSR where `window` is absent. */
  initialHref?: string;

  initialState?: ReturnType<typeof createSeedBibleState>;
} = {}) {
  // Split into two components rather than conditionally skipping `useMemo`
  // below (`initialState ?? useMemo(...)`): every real caller always passes
  // `initialState`, but if one ever didn't across a re-render, that would
  // change which hooks this component instance calls, which Preact requires
  // to stay identical for the component's lifetime. Choosing which of two
  // components to render carries no such requirement — each has its own,
  // internally-fixed hook sequence.
  return initialState ? (
    <MainWithState appConfig={appConfig} initialState={initialState} />
  ) : (
    <MainCreatingState appConfig={appConfig} initialHref={initialHref} />
  );
}

function MainWithState({
  appConfig,
  initialState,
}: {
  appConfig: AppConfig;
  initialState: ReturnType<typeof createSeedBibleState>;
}) {
  return <MainBody appConfig={appConfig} state={initialState} />;
}

function MainCreatingState({
  appConfig,
  initialHref,
}: {
  appConfig: AppConfig;
  initialHref?: string;
}) {
  const state = useMemo(
    () => createSeedBibleState({ config: appConfig, initialHref }),
    []
  );
  return <MainBody appConfig={appConfig} state={state} />;
}

function MainBody({
  appConfig,
  state,
}: {
  appConfig: AppConfig;
  state: ReturnType<typeof createSeedBibleState>;
}) {
  // Dev-only escape hatch for poking at live managers from the browser
  // console (e.g. `window.__seedBible.login`) — never runs in production.
  if (import.meta.env.DEV && typeof window !== "undefined") {
    (window as unknown as { __seedBible?: typeof state }).__seedBible = state;
  }

  useEffect(() => installWebKitTabNavigation(), []);

  useEffect(() => {
    state.extensions.loadDefaultExtensions();
  }, []);

  // One-time correction: the viewport signals seed to match the server's
  // UA-based guess so the first hydrate pass can't mismatch, but that guess
  // rarely matches the device's real size. Apply the real dimensions once,
  // right after Preact's first commit — a normal diffed re-render, not a
  // hydration mismatch.
  useEffect(() => {
    state.app.applyViewport();
  }, []);

  // Deferred real read: `login.localConfig` seeds empty to match SSR, so the
  // first hydrate pass can't disagree with the server over font size, UI
  // size, toolbar customization, disablePanels, theme, etc. Apply the
  // device's real saved config once, right after mount —
  // `SettingsManager`'s own effect() already re-derives `settings` whenever
  // `login.localConfig` changes, so no change is needed there. The device's
  // color scheme is deferred the same way: the server always renders Light.
  useEffect(() => {
    state.login.hydrateLocalConfig();
    state.theme.hydrateSystemColorScheme();
  }, []);

  // Deferred real read, same reason as the two above: saved tabs and their slot
  // layout, the cached translation catalog, the selector view mode, and the
  // tutorial/onboarding flags all seed to what the server rendered so the first
  // hydrate pass can't disagree with it, then get corrected here. Unlike the
  // others this one is load-bearing for correctness rather than polish — a
  // returning visitor's extra tabs would mount `TabRow`s and panes the served
  // HTML never had, which is the one divergence `hydrate()` reports instead of
  // silently patching.
  useEffect(() => {
    state.app.hydrateFromStorage();
  }, []);

  useEffect(() => {
    setPageViewTitleSource(() => state.app.analyticsTitle.peek());
  }, []);

  if (typeof document !== "undefined") {
    useSignalEffect(() => {
      document.title = state.app.title.value;
    });
  }

  useCustomizationLinkOverrides(state);

  return (
    <AppConfigProvider value={appConfig}>
      <I18nProvider i18n={state.i18n}>
        <CustomIconsProvider icons={state.customizations.activeIcons}>
          <MainContent state={state} />
        </CustomIconsProvider>
      </I18nProvider>
    </AppConfigProvider>
  );
}

function MainContent(props: {
  state: ReturnType<typeof createSeedBibleState>;
}) {
  const { state } = props;
  const { isRtl } = useI18n();
  const { renderedAsWebKit } = useAppConfig();
  const webkitClass = isWebKit(renderedAsWebKit) ? "is-webkit" : "";
  const appDirection = isRtl ? "rtl" : "ltr";
  const { theme, selector } = state;
  const isMinimalEmbed = state.app.isMinimalEmbed.value;
  const isCompactEmbed = state.app.isCompactEmbed.value;
  const sidePane =
    state.app.effectivePanes.value.find((pane) => pane.placement === "side") ??
    null;
  const fullscreenPane =
    state.app.effectivePanes.value.find(
      (pane) => pane.placement === "fullscreen"
    ) ?? null;
  const resourceDependencies = (
    <ExternalResourceDependencies
      activeCustomizationTheme={state.customizations.activeResolvedTheme}
      themeCssVariables={theme.themeCssVariables}
      themeCssClasses={theme.themeCssClasses}
      googleFontFamilies={theme.googleFontFamiliesToLoad}
      initialCustomizationLoadPromise={
        state.customizations.initialCustomizationLoadPromise
      }
      initialCustomizationLoadSettled={
        state.customizations.initialCustomizationLoadSettled
      }
    />
  );

  // A showcase page takes the reader's place; its frames show the reader.
  const showcase = state.showcase.value;
  if (showcase && !isMinimalEmbed) {
    return (
      <div className={`sb-app-root ${webkitClass}`} dir={appDirection}>
        {resourceDependencies}
        <ShowcasePage state={state} showcase={showcase} />
      </div>
    );
  }

  return (
    <>
      <div
        className={`sb-app-root ${webkitClass}${
          isCompactEmbed ? " sb-embed-minimal" : ""
        }`}
        dir={appDirection}
        onClick={(e) => {
          if (!e.defaultPrevented) {
            closeContextMenus();
          }
        }}
        style={{
          display: "flex",
          height: "100dvh",
          overflow: "hidden",
        }}
      >
        {resourceDependencies}
        {!isCompactEmbed && <Sidebar state={state} />}

        {/* The toolbar is position:fixed so it stays visually at the bottom,
            but placing it before the Bible text in DOM order means Tab reaches
            Today/Books/Search/More right after the sidebar — before any verse. */}
        <Suspense fallback={null}>
          <BibleReaderToolbar state={state} />
        </Suspense>

        <div className="sb-content-row">
          {/* A fullscreen pane (Today, Profile…) covers the reader without
              hiding it, so its controls would otherwise still take Tab focus. */}
          <main className="sb-main-content" inert={fullscreenPane !== null}>
            <TabsLayout state={state} />
          </main>
          {sidePane && <SidePane state={state} pane={sidePane} />}
          <div className="sb-pane-side-ghost-host" />
          {fullscreenPane && (
            <FullscreenPane state={state} pane={fullscreenPane} />
          )}
        </div>

        <PaneLayout state={state} />

        <ToastHost app={state.app} />

        {/* A partner site's embed is too small a frame for lights and snow. */}
        {!isMinimalEmbed && (
          <ChristmasDecorations
            currentTheme={theme.currentTheme}
            customizationTheme={state.customizations.activeResolvedTheme}
          />
        )}

        {/* The selector draws its own tour spotlight/popover internally
              (CSS dim toggled off the tutorial signals), since its elements
              live in this portal's shadow root and can't be measured from
              the main tour overlay. */}
        <BibleSelector
          className={`${webkitClass}`}
          isOpen={selector.isOpen.value}
          onClose={() => selector.setOpen(false)}
          app={state.app}
          selectorState={selector}
          bibleDataManager={state.bibleData}
          tutorial={state.tutorial}
        />

        <FloatingReaderPanels state={state} />

        {state.app.isMobile.value && !fullscreenPane && (
          <FiveVersesReturn state={state} />
        )}

        <SharedSessionsToasts state={state} />

        <ModalHost manager={state.modals} isMobile={state.app.isMobile} />

        <LoginModal login={state.login} navigation={state.navigation} />
        <JoiningSessionModal isJoiningSession={state.app.isJoiningSession} />

        {state.isTermsOpen.value && (
          <LegalDialog
            document="terms-of-service"
            onClose={() => state.closeTerms()}
          />
        )}

        {state.isPrivacyOpen.value && (
          <LegalDialog
            document="privacy-policy"
            onClose={() => state.closePrivacy()}
          />
        )}

        {state.isCodeOfConductOpen.value && (
          <LegalDialog
            document="code-of-conduct"
            onClose={() => state.closeCodeOfConduct()}
          />
        )}

        <OnboardingModals
          onboarding={state.onboarding}
          os={state.os}
          toast={state.app.toast}
          className={`${webkitClass}`}
          customizationName={
            state.customizations.activeCustomization.value?.name
          }
        />

        <DisplayNamePrompt
          login={state.login}
          onboarding={state.onboarding}
          className={`${webkitClass}`}
        />

        {/* A game has the screen to itself; these wait until it's closed. */}
        {!fullscreenPane?.hidesToolbar && (
          <TutorialPrompt
            tutorial={state.tutorial}
            className={`${webkitClass}`}
            customizationName={
              state.customizations.activeCustomization.value?.name
            }
          />
        )}

        {!isMinimalEmbed && !fullscreenPane?.hidesToolbar && (
          <ChristmasThemePrompt
            theme={theme}
            tutorial={state.tutorial}
            customizationTheme={state.customizations.activeResolvedTheme}
            toast={state.app.toast}
          />
        )}

        {!isMinimalEmbed && <SampleClaim state={state} />}

        <OfflineDownloadPrompt
          offline={state.bibleData.offline}
          toast={state.app.toast}
          isMobile={state.app.isMobile.value}
          className={`${webkitClass}`}
        />

        <OfflineUpdatePrompt
          offline={state.bibleData.offline}
          toast={state.app.toast}
          isMobile={state.app.isMobile.value}
          className={`${webkitClass}`}
        />

        <OfflineRecoveryToast
          offline={state.bibleData.offline}
          toast={state.app.toast}
          className={`${webkitClass}`}
        />

        <Tutorial
          tutorial={state.tutorial}
          className={`${webkitClass}`}
          groupFilter="non-selector"
        />

        <TutorialSkipPrompt
          tutorial={state.tutorial}
          className={`${webkitClass}`}
        />

        <LanguageUnavailableModal className={`${webkitClass}`} />

        <UiLanguageSwitchModal className={`${webkitClass}`} />
      </div>
    </>
  );
}
