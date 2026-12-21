import { format } from "date-fns";

export const TIME_FORMATS = ["auto", "12h", "24h"] as const;

export type TimeFormat = (typeof TIME_FORMATS)[number];

export function localeUsesTwelveHour(locale?: string): boolean {
  const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
  return cycle === "h11" || cycle === "h12";
}

export function usesTwelveHour(timeFormat: TimeFormat, locale?: string): boolean {
  if (timeFormat === "12h") return true;
  if (timeFormat === "24h") return false;
  return localeUsesTwelveHour(locale);
}

export function timePattern(twelveHour: boolean): string {
  return twelveHour ? "h:mm a" : "HH:mm";
}

export function hourPattern(twelveHour: boolean): string {
  return twelveHour ? "h a" : "HH:mm";
}

export function hourLabel(hour: number, twelveHour: boolean): string {
  return format(new Date(2000, 0, 1, hour), hourPattern(twelveHour));
}

export function dateTimePattern(twelveHour: boolean): string {
  return `PP, ${timePattern(twelveHour)}`;
}
