import "./BrandAboutCard.css";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import {
  brandLinkFallbackLabel,
  brandLinkIcon,
  type BrandLinkIcon,
} from "./brandLinkIcon";

export type BrandAboutCardProps = {
  customization: Pick<SeedBibleCustomization, "name" | "websiteUrl" | "about">;
  /** The brand's logo for the theme on screen (see `getCustomizationLogoUrl`). */
  logoUrl: string | null;
  /** The brand's name is the heading of the page it sits on (the About page), not just a label. */
  nameAsHeading?: boolean;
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

/**
 * Who a Custom Branding is and how to reach them: its logo and name, its
 * description, a button to its website, its links, its service and office
 * hours, and its contact details.
 * Parts the brand left empty aren't shown.
 */
export function BrandAboutCard(props: BrandAboutCardProps) {
  const { customization, logoUrl, nameAsHeading = false, className } = props;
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
