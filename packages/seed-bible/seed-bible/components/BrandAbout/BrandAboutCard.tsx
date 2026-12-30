import "./BrandAboutCard.css";
import { useI18n } from "../../i18n/I18nManager";
import { WatchStreamButton } from "../SessionLiveStream/SessionLiveStream";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import type { LiveNowSession } from "../../managers/BrandingLiveSessionsManager";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import {
  brandLinkFallbackLabel,
  brandLinkIcon,
  type BrandLinkIcon,
} from "./brandLinkIcon";

/** A branding's running sessions, and what joining one does. */
export type BrandLiveNow = {
  sessions: readonly LiveNowSession[];
  onJoin: (sessionId: string) => void;
  /**
   * Plays a session's stream in the reader's video player. Without it,
   * Watch the stream opens the link in a new tab.
   */
  onWatch?: (stream: {
    title: string;
    streamUrl: string;
    sessionId?: string;
  }) => void;
};

export type BrandAboutCardProps = {
  customization: Pick<SeedBibleCustomization, "name" | "websiteUrl" | "about">;
  /** The brand's logo for the theme on screen (see `getCustomizationLogoUrl`). */
  logoUrl: string | null;
  /** The brand's name is the heading of the page it sits on (the About page), not just a label. */
  nameAsHeading?: boolean;
  /** Shown first while the brand has sessions running. */
  live?: BrandLiveNow;
  className?: string;
};

/** A search for the address in the device's maps, which works on every platform. */
export function brandAddressMapUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    address.replace(/\s+/g, " ").trim()
  )}`;
}

/** A `tel:` link for the number as the brand typed it, or null when it has too few digits to dial. */
export function brandPhoneHref(phone: string): string | null {
  const dialable = phone.replace(/[^\d+]/g, "");
  return dialable.replace(/\D/g, "").length >= 3 ? `tel:${dialable}` : null;
}

function LinkIcon(props: { icon: BrandLinkIcon }) {
  const { icon } = props;
  if (icon.kind === "symbol") {
    return (
      <MaterialIcon className="sb-brand-about-link-icon" aria-hidden="true">
        {icon.name}
      </MaterialIcon>
    );
  }
  return (
    <span className="sb-brand-about-link-icon" aria-hidden="true">
      <svg
        className="sb-brand-about-link-logo"
        viewBox="0 0 24 24"
        focusable="false"
        data-logo={icon.logo.slug}
      >
        <path d={icon.logo.path} />
      </svg>
    </span>
  );
}

/** The brand's running sessions, each with ways to join it and watch its stream. */
function LiveSessions(props: { live: BrandLiveNow }) {
  const { live } = props;
  const { t } = useI18n();
  const heading = t("brand-about-live", { defaultValue: "Live now" });
  return (
    <section className="sb-brand-about-live" aria-label={heading}>
      <p className="sb-brand-about-live-heading">
        <span className="sb-brand-about-live-dot" aria-hidden="true" />
        {heading}
      </p>
      <ul className="sb-brand-about-live-list">
        {live.sessions.map((session) => (
          <li key={session.id} className="sb-brand-about-live-session">
            <p className="sb-brand-about-live-title" dir="auto">
              {session.title}
            </p>
            {session.description && (
              <p className="sb-brand-about-live-description" dir="auto">
                {session.description}
              </p>
            )}
            <div className="sb-brand-about-live-actions">
              <Button
                variant="primary"
                size="sm"
                icon="group"
                onClick={() => live.onJoin(session.sessionId)}
              >
                {t("today-live-now-join", { defaultValue: "Join" })}
              </Button>
              <WatchStreamButton
                session={session}
                variant="secondary"
                onWatch={live.onWatch}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Who a Custom Branding is and how to reach them: what it has live now, its
 * logo and name, its description, a button to its website, its links, its service and office
 * hours, and its contact details.
 * Parts the brand left empty aren't shown.
 */
export function BrandAboutCard(props: BrandAboutCardProps) {
  const {
    customization,
    logoUrl,
    nameAsHeading = false,
    live,
    className,
  } = props;
  const { t } = useI18n();
  const about = customization.about ?? {};
  const description = about.description?.trim();
  const links = about.links ?? [];
  const phone = about.phone?.trim();
  const address = about.address?.trim();
  const phoneHref = phone ? brandPhoneHref(phone) : null;
  const hasContact = !!(about.email || phone || address);
  const officeHours = about.officeHours?.trim();
  const services = (about.services ?? []).flatMap((service) => {
    const name = service.name.trim();
    const time = service.time.trim();
    return name || time ? [{ name, time }] : [];
  });
  const hasHours = !!officeHours || services.length > 0;
  const Name = nameAsHeading ? "h2" : "p";

  return (
    <div className={["sb-brand-about", className].filter(Boolean).join(" ")}>
      <div className="sb-brand-about-main">
        <div className="sb-brand-about-head">
          {logoUrl && (
            <img className="sb-brand-about-logo" src={logoUrl} alt="" />
          )}
          <Name className="sb-brand-about-name" dir="auto">
            {customization.name}
          </Name>
        </div>

        {live && live.sessions.length > 0 && <LiveSessions live={live} />}

        {description && (
          <p className="sb-brand-about-description" dir="auto">
            {description}
          </p>
        )}

        {customization.websiteUrl && (
          <Button
            variant="primary"
            className="sb-brand-about-website"
            href={customization.websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            icon="open_in_new"
          >
            {t("brand-about-visit-website", { defaultValue: "Visit website" })}
          </Button>
        )}
      </div>

      {(links.length > 0 || hasHours || hasContact) && (
        <div className="sb-brand-about-side">
          {links.length > 0 && (
            <ul
              className="sb-brand-about-links"
              aria-label={t("brand-about-links", { defaultValue: "Links" })}
            >
              {links.map((link, index) => (
                <li key={`${index}-${link.url}`}>
                  <a
                    className="sb-brand-about-link"
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <LinkIcon icon={brandLinkIcon(link.url)} />
                    <span className="sb-brand-about-link-label" dir="auto">
                      {link.label.trim() || brandLinkFallbackLabel(link.url)}
                    </span>
                    <MaterialIcon
                      className="sb-brand-about-link-external"
                      aria-hidden="true"
                    >
                      open_in_new
                    </MaterialIcon>
                  </a>
                </li>
              ))}
            </ul>
          )}

          {hasHours && (
            <ul
              className="sb-brand-about-hours"
              aria-label={t("brand-about-hours", { defaultValue: "Hours" })}
            >
              {services.map((service, index) => (
                <li key={`${index}-${service.name}`}>
                  <MaterialIcon aria-hidden="true">event</MaterialIcon>
                  <div className="sb-brand-about-hours-entry">
                    <span className="sb-brand-about-hours-name" dir="auto">
                      {service.name ||
                        t("brand-about-service-fallback", {
                          defaultValue: "Service",
                        })}
                    </span>
                    {service.time && (
                      <span className="sb-brand-about-hours-time" dir="auto">
                        {service.time}
                      </span>
                    )}
                  </div>
                </li>
              ))}
              {officeHours && (
                <li>
                  <MaterialIcon aria-hidden="true">schedule</MaterialIcon>
                  <div className="sb-brand-about-hours-entry">
                    <span className="sb-brand-about-hours-name">
                      {t("brand-about-office-hours", {
                        defaultValue: "Office hours",
                      })}
                    </span>
                    <span className="sb-brand-about-hours-time" dir="auto">
                      {officeHours}
                    </span>
                  </div>
                </li>
              )}
            </ul>
          )}

          {hasContact && (
            <ul
              className="sb-brand-about-contact"
              aria-label={t("brand-about-contact", { defaultValue: "Contact" })}
            >
              {about.email && (
                <li>
                  <MaterialIcon aria-hidden="true">mail</MaterialIcon>
                  <a href={`mailto:${about.email}`}>{about.email}</a>
                </li>
              )}
              {phone && (
                <li>
                  <MaterialIcon aria-hidden="true">call</MaterialIcon>
                  {phoneHref ? (
                    <a href={phoneHref} dir="ltr">
                      {phone}
                    </a>
                  ) : (
                    <span dir="auto">{phone}</span>
                  )}
                </li>
              )}
              {address && (
                <li>
                  <MaterialIcon aria-hidden="true">location_on</MaterialIcon>
                  <a
                    className="sb-brand-about-address"
                    href={brandAddressMapUrl(address)}
                    target="_blank"
                    rel="noopener noreferrer"
                    dir="auto"
                  >
                    {address}
                  </a>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
