import "./ShowcasePage.css";
import "../visuallyHidden.inline.css";
import {
  useComputed,
  useSignal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { useAppConfig } from "../../app/appConfig";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  DEFAULT_SHOWCASE_PASSAGE,
  isShowcaseBrandingGone,
  showcaseBibleUrl,
  showcaseFrameUrl,
  showcaseOpenLabel,
  showcasePassageUrl,
  showcaseSharedPageUrl,
  showcaseTitle,
  type ShowcaseManager,
} from "../../managers/ShowcaseManager";
import type {
  ShowcaseContact,
  ShowcasePassage,
} from "../../managers/customContent/importApi";
import { LIGHT_THEME } from "../../managers/ThemeManager";
import {
  getContrastRatio,
  toHexColor,
} from "../../managers/customizationModel";
import { getReadingPlanLocator } from "../../managers/ReadingPlansManager";
import type { SharedPageKind } from "../../managers/SharedPagePath";
import { createShowcaseTodayDemo } from "../../managers/ShowcaseTodayDemo";
import { TodayPane } from "../TodayPane/TodayPane";
import { BrandLogo } from "../BrandAbout/BrandLogo";
import { ShowcaseDesktopPreview } from "./ShowcaseDesktopPreview";
import { Button } from "../Button/Button";
import { Dialog } from "../Dialog/Dialog";
import { IconButton } from "../IconButton/IconButton";
import { MaterialIcon } from "../icons";
import { prefersReducedMotion } from "../prefersReducedMotion";
import { ProfileAvatar } from "../ProfileAvatar/ProfileAvatar";
import { captureSampleEvent } from "../SampleClaim/sampleAnalytics";
import { Spinner } from "../Spinner/Spinner";

type Device = "desktop" | "phone";

const DEVICE_OPTIONS: { value: Device; icon: string }[] = [
  { value: "desktop", icon: "desktop_windows" },
  { value: "phone", icon: "smartphone" },
];

/**
 * A sample's showcase page (`/{lang}/showcase/{token}`): what its maker
 * sends the ministry it was made for. Drawn in the sample's own branding,
 * it shows a personal note, the sample's reader in frames (light and dark,
 * desktop and phone), and the ways to open it, claim it, or turn it down.
 * Once claimed, it says the Bible is live instead.
 */
export function ShowcasePage({
  state,
  showcase,
}: {
  state: SeedBibleState;
  showcase: ShowcaseManager;
}) {
  const { t } = useI18n();
  const { basePath } = useAppConfig();
  const customization = state.customizations.activeCustomization.value;
  const logoUrl = state.customizations.activeLogoUrl.value;
  const status = showcase.status.value;
  const data = showcase.showcase.value;

  const language = state.i18n.language.value;
  const brandingGone = isShowcaseBrandingGone(
    data,
    customization,
    state.customizations.initialCustomizationLoadSettled.value
  );

  // Only a preview that's really drawn is a visit to the sample: not a
  // missing or removed one, nor one that's been claimed and so isn't a sample.
  // The branding is asked too: the showcase isn't read again after a claim made
  // in this tab, so coming back to it still says it's unclaimed.
  const isSampleShown =
    status === "ready" &&
    data !== null &&
    !data.claimed &&
    customization?.id === data.brandingId;
  const shownStudioId = isSampleShown ? data.studioId : null;
  const shownBrandingId = isSampleShown ? data.brandingId : null;
  const shownCreatedBy = isSampleShown
    ? customization.sample?.createdBy
    : undefined;
  useEffect(() => {
    if (shownStudioId && shownBrandingId && shownCreatedBy) {
      captureSampleEvent(
        state,
        "sample_branding_viewed",
        {
          studioId: shownStudioId,
          brandingId: shownBrandingId,
          createdBy: shownCreatedBy,
        },
        { sample_page: "showcase" }
      );
    }
  }, [state, shownStudioId, shownBrandingId, shownCreatedBy]);

  if (status === "removed") {
    return (
      <ShowcaseMessage
        title={t("showcase-removed-title", {
          defaultValue: "This preview has been removed",
        })}
        text={t("showcase-removed-text", {
          defaultValue:
            "The sample Bible and this page are gone for good. Thank you for taking a look.",
        })}
      />
    );
  }
  if (status === "notFound" || (status === "ready" && brandingGone)) {
    return (
      <ShowcaseMessage
        title={t("showcase-not-found-title", {
          defaultValue: "This preview isn't available",
        })}
        text={t("showcase-not-found-text", {
          defaultValue:
            "It may have been removed, or the link may be incomplete.",
        })}
      />
    );
  }
  if (status === "error") {
    return (
      <ShowcaseMessage
        title={t("showcase-error-title", {
          defaultValue: "This preview couldn't be loaded",
        })}
        text={t("login-error-generic", {
          defaultValue: "Something went wrong. Please try again.",
        })}
      >
        <Button variant="primary" onClick={() => void showcase.load()}>
          {t("showcase-retry", { defaultValue: "Try again" })}
        </Button>
      </ShowcaseMessage>
    );
  }

  const name = customization?.name ?? "";
  const ministry =
    data?.preparedFor ?? customization?.sample?.preparedFor ?? name;
  const locator = customization?.studioId
    ? `${customization.studioId}.${customization.id}`
    : null;

  if (data?.claimed && locator) {
    return (
      <div className="sb-showcase">
        <ShowcaseHeader name={name} logoUrl={logoUrl} />
        <section className="sb-showcase-hero">
          <p className="sb-showcase-eyebrow">
            {t("showcase-live-eyebrow", {
              ministry,
              defaultValue: "Claimed by {{ministry}}",
            })}
          </p>
          <h1 className="sb-showcase-title">
            {t("showcase-live-title", {
              defaultValue: "This Bible is now live",
            })}
          </h1>
          <div className="sb-showcase-buttons">
            <Button
              variant="primary"
              shape="pill"
              size="lg"
              href={showcaseBibleUrl({
                basePath,
                language,
                customizationLocator: locator,
              })}
            >
              {showcaseOpenLabel(t, name)}
            </Button>
          </div>
        </section>
      </div>
    );
  }

  const passage: ShowcasePassage = data?.passage ?? {
    ...DEFAULT_SHOWCASE_PASSAGE,
    translation:
      customization?.defaultTranslationId ??
      DEFAULT_SHOWCASE_PASSAGE.translation,
  };
  const frameProps = {
    basePath,
    language,
    passage,
    name,
    initialDevice: (state.app.isMobile.value ? "phone" : "desktop") as Device,
  };

  const eyebrow = ministry
    ? t("showcase-eyebrow", {
        ministry,
        defaultValue: "A private preview for {{ministry}}",
      })
    : null;

  return (
    <div className="sb-showcase">
      {data?.noteHeading ? (
        <ShowcaseLetter
          state={state}
          showcase={showcase}
          noteHeading={data.noteHeading}
          eyebrow={eyebrow}
          name={name}
          logoUrl={logoUrl}
          hasMoreBelow={locator !== null}
        />
      ) : (
        <>
          <ShowcaseHeader name={name} logoUrl={logoUrl} />

          <section className="sb-showcase-hero">
            {eyebrow && <p className="sb-showcase-eyebrow">{eyebrow}</p>}
            {name && (
              <h1 className="sb-showcase-title">{showcaseTitle(t, name)}</h1>
            )}
            <p className="sb-showcase-lead">{showcaseLead(t)}</p>
          </section>
        </>
      )}

      {status === "loading" || !locator ? (
        <div className="sb-showcase-loading">
          <Spinner
            size="2rem"
            label={t("loading", { defaultValue: "Loading…" })}
          />
        </div>
      ) : (
        <>
          {data?.note && !data.noteHeading && (
            <figure className="sb-showcase-note">
              <blockquote>{data.note}</blockquote>
              {data.contact && (
                <figcaption className="sb-showcase-note-signature">
                  <ShowcaseSignature
                    state={state}
                    contact={data.contact}
                    pictureUrl={showcase.contactPicture.value}
                  />
                </figcaption>
              )}
            </figure>
          )}

          <ShowcaseToday
            state={state}
            basePath={basePath}
            language={frameProps.language}
            passage={passage}
            locator={locator}
            initialDevice={frameProps.initialDevice}
          />

          <section className="sb-showcase-section">
            <h2>
              {t("showcase-reader-title", {
                defaultValue: "Your teaching, beside the text",
              })}
            </h2>
            <p>
              {t("showcase-reader-text", {
                passage: passage.label,
                defaultValue:
                  "Here's {{passage}} as your people would read it, with your look and your library.",
              })}
            </p>
            <ShowcaseFrames {...frameProps} themeId="light" locator={locator} />
          </section>

          <ShowcaseTogether
            showcase={showcase}
            basePath={basePath}
            language={frameProps.language}
            locator={locator}
          />

          <section className="sb-showcase-section sb-showcase-section-dark">
            <h2>
              {t("showcase-dark-title", {
                defaultValue: "On every screen, day and night",
              })}
            </h2>
            <p>
              {t("showcase-dark-text", {
                defaultValue:
                  "It works on phones, tablets and computers, and has a dark look for reading at night.",
              })}
            </p>
            <ShowcaseFrames {...frameProps} themeId="dark" locator={locator} />
          </section>

          <ShowcaseInsights />

          <section className="sb-showcase-section sb-showcase-actions">
            <h2>
              {t("showcase-actions-title", {
                defaultValue: "It's yours if you want it",
              })}
            </h2>
            <div className="sb-showcase-buttons">
              <Button
                variant="primary"
                shape="pill"
                size="lg"
                href={showcaseBibleUrl({
                  basePath,
                  language,
                  customizationLocator: locator,
                })}
              >
                {t("showcase-open", { defaultValue: "Open your Bible" })}
              </Button>
              <Button
                variant="secondary"
                shape="pill"
                size="lg"
                href={showcaseBibleUrl({
                  basePath,
                  language,
                  customizationLocator: locator,
                  claim: true,
                })}
              >
                {t("sample-make-it-yours", { defaultValue: "Make it yours" })}
              </Button>
            </div>
            <p className="sb-showcase-fine-print">
              {t("showcase-free", {
                defaultValue:
                  "Seed Bible is free and open source. Claiming it makes you its owner, and you decide when to share it.",
              })}
            </p>
          </section>

          <ShowcaseFooter showcase={showcase} />
        </>
      )}
    </div>
  );
}

/** Today shows its own placeholders if its content takes longer than this. */
const TODAY_LOAD_LIMIT_MS = 2500;

/** What the page says for its maker, above their note or in place of one. */
function showcaseLead(t: ReturnType<typeof useI18n>["t"]): string {
  return t("showcase-lead", {
    defaultValue:
      "We set up Seed Bible with your name, your colors and your teaching beside the text. Take a look around, and make it yours if you'd like it.",
  });
}

/**
 * The first screen of a showcase with a note heading: a letter from the contact,
 * with a way down to the preview, which starts below the fold.
 */
function ShowcaseLetter({
  state,
  showcase,
  noteHeading,
  eyebrow,
  name,
  logoUrl,
  hasMoreBelow,
}: {
  state: SeedBibleState;
  showcase: ShowcaseManager;
  noteHeading: string;
  eyebrow: string | null;
  name: string;
  logoUrl: string | null;
  /** False until the rest of the page is there to scroll to. */
  hasMoreBelow: boolean;
}) {
  const { t } = useI18n();
  const letterRef = useRef<HTMLDivElement>(null);
  const note = showcase.showcase.value?.note;
  const contact = showcase.showcase.value?.contact;

  return (
    <div className="sb-showcase-letter" ref={letterRef}>
      <ShowcaseHeader name={name} logoUrl={logoUrl}>
        <ShowcaseSchemeSwitch state={state} />
      </ShowcaseHeader>
      <section className="sb-showcase-letter-body">
        {eyebrow && <p className="sb-showcase-letter-eyebrow">{eyebrow}</p>}
        <h1 className="sb-showcase-letter-heading">{noteHeading}</h1>
        <div className="sb-showcase-letter-text">{note || showcaseLead(t)}</div>
        {contact && (
          <div className="sb-showcase-note-signature">
            <ShowcaseSignature
              isLetter
              state={state}
              contact={contact}
              pictureUrl={showcase.contactPicture.value}
            />
          </div>
        )}
      </section>
      {hasMoreBelow && (
        <Button
          className="sb-showcase-letter-more"
          variant="ghost"
          shape="pill"
          size="lg"
          icon="arrow_downward"
          iconPosition="end"
          onClick={() =>
            letterRef.current?.nextElementSibling?.scrollIntoView({
              behavior: prefersReducedMotion() ? "auto" : "smooth",
            })
          }
        >
          {t("showcase-see-below", { defaultValue: "See it below" })}
        </Button>
      )}
    </div>
  );
}

/** Switches between the sample's light and dark looks, when it has both. */
function ShowcaseSchemeSwitch({ state }: { state: SeedBibleState }) {
  const { t } = useI18n();
  const { activeCustomization, activeVariant, selectActiveVariant } =
    state.customizations;
  // Each is only set when the sample has a theme of that kind.
  const lightId = activeCustomization.value?.defaultLightVariantId;
  const darkId = activeCustomization.value?.defaultDarkVariantId;
  if (!lightId || !darkId) {
    return null;
  }
  // Every built-in theme but Light is dark, Christmas included.
  const isDark =
    (activeVariant.value?.baseTheme ?? LIGHT_THEME.id) !== LIGHT_THEME.id;
  return (
    <IconButton
      className="sb-showcase-scheme"
      size="lg"
      icon={isDark ? "light_mode" : "dark_mode"}
      label={
        isDark
          ? t("showcase-use-light", { defaultValue: "Switch to light" })
          : t("showcase-use-dark", { defaultValue: "Switch to dark" })
      }
      onClick={() => void selectActiveVariant(isDark ? lightId : darkId)}
    />
  );
}

const LETTER_INK_FILTER_ID = "sb-showcase-letter-ink";

/**
 * Paints an image in the theme's text color, keeping its shape. A filter
 * rather than a CSS mask, which shows nothing when the image's host doesn't
 * send CORS headers.
 */
function LetterInkFilter() {
  return (
    <svg className="sb-showcase-letter-ink-filter" aria-hidden="true">
      <filter id={LETTER_INK_FILTER_ID} color-interpolation-filters="sRGB">
        <feFlood flood-color="currentColor" />
        <feComposite in2="SourceAlpha" operator="in" />
      </filter>
    </svg>
  );
}

/**
 * How the note is signed: the contact's signature, name and title. In a
 * letter, the signature takes the place of their profile picture.
 */
function ShowcaseSignature({
  state,
  contact,
  pictureUrl,
  isLetter = false,
}: {
  state: SeedBibleState;
  contact: ShowcaseContact;
  pictureUrl: string | null;
  isLetter?: boolean;
}) {
  const failedUrl = useSignal<string | null>(null);
  const signatureUrl =
    contact.signatureUrl === failedUrl.value ? null : contact.signatureUrl;
  return (
    <>
      {signatureUrl && (
        <ShowcaseInk
          state={state}
          url={signatureUrl}
          isLetter={isLetter}
          onFail={() => {
            failedUrl.value = signatureUrl;
          }}
        />
      )}
      <div className="sb-showcase-note-signer">
        {contact.userId && !(isLetter && signatureUrl) && (
          <ProfileAvatar
            className="sb-showcase-note-avatar"
            pictureUrl={pictureUrl}
            name={contact.name}
            userId={null}
          />
        )}
        <div>
          <div className="sb-showcase-note-name">{contact.name}</div>
          {contact.title && (
            <div className="sb-showcase-note-title">{contact.title}</div>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * The image of the contact's signature, which is dark ink on a transparent
 * background: turned light when the page behind it is dark, or painted in the
 * theme's text color in a letter.
 */
function ShowcaseInk({
  state,
  url,
  isLetter,
  onFail,
}: {
  state: SeedBibleState;
  url: string;
  isLetter: boolean;
  onFail: () => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    // One the server drew may have failed before this could hear of it.
    // Loading it again reports the failure, and is harmless if it's fine.
    const img = image.current;
    if (img?.complete && img.naturalWidth === 0) {
      img.src = url;
    }
  }, [url]);

  // A branding can put a dark background on the light base theme, so the
  // color itself is measured.
  const theme =
    state.customizations.activeResolvedTheme.value ??
    state.theme.currentTheme.value;
  const background = toHexColor(theme.variables.background);
  const isDark =
    background &&
    getContrastRatio(background, "#ffffff") >
      getContrastRatio(background, "#000000");
  return (
    <>
      {isLetter && <LetterInkFilter />}
      <img
        ref={image}
        className="sb-showcase-note-ink"
        src={url}
        alt=""
        style={
          isLetter
            ? { filter: `url(#${LETTER_INK_FILTER_ID})` }
            : background
              ? { "--sb-showcase-ink-invert": isDark ? "1" : "0" }
              : undefined
        }
        onError={onFail}
      />
    </>
  );
}

/** Opens a page of the sample beside the showcase, which stays where it was. */
function openInNewTab(url: string) {
  window.open(url, "_blank", "noopener");
}

/**
 * The sample's Today screen as one of its signed-in readers would see it,
 * with a made-up reader, friends and reading around everything the branding
 * set up for Today. Anything opened from it opens the sample in a new tab.
 */
function ShowcaseToday(props: {
  state: SeedBibleState;
  basePath: string;
  language: string;
  passage: ShowcasePassage;
  locator: string;
  initialDevice: Device;
}) {
  const { t } = useI18n();
  const device = useSignal<Device>(props.initialDevice);
  // Drawn in the browser only: on the server, and on the first pass that
  // matches it, Today always shows its signed-out welcome instead.
  const mounted = useSignal(false);
  useEffect(() => {
    mounted.value = true;
  }, []);
  const isMobile = useComputed(() => device.value === "phone");
  const isPhone = isMobile.value;

  return (
    <section className="sb-showcase-section">
      <p className="sb-showcase-eyebrow">
        {t("showcase-today-eyebrow", { defaultValue: "The Today screen" })}
      </p>
      <h2>
        {t("showcase-today-title", {
          defaultValue: "Where your people start their day",
        })}
      </h2>
      <p>
        {t("showcase-today-text", {
          defaultValue:
            "When someone signs in, Today greets them with where they left off, the verse of the day and what their friends are reading, along with everything you put there: announcements, new teaching and your reading plans.",
        })}
      </p>
      <div className="sb-showcase-frames sb-showcase-frames-today">
        <ShowcaseDeviceSwitch device={device} />
        {/* One tree for both, with the screen in the same place, so
            switching devices keeps the screen (and its made-up reading)
            as it is. */}
        <ShowcaseDesktopPreview
          enabled={!isPhone}
          label={t("showcase-today-desktop-label", {
            defaultValue: "The Today screen on a computer",
          })}
        >
          <div className={isPhone ? "sb-showcase-phone" : "sb-showcase-window"}>
            {!isPhone && (
              <div className="sb-showcase-window-bar" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )}
            <div className="sb-showcase-today-device">
              {!isPhone && (
                <ShowcaseSidebar state={props.state} passage={props.passage} />
              )}
              <div className="sb-showcase-today">
                {mounted.value && (
                  <ShowcaseTodayScreen {...props} isMobile={isMobile} />
                )}
              </div>
            </div>
          </div>
        </ShowcaseDesktopPreview>
      </div>
      <p className="sb-showcase-fine-print">
        {t("showcase-today-made-up", {
          defaultValue:
            "The reader, their friends and their reading are made up, to show how it looks.",
        })}
      </p>
    </section>
  );
}

/**
 * The app's sidebar as it sits, folded, beside Today on a computer: the
 * branding's logo above the reader's open tab. Only a picture of it; the
 * logo is the one part that does anything.
 */
function ShowcaseSidebar({
  state,
  passage,
}: {
  state: SeedBibleState;
  passage: ShowcasePassage;
}) {
  const customization = state.customizations.activeCustomization.value;
  const logoUrl = state.customizations.activeLogoUrl.value;
  return (
    <div className="sb-showcase-sidebar">
      <MaterialIcon className="sb-showcase-sidebar-icon rtl-mirror">
        left_panel_open
      </MaterialIcon>
      {customization && logoUrl && (
        <BrandLogo
          customization={customization}
          logoUrl={logoUrl}
          isMobile={false}
          className="sb-showcase-sidebar-logo"
        />
      )}
      <span className="sb-showcase-sidebar-tab">
        {`${passage.book} ${passage.chapter}`}
      </span>
      <MaterialIcon className="sb-showcase-sidebar-icon">add</MaterialIcon>
      <span className="sb-showcase-sidebar-end">
        <MaterialIcon className="sb-showcase-sidebar-icon">
          settings
        </MaterialIcon>
        <MaterialIcon className="sb-showcase-sidebar-icon">
          account_circle
        </MaterialIcon>
      </span>
    </div>
  );
}

function ShowcaseTodayScreen({
  state,
  basePath,
  language,
  passage,
  locator,
  isMobile,
}: {
  state: SeedBibleState;
  basePath: string;
  language: string;
  passage: ShowcasePassage;
  locator: string;
  isMobile: ReadonlySignal<boolean>;
}) {
  const { t } = useI18n();
  const demo = useMemo(() => {
    const passageUrl = (target: {
      bookId: string;
      chapter: number;
      verse?: number;
      translationId?: string;
    }) =>
      showcasePassageUrl({
        basePath,
        language,
        translationId: target.translationId ?? passage.translation,
        bookId: target.bookId,
        chapter: target.chapter,
        verse: target.verse,
        customizationLocator: locator,
      });
    const sharedPageUrl = (
      kind: SharedPageKind,
      pageLocator: string,
      title: string | null
    ) =>
      showcaseSharedPageUrl({
        basePath,
        language,
        kind,
        locator: pageLocator,
        title,
        customizationLocator: locator,
      });
    return createShowcaseTodayDemo({
      screen: state.getTodayScreenProps(),
      passage,
      copy: {
        readerName: t("showcase-demo-reader", { defaultValue: "Jordan" }),
        friendNames: [
          t("showcase-demo-friend-1", { defaultValue: "Grace" }),
          t("showcase-demo-friend-2", { defaultValue: "Daniel" }),
          t("showcase-demo-friend-3", { defaultValue: "Maria" }),
        ],
        notes: [
          t("showcase-demo-note-1", {
            defaultValue:
              "Read this one twice this morning. So much hope here.",
          }),
          t("showcase-demo-note-2", {
            defaultValue:
              "We're talking about this chapter at small group on Thursday, if anyone wants to come.",
          }),
          t("showcase-demo-note-3", {
            defaultValue: "Writing this down so I remember it next week.",
          }),
        ],
        bookmarkNames: [
          t("showcase-demo-bookmark-1", { defaultValue: "This week" }),
          t("showcase-demo-bookmark-2", { defaultValue: "Favorites" }),
          t("showcase-demo-bookmark-3", { defaultValue: "Small group" }),
        ],
      },
      onOpenPassage: (target) => openInNewTab(passageUrl(target)),
      church: {
        onOpenReadingPlan: (plan) =>
          openInNewTab(
            sharedPageUrl(
              "readingPlan",
              getReadingPlanLocator(plan),
              plan.title
            )
          ),
        onOpenFeatured: (entry) => {
          if (entry.collection) {
            openInNewTab(
              sharedPageUrl(
                entry.collection.kind,
                entry.collection.locator,
                entry.title
              )
            );
          } else if (entry.reference) {
            openInNewTab(
              passageUrl({
                bookId: entry.reference.book,
                chapter: entry.reference.chapter,
                verse: entry.reference.verse,
              })
            );
          } else {
            openInNewTab(entry.mediaUrl ?? entry.url);
          }
        },
      },
    });
    // Made once: the made-up reading would otherwise start over.
  }, []);
  // Shown once its verse and book names are in, so nothing on it moves as
  // they arrive.
  const isShown = useSignal(false);
  useEffect(() => {
    const show = () => {
      isShown.value = true;
    };
    const giveUp = setTimeout(show, TODAY_LOAD_LIMIT_MS);
    void demo.whenLoaded().then(show);
    return () => {
      clearTimeout(giveUp);
      demo.dispose();
    };
  }, [demo]);

  return (
    <div
      className={
        isShown.value
          ? "sb-showcase-today-screen"
          : "sb-showcase-today-screen sb-showcase-today-screen-loading"
      }
    >
      <TodayPane {...demo.props} isMobile={isMobile} />
    </div>
  );
}

function ShowcaseTogether({
  showcase,
  basePath,
  language,
  locator,
}: {
  showcase: ShowcaseManager;
  basePath: string;
  language: string;
  locator: string;
}) {
  const { t } = useI18n();
  const data = showcase.showcase.value;
  const playlist = showcase.playlist.value;
  const readingPlan = showcase.readingPlan.value;
  const pageUrl = (
    kind: SharedPageKind,
    pageLocator: string,
    title: string | null
  ) =>
    showcaseSharedPageUrl({
      basePath,
      language,
      kind,
      locator: pageLocator,
      title,
      customizationLocator: locator,
    });
  const playlistLink =
    data?.playlist &&
    playlist &&
    pageUrl("playlist", data.playlist, playlist.title);
  const readingPlanLink =
    data?.readingPlan &&
    readingPlan &&
    pageUrl("readingPlan", data.readingPlan, readingPlan.title);
  return (
    <section className="sb-showcase-section">
      <p className="sb-showcase-eyebrow">
        {t("showcase-together-eyebrow", {
          defaultValue: "Playlists and sessions",
        })}
      </p>
      <h2>
        {t("showcase-together-title", {
          defaultValue: "Read together, on Sunday and all week",
        })}
      </h2>
      <p>
        {t("showcase-together-text", {
          defaultValue:
            "Gather passages into a playlist and share it with one link. Or lead a live session, and everyone's Bible turns to the same passage at the same moment.",
        })}
      </p>
      <div className="sb-showcase-cards">
        <ShowcaseCard
          icon="podcasts"
          label={t("showcase-session-label", { defaultValue: "Live session" })}
          title={t("showcase-session-title", {
            defaultValue: "Follow along with the sermon",
          })}
          text={t("showcase-session-text", {
            defaultValue:
              "Start a session from the pulpit. As you move through your message, each passage opens for everyone who joined, in the room or watching online, so nobody is left flipping pages while you preach.",
          })}
        />
        <ShowcaseCard
          icon="playlist_play"
          label={t("showcase-playlist-label", {
            defaultValue: "Shared playlist",
          })}
          title={t("showcase-playlist-title", {
            defaultValue: "Prepare readings for your small group",
          })}
          text={t("showcase-playlist-text", {
            defaultValue:
              "Build a playlist of the week's readings with your notes and questions beside them. Send the link to your group, and everyone arrives having read the same passages, ready to talk.",
          })}
        />
      </div>
      {(playlistLink || readingPlanLink) && (
        <div className="sb-showcase-series-list">
          {playlistLink && playlist && (
            <ShowcaseSeries
              href={playlistLink}
              icon="playlist_play"
              intro={t("showcase-series-intro", {
                defaultValue: "This series is already a playlist",
              })}
              title={playlist.title}
              description={
                playlist.description ||
                t("showcase-series-description", {
                  defaultValue:
                    "A playlist of your messages, each opened beside its passage",
                })
              }
              imageUrl={playlist.heroImageUrl}
              openLabel={t("showcase-series-open", {
                defaultValue: "Open the playlist",
              })}
            />
          )}
          {readingPlanLink && readingPlan && (
            <ShowcaseSeries
              href={readingPlanLink}
              icon="event_note"
              intro={t("showcase-series-plan-intro", {
                defaultValue: "Follow this series a day at a time",
              })}
              title={readingPlan.title}
              description={
                readingPlan.description ||
                t("showcase-series-plan-description", {
                  defaultValue:
                    "A reading plan of your messages, with a little for each day",
                })
              }
              imageUrl={readingPlan.heroImageUrl}
              openLabel={t("showcase-series-plan-open", {
                defaultValue: "Open the reading plan",
              })}
            />
          )}
        </div>
      )}
    </section>
  );
}

/** A playlist or reading plan of the ministry's, opening its page in a new tab. */
function ShowcaseSeries({
  href,
  icon,
  intro,
  title,
  description,
  imageUrl,
  openLabel,
}: {
  href: string;
  /** Drawn in place of the cover when there's none. */
  icon: string;
  intro: string;
  title: string | null;
  description: string;
  imageUrl: string | null | undefined;
  openLabel: string;
}) {
  const { t } = useI18n();
  return (
    <div className="sb-showcase-series">
      <p className="sb-showcase-series-intro">{intro}</p>
      <a
        className="sb-showcase-series-card"
        href={href}
        target="_blank"
        rel="noopener"
      >
        {imageUrl ? (
          <img className="sb-showcase-series-art" src={imageUrl} alt="" />
        ) : (
          <MaterialIcon className="sb-showcase-series-art" aria-hidden="true">
            {icon}
          </MaterialIcon>
        )}
        <span className="sb-showcase-series-text">
          <strong>
            {title ||
              t("showcase-series-untitled", { defaultValue: "Your series" })}
          </strong>
          <span className="sb-showcase-series-description">{description}</span>
          <span className="sb-showcase-series-open">
            {openLabel}
            <MaterialIcon className="rtl-mirror" aria-hidden="true">
              arrow_forward
            </MaterialIcon>
            <span className="sb-visually-hidden">
              {t("opens-in-new-tab", { defaultValue: "(opens in a new tab)" })}
            </span>
          </span>
        </span>
      </a>
    </div>
  );
}

function ShowcaseCard({
  icon,
  label,
  title,
  text,
}: {
  icon: string;
  label: string;
  title: string;
  text: string;
}) {
  return (
    <div className="sb-showcase-card">
      <MaterialIcon className="sb-showcase-card-icon" aria-hidden="true">
        {icon}
      </MaterialIcon>
      <span className="sb-showcase-card-label">{label}</span>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

/** Bar heights (percent) for the illustrated weekly reading chart. */
const INSIGHTS_BARS = [34, 30, 38, 52, 61, 58, 72, 80];
/** The bar where the illustrated series begins. */
const INSIGHTS_SERIES_START = 3;

function ShowcaseInsights() {
  const { t } = useI18n();
  const measures = [
    {
      title: t("showcase-insights-views", { defaultValue: "Page views" }),
      text: t("showcase-insights-views-text", {
        defaultValue: "How often your Bible is opened",
      }),
    },
    {
      title: t("showcase-insights-readers", { defaultValue: "Readers" }),
      text: t("showcase-insights-readers-text", {
        defaultValue: "How many people are reading",
      }),
    },
    {
      title: t("showcase-insights-time", {
        defaultValue: "Time in Scripture",
      }),
      text: t("showcase-insights-time-text", {
        defaultValue: "How long they stay with the text",
      }),
    },
  ];
  return (
    <section className="sb-showcase-section">
      <p className="sb-showcase-eyebrow">
        {t("showcase-insights-eyebrow", { defaultValue: "Reading insights" })}
      </p>
      <h2>
        {t("showcase-insights-title", {
          defaultValue: "See your church growing in the Word",
        })}
      </h2>
      <p>
        {t("showcase-insights-text", {
          defaultValue:
            "Time spent in Scripture is the best measure of spiritual growth we have. Seed Bible shows you how much your congregation reads, day by day, so you can see whether Sunday's message carried into their week.",
        })}
      </p>
      <figure className="sb-showcase-insights">
        <ul className="sb-showcase-measures">
          {measures.map((measure) => (
            <li key={measure.title}>
              <strong>{measure.title}</strong>
              <span>{measure.text}</span>
            </li>
          ))}
        </ul>
        <div className="sb-showcase-chart" aria-hidden="true">
          {INSIGHTS_BARS.map((height, index) => (
            <div
              key={index}
              className={
                index >= INSIGHTS_SERIES_START
                  ? "sb-showcase-bar sb-showcase-bar-series"
                  : "sb-showcase-bar"
              }
              style={{
                height: `${height}%`,
                "--sb-showcase-bar-height": height / 100,
              }}
            >
              {index === INSIGHTS_SERIES_START && (
                <span>
                  {t("showcase-insights-series", {
                    defaultValue: "Series begins",
                  })}
                </span>
              )}
            </div>
          ))}
        </div>
        <figcaption>
          {t("showcase-insights-caption", {
            defaultValue:
              "An illustration of weekly reading time. Your real numbers appear once your congregation starts reading.",
          })}
        </figcaption>
      </figure>
      <p className="sb-showcase-fine-print">
        {t("showcase-insights-privacy", {
          defaultValue:
            "You see totals for the whole church, and only people who manage your Bible can see them. Nobody's personal reading is shown to anyone.",
        })}
      </p>
    </section>
  );
}

function ShowcaseHeader({
  name,
  logoUrl,
  children,
}: {
  name: string;
  logoUrl: string | null;
  children?: ComponentChildren;
}) {
  return (
    <header className="sb-showcase-header">
      {logoUrl && (
        // The name beside it says the same, so the logo needs no alt text.
        <img className="sb-showcase-logo" src={logoUrl} alt="" />
      )}
      <span className="sb-showcase-name">{name}</span>
      {children}
    </header>
  );
}

function ShowcaseFrames({
  basePath,
  language,
  passage,
  name,
  themeId,
  locator,
  initialDevice,
}: {
  basePath: string;
  language: string;
  passage: ShowcasePassage;
  name: string;
  themeId: "light" | "dark";
  locator: string;
  initialDevice: Device;
}) {
  const { t } = useI18n();
  const device = useSignal<Device>(initialDevice);
  const src = showcaseFrameUrl({
    basePath,
    language,
    passage,
    themeId,
    customizationLocator: locator,
    device: device.value,
  });
  const title = t("showcase-frame-title", {
    passage: passage.label,
    name,
    defaultValue: "{{passage}} in the {{name}} Bible",
  });

  return (
    <div className="sb-showcase-frames">
      <ShowcaseDeviceSwitch device={device} />
      {device.value === "desktop" ? (
        <ShowcaseDesktopPreview label={title}>
          <div className="sb-showcase-window">
            <div className="sb-showcase-window-bar" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <iframe
              className="sb-showcase-frame"
              src={src}
              title={title}
              loading="lazy"
            />
          </div>
        </ShowcaseDesktopPreview>
      ) : (
        <div className="sb-showcase-phone">
          <iframe
            className="sb-showcase-frame"
            src={src}
            title={title}
            loading="lazy"
          />
        </div>
      )}
    </div>
  );
}

/** The Desktop / Phone switch above a section's frames. */
function ShowcaseDeviceSwitch({ device }: { device: Signal<Device> }) {
  const { t } = useI18n();
  return (
    <div
      className="sb-showcase-device"
      role="group"
      aria-label={t("showcase-device-label", {
        defaultValue: "Show it on",
      })}
    >
      {DEVICE_OPTIONS.map(({ value, icon }) => (
        <button
          key={value}
          type="button"
          className="sb-showcase-device-option"
          aria-pressed={device.value === value}
          onClick={() => {
            device.value = value;
          }}
        >
          <MaterialIcon aria-hidden="true">{icon}</MaterialIcon>
          {value === "desktop"
            ? t("showcase-device-desktop", { defaultValue: "Desktop" })
            : t("showcase-device-phone", { defaultValue: "Phone" })}
        </button>
      ))}
    </div>
  );
}

function ShowcaseFooter({ showcase }: { showcase: ShowcaseManager }) {
  const { t } = useI18n();
  const isConfirming = useSignal(false);
  const contact = showcase.showcase.value?.contact;

  return (
    <footer className="sb-showcase-footer">
      {contact && (
        <p>
          {contact.email ? (
            <a href={`mailto:${contact.email}`}>
              {t("showcase-contact", {
                name: contact.name,
                defaultValue: "Questions? Talk to {{name}}",
              })}
            </a>
          ) : (
            t("showcase-contact", {
              name: contact.name,
              defaultValue: "Questions? Talk to {{name}}",
            })
          )}
        </p>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          isConfirming.value = true;
        }}
      >
        {t("showcase-remove", {
          defaultValue: "Prefer we remove this preview?",
        })}
      </Button>
      {isConfirming.value && (
        <Dialog
          onClose={() => {
            if (!showcase.isRemoving.value) {
              isConfirming.value = false;
            }
          }}
          title={t("showcase-remove-title", {
            defaultValue: "Remove this preview?",
          })}
          footer={
            <>
              <Button
                onClick={() => {
                  isConfirming.value = false;
                }}
                disabled={showcase.isRemoving.value}
              >
                {t("showcase-keep", { defaultValue: "Keep it" })}
              </Button>
              <Button
                variant="primary"
                tone="danger"
                loading={showcase.isRemoving.value}
                onClick={() => void showcase.remove()}
              >
                {t("showcase-remove-confirm", {
                  defaultValue: "Remove the preview",
                })}
              </Button>
            </>
          }
        >
          <p className="sb-showcase-dialog-text">
            {t("showcase-remove-text", {
              defaultValue: "This deletes the sample Bible and this page.",
            })}
          </p>
          {showcase.removeError.value && (
            <p className="sb-showcase-dialog-error" role="alert">
              {showcase.removeError.value === "claimed"
                ? t("showcase-remove-claimed", {
                    defaultValue:
                      "This Bible was just claimed, so it can't be removed from here. It can be deleted in Seed Bible.",
                  })
                : t("showcase-remove-failed", {
                    defaultValue:
                      "The preview couldn't be removed just now. Please try again.",
                  })}
            </p>
          )}
        </Dialog>
      )}
    </footer>
  );
}

function ShowcaseMessage({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: ComponentChildren;
}) {
  return (
    <div className="sb-showcase sb-showcase-message">
      <h1 className="sb-showcase-title">{title}</h1>
      <p className="sb-showcase-lead">{text}</p>
      {children}
    </div>
  );
}
