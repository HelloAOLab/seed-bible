import { signal, type ReadonlySignal } from "@preact/signals";
import type { ShowcaseContact } from "./customContent/importApi";
import type { ContentImportService } from "./customContent/importClient";

/**
 * The Seed Bible MCP server's address for people who manage a Custom
 * Branding: it signs in to their account, so their AI assistant can change
 * the branding and its content library (`workers/seed-bible-mcp`).
 */
export const ACCOUNT_MCP_URL = "https://mcp.seedbible.io/account/mcp";

/** The guide to connecting an AI assistant to the account MCP server. */
export const AI_ASSISTANT_GUIDE_URL =
  "https://bible.helloao.org/docs/seed-bible/ai/custom-bible.html";

const STORAGE_PREFIX = "sb-getting-started:";

/** Who to ask about a claimed sample, as its showcase page names them. */
export interface BrandingContact extends ShowcaseContact {
  /** The ministry the sample was prepared for. */
  preparedFor: string;
}

/** What this browser remembers about one branding's Getting started screen. */
interface StoredProgress {
  hidden?: boolean;
  assistantConnected?: boolean;
}

/**
 * The welcome kit a ministry gets after claiming a sample, and the editor's
 * Getting started screen that keeps it. Progress that can't be read from
 * the branding itself (whether an AI assistant is connected, whether the
 * screen is hidden) is kept in this browser per branding.
 */
export interface GettingStartedManager {
  /** The branding whose welcome kit dialog is open, if any. */
  welcomeKitFor: ReadonlySignal<string | null>;
  openWelcomeKit: (brandingId: string) => void;
  closeWelcomeKit: () => void;
  /** Whether the Getting started screen is hidden for this branding. */
  isHidden: (brandingId: string) => boolean;
  setHidden: (brandingId: string, hidden: boolean) => void;
  /** Whether someone marked the AI assistant step done for this branding. */
  isAssistantConnected: (brandingId: string) => boolean;
  setAssistantConnected: (brandingId: string, connected: boolean) => void;
  /**
   * The person who prepared a claimed sample, from its showcase page, or
   * null when it had none or the viewer can't read it (only the studio's
   * Managers can). Read once per studio.
   */
  getContact: (studioId: string) => Promise<BrandingContact | null>;
  /**
   * The "Seed Bible importer" account while it's in the studio, which is
   * on the team list but isn't a person; null when it isn't there. Fails
   * when that can't be read.
   */
  getImporterUserId: (studioId: string) => Promise<string | null>;
  /** Who is signed in, so what's read for them is read again on a change. */
  sessionKey: ReadonlySignal<string | null>;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Reading `localStorage` throws where the browser blocks site data.
    return null;
  }
}

function readProgress(brandingId: string): StoredProgress {
  const raw = storage()?.getItem(STORAGE_PREFIX + brandingId);
  if (!raw) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function createGettingStartedManager(
  importService: ContentImportService | null,
  sessionKey: ReadonlySignal<string | null>
): GettingStartedManager {
  const welcomeKitFor = signal<string | null>(null);
  // Bumped on every write, so screens reading progress draw again.
  const version = signal(0);
  const contacts = new Map<string, Promise<BrandingContact | null>>();

  const read = (brandingId: string): StoredProgress => {
    void version.value;
    return readProgress(brandingId);
  };

  const write = (brandingId: string, change: StoredProgress) => {
    const next = { ...readProgress(brandingId), ...change };
    try {
      storage()?.setItem(STORAGE_PREFIX + brandingId, JSON.stringify(next));
    } catch (error) {
      console.warn("Couldn't save Getting started progress.", error);
    }
    version.value += 1;
  };

  const getContact = (studioId: string) => {
    const key = sessionKey.peek();
    if (!importService || !key) {
      return Promise.resolve(null);
    }
    // Per account as well as studio: what one account may read isn't
    // handed to the next one signed in on this page.
    const cacheKey = `${key}\n${studioId}`;
    const known = contacts.get(cacheKey);
    if (known) {
      return known;
    }
    const reading = importService
      .getStudioShowcase(key, studioId)
      .then((showcase): BrandingContact | null =>
        showcase?.contact
          ? { ...showcase.contact, preparedFor: showcase.preparedFor }
          : null
      )
      .catch((error: unknown) => {
        console.warn("Couldn't read the branding's contact.", error);
        contacts.delete(cacheKey);
        return null;
      });
    contacts.set(cacheKey, reading);
    return reading;
  };

  const getImporterUserId = async (studioId: string) => {
    const key = sessionKey.peek();
    if (!importService || !key) {
      return null;
    }
    const importer = await importService.getStudioImporter(key, studioId);
    return importer.status === "active" ? importer.userId : null;
  };

  return {
    welcomeKitFor,
    openWelcomeKit: (brandingId) => {
      welcomeKitFor.value = brandingId;
    },
    closeWelcomeKit: () => {
      welcomeKitFor.value = null;
    },
    isHidden: (brandingId) => !!read(brandingId).hidden,
    setHidden: (brandingId, hidden) => write(brandingId, { hidden }),
    isAssistantConnected: (brandingId) => !!read(brandingId).assistantConnected,
    setAssistantConnected: (brandingId, connected) =>
      write(brandingId, { assistantConnected: connected }),
    getContact,
    getImporterUserId,
    sessionKey,
  };
}
