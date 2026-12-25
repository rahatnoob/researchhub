// Who gets a digest today? (A plain function, so the tests can check the rule.)
// Daily: every day. Weekly: on Sundays in Dhaka time (UTC+6, no daylight saving).
// Nobody gets two within 20 hours, even if the cron job runs twice.
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

export function isDigestDue(frequency: string, lastSentAt: Date | null, now = new Date()) {
  if (frequency === "off") return false;
  if (lastSentAt && now.getTime() - lastSentAt.getTime() < 20 * 60 * 60 * 1000) return false;
  if (frequency === "daily") return true;
  return new Date(now.getTime() + DHAKA_OFFSET_MS).getUTCDay() === 0; // 0 = Sunday
}
