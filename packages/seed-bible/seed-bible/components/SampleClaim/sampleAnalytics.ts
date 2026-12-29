import { POSTHOG_CUSTOMIZATION_PROPERTY } from "../../managers/CustomizationsManager";
import { buildCustomizationLocator } from "../../managers/customizationModel";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { captureEvent } from "../../managers/Utils";

/** The steps of PostHog's claim funnel, in order. Renaming one breaks its dashboard. */
type SampleEvent =
  | "sample_branding_viewed"
  | "sample_branding_claim_opened"
  | "sample_branding_claim_code_sent"
  | "sample_branding_claimed";

/** Where a sample was seen: the page its maker sends, or its Bible itself. */
type SamplePage = "showcase" | "bible";

export interface TrackedSample {
  studioId: string;
  brandingId: string;
  /** The user who made the sample (`sample.createdBy`). */
  createdBy: string;
}

/**
 * Records a step of the claim funnel, unless the person is the sample's own
 * maker: they open its links to check it before sending it to the ministry.
 */
export function captureSampleEvent(
  state: SeedBibleState,
  event: SampleEvent,
  { studioId, brandingId, createdBy }: TrackedSample,
  properties?: { sample_page: SamplePage }
): void {
  if (state.login.userId.peek() === createdBy) {
    return;
  }
  captureEvent(event, {
    [POSTHOG_CUSTOMIZATION_PROPERTY]: buildCustomizationLocator(
      studioId,
      brandingId
    ),
    ...properties,
  });
}
