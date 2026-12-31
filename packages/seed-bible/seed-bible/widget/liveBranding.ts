import {
  readWebsiteBranding,
  type WebsiteBranding,
} from "../managers/websiteBranding";

/** The Custom Branding to show, in the address the widget is loaded from. */
export const WIDGET_BRANDING_PARAM = "customization";

const RECORDS_SERVER = "https://auth.seedbible.org";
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

/**
 * A Custom Branding's name, logo and colors as they are now. Throws when they
 * can't be found in time. The host server uses this too, to put them in the
 * script (`server/widgetBranding.ts`).
 */
export async function loadBranding(
  locator: string,
  {
    fetch: fetchRecord,
    recordsServer = RECORDS_SERVER,
    timeoutMs = TIMEOUT_MS,
  }: { fetch: typeof fetch; recordsServer?: string; timeoutMs?: number }
): Promise<WebsiteBranding> {
  const signal = AbortSignal.timeout(timeoutMs);
  const read = async ([recordName, address]: [string, string]) => {
    const response = await fetchRecord(
      `${recordsServer}/api/v2/records/data?${new URLSearchParams({ recordName, address })}`,
      { credentials: "omit", referrerPolicy: "no-referrer", signal }
    );
    const body = (await response.json()) as {
      success?: unknown;
      data?: unknown;
    };
    if (body.success !== true) {
      throw new Error(`Seed Bible answered ${response.status}`);
    }
    return body.data;
  };

  let record = await read(splitLocator(locator)!);
  // One that was moved leaves a note saying where it went.
  const moved = (record as { movedTo?: { recordName: string; id: string } })
    ?.movedTo;
  if (moved) {
    record = await read([moved.recordName, moved.id]);
  }
  const branding = readWebsiteBranding(record, locator);
  if (!branding) {
    throw new Error("That isn't a Custom Branding.");
  }
  return branding;
}

/** The same, but null with a console warning when they can't be found. */
export async function fetchBranding(
  locator: string,
  fetchRecord: typeof fetch
): Promise<WebsiteBranding | null> {
  try {
    return await loadBranding(locator, { fetch: fetchRecord });
  } catch (err) {
    console.warn(
      `Seed Bible widget: couldn't load the Custom Branding '${locator}', so it looks the way the code on this page says.`,
      err
    );
    return null;
  }
}
