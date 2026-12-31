import {
  readWebsiteBranding,
  type WebsiteBranding,
} from "../managers/websiteBranding";

const RECORDS_URL = "https://auth.seedbible.org/api/v2/records/data";
/** The widget waits for this before it shows, so not for long. */
const TIMEOUT_MS = 3000;

/** The two sides of a `{recordName}.{id}` locator, or null. */
export function splitLocator(locator: string): [string, string] | null {
  // A record's name can have dots in it, and an id can't.
  const dot = locator.lastIndexOf(".");
  return dot > 0 && dot < locator.length - 1
    ? [locator.slice(0, dot), locator.slice(dot + 1)]
    : null;
}

async function readRecord(
  [recordName, address]: [string, string],
  fetchRecord: typeof fetch,
  signal: AbortSignal
): Promise<unknown> {
  const response = await fetchRecord(
    `${RECORDS_URL}?${new URLSearchParams({ recordName, address })}`,
    { credentials: "omit", referrerPolicy: "no-referrer", signal }
  );
  const body = (await response.json()) as { success?: unknown; data?: unknown };
  if (body.success !== true) {
    throw new Error(`Seed Bible answered ${response.status}`);
  }
  return body.data;
}

/**
 * A Custom Branding's name, logo and colors as they are now. Null, with a
 * console warning, when they can't be found in time.
 */
export async function fetchBranding(
  locator: string,
  fetchRecord: typeof fetch
): Promise<WebsiteBranding | null> {
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let record = await readRecord(splitLocator(locator)!, fetchRecord, signal);
    // One that was moved leaves a note saying where it went.
    const moved = (record as { movedTo?: { recordName: string; id: string } })
      ?.movedTo;
    if (moved) {
      record = await readRecord(
        [moved.recordName, moved.id],
        fetchRecord,
        signal
      );
    }
    const branding = readWebsiteBranding(record, locator);
    if (!branding) {
      throw new Error("That isn't a Custom Branding.");
    }
    return branding;
  } catch (err) {
    console.warn(
      `Seed Bible widget: couldn't load the Custom Branding '${locator}', so it looks the way the code on this page says.`,
      err
    );
    return null;
  }
}
