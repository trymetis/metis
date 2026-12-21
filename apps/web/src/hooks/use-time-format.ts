"use client";

import { useMemo } from "react";

import { type TimeFormat, usesTwelveHour } from "@/lib/time-format";

import { useUserPreferences } from "./use-preferences";

export interface TimeFormatting {
  twelveHour: boolean;
  hour12: boolean;
}

export function useTimeFormat(): TimeFormatting {
  const prefs = useUserPreferences();
  const timeFormat: TimeFormat = prefs?.timeFormat ?? "auto";
  return useMemo(() => {
    const twelveHour = usesTwelveHour(timeFormat);
    return { twelveHour, hour12: twelveHour };
  }, [timeFormat]);
}

export function useDateTimeFormat(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const { hour12 } = useTimeFormat();
  return useMemo(
    () => new Intl.DateTimeFormat(locale, { ...options, hour12 }),
    [locale, options, hour12],
  );
}
