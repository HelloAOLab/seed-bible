import { useSignal, type Signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import type { BrandingContact } from "../../managers/GettingStartedManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";

export type GettingStartedStepId = "assistant" | "team" | "domain";

export interface GettingStartedStep {
  id: GettingStartedStepId;
  done: boolean;
}

/**
 * How many people are on the branding's team: "loading" while it's read,
 * "unknown" when it couldn't be, and 1 for a branding that isn't shared
 * yet (only its creator can edit it, until they invite someone).
 */
export type TeamSize = number | "loading" | "unknown";

/**
 * The Getting started screen's steps, in order, and which are done. The
 * team step is done once someone besides the claimer is on the team, and
 * left out when the team can't be read, rather than nag about a team that
 * may well be there. The domain step is done once the branding's own
 * domain is live, and only there for someone who can set one up.
 */
export function gettingStartedSteps(input: {
  assistantConnected: boolean;
  teamSize: TeamSize;
  customDomain: string | undefined;
  offersDomain: boolean;
}): GettingStartedStep[] {
  const steps: GettingStartedStep[] = [
    { id: "assistant", done: input.assistantConnected },
  ];
  if (input.teamSize !== "unknown") {
    steps.push({
      id: "team",
      done: typeof input.teamSize === "number" && input.teamSize > 1,
    });
  }
  if (input.offersDomain) {
    steps.push({ id: "domain", done: !!input.customDomain });
  }
  return steps;
}

/**
 * The branding's {@link TeamSize}, not counting the "Seed Bible importer"
 * account every sample's team has, which isn't a person.
 */
export function useTeamSize(
  state: SeedBibleState,
  record: SeedBibleCustomization
): Signal<TeamSize> {
  const size = useSignal<TeamSize>(record.studioId ? "loading" : 1);
  const signedIn = state.gettingStarted.sessionKey.value;
  useEffect(() => {
    const studioId = record.studioId;
    if (!studioId) {
      size.value = 1;
      return;
    }
    let current = true;
    size.value = "loading";
    Promise.all([
      state.customizations.listMembers(record),
      state.gettingStarted.getImporterUserId(studioId),
    ])
      .then(([members, importerId]) => {
        if (current) {
          size.value = members.filter(
            (member) => member.userId !== importerId
          ).length;
        }
      })
      .catch((error: unknown) => {
        console.warn("Couldn't read the branding's team.", error);
        if (current) {
          size.value = "unknown";
        }
      });
    return () => {
      current = false;
    };
  }, [record.id, record.studioId, signedIn]);
  return size;
}

/** The person who prepared the branding, once read; null when there's none. */
export function useBrandingContact(
  state: SeedBibleState,
  record: SeedBibleCustomization
): Signal<BrandingContact | null> {
  const contact = useSignal<BrandingContact | null>(null);
  // Read again once sign-in finishes: before then nothing can be read.
  const signedIn = state.gettingStarted.sessionKey.value;
  useEffect(() => {
    contact.value = null;
    if (!record.studioId) {
      return;
    }
    let current = true;
    void state.gettingStarted.getContact(record.studioId).then((found) => {
      if (current) {
        contact.value = found;
      }
    });
    return () => {
      current = false;
    };
  }, [record.studioId, signedIn]);
  return contact;
}

/**
 * A `mailto:` link to just this address: anything else in it, such as a
 * `?cc=`, would add to the email rather than name who it's to.
 */
export function mailtoLink(email: string): string {
  return `mailto:${encodeURIComponent(email).replaceAll("%40", "@")}`;
}

/** "SR" for "Sam Rivera": the letters an avatar shows in place of a picture. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const picked = words.length > 1 ? [words[0]!, words.at(-1)!] : words;
  return picked
    .map((word) => [...word][0] ?? "")
    .join("")
    .toUpperCase();
}

/** Copies `text` and says so, or says it couldn't. */
export async function copyWithToast(
  state: SeedBibleState,
  text: string,
  messages: { copied: string; failed: string }
): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    state.app.toast(messages.copied);
  } catch (error) {
    console.warn("Couldn't copy to the clipboard.", error);
    state.app.toast(messages.failed);
  }
}
