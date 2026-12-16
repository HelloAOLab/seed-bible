import "./ShowcasePage.css";
import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { useAppConfig } from "../../app/appConfig";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  DEFAULT_SHOWCASE_PASSAGE,
  showcaseBibleUrl,
  showcaseFrameUrl,
  showcaseOpenLabel,
  showcaseTitle,
  type ShowcaseManager,
} from "../../managers/ShowcaseManager";
import type { ShowcasePassage } from "../../managers/customContent/importApi";
import { Button } from "../Button/Button";
import { Dialog } from "../Dialog/Dialog";
import { FilterPills } from "../FilterPills/FilterPills";
import { Spinner } from "../Spinner/Spinner";

type Device = "desktop" | "phone";

/**
 * A sample's showcase page (`/?customization=…&showcase=…`): what its maker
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

  useEffect(() => {
    void showcase.load();
  }, [showcase]);

  const brandingGone =
    !customization &&
    state.customizations.initialCustomizationLoadSettled.value;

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
              href={showcaseBibleUrl(basePath, locator)}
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
    language: state.i18n.language.value,
    passage,
    name,
    initialDevice: (state.app.isMobile.value ? "phone" : "desktop") as Device,
  };

  return (
    <div className="sb-showcase">
      <ShowcaseHeader name={name} logoUrl={logoUrl} />

      <section className="sb-showcase-hero">
        {ministry && (
          <p className="sb-showcase-eyebrow">
            {t("showcase-eyebrow", {
              ministry,
              defaultValue: "A private preview for {{ministry}}",
            })}
          </p>
        )}
        {name && (
          <h1 className="sb-showcase-title">{showcaseTitle(t, name)}</h1>
        )}
        <p className="sb-showcase-lead">
          {t("showcase-lead", {
            defaultValue:
              "We set up Seed Bible with your name, your colors and your teaching beside the text. Take a look around, and make it yours if you'd like it.",
          })}
        </p>
      </section>

      {status === "loading" || !locator ? (
        <div className="sb-showcase-loading">
          <Spinner
            size="2rem"
            label={t("loading", { defaultValue: "Loading…" })}
          />
        </div>
      ) : (
        <>
          {data?.note && (
            <figure className="sb-showcase-note">
              <blockquote>{data.note}</blockquote>
              {data.contact && <figcaption>— {data.contact.name}</figcaption>}
            </figure>
          )}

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
                href={showcaseBibleUrl(basePath, locator)}
              >
                {t("showcase-open", { defaultValue: "Open your Bible" })}
              </Button>
              <Button
                variant="secondary"
                shape="pill"
                size="lg"
                href={showcaseBibleUrl(basePath, locator, { claim: true })}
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

function ShowcaseHeader({
  name,
  logoUrl,
}: {
  name: string;
  logoUrl: string | null;
}) {
  return (
    <header className="sb-showcase-header">
      {logoUrl && (
        // The name beside it says the same, so the logo needs no alt text.
        <img className="sb-showcase-logo" src={logoUrl} alt="" />
      )}
      <span className="sb-showcase-name">{name}</span>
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
  });
  const title = t("showcase-frame-title", {
    passage: passage.label,
    name,
    defaultValue: "{{passage}} in the {{name}} Bible",
  });

  return (
    <div className="sb-showcase-frames">
      <FilterPills
        className="sb-showcase-device"
        aria-label={t("showcase-device-label", {
          defaultValue: "Show it on",
        })}
        options={[
          {
            value: "desktop",
            label: t("showcase-device-desktop", { defaultValue: "Desktop" }),
          },
          {
            value: "phone",
            label: t("showcase-device-phone", { defaultValue: "Phone" }),
          },
        ]}
        value={device.value}
        onChange={(value) => {
          device.value = value;
        }}
      />
      {device.value === "desktop" ? (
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
              defaultValue:
                "This deletes the sample Bible and this page for good. Nothing is kept.",
            })}
          </p>
          {showcase.removeError.value && (
            <p className="sb-showcase-dialog-error" role="alert">
              {showcase.removeError.value.message ??
                t("login-error-generic", {
                  defaultValue: "Something went wrong. Please try again.",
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
