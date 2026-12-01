// Formatters pin the default zone when built, and Hermes keeps Date's local offset until a cold
// start (react/react-native#59131), so formatting and day checks follow the zone Intl reports.
function buildFormatters(timeZone: string, locale?: string, is24Hour?: boolean) {
  const date: Intl.DateTimeFormatOptions = {
    month: locale?.split("-")[0] === "zh" ? "short" : "numeric",
    day: "numeric",
    timeZone,
  };
  const time: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    ...(is24Hour === undefined ? {} : { hourCycle: is24Hour ? "h23" : "h12" }),
  };
  return {
    timeZone,
    time: new Intl.DateTimeFormat(locale, time),
    date: new Intl.DateTimeFormat(locale, date),
    dateWithYear: new Intl.DateTimeFormat(locale, { ...date, year: "numeric" }),
    year: new Intl.DateTimeFormat(locale, { year: "numeric", timeZone }),
    compact: new Intl.DateTimeFormat(locale, {
      ...time,
      month: "short",
      day: "numeric",
    }),
  };
}

// Reading the zone builds a formatter (tens of µs), so feed rows share one read per second.
const ZONE_RECHECK_MS = 1_000;
const formattersByLocale = new Map<string, ReturnType<typeof buildFormatters>>();
let timeZone: string | undefined;
let zoneCheckedAt = 0;
function currentFormatters(locale?: string, is24Hour?: boolean) {
  const now = Date.now();
  if (timeZone === undefined || Math.abs(now - zoneCheckedAt) >= ZONE_RECHECK_MS) {
    zoneCheckedAt = now;
    const currentZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone !== currentZone) formattersByLocale.clear();
    timeZone = currentZone;
  }
  const key = `${locale ?? ""}:${is24Hour ?? ""}`;
  let formatters = formattersByLocale.get(key);
  if (!formatters) {
    formatters = buildFormatters(timeZone, locale, is24Hour);
    formattersByLocale.set(key, formatters);
  }
  return formatters;
}

/** Time only for today's messages; older ones lead with the day and month. */
export function formatMessageTimestamp(
  input: string,
  nowMs: number = Date.now(),
  locale?: string,
  is24Hour?: boolean,
): string {
  const timestamp = Date.parse(input);
  if (Number.isNaN(timestamp)) return "";
  const f = currentFormatters(locale, is24Hour);
  const time = f.time.format(timestamp);
  const dateWithYear = f.dateWithYear.format(timestamp);
  if (dateWithYear === f.dateWithYear.format(nowMs)) return time;
  const sameYear = f.year.format(timestamp) === f.year.format(nowMs);
  return `${sameYear ? f.date.format(timestamp) : dateWithYear} ${time}`;
}

/** `is24Hour` overrides the locale's hour cycle with the system clock preference when known. */
export function createMessageTimeFormatter(is24Hour: boolean | undefined, locale?: string) {
  return (input: string, nowMs?: number): string =>
    formatMessageTimestamp(input, nowMs, locale, is24Hour);
}

export function formatThreadDateTime(input: string, locale: string, includeTimeZone = false) {
  const timestamp = Date.parse(input);
  if (!Number.isFinite(timestamp)) return null;
  const { compact, timeZone } = currentFormatters(locale);
  const label = compact.format(timestamp);
  return includeTimeZone ? `${label} (${timeZone})` : label;
}
