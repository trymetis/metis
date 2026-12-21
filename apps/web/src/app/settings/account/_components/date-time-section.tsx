"use client";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@metis/ui/components/select";
import { format } from "date-fns";
import { useState } from "react";
import { toast } from "sonner";

import { updateCachedPreferences, useUserPreferences } from "@/hooks/use-preferences";
import { orpc } from "@/lib/orpc";
import {
  localeUsesTwelveHour,
  TIME_FORMATS,
  type TimeFormat,
  timePattern,
} from "@/lib/time-format";

const SAMPLE = new Date(2026, 0, 1, 15, 30);

function sample(twelveHour: boolean): string {
  return format(SAMPLE, timePattern(twelveHour));
}

const LABELS: Record<TimeFormat, (deviceTwelveHour: boolean) => string> = {
  auto: (device) => `Automatic (${sample(device)})`,
  "12h": () => `12-hour (${sample(true)})`,
  "24h": () => `24-hour (${sample(false)})`,
};

function isTimeFormat(value: unknown): value is TimeFormat {
  return TIME_FORMATS.some((option) => option === value);
}

export function DateTimeSection() {
  const prefs = useUserPreferences();
  const [saving, setSaving] = useState(false);
  const device = localeUsesTwelveHour();
  const items = TIME_FORMATS.map((value) => ({ value, label: LABELS[value](device) }));

  async function choose(timeFormat: TimeFormat) {
    setSaving(true);
    try {
      updateCachedPreferences(await orpc.user.updatePreferences({ timeFormat }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <h2 className="text-[13px] font-medium text-foreground">Date and time</h2>
      <div className="mt-3 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[13px] text-foreground">Time format</p>
          <p className="mt-0.5 text-[12px] text-faint">
            How times show across Metis Suite. Automatic follows your browser's language.
          </p>
        </div>
        <Select
          items={items}
          value={prefs?.timeFormat ?? "auto"}
          disabled={!prefs || saving}
          onValueChange={(value) => {
            if (isTimeFormat(value) && value !== prefs?.timeFormat) void choose(value);
          }}
        >
          <SelectTrigger aria-label="Time format" className="w-48 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}
