import "server-only";
import { ORPCError } from "@orpc/server";

import { assertWritable, resolveCalendarAccount } from "@/calendar/aggregate";
import { countEventDays } from "@/calendar/day-counts";
import {
  calendarCatalog,
  createEvent,
  deleteEvent,
  getEvent,
  listEvents,
  respondToEvent,
  updateEvent,
} from "@/ops/calendar";

import { calendarSession } from "../middlewares/calendar-session";
import {
  calendarEventSchema,
  calendarScopeSchema,
  createEventInputSchema,
  createEventOutputSchema,
  getEventInputSchema,
  listEventDaysInputSchema,
  listEventDaysOutputSchema,
  listEventsInputSchema,
  listEventsOutputSchema,
  listSessionCalendarsOutputSchema,
  respondEventInputSchema,
  successSchema,
  updateEventInputSchema,
} from "../schema";

function fail(err: unknown): ORPCError<"BAD_GATEWAY", unknown> {
  return new ORPCError("BAD_GATEWAY", { cause: err });
}

export const calendarEventsRouter = {
  calendars: calendarSession(calendarScopeSchema)
    .output(listSessionCalendarsOutputSchema)
    .handler(async ({ context }) => {
      const { calendars, errors } = await calendarCatalog(context.calendar.accounts);
      return {
        calendars,
        calendarErrors: errors.length ? errors : undefined,
      };
    }),

  list: calendarSession(listEventsInputSchema)
    .output(listEventsOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        const listed = await listEvents(context.calendar.accounts, {
          from: input.timeMin,
          to: input.timeMax,
          calendarIds: input.calendarIds,
          query: input.query,
          limit: input.max,
        });
        return {
          events: listed.events,
          calendarErrors: listed.errors.length ? listed.errors : undefined,
        };
      } catch (err) {
        throw fail(err);
      }
    }),

  days: calendarSession(listEventDaysInputSchema)
    .output(listEventDaysOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        const listed = await listEvents(context.calendar.accounts, {
          from: input.timeMin,
          to: input.timeMax,
          calendarIds: input.calendarIds,
          fields: "times",
        });
        return {
          days: countEventDays(listed.events, input.timeZone, input.timeMin, input.timeMax),
          calendarErrors: listed.errors.length ? listed.errors : undefined,
        };
      } catch (err) {
        throw fail(err);
      }
    }),

  get: calendarSession(getEventInputSchema)
    .output(calendarEventSchema)
    .handler(async ({ input, context }) => {
      const account = resolveCalendarAccount(context.calendar.accounts, input.accountId);
      assertWritable(account, input.calendarId);
      try {
        return await getEvent(account, input.calendarId, input.eventId);
      } catch (err) {
        throw fail(err);
      }
    }),

  create: calendarSession(createEventInputSchema)
    .output(createEventOutputSchema)
    .handler(async ({ input, context }) => {
      const account = resolveCalendarAccount(context.calendar.accounts, input.accountId);
      if (input.calendarId) assertWritable(account, input.calendarId);
      try {
        const created = await createEvent(account, {
          calendarId: input.calendarId,
          title: input.title,
          description: input.description,
          location: input.location,
          start: input.start,
          end: input.end,
          allDay: input.allDay,
          attendees: input.attendees,
          timeZone: input.timeZone,
          addMeeting: input.addMeeting,
        });
        return { id: created.id, calendarId: created.calendarId, accountId: account.accountId };
      } catch (err) {
        throw fail(err);
      }
    }),

  update: calendarSession(updateEventInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const account = resolveCalendarAccount(context.calendar.accounts, input.accountId);
      assertWritable(account, input.calendarId);
      try {
        await updateEvent(account, input.calendarId, input.eventId, {
          title: input.title,
          description: input.description,
          location: input.location,
          start: input.start,
          end: input.end,
          allDay: input.allDay,
          attendees: input.attendees,
          timeZone: input.timeZone,
        });
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),

  delete: calendarSession(getEventInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const account = resolveCalendarAccount(context.calendar.accounts, input.accountId);
      assertWritable(account, input.calendarId);
      try {
        await deleteEvent(account, input.calendarId, input.eventId);
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),

  respond: calendarSession(respondEventInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const account = resolveCalendarAccount(context.calendar.accounts, input.accountId);
      assertWritable(account, input.calendarId);
      try {
        await respondToEvent(account, input.calendarId, input.eventId, input.response);
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),
};
