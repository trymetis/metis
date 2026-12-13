import { z } from "zod";

import { summaryCardSchema } from "@/mail/summary-catalog";
import {
  addressBookProviderSchema,
  addressBookSourceErrorSchema,
  analysisResultSchema,
  attendeeResponseSchema,
  auditEventSchema,
  bulkUnsubscribeResultSchema,
  calendarEventSchema,
  calendarProviderSchema,
  calendarSourceErrorSchema,
  cancelWorkflowRunOutputSchema,
  connectionResourceSchema,
  contactSchema,
  customLabelColorSchema,
  dashboardAccountsOutputSchema,
  dashboardAuditOutputSchema,
  dashboardAutomationOutputSchema,
  dashboardConnectionsOutputSchema,
  dashboardMcpOutputSchema,
  dashboardOverviewOutputSchema,
  dashboardPreflightOutputSchema,
  dashboardStatsOutputSchema,
  dashboardSystemCacheOutputSchema,
  dashboardSystemCheckOutputSchema,
  dashboardSystemDatabaseOutputSchema,
  dashboardSystemInstanceOutputSchema,
  dashboardSystemLlmOutputSchema,
  dashboardSystemMailOutputSchema,
  dashboardSystemOverviewOutputSchema,
  dashboardSystemPhishingOutputSchema,
  dashboardSystemProviderOutputSchema,
  dashboardSystemRunnerOutputSchema,
  dashboardUsageOutputSchema,
  dashboardUsersOutputSchema,
  dashboardWorkspacesOutputSchema,
  driveEntrySchema,
  driveProviderSchema,
  driveSourceErrorSchema,
  grantedInstanceRoleSchema,
  mailProviderSchema,
  previewDecisionOutputSchema,
  resumeWorkflowRunOutputSchema,
  runStatusSchema,
  subscriptionSenderSchema,
  workflowRunDetailSchema,
  workflowRunSchema,
  workflowSchema,
  workspaceRoleSchema,
} from "@/server/schema";
import { themeSourceSchema } from "@/server/schema";
import { MAIL_SIGNATURE_SCOPES } from "@/types/mail";
import { STEP_CATEGORIES } from "@/workflow/steps/types";

import { failureOutput, orFailure } from "./output";
import { eventRecord, fileChangeRecord, fileRecord } from "./records";

export * from "./records";

export const movedOutput = z.object({ id: z.string() });

export const trashedOutput = z.object({ ids: z.array(z.string()) });

export const sentOutput = z.object({ id: z.string().nullable(), addedBcc: z.array(z.string()) });

export const deletedEventOutput = z.object({ calendarId: z.string(), eventId: z.string() });

export const respondedEventOutput = z.union([
  eventRecord,
  eventRecord.pick({ id: true, accountId: true, calendarId: true, myResponse: true }),
]);

export const changedFileOutput = z.union([fileRecord, fileChangeRecord]);

export const deletedContactOutput = z.object({ bookId: z.string(), contactId: z.string() });

// mail
export const emailSummaryOutput = z.object({
  id: z.string(),
  threadId: z.string().optional(),
  from: z.string(),
  subject: z.string(),
  date: z.string(),
  isRead: z.boolean(),
  isStarred: z.boolean(),
  snippet: z.string(),
});

export const searchHitOutput = emailSummaryOutput.extend({
  mailboxId: z.string(),
  mailbox: z.string(),
});

export const listMessagesOutput = z.object({
  mailbox: z.string(),
  count: z.number(),
  nextPageToken: z.string().optional(),
  emails: z.array(emailSummaryOutput),
});

export const aggregateInboxOutput = z.object({
  mailboxes: z.number(),
  count: z.number(),
  emails: z.array(
    z.union([
      searchHitOutput,
      z.object({ mailboxId: z.string(), mailbox: z.string(), error: z.string() }),
    ]),
  ),
});

export const searchMailOutput = z.object({ count: z.number(), emails: z.array(searchHitOutput) });

export const getBodyOutput = z.union([
  z.object({
    id: z.string(),
    from: z.string().optional(),
    to: z.array(z.string()).optional(),
    subject: z.string().optional(),
    date: z.string().optional(),
    hasContent: z.boolean(),
    body: z.string(),
  }),
  z.object({ id: z.string(), error: z.string() }),
]);

export const getThreadOutput = z.union([
  z.object({
    mailbox: z.string(),
    threadId: z.string(),
    count: z.number(),
    emails: z.array(emailSummaryOutput),
  }),
  z.object({ threadId: z.string(), error: z.string() }),
]);

export const starOutput = z.object({
  success: z.literal(true),
  mailboxId: z.string(),
  id: z.string(),
  starred: z.boolean(),
});

export const markReadOutput = z.object({
  success: z.literal(true),
  mailboxId: z.string(),
  ids: z.array(z.string()),
  read: z.boolean(),
});

export const listAttachmentsOutput = z.object({
  mailboxId: z.string(),
  id: z.string(),
  count: z.number(),
  attachments: z.array(
    z.object({
      attachmentId: z.string(),
      filename: z.string(),
      mimeType: z.string(),
      size: z.number(),
    }),
  ),
});

export const getAttachmentTextOutput = z.union([
  z.object({
    attachmentId: z.string(),
    filename: z.string(),
    kind: z.string(),
    truncated: z.boolean(),
    text: z.string(),
  }),
  z.object({ error: z.string(), filename: z.string().optional(), mimeType: z.string().optional() }),
]);

export const getRawEmailOutput = z.object({
  mailboxId: z.string(),
  id: z.string(),
  truncated: z.boolean(),
  raw: z.string(),
});

export const summarizeThreadOutput = z.object({
  mailboxId: z.string(),
  id: z.string(),
  count: z.number(),
  cards: z.array(summaryCardSchema),
  note: z.string().optional(),
});

export const signatureOutput = z.object({
  signatureId: z.string(),
  name: z.string(),
  html: z.string(),
  defaultNew: z.boolean(),
  defaultReply: z.boolean(),
});

export const footerOutput = z.object({ html: z.string(), enabled: z.boolean() });

export const listSignaturesOutput = z.object({
  workspace: z.array(signatureOutput),
  canEditWorkspace: z.boolean(),
  footer: footerOutput,
  mailbox: z
    .object({
      mailboxId: z.string(),
      email: z.string(),
      signatures: z.array(signatureOutput),
      canEdit: z.boolean(),
      yours: z.array(signatureOutput),
    })
    .optional(),
  note: z.string(),
});

export const saveSignatureOutput = orFailure(
  z.object({
    saved: z.literal(true),
    scope: z.enum(MAIL_SIGNATURE_SCOPES),
    signature: signatureOutput,
  }),
);

export const deleteSignatureOutput = orFailure(
  z.object({
    deleted: z.literal(true),
    scope: z.enum(MAIL_SIGNATURE_SCOPES),
    signatureId: z.string(),
  }),
);

export const setMailFooterOutput = orFailure(footerOutput.extend({ updated: z.literal(true) }));

// labels
export const listLabelsOutput = z.object({
  labels: z.array(z.object({ key: z.string(), builtIn: z.boolean() })),
});

export const setLabelOutput = orFailure(
  z.object({ success: z.literal(true), mailboxId: z.string(), id: z.string(), label: z.string() }),
);

export const setLabelsOutput = orFailure(
  z.object({
    success: z.literal(true),
    mailboxId: z.string(),
    label: z.string(),
    count: z.number(),
    previous: z.record(z.string(), z.string().nullable()),
  }),
);

export const createLabelOutput = orFailure(
  z.object({
    created: z.literal(true),
    mailboxId: z.string(),
    key: z.string(),
    name: z.string(),
    color: customLabelColorSchema,
  }),
);

export const updateLabelOutput = orFailure(
  z.object({
    updated: z.literal(true),
    mailboxId: z.string(),
    key: z.string(),
    name: z.string(),
    color: customLabelColorSchema,
  }),
);

export const deleteLabelOutput = orFailure(
  z.object({ deleted: z.literal(true), mailboxId: z.string(), key: z.string() }),
);

export const clearLabelOutput = z.object({
  success: z.literal(true),
  mailboxId: z.string(),
  id: z.string(),
});

// inbox
export const snoozeEmailOutput = orFailure(
  z.object({ snoozed: z.literal(true), mailboxId: z.string(), id: z.string(), wakeAt: z.string() }),
);

export const cancelSnoozeOutput = orFailure(
  z.object({ cancelled: z.literal(true), mailboxId: z.string(), id: z.string(), note: z.string() }),
);

export const unsnoozeEmailOutput = orFailure(
  z.object({ unsnoozed: z.literal(true), mailboxId: z.string(), id: z.string() }),
);

export const listSnoozedOutput = z.object({
  mailbox: z.string(),
  count: z.number(),
  emails: z.array(
    z.object({
      id: z.string(),
      threadId: z.string().optional(),
      from: z.string(),
      subject: z.string(),
      wakeAt: z.string(),
      status: runStatusSchema,
      error: z.string().nullable(),
    }),
  ),
});

export const scheduleEmailOutput = orFailure(
  z.object({
    scheduled: z.literal(true),
    mailboxId: z.string(),
    scheduleId: z.string(),
    scheduledFor: z.string(),
    addedBcc: z.array(z.string()),
    note: z.string(),
  }),
);

export const listScheduledOutput = z.object({
  mailbox: z.string(),
  count: z.number(),
  scheduled: z.array(
    z.object({
      scheduleId: z.string(),
      scheduledFor: z.string(),
      status: runStatusSchema,
      sent: z.boolean(),
      unconfirmed: z.boolean(),
      subject: z.string(),
      to: z.array(z.string()),
      scheduledBy: z.string(),
      scheduledByYou: z.boolean(),
      error: z.string().nullable(),
    }),
  ),
});

export const cancelScheduledOutput = orFailure(
  z.object({ cancelled: z.literal(true), mailboxId: z.string(), scheduleId: z.string() }),
);

export const retryScheduledOutput = orFailure(
  z.object({
    state: z.literal("resumed"),
    mailboxId: z.string(),
    scheduleId: z.string(),
    message: z.string(),
  }),
);

export const muteOutput = z.object({
  muted: z.boolean(),
  mailboxId: z.string(),
  threadId: z.string(),
});

export const listMutedOutput = z.object({
  mailbox: z.string(),
  count: z.number(),
  threadIds: z.array(z.string()),
});

export const readLaterOutput = z.object({
  readLater: z.boolean(),
  mailboxId: z.string(),
  id: z.string(),
});

export const listReadLaterOutput = z.object({
  mailbox: z.string(),
  count: z.number(),
  ids: z.array(z.string()),
});

export const listSubscriptionsOutput = z.object({
  mailbox: z.string(),
  scanned: z.number(),
  count: z.number(),
  senders: z.array(
    subscriptionSenderSchema
      .omit({ unsubscribedStatus: true })
      .extend({ unsubscribed: subscriptionSenderSchema.shape.unsubscribedStatus }),
  ),
});

export const unsubscribeOutput = z.object({
  mailboxId: z.string(),
  results: z.array(bulkUnsubscribeResultSchema),
});

// calendar
export const listCalendarsOutput = z.object({
  accountCount: z.number(),
  calendars: z.array(
    z.object({
      calendarAccountId: z.string(),
      accountEmail: z.string(),
      provider: calendarProviderSchema,
      calendarId: z.string(),
      name: z.string(),
      primary: z.boolean(),
      readOnly: z.boolean(),
      timeZone: z.string().nullable(),
    }),
  ),
  errors: z.array(calendarSourceErrorSchema).optional(),
});

export const listEventsOutput = z.object({
  count: z.number(),
  events: z.array(
    z.object({
      eventId: z.string(),
      calendarAccountId: z.string().optional(),
      accountEmail: z.string().optional(),
      calendarId: z.string(),
      calendarName: z.string().optional(),
      title: z.string(),
      start: z.string(),
      end: z.string(),
      allDay: z.boolean(),
      location: z.string().optional(),
      status: calendarEventSchema.shape.status,
      attendees: z.array(z.string()).optional(),
    }),
  ),
  errors: z.array(calendarSourceErrorSchema).optional(),
});

export const getEventOutput = calendarEventSchema.extend({
  calendarAccountId: z.string(),
  accountEmail: z.string(),
});

// contacts
export const listAddressBooksOutput = z.object({
  accountCount: z.number(),
  books: z.array(
    z.object({
      addressBookId: z.string(),
      accountEmail: z.string(),
      provider: addressBookProviderSchema,
      bookId: z.string(),
      name: z.string(),
      primary: z.boolean(),
      readOnly: z.boolean(),
    }),
  ),
  groups: z.array(
    z.object({
      addressBookId: z.string(),
      bookId: z.string(),
      groupId: z.string(),
      name: z.string(),
    }),
  ),
  errors: z.array(addressBookSourceErrorSchema).optional(),
});

export const contactRowOutput = z.object({
  addressBookId: z.string(),
  bookId: z.string(),
  bookName: z.string().optional(),
  contactId: z.string(),
  name: z.string(),
  email: z.string().optional(),
  emails: z.array(z.string()),
  phones: z.array(z.string()),
  organization: z.string().optional(),
  title: z.string().optional(),
});

export const searchContactsOutput = z.object({
  count: z.number(),
  contacts: z.array(contactRowOutput),
  errors: z.array(addressBookSourceErrorSchema).optional(),
});

export const getContactOutput = contactSchema
  .omit({ accountId: true, accountSlug: true, etag: true, photoUrl: true })
  .extend({ addressBookId: z.string(), contactId: z.string() });

// drive
export const entrySummaryOutput = z.object({
  fileId: z.string(),
  name: z.string(),
  kind: driveEntrySchema.shape.kind,
  mimeType: z.string().nullable(),
  size: z.number().nullable(),
  modifiedAt: z.string().nullable(),
  driveId: z.string(),
});

export const listDrivesOutput = z.object({
  count: z.number(),
  drives: z.array(
    z.object({
      driveId: z.string(),
      email: z.string(),
      provider: driveProviderSchema,
      scopedToFolders: z.boolean(),
    }),
  ),
});

export const listFolderOutput = z.object({
  count: z.number(),
  atRoot: z.boolean(),
  entries: z.array(entrySummaryOutput),
  cursor: z.string().nullable(),
  errors: z.array(driveSourceErrorSchema).optional(),
});

export const searchFilesOutput = listFolderOutput.omit({ atRoot: true });

export const searchDrivesOutput = z.object({
  count: z.number(),
  entries: z.array(entrySummaryOutput),
  errors: z.array(driveSourceErrorSchema).optional(),
});

export const getFileOutput = entrySummaryOutput.extend({
  parentFolderId: z.string().nullable(),
  providerUrl: z.string().nullable(),
  isProviderDocument: z.boolean(),
});

export const getFileTextOutput = z.union([
  z.object({ fileId: z.string(), name: z.string(), truncated: z.boolean(), text: z.string() }),
  failureOutput.extend({ providerUrl: z.string().nullable().optional() }),
]);

export const listPinsOutput = z.object({
  count: z.number(),
  pins: z.array(
    z.object({ pinId: z.string(), driveId: z.string(), folderId: z.string(), label: z.string() }),
  ),
});

export const pinFolderOutput = orFailure(
  z.object({
    pinned: z.literal(true),
    driveId: z.string(),
    folderId: z.string(),
    label: z.string(),
  }),
);

export const unpinFolderOutput = orFailure(
  z.object({ unpinned: z.literal(true), pinId: z.string() }),
);

export const getDriveQuotaOutput = z.object({
  quotas: z.array(
    z.object({
      driveId: z.string(),
      email: z.string(),
      provider: driveProviderSchema,
      usedBytes: z.number().nullable(),
      totalBytes: z.number().nullable(),
    }),
  ),
  errors: z
    .array(z.object({ driveId: z.string(), email: z.string(), message: z.string() }))
    .optional(),
});

// member
export const memberRef = z.object({ memberId: z.string(), name: z.string(), email: z.string() });

export const listMembersOutput = z.object({
  count: z.number(),
  members: z.array(memberRef.extend({ role: workspaceRoleSchema })),
});

export const findMemberMailOutput = z.object({
  member: memberRef,
  direction: z.enum(["from", "to", "either"]),
  count: z.number(),
  emails: z.array(
    z.object({
      mailboxId: z.string(),
      mailbox: z.string(),
      id: z.string(),
      from: z.string(),
      fromName: z.string().optional(),
      to: z.array(z.string()),
      subject: z.string(),
      date: z.string(),
      isRead: z.boolean(),
      snippet: z.string(),
    }),
  ),
});

export const findMemberFilesOutput = z.union([
  z.object({ member: memberRef, drives: z.array(z.never()), note: z.string() }),
  listDrivesOutput.extend({ member: memberRef }),
  z.object({
    member: memberRef,
    drives: listDrivesOutput.shape.drives,
    query: z.string(),
    count: z.number(),
    entries: z.array(entrySummaryOutput),
    errors: searchDrivesOutput.shape.errors,
  }),
]);

export const findMemberEventsOutput = orFailure(
  z.object({
    member: memberRef,
    window: z.object({ timeMin: z.string(), timeMax: z.string() }),
    count: z.number(),
    events: z.array(
      z.object({
        eventId: z.string(),
        calendarAccountId: z.string().optional(),
        calendarId: z.string(),
        calendarName: z.string().optional(),
        title: z.string(),
        start: z.string(),
        end: z.string(),
        allDay: z.boolean(),
        response: attendeeResponseSchema.optional(),
        organizer: z.boolean(),
      }),
    ),
    errors: z.array(calendarSourceErrorSchema).optional(),
  }),
);

// phishing
export const analyzePhishingOutput = z.union([
  analysisResultSchema.extend({ id: z.string(), risk_score: z.number(), cached: z.boolean() }),
  z.object({ id: z.string(), error: z.string() }),
]);

// account
export const listWorkspacesOutput = z.object({
  count: z.number(),
  workspaces: z.array(
    z.object({
      workspaceId: z.string(),
      slug: z.string(),
      name: z.string(),
      role: workspaceRoleSchema,
    }),
  ),
});

export const getWorkspaceOutput = z.object({
  workspaceId: z.string(),
  slug: z.string(),
  name: z.string(),
  role: workspaceRoleSchema,
  mailboxes: z.array(
    z.object({ mailboxId: z.string(), provider: mailProviderSchema, email: z.string() }),
  ),
  calendarAccounts: z.array(
    z.object({
      calendarAccountId: z.string(),
      email: z.string(),
      provider: calendarProviderSchema,
    }),
  ),
  drives: listDrivesOutput.shape.drives,
  addressBooks: z.array(
    z.object({
      addressBookId: z.string(),
      email: z.string(),
      provider: addressBookProviderSchema,
    }),
  ),
  members: listMembersOutput.shape.members,
});

export const accountResourceOutput = z.object({
  resourceId: z.string(),
  provider: z.string(),
  email: z.string(),
  workspaces: z.array(
    z.object({ workspace: z.string(), workspaceSlug: z.string(), aiEnabled: z.boolean() }),
  ),
});

export const listAccountResourcesOutput = z.object({
  mailboxes: z.array(accountResourceOutput),
  calendars: z.array(accountResourceOutput),
  drives: z.array(accountResourceOutput),
  addressBooks: z.array(accountResourceOutput),
});

export const listUnavailableAccountsOutput = z.object({
  count: z.number(),
  accounts: z.array(
    z.object({ provider: z.string(), email: z.string(), unavailableSince: z.string() }),
  ),
  note: z.string().optional(),
});

export const createWorkspaceOutput = z.object({
  created: z.literal(true),
  workspaceId: z.string(),
  slug: z.string(),
  name: z.string(),
  note: z.string(),
});

export const attachResourceOutput = orFailure(
  z.object({
    attached: z.literal(true),
    kind: connectionResourceSchema,
    resourceId: z.string(),
    workspaceId: z.string(),
    aiEnabled: z.literal(false),
    note: z.string(),
  }),
);

export const listSignupInvitesOutput = orFailure(
  z.object({
    count: z.number(),
    invites: z.array(
      z.object({
        inviteId: z.string(),
        email: z.string(),
        instanceRole: grantedInstanceRoleSchema.nullable(),
        invitedBy: z.string().nullable(),
        expiresAt: z.string(),
        expired: z.boolean(),
        createdAt: z.string(),
      }),
    ),
  }),
);

export const createSignupInviteOutput = orFailure(
  z.object({
    invited: z.literal(true),
    inviteId: z.string(),
    email: z.string(),
    expiresAt: z.string(),
  }),
);

export const revokeSignupInviteOutput = orFailure(
  z.object({ revoked: z.literal(true), inviteId: z.string() }),
);

// admin
export const themeSummary = z.object({
  themeId: z.string(),
  name: z.string(),
  source: themeSourceSchema,
});

export const listInvitesOutput = orFailure(
  z.object({
    count: z.number(),
    invites: z.array(
      z.object({
        inviteId: z.string(),
        email: z.string(),
        role: workspaceRoleSchema,
        expiresAt: z.string(),
        createdAt: z.string(),
      }),
    ),
  }),
);

export const removeMemberOutput = orFailure(
  z.object({
    removed: z.literal(true),
    memberId: z.string(),
    email: z.string(),
    note: z.string(),
  }),
);

export const revokeInviteOutput = orFailure(
  z.object({ revoked: z.literal(true), inviteId: z.string() }),
);

export const listThemesOutput = orFailure(
  z.object({ selectedThemeId: z.string(), themes: z.array(themeSummary) }),
);

export const setWorkspaceThemeOutput = orFailure(
  z.object({ updated: z.literal(true), themeId: z.string(), name: z.string() }),
);

export const createWorkspaceThemeOutput = orFailure(
  z.object({
    created: z.literal(true),
    themeId: z.string(),
    name: z.string(),
    selected: z.boolean(),
  }),
);

// instance
export const instanceStatsOutput = dashboardStatsOutputSchema;

export const instanceUsageOutput = dashboardUsageOutputSchema;

export const instanceOverviewOutput = dashboardOverviewOutputSchema;

export const instanceConnectionsOutput = dashboardConnectionsOutputSchema;

export const instancePeopleOutput = dashboardAccountsOutputSchema;

export const instanceUsersOutput = dashboardUsersOutputSchema;

export const instanceWorkspacesOutput = dashboardWorkspacesOutputSchema;

export const instanceAutomationOutput = dashboardAutomationOutputSchema;

export const instanceMcpClientsOutput = dashboardMcpOutputSchema;

export const instanceAuditLogOutput = dashboardAuditOutputSchema.extend({
  events: z.array(
    auditEventSchema.omit({ ip: true, userAgent: true }).extend({ sentence: z.string() }),
  ),
});

export const systemCheckOutput = dashboardSystemCheckOutputSchema;

export const preflightWarningsOutput = dashboardPreflightOutputSchema;

export const systemOverviewOutput = dashboardSystemOverviewOutputSchema;

export const systemInstanceOutput = dashboardSystemInstanceOutputSchema;

export const systemLlmOutput = dashboardSystemLlmOutputSchema;

export const systemPhishingOutput = dashboardSystemPhishingOutputSchema;

export const systemMailOutput = dashboardSystemMailOutputSchema;

export const systemCacheOutput = dashboardSystemCacheOutputSchema;

export const systemRunnerOutput = dashboardSystemRunnerOutputSchema;

export const systemDatabaseOutput = dashboardSystemDatabaseOutputSchema;

export const systemProviderOutput = dashboardSystemProviderOutputSchema;

// workflow
export const listWorkflowsOutput = z.object({
  workflows: z.array(workflowSchema),
  mailboxes: z.array(z.object({ mailboxId: z.string(), email: z.string() })),
  calendars: z.array(z.object({ calendarAccountId: z.string(), email: z.string() })),
  drives: z.array(z.object({ driveId: z.string(), email: z.string() })),
});

export const listWorkflowStepsOutput = z.object({
  categories: z.record(z.enum(STEP_CATEGORIES), z.string()),
  steps: z.array(
    z.object({
      step: z.string(),
      label: z.string(),
      category: z.enum(STEP_CATEGORIES),
      description: z.string(),
      effect: z.enum(["read", "write", "dispatch"]),
      trigger: z.string().optional(),
      passesOn: z.string().optional(),
      merge: z.enum(["append", "join", "aggregate", "collect"]).optional(),
      outputs: z.union([z.string(), z.array(z.string())]),
      params: z.record(
        z.string(),
        z.object({
          label: z.string(),
          kind: z.string(),
          type: z.string(),
          required: z.literal(true).optional(),
          literalOnly: z.literal(true).optional(),
          options: z.array(z.string()).optional(),
          default: z.unknown().optional(),
          help: z.string().optional(),
        }),
      ),
    }),
  ),
});

export const listWorkflowRunsOutput = z.object({ runs: z.array(workflowRunSchema) });

export const getWorkflowRunOutput = orFailure(z.object({ run: workflowRunDetailSchema }));

export const cancelWorkflowRunOutput = orFailure(
  z.intersection(z.object({ runId: z.string() }), cancelWorkflowRunOutputSchema),
);

export const resumeWorkflowRunOutput = orFailure(
  z.intersection(z.object({ runId: z.string() }), resumeWorkflowRunOutputSchema),
);

export const workflowWriteOutput = orFailure(z.object({ workflow: workflowSchema }));

export const toggleWorkflowOutput = orFailure(
  z.object({ success: z.literal(true), workflowId: z.string(), enabled: z.boolean() }),
);

export const deleteWorkflowOutput = orFailure(
  z.object({ success: z.literal(true), workflowId: z.string() }),
);

export const applyWorkflowsOutput = orFailure(
  z.object({ queued: z.literal(true), runId: z.string(), note: z.string() }),
);

export const previewDecisionOutput = orFailure(
  z.object({
    mailboxId: z.string(),
    count: z.number(),
    items: previewDecisionOutputSchema.shape.items,
    note: z.string(),
  }),
);
