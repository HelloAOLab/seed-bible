import "./SampleClaim.css";
import {
  batch,
  useComputed,
  useSignal,
  useSignalEffect,
} from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { ContentLibraryError } from "../../managers/customContent/publish";
import { POSTHOG_CUSTOMIZATION_PROPERTY } from "../../managers/CustomizationsManager";
import {
  buildCustomizationLocator,
  isEmailAtDomain,
} from "../../managers/customizationModel";
import { captureEvent } from "../../managers/Utils";
import { Button } from "../Button/Button";
import { Checkbox } from "../Checkbox/Checkbox";
import { Dialog } from "../Dialog/Dialog";
import { TextField } from "../TextField/TextField";

type ClaimStep = "email" | "code";

/** The steps of PostHog's claim funnel, in order. Renaming one breaks its dashboard. */
type SampleClaimEvent =
  | "sample_branding_viewed"
  | "sample_branding_claim_opened"
  | "sample_branding_claim_code_sent"
  | "sample_branding_claimed";

function captureSampleEvent(
  event: SampleClaimEvent,
  studioId: string,
  brandingId: string
) {
  captureEvent(event, {
    [POSTHOG_CUSTOMIZATION_PROPERTY]: buildCustomizationLocator(
      studioId,
      brandingId
    ),
  });
}

/**
 * The dialog for claiming a sample branding ("Make it yours"). Today's sample
 * card opens it through `state.sampleClaimOpen`, and it opens by itself on a
 * sample's claim link (`&claim=1`). Claiming signs the person in through the
 * import worker, which sends the code itself so it knows the address is at the
 * sample's domain, then opens the editor on what is now their branding, with
 * the welcome kit over it.
 */
export function SampleClaim({ state }: { state: SeedBibleState }) {
  const customization = state.customizations.activeCustomization.value;
  const sample = customization?.sample;
  const service = state.contentImportService;
  const isOpen = state.sampleClaimOpen;
  const isClaimLink = useComputed(
    () => state.navigation.currentUrl.value.searchParams.get("claim") === "1"
  );
  // On arriving at a claim link, also when one is followed inside the app, as
  // a showcase's is; only then, so the dialog stays closed once closed.
  useSignalEffect(() => {
    if (isClaimLink.value) {
      isOpen.value = true;
    }
  });
  // The linked customization rather than the active one, so its maker editing
  // it isn't counted as a visit.
  const viewedSample = useComputed(() => {
    const linked = state.customizations.linkedCustomization.value;
    return linked?.sample && linked.studioId
      ? { studioId: linked.studioId, id: linked.id }
      : null;
  });
  const lastViewed = useRef<string | null>(null);
  useSignalEffect(() => {
    const viewed = viewedSample.value;
    // A reload of the same sample gives a new object, not a new visit.
    if (viewed && lastViewed.current !== viewed.id) {
      lastViewed.current = viewed.id;
      captureSampleEvent("sample_branding_viewed", viewed.studioId, viewed.id);
    }
  });

  if (
    !isOpen.value ||
    !customization ||
    !sample ||
    !customization.studioId ||
    !service
  ) {
    return null;
  }

  return (
    <SampleClaimDialog
      state={state}
      studioId={customization.studioId}
      brandingId={customization.id}
      ministry={sample.preparedFor}
      domain={sample.domain}
      onClose={() => {
        isOpen.value = false;
      }}
    />
  );
}

function SampleClaimDialog({
  state,
  studioId,
  brandingId,
  ministry,
  domain,
  onClose,
}: {
  state: SeedBibleState;
  studioId: string;
  brandingId: string;
  ministry: string;
  domain: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const service = state.contentImportService!;
  const step = useSignal<ClaimStep>("email");
  const email = useSignal("");
  const code = useSignal("");
  const agreed = useSignal(false);
  const claimId = useSignal<string | null>(null);
  const error = useSignal<string | null>(null);
  const isSubmitting = useSignal(false);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const signedInEmail = state.login.userInfo.value?.email ?? null;

  useEffect(() => {
    captureSampleEvent("sample_branding_claim_opened", studioId, brandingId);
  }, [studioId, brandingId]);

  const genericError = () =>
    t("login-error-generic", {
      defaultValue: "Something went wrong. Please try again.",
    });
  const messageOf = (err: unknown) =>
    // The worker's messages are written for the person claiming.
    err instanceof ContentLibraryError && err.message
      ? err.message
      : genericError();

  const sendCode = async () => {
    const address = email.value.trim();
    if (!isEmailAtDomain(address, domain)) {
      error.value = t("sample-claim-wrong-domain", {
        domain,
        defaultValue: `Use an email address at ${domain} to claim this Bible.`,
      });
      return;
    }
    if (!agreed.value) {
      error.value = t("login-error-terms-required", {
        defaultValue: "Please agree to the terms of service to continue.",
      });
      return;
    }
    error.value = null;
    isSubmitting.value = true;
    try {
      const started = await service.startSampleClaim({
        studioId,
        brandingId,
        email: address,
      });
      captureSampleEvent(
        "sample_branding_claim_code_sent",
        studioId,
        brandingId
      );
      batch(() => {
        claimId.value = started.claimId;
        code.value = "";
        step.value = "code";
      });
      codeInputRef.current?.focus();
    } catch (err) {
      console.error("Failed to start claiming a sample.", err);
      error.value = messageOf(err);
    } finally {
      isSubmitting.value = false;
    }
  };

  const confirmCode = async () => {
    const id = claimId.value;
    const value = code.value.trim();
    if (!id) {
      step.value = "email";
      return;
    }
    if (!value) {
      error.value = t("login-error-code-required", {
        defaultValue: "Please enter the code from your email.",
      });
      return;
    }
    error.value = null;
    isSubmitting.value = true;
    try {
      const claimed = await service.completeSampleClaim(id, value);
      // Before signing in, which can switch PostHog to another person and
      // leave the claim out of the funnel its earlier steps are in.
      captureSampleEvent(
        "sample_branding_claimed",
        claimed.studioId,
        claimed.brandingId
      );
      await state.login.adoptSession(claimed);
      // Read again so the sample card goes and the editor finds the branding
      // among the new owner's own.
      await Promise.all([
        state.customizations.loadByLocator(
          `${claimed.studioId}.${claimed.brandingId}`
        ),
        state.customizations.load(),
      ]);
      onClose();
      state.openCustomizationEditor(claimed.brandingId);
      state.showCustomizationEditorSection("start");
      state.gettingStarted.openWelcomeKit(claimed.brandingId);
    } catch (err) {
      console.error("Failed to claim a sample.", err);
      error.value = messageOf(err);
    } finally {
      isSubmitting.value = false;
    }
  };

  const onCode = step.value === "code";
  const title = onCode
    ? t("login-code-title", { defaultValue: "Enter the login code" })
    : t("sample-claim-title", {
        ministry,
        defaultValue: `Make the ${ministry} Bible yours`,
      });

  return (
    <Dialog
      className="sb-sample-claim"
      title={title}
      dismissible={!isSubmitting.value}
      initialFocusRef={emailInputRef}
      onClose={onClose}
      footer={
        <div className="sb-sample-claim-actions">
          <Button
            variant="ghost"
            onClick={onCode ? () => (step.value = "email") : onClose}
            disabled={isSubmitting.value}
          >
            {onCode
              ? t("login-change-email", {
                  defaultValue: "Change email address",
                })
              : t("cancel", { defaultValue: "Cancel" })}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="sb-sample-claim-form"
            disabled={isSubmitting.value}
          >
            {onCode
              ? isSubmitting.value
                ? t("login-verifying", { defaultValue: "Verifying…" })
                : t("sample-claim-confirm", {
                    defaultValue: "Claim this Bible",
                  })
              : isSubmitting.value
                ? t("login-sending", { defaultValue: "Sending…" })
                : t("sample-claim-send-code", { defaultValue: "Send code" })}
          </Button>
        </div>
      }
    >
      <form
        id="sb-sample-claim-form"
        className="sb-sample-claim-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isSubmitting.value) {
            void (onCode ? confirmCode() : sendCode());
          }
        }}
      >
        {onCode ? (
          <>
            <p className="sb-sample-claim-text">
              {t("login-code-description", {
                email: email.value.trim(),
                defaultValue: `We sent a login code to "${email.value.trim()}".`,
              })}
            </p>
            <TextField
              inputRef={codeInputRef}
              id="sb-sample-claim-code"
              label={t("login-code-placeholder", {
                defaultValue: "Enter login code here",
              })}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code.value}
              disabled={isSubmitting.value}
              onValueInput={(value) => {
                code.value = value;
              }}
            />
          </>
        ) : (
          <>
            <p className="sb-sample-claim-text">
              {t("sample-claim-description", {
                domain,
                defaultValue: `Sign in with your email address at ${domain}. You'll become this Bible's manager, and you decide when to share it.`,
              })}
            </p>
            {signedInEmail && (
              <p className="sb-sample-claim-text">
                {t("sample-claim-signed-in", {
                  email: signedInEmail,
                  defaultValue: `You're signed in as ${signedInEmail}. To check your address, we'll send a new code even if it's the same one.`,
                })}
              </p>
            )}
            <TextField
              inputRef={emailInputRef}
              id="sb-sample-claim-email"
              type="email"
              autoComplete="email"
              label={t("login-email-title", {
                defaultValue: "Enter your email address",
              })}
              placeholder={`name@${domain}`}
              value={email.value}
              disabled={isSubmitting.value}
              onValueInput={(value) => {
                email.value = value;
              }}
            />
            <Checkbox
              checked={agreed.value}
              disabled={isSubmitting.value}
              onToggled={(checked) => {
                agreed.value = checked;
              }}
              label={
                <>
                  {t("login-agree-prefix", { defaultValue: "I agree to the" })}{" "}
                  <a
                    href={state.navigation.linkToQuery({
                      terms: "open",
                      privacy: null,
                      conduct: null,
                    })}
                    onClick={(event: MouseEvent) => event.stopPropagation()}
                  >
                    {t("terms-of-service", {
                      defaultValue: "Terms of service",
                    })}
                  </a>
                </>
              }
            />
          </>
        )}
        {error.value && (
          <p className="sb-sample-claim-error" role="alert">
            {error.value}
          </p>
        )}
      </form>
    </Dialog>
  );
}
