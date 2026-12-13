import "server-only";
import { decisionEnabled } from "@/config/runtime";
import { emptyDraft } from "@/contacts/fields";
import { truncate } from "@/lib/utils";
import * as account from "@/ops/account";
import * as admin from "@/ops/admin";
import * as calendar from "@/ops/calendar";
import * as contacts from "@/ops/contacts";
import * as drive from "@/ops/drive";
import * as inbox from "@/ops/inbox";
import * as instance from "@/ops/instance";
import * as labels from "@/ops/labels";
import * as mail from "@/ops/mail";
import * as member from "@/ops/member";
import type { Failure } from "@/ops/output";
import { analyzePhishing } from "@/ops/phishing";
import { actorHeaders } from "@/ops/scope";
import * as summaries from "@/ops/summaries";
import * as workflow from "@/ops/workflow";

import { soleAddressBook, soleCalendar, type ToolCtx } from "./ctx";
import type { AgentsOf, In, Out, ToolKey } from "./keys";
import * as shapes from "./shapes";

type Result<K extends ToolKey> = Out<K> | Failure;

export type Body<K extends ToolKey> = (
  ctx: ToolCtx<K>,
  input: In<K>,
) => Promise<Result<K>> | Result<K>;

export type Middleware<K extends ToolKey> = (next: Body<K>) => Body<K>;

export type RunEntry<K extends ToolKey> =
  | Body<K>
  | { run: Body<K>; use: { [A in AgentsOf<K>]?: Middleware<K>[] } };

export const RUN: { [K in ToolKey]: RunEntry<K> } = {
  listWorkspaces: async ({ reachable }) => account.listWorkspaces(await reachable()),
  getWorkspace: ({ workspace, ws }) => account.getWorkspace(workspace, ws),
  createWorkspace: ({ account: caller }, { name }) => account.createWorkspace(caller, name),
  attachResource: ({ account: caller, workspace }, { kind, resourceId }) =>
    account.attachResource(caller, workspace.id, { kind, resourceId }),
  listAccountResources: async ({ account: caller, reachable }) =>
    account.listAccountResources(caller, await reachable()),
  listUnavailableAccounts: ({ account: caller }) => account.listUnavailableAccounts(caller),
  listSignupInvites: ({ account: caller }, filter) => account.listSignupInvites(caller, filter),
  createSignupInvite: ({ account: caller }, { email }) => account.createSignupInvite(caller, email),
  revokeSignupInvite: ({ account: caller }, { inviteId }) =>
    account.revokeSignupInvite(caller, inviteId),
  getInstanceStats: () => instance.instanceStats(),
  getInstanceUsage: (_ctx, { range }) => instance.instanceUsage(range),
  getInstanceOverview: () => instance.instanceOverview(),
  getInstanceConnections: () => instance.instanceConnections(),
  getInstancePeople: () => instance.instancePeople(),
  getInstanceUsers: (_ctx, filter) => instance.instanceUsers(filter),
  getInstanceWorkspaces: () => instance.instanceWorkspaces(),
  getInstanceAutomation: () => instance.instanceAutomation(),
  getInstanceMcpClients: () => instance.instanceMcpClients(),
  getInstanceAuditLog: (_ctx, { cursor }) => instance.instanceAuditLog(cursor),
  getSystemOverview: () => instance.systemOverviewView(),
  getSystemInstance: () => instance.systemInstanceView(),
  getSystemLlm: () => instance.systemLlmView(),
  getSystemPhishing: () => instance.systemPhishingView(),
  getSystemMail: () => instance.systemMailView(),
  getSystemCache: () => instance.systemCacheView(),
  getSystemRunner: () => instance.systemRunnerView(),
  getSystemDatabase: () => instance.systemDatabaseView(),
  getSystemProvider: (_ctx, { provider }) => instance.systemProviderView(provider),
  runSystemCheck: (_ctx, { driver, provider }) => instance.systemCheck({ driver, provider }),
  getPreflightWarnings: () => instance.preflightWarningsView(),

  listMailboxes: ({ ws }) => mail.listMailboxes(ws.mailboxes),
  aggregateInbox: async ({ ws }, { perMailbox }) =>
    shapes.toAggregateInbox(ws.mailboxes, await mail.aggregateInbox(ws.mailboxes, perMailbox)),
  listEmails: async ({ mailbox }, { folder, limit, pageToken }) =>
    shapes.toMessageList(await mail.listMessages(mailbox, { folder, limit, pageToken })),
  getEmail: {
    run: async ({ mailbox }, { id }) =>
      shapes.toEmailBody(
        await mail.getMessage(mailbox, id, { lookupAttachments: false }),
        shapes.BODY_LIMIT,
      ),
    use: {
      mailbox: [
        (next) => async (ctx, input) => {
          const result = await next(ctx, input);
          if ("error" in result) return result;
          return { ...result, body: truncate(result.body, shapes.PANEL_BODY_LIMIT) };
        },
      ],
    },
  },
  getThread: async ({ mailbox }, { threadId }) =>
    shapes.toThreadSummary(mailbox.email, await mail.getThread(mailbox, threadId)),
  searchMail: async ({ ws, mailbox }, { query }) =>
    shapes.toSearchResults(await mail.searchMessages(mailbox ? [mailbox] : ws.mailboxes, query)),
  markRead: async ({ mailbox }, { ids, read }) =>
    shapes.toMarkedRead(mailbox.mailboxId, await mail.markRead(mailbox, ids, read)),
  starEmail: async ({ mailbox }, { id, starred }) =>
    shapes.toStarred(mailbox.mailboxId, await mail.star(mailbox, id, starred)),
  archiveEmail: ({ mailbox }, { id }) => mail.archive(mailbox, id),
  restoreEmail: ({ mailbox }, { id }) => mail.restore(mailbox, id),
  deleteEmails: ({ mailbox }, { ids }) => mail.trash(mailbox, ids),
  sendEmail: async ({ ws, mailbox }, { signature, ...draft }) =>
    shapes.toSent(
      await mail.send(mailbox, mail.senderOf(ws, mailbox), draft, {
        signature: shapes.signatureKind(signature),
      }),
    ),
  analyzePhishing: ({ ws, mailbox }, { id }) =>
    analyzePhishing({ mailbox, userId: ws.userId, id, headers: actorHeaders(ws) }),
  listLabels: ({ ws }) => labels.listLabels(ws.mailboxes.map((m) => m.mailboxId)),
  setLabel: ({ ws, mailbox }, { id, label }) =>
    labels.setLabel({ userId: ws.userId, mailbox, id, label }),
  clearLabel: ({ ws, mailbox }, { id }) => labels.clearLabel(ws.userId, mailbox, id),
  createDraft: ({ ws, mailbox }, { signature, ...draft }) =>
    mail.createDraft(mailbox, mail.senderOf(ws, mailbox), draft, {
      signature: shapes.signatureKind(signature),
    }),
  updateDraft: ({ mailbox }, { draftId, ...draft }) => mail.updateDraft(mailbox, draftId, draft),
  deleteDraft: ({ mailbox }, { draftId }) => mail.deleteDraft(mailbox, draftId),
  listAttachments: async ({ mailbox }, { id }) =>
    shapes.toAttachmentList(mailbox.mailboxId, id, await mail.listAttachments(mailbox, id)),
  getAttachmentText: ({ mailbox }, { id, attachmentId }) =>
    mail.getAttachmentText(mailbox, id, attachmentId),
  getRawEmail: ({ mailbox }, { id }) => mail.getRawEmail(mailbox, id),
  summarizeThread: ({ ws, mailbox }, { id, threadId }) =>
    summaries.summarizeThread(ws, mailbox, { id, threadId }),
  setLabels: ({ ws, mailbox }, { ids, label }) =>
    labels.setLabels({ userId: ws.userId, mailbox, ids, label }),
  createLabel: ({ ws, mailbox }, { name, color }) =>
    labels.createLabel({ userId: ws.userId, mailbox, name, color }),
  updateLabel: ({ mailbox }, { label, name, color }) =>
    labels.updateLabel({ mailbox, key: label, name, color }),
  deleteLabel: ({ mailbox }, { label }) => labels.deleteLabel(mailbox, label),
  snoozeEmail: ({ ws, mailbox }, { id, wakeAt }) => inbox.snoozeEmail(ws, mailbox, { id, wakeAt }),
  cancelSnooze: ({ mailbox }, { id }) => inbox.cancelSnooze(mailbox, id),
  unsnoozeEmail: ({ mailbox }, { id }) => inbox.unsnoozeEmail(mailbox, id),
  listSnoozed: ({ mailbox }) => inbox.listSnoozed(mailbox),
  scheduleEmail: ({ ws, mailbox }, { scheduledFor, signature, ...payload }) =>
    inbox.scheduleEmail(ws, mailbox, {
      payload,
      scheduledFor,
      signature: signature ?? true,
    }),
  listScheduled: ({ ws, mailbox }) => inbox.listScheduled(ws, mailbox),
  cancelScheduled: ({ mailbox }, { scheduleId }) => inbox.cancelScheduled(mailbox, scheduleId),
  retryScheduled: ({ mailbox }, { scheduleId }) => inbox.retryScheduled(mailbox, scheduleId),
  muteThread: ({ ws, mailbox }, { threadId }) => inbox.muteConversation(ws, mailbox, threadId),
  unmuteThread: ({ ws, mailbox }, { threadId }) => inbox.unmuteThread(ws, mailbox, threadId),
  listMuted: ({ ws, mailbox }) => inbox.listMuted(ws, mailbox),
  addReadLater: ({ ws, mailbox }, { id }) => inbox.addReadLater(ws, mailbox, id),
  removeReadLater: ({ ws, mailbox }, { id }) => inbox.removeReadLater(ws, mailbox, id),
  listReadLater: ({ ws, mailbox }) => inbox.listReadLater(ws, mailbox),
  listSubscriptions: ({ ws, mailbox }, { scanLimit }) =>
    inbox.listSubscriptions(ws, mailbox, scanLimit),
  unsubscribe: ({ ws, mailbox }, { items }) => inbox.unsubscribe(ws, mailbox, items),

  listWorkflows: ({ ws }) => workflow.listWorkflows(ws),
  listWorkflowRuns: ({ ws }, { workflowId, limit }) =>
    workflow.listWorkflowRuns({ ctx: ws, workflowId, limit }),
  getWorkflowRun: ({ ws }, { runId }) => workflow.getWorkflowRun({ ctx: ws, runId }),
  listWorkflowSteps: (_ctx, { category }) =>
    workflow.listWorkflowSteps({ category, decisionSteps: decisionEnabled("workflowNode") }),
  createWorkflow: ({ ws }, input) => workflow.createWorkflow({ ctx: ws, workflow: input.workflow }),
  updateWorkflow: ({ ws }, input) =>
    workflow.updateWorkflow({ ctx: ws, workflowId: input.workflowId, workflow: input.workflow }),
  toggleWorkflow: ({ ws }, { workflowId, enabled }) =>
    workflow.toggleWorkflow({ ctx: ws, workflowId, enabled }),
  deleteWorkflow: ({ ws }, { workflowId }) =>
    workflow.deleteWorkflow({ ctx: ws, role: ws.workspaceRole, workflowId }),
  applyWorkflows: ({ ws }, { workflowId, inputs }) =>
    workflow.applyWorkflows({ ctx: ws, workflowId, inputs }),
  cancelWorkflowRun: ({ ws }, { runId }) => workflow.cancelWorkflowRun({ ctx: ws, runId }),
  resumeWorkflowRun: ({ ws }, { runId }) => workflow.resumeWorkflowRun({ ctx: ws, runId }),
  previewDecision: ({ ws, mailbox }, { node, limit }) =>
    workflow.previewDecision({ ctx: ws, mailbox, node, limit }),

  listCalendars: ({ ws }) => calendar.listCalendars(ws.calendars),
  listEvents: async ({ ws, calendarAccount }, { timeMin, timeMax, calendarIds, query, max }) =>
    shapes.toEventList(
      await calendar.listEvents(calendarAccount ? [calendarAccount] : ws.calendars, {
        from: timeMin,
        to: timeMax,
        calendarIds,
        query,
        limit: max ?? shapes.EVENT_LIMIT,
      }),
    ),
  getEvent: async ({ ws, calendarAccount }, { calendarId, eventId }) =>
    shapes.toEventDetail(
      await calendar.getEvent(soleCalendar(ws, calendarAccount), calendarId, eventId),
    ),
  createEvent: ({ ws, calendarAccount }, input) =>
    calendar.createEvent(soleCalendar(ws, calendarAccount), shapes.toEventDraft(input)),
  updateEvent: ({ ws, calendarAccount }, input) =>
    calendar.updateEvent(
      soleCalendar(ws, calendarAccount),
      input.calendarId,
      input.eventId,
      shapes.toEventPatch(input),
    ),
  deleteEvent: ({ ws, calendarAccount }, { calendarId, eventId }) =>
    calendar.deleteEvent(soleCalendar(ws, calendarAccount), calendarId, eventId),
  respondToEvent: async ({ ws, calendarAccount }, { calendarId, eventId, response }) => {
    const target = soleCalendar(ws, calendarAccount);
    return shapes.toResponded(
      { accountId: target.accountId, calendarId, eventId },
      response,
      await calendar.respondToEvent(target, calendarId, eventId, response),
    );
  },

  listAddressBooks: ({ ws }) => contacts.listAddressBooks(ws.addressBooks),
  searchContacts: async ({ ws, addressBook }, { query, bookId, groupId, limit }) => {
    if (addressBook || bookId) {
      return shapes.toContactSearch(
        await contacts.searchContacts([soleAddressBook(ws, addressBook)], {
          query,
          bookIds: bookId ? [bookId] : undefined,
          groupId,
          limit: shapes.contactLimit(limit),
        }),
      );
    }
    return shapes.toContactSearch(
      await contacts.searchContacts(ws.addressBooks, {
        query,
        groupId,
        limit: shapes.contactLimit(limit),
      }),
    );
  },
  getContact: async ({ ws, addressBook }, { bookId, contactId }) => {
    const target = soleAddressBook(ws, addressBook);
    return shapes.toContactDetail(
      await contacts.getContact([target], { accountId: target.accountId, bookId, contactId }),
    );
  },
  createContact: ({ ws, addressBook }, { bookId, ...fields }) =>
    contacts.createContact(
      soleAddressBook(ws, addressBook),
      ws.workspaceId,
      bookId,
      shapes.contactEdit(fields)(emptyDraft()),
    ),
  updateContact: ({ ws, addressBook }, { bookId, contactId, ...fields }) =>
    contacts.updateContact(
      soleAddressBook(ws, addressBook),
      ws.workspaceId,
      bookId,
      contactId,
      shapes.contactEdit(fields),
    ),
  deleteContact: ({ ws, addressBook }, { bookId, contactId }) =>
    contacts.deleteContact(soleAddressBook(ws, addressBook), ws.workspaceId, bookId, contactId),

  listWorkspaceMembers: ({ ws }) => member.listMembers(ws),
  findMemberMail: ({ ws, member: target }, { direction, limit }) =>
    member.findMemberMail(ws, target, { direction, limit }),
  findMemberEvents: async ({ ws, member: target }, { timeMin, timeMax, max }) =>
    shapes.toMemberEvents(await member.findMemberEvents(ws, target, { timeMin, timeMax, max })),
  findMemberFiles: async ({ ws, member: target }, { query, limit }) =>
    shapes.toMemberFiles(await member.findMemberFiles(ws, target, { query, limit })),

  listDrives: ({ ws }) => drive.listDrives(ws.drives),
  listFolder: async ({ drive: surface }, { folderId, cursor }) =>
    shapes.toFolderListing(await drive.listFolder(surface, { folderId, cursor }), !folderId),
  searchFiles: async ({ ws, drive: surface }, { query, cursor }) =>
    surface
      ? shapes.toFileSearch(await drive.searchFiles(surface, { query, cursor }))
      : shapes.toAcrossSearch(await drive.searchAcross(ws.drives, query)),
  getFile: async ({ drive: surface }, { fileId }) =>
    shapes.toFileDetail(await drive.getFile(surface, fileId)),
  getFileText: ({ drive: surface }, { fileId }) =>
    drive.getFileText(surface, fileId).catch(shapes.fileTextFailure),
  createFolder: ({ drive: surface }, { parentFolderId, name }) =>
    drive.createFolder(surface, { parentFolderId, name }),
  renameFile: ({ drive: surface }, { fileId, name }) => drive.renameFile(surface, fileId, name),
  moveFile: ({ drive: surface }, { fileId, parentFolderId }) =>
    drive.moveFile(surface, fileId, parentFolderId ?? null),
  deleteFile: ({ drive: surface }, { fileId }) => drive.deletedFile(surface, fileId),
  listPins: ({ ws }) => drive.listPins(ws.userId, ws.drives),
  pinFolder: ({ ws, drive: surface }, { folderId, label }) =>
    drive.pinFolder(ws.userId, surface, {
      driveId: surface.drives[0]?.driveId ?? "",
      folderId,
      label,
    }),
  unpinFolder: ({ ws }, { pinId }) => drive.unpinFolder(ws.userId, pinId),
  getDriveQuota: ({ ws, drive: surface }) =>
    drive.getDriveQuota(surface ? surface.drives : ws.drives),

  listInvites: ({ ws }) => admin.listInvites(ws),
  revokeInvite: ({ ws }, { inviteId }) => admin.revokeInvite(ws, inviteId),
  removeMember: ({ ws, member: target }) => admin.removeMember(ws, target),
  listThemes: ({ ws }) => admin.listThemes(ws),
  setWorkspaceTheme: ({ ws }, { themeId }) => admin.setWorkspaceTheme(ws, themeId),
  createWorkspaceTheme: ({ ws }, theme) => admin.createWorkspaceTheme(ws, theme),

  listSignatures: ({ ws, mailbox }) => mail.listSignatures(ws, mailbox ?? null),
  saveSignature: ({ ws, mailbox }, { scope, ...signature }) =>
    mail.saveSignature(ws, scope, mailbox ?? null, signature),
  deleteSignature: ({ ws, mailbox }, { scope, signatureId }) =>
    mail.deleteSignature(ws, scope, mailbox ?? null, signatureId),
  setMailFooter: ({ ws }, footer) => mail.setMailFooter(ws, footer),
};
