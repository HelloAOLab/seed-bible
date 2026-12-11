import "./BrandLogo.css";
import type { ComponentChildren } from "preact";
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

/**
 * A Custom Branding's logo (the sidebar's, the welcome screen's). With an
 * About card it opens the card (a pop-up beside it, or a sheet from the
 * bottom on a phone); with only a website it goes straight there; otherwise
 * it's just the picture.
 */
export function BrandLogo(props: {
  customization: SeedBibleCustomization;
  isMobile: boolean;
  /** Placement and look of the logo's own element, whichever it turns out to be. */
  className: string;
  /** The logo image, with an empty `alt`: the element around it is named. */
  children: ComponentChildren;
}) {
  const { customization, isMobile, className, children: image } = props;
  const { t } = useI18n();
  const isOpen = useSignal(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardId = useId();

  if (!hasBrandAbout(customization)) {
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
        className={`${className} sb-brand-logo-button`}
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
