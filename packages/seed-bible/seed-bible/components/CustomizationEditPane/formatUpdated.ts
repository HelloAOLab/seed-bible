/** A short "last changed" for list rows: the time today, else the date. */
export function formatUpdated(timeMs: number, language: string, nowMs: number) {
  const date = new Date(timeMs);
  const now = new Date(nowMs);
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(language, {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return date.toLocaleDateString(language, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
