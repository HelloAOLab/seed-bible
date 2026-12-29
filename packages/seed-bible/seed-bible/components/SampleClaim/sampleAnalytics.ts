import { POSTHOG_CUSTOMIZATION_PROPERTY } from "../../managers/CustomizationsManager";
import { buildCustomizationLocator } from "../../managers/customizationModel";
import { captureEvent } from "../../managers/Utils";

/** The steps of PostHog's claim funnel, in order. Renaming one breaks its dashboard. */
type SampleEvent =
  | "sample_branding_viewed"
  | "sample_branding_claim_opened"
  | "sample_branding_claim_code_sent"
  | "sample_branding_claimed";

/** Where a sample was seen: the page its maker sends, or its Bible itself. */
type SamplePage = "showcase" | "bible";

export function captureSampleEvent(
  event: SampleEvent,
  studioId: string,
  brandingId: string,
  properties?: { sample_page: SamplePage }
): void {
  captureEvent(event, {
    [POSTHOG_CUSTOMIZATION_PROPERTY]: buildCustomizationLocator(
      studioId,
      brandingId
    ),
    ...properties,
  });
}
