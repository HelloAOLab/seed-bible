/**
 * The Christmas season the app celebrates: December 1 through Epiphany,
 * January 6, by the reader's own calendar.
 */
export function isChristmasSeason(date: Date): boolean {
  const month = date.getMonth();
  return month === 11 || (month === 0 && date.getDate() <= 6);
}

/**
 * Names the season a date falls in by the year its December belongs to, so
 * January 2027 counts as part of the 2026 season.
 */
export function christmasSeasonYear(date: Date): number {
  return date.getMonth() === 0 ? date.getFullYear() - 1 : date.getFullYear();
}
