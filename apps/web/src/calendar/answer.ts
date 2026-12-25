import type { CalendarEvent } from "@/types/calendar";

export function invitesYou(
  event: Pick<CalendarEvent, "attendees" | "organizer">,
  accountEmail: string | undefined,
): boolean {
  if (!event.attendees?.length) return false;
  return !accountEmail || event.organizer?.email.toLowerCase() !== accountEmail.toLowerCase();
}
