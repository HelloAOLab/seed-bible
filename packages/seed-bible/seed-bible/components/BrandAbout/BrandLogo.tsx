import "./BrandLogo.css";
import { useSignal } from "@preact/signals";
import { useId, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import {
  hasBrandAbout,
  type SeedBibleCustomization,
} from "../../managers/CustomizationsManager";
import { BottomSheet } from "../BottomSheet/BottomSheet";
import { Popover } from "../Popover/Popover";
import { BrandAboutCard, type BrandLiveNow } from "./BrandAboutCard";

/**
 * A Custom Branding's logo (the sidebar's, the welcome screen's). With an
 * About card it opens the card (a pop-up beside it, or a sheet from the
 * bottom on a phone); with only a website it goes straight there; otherwise
 * it's just the picture. While the brand has a session running it's ringed
 * in the brand's live color with a "Live" badge, and opens the card, which
 * leads with ways to join.
 */
export function BrandLogo(props: {
  customization: SeedBibleCustomization;
  isMobile: boolean;
  /** The logo to show, which is the one for the theme on screen (see `getCustomizationLogoUrl`). */
  logoUrl: string;
  /** Placement and look of the logo's own element, whichever it turns out to be. */
  className: string;
  imageClassName?: string;
  /** The brand's running sessions, if anyone is following them. */
  live?: BrandLiveNow;
}) {
  const { customization, logoUrl, isMobile, className } = props;
  // An empty `alt`: the element around it is named.
  const image = <img className={props.imageClassName} src={logoUrl} alt="" />;
  const { t } = useI18n();
  const isOpen = useSignal(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardId = useId();
  const isLive = !!props.live && props.live.sessions.length > 0;

  if (!hasBrandAbout(customization) && !isLive) {
    return customization.websiteUrl ? (
      <a
        className={className}
        href={customization.websiteUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("customization-website-link", {
          defaultValue: "{{name}} website",
          name: customization.name,
        })}
      >
        {image}
      </a>
    ) : (
      <span className={className} aria-hidden="true">
        {image}
      </span>
    );
  }

  const label = isLive
    ? t("brand-logo-live-label", {
        defaultValue: "{{name}} is live. Show how to join",
        name: customization.name,
      })
    : t("brand-about-open", {
        defaultValue: "About {{name}}",
        name: customization.name,
      });
  const close = () => {
    isOpen.value = false;
  };
  const live: BrandLiveNow | undefined =
    props.live && isLive
      ? {
          sessions: props.live.sessions,
          onJoin: (sessionId) => {
            close();
            props.live?.onJoin(sessionId);
          },
          onWatch: props.live.onWatch
            ? (stream) => {
                close();
                props.live?.onWatch?.(stream);
              }
            : undefined,
        }
      : undefined;
  const card = (
    <BrandAboutCard
      customization={customization}
      logoUrl={logoUrl}
      live={live}
    />
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`${className} sb-brand-logo-button${
          isLive ? " sb-brand-logo-live" : ""
        }`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen.value}
        aria-controls={isOpen.value && !isMobile ? cardId : undefined}
        onClick={() => {
          isOpen.value = !isOpen.value;
        }}
      >
        {image}
        {isLive && (
          <span className="sb-brand-logo-live-badge" aria-hidden="true">
            {t("brand-logo-live-badge", { defaultValue: "Live" })}
          </span>
        )}
      </button>
      {isMobile ? (
        isOpen.value && (
          <BottomSheet
            className="sb-brand-about-sheet"
            label={label}
            onClose={close}
          >
            {card}
          </BottomSheet>
        )
      ) : (
        <Popover
          id={cardId}
          open={isOpen.value}
          onClose={close}
          anchorRef={buttonRef}
          returnFocusRef={buttonRef}
          initialFocus={false}
          role="dialog"
          aria-label={label}
          className="sb-brand-about-popover"
          gap={8}
        >
          {card}
        </Popover>
      )}
    </>
  );
}
