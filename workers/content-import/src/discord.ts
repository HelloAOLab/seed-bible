import type { WorkerDeps } from "./deps";

const WEBHOOK_TIMEOUT_MS = 5000;

/** Backslashes Discord's markdown characters, so a name shows as typed. */
export function escapeDiscordMarkdown(text: string): string {
  return text.replace(/[\\*_~`|>#[\]()<:@-]/g, "\\$&");
}

/**
 * Posts `content` to a Discord webhook. Never throws: a notification that
 * can't be sent is logged, and whatever triggered it carries on.
 * `allowed_mentions` is empty so a name like "@everyone" pings nobody.
 */
export async function postToDiscord(
  deps: WorkerDeps,
  webhookUrl: string | undefined,
  content: string
): Promise<void> {
  if (!webhookUrl) {
    return;
  }
  let url: URL;
  try {
    url = new URL(webhookUrl);
  } catch {
    console.error("The Discord webhook address isn't a URL.");
    return;
  }
  if (url.protocol !== "https:") {
    console.error("The Discord webhook address must be https.");
    return;
  }
  try {
    const response = await deps.fetch(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(
        `The Discord webhook answered ${response.status}: ${await response.text()}`
      );
    }
  } catch (error) {
    console.error("Couldn't reach the Discord webhook:", error);
  }
}
