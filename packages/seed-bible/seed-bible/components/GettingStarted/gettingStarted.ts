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
 * The Getting started screen's steps, in order, and which are done. The
 * team step is done once someone besides the claimer is on the team, and
 * the domain step once the branding's own domain is live. The domain step
 * is only there for someone who can set one up.
 */
export function gettingStartedSteps(input: {
  assistantConnected: boolean;
  /** People on the branding's team, or null while they're being read. */
  teamSize: number | null;
  customDomain: string | undefined;
  offersDomain: boolean;
}): GettingStartedStep[] {
  const steps: GettingStartedStep[] = [
    { id: "assistant", done: input.assistantConnected },
    { id: "team", done: input.teamSize !== null && input.teamSize > 1 },
  ];
  if (input.offersDomain) {
    steps.push({ id: "domain", done: !!input.customDomain });
  }
  return steps;
}

/**
 * How many people are on the branding's team: null while it's read, and 1
 * for a branding that isn't shared (only its creator can edit it) or whose
 * team couldn't be read.
 */
export function useTeamSize(
  state: SeedBibleState,
  record: SeedBibleCustomization
): Signal<number | null> {
  const size = useSignal<number | null>(record.studioId ? null : 1);
  useEffect(() => {
    if (!record.studioId) {
      size.value = 1;
      return;
    }
    let current = true;
    size.value = null;
    state.customizations
      .listMembers(record)
      .then((members) => {
        if (current) {
          size.value = members.length;
        }
      })
      .catch((error: unknown) => {
        console.warn("Couldn't read the branding's team.", error);
        if (current) {
          size.value = 1;
        }
      });
    return () => {
      current = false;
    };
  }, [record.id, record.studioId]);
  return size;
}

/** The person who prepared the branding, once read; null when there's none. */
export function useBrandingContact(
  state: SeedBibleState,
  record: SeedBibleCustomization
): Signal<BrandingContact | null> {
  const contact = useSignal<BrandingContact | null>(null);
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
  }, [record.studioId]);
  return contact;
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
