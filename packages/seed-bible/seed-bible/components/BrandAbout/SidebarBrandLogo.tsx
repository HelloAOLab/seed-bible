import "./SidebarBrandLogo.css";
import { useSignal } from "@preact/signals";
import { useId, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import {
  hasBrandAbout,
  type SeedBibleCustomization,
} from "../../managers/CustomizationsManager";
import { BottomSheet } from "../BottomSheet/BottomSheet";
import { Popover } from "../Popover/Popover";
import { BrandAboutCard } from "./BrandAboutCard";

const LOGO_CLASSES =
  "sb-sidebar-logo sb-tab-user-icon sb-tab-user-icon-has-image";

/**
 * The active Custom Branding's logo at the top of the sidebar. With an About
 * card it opens the card (a pop-up beside it, or a sheet from the bottom on a
 * phone); with only a website it goes straight there; otherwise it's just the
 * picture.
 */
export function SidebarBrandLogo(props: {
  customization: SeedBibleCustomization;
  logoUrl: string;
  isMobile: boolean;
}) {
  const { customization, logoUrl, isMobile } = props;
  const { t } = useI18n();
  const isOpen = useSignal(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardId = useId();
  const image = <img className="sb-tab-user-icon-image" src={logoUrl} alt="" />;

  if (!hasBrandAbout(customization)) {
    return customization.websiteUrl ? (
      <a
        className={LOGO_CLASSES}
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
      <span className={LOGO_CLASSES} aria-hidden="true">
        {image}
      </span>
    );
  }

  const label = t("brand-about-open", {
    defaultValue: "About {{name}}",
    name: customization.name,
  });
  const close = () => {
    isOpen.value = false;
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`${LOGO_CLASSES} sb-sidebar-logo-button`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen.value}
        aria-controls={isOpen.value && !isMobile ? cardId : undefined}
        onClick={() => {
          isOpen.value = !isOpen.value;
        }}
      >
        {image}
      </button>
      {isMobile ? (
        isOpen.value && (
          <BottomSheet
            className="sb-brand-about-sheet"
            label={label}
            onClose={close}
          >
            <BrandAboutCard customization={customization} />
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
          <BrandAboutCard customization={customization} />
        </Popover>
      )}
    </>
  );
}
