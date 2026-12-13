import "server-only";
import { inArray } from "drizzle-orm";

import { db } from "@/db";
import { mailLabel } from "@/db/schema";
import { compositeId } from "@/mail/aggregate";
import {
  createCustomLabel as createStoredLabel,
  deleteCustomLabel as deleteStoredLabel,
  listCustomLabels as listStoredLabels,
  updateCustomLabel as updateStoredLabel,
} from "@/mail/custom-labels";
import {
  clearUserLabel,
  labelTargets,
  listLabelledEmails,
  listMailboxLabels,
  mailboxLabelKeys,
  setLabelOnMessages,
  setUserLabel,
} from "@/mail/labels";
import { type MailScope, mailboxIds, scopeMessage } from "@/mail/session";
import { BUILT_IN_LABELS } from "@/server/schema";
import type { LabelColor } from "@/types/mail";

import { type MailListing, mailHandleOf, mailValue } from "./mail";
import { type Output, type OrFailure } from "./output";
import {
  clearLabelOutput,
  createLabelOutput,
  deleteLabelOutput,
  listLabelsOutput,
  setLabelOutput,
  setLabelsOutput,
  updateLabelOutput,
} from "./schema";
import type { AgentMailbox } from "./scope";

type LabelScope = Pick<MailScope, "userId" | "mailboxes" | "isAggregate">;

export async function listLabelledMessages(
  mail: MailScope,
  label: string,
  pageToken?: string,
): Promise<MailListing> {
  const handle = mailHandleOf(mail);
  const data = await listLabelledEmails(mail, label, pageToken);
  return {
    mailbox: handle.email,
    emails: data.emails.map((email) => mailValue(handle, email)),
    nextPageToken: data.nextPageToken,
    total: data.total,
    errors: data.mailboxErrors ?? [],
  };
}

export async function labelMap(
  mail: Pick<MailScope, "mailboxes" | "isAggregate">,
): Promise<Record<string, { label: string; confidence: number }>> {
  const rows = await db
    .select({
      messageId: mailLabel.messageId,
      mailboxId: mailLabel.mailboxId,
      label: mailLabel.label,
      confidence: mailLabel.confidence,
    })
    .from(mailLabel)
    .where(inArray(mailLabel.mailboxId, mailboxIds(mail)));
  const labels: Record<string, { label: string; confidence: number }> = {};
  for (const row of rows) {
    const key = mail.isAggregate ? compositeId(row.mailboxId, row.messageId) : row.messageId;
    labels[key] = { label: row.label, confidence: row.confidence };
  }
  return labels;
}

export async function setMessageLabel(
  mail: LabelScope,
  id: string,
  label: string | null,
  opts: { validate?: boolean; at?: Date } = {},
): ReturnType<typeof labelMessage> {
  const target = scopeMessage(mail, id);
  return labelMessage({
    userId: mail.userId,
    mailboxId: target.mailboxId,
    messageId: target.messageId,
    label: label ?? "",
    action: label === null ? "remove" : "add",
    validate: opts.validate,
    at: opts.at,
  });
}

export async function labelMessages(
  mail: LabelScope,
  ids: string[],
  label: string,
): Promise<Record<string, string | null>> {
  return setLabelOnMessages({ userId: mail.userId, targets: labelTargets(mail, ids), label });
}

export async function restoreLabels(
  mail: LabelScope,
  entries: { id: string; label: string | null }[],
): Promise<void> {
  const at = new Date();
  await Promise.all(
    entries.map((entry) => setMessageLabel(mail, entry.id, entry.label, { validate: false, at })),
  );
}

export async function customLabelsIn(ids: string[]) {
  return listMailboxLabels(ids);
}

export async function listCustomLabels(mail: Pick<MailScope, "mailboxes">) {
  return listStoredLabels(mailboxIds(mail));
}

export async function createCustomLabel(
  mail: Pick<MailScope, "userId" | "mailboxes">,
  args: { name: string; color?: LabelColor },
) {
  return createStoredLabel({
    userId: mail.userId,
    mailboxIds: mailboxIds(mail),
    name: args.name,
    color: args.color,
  });
}

export async function updateCustomLabel(
  mail: Pick<MailScope, "mailboxes">,
  args: { id: string; name?: string; color?: LabelColor },
) {
  return updateStoredLabel({ mailboxIds: mailboxIds(mail), ...args });
}

export async function deleteCustomLabel(mail: Pick<MailScope, "mailboxes">, id: string) {
  return deleteStoredLabel({ mailboxIds: mailboxIds(mail), id });
}

export async function listLabels(ids: string[]): Promise<Output<typeof listLabelsOutput>> {
  const keys = await mailboxLabelKeys(ids);
  const builtIn = new Set<string>(BUILT_IN_LABELS);
  return {
    labels: [...keys].map((key) => ({ key, builtIn: builtIn.has(key) })),
  };
}

export async function setLabel(args: {
  userId: string;
  mailbox: AgentMailbox;
  id: string;
  label: string;
}): Promise<OrFailure<typeof setLabelOutput>> {
  const labeled = await setMessageLabel(scopeOf(args.userId, args.mailbox), args.id, args.label);
  if ("error" in labeled) return labeled;
  return {
    success: true,
    mailboxId: labeled.mailboxId,
    id: args.id,
    label: args.label,
  };
}

export async function setLabels(args: {
  userId: string;
  mailbox: AgentMailbox;
  ids: string[];
  label: string;
}): Promise<OrFailure<typeof setLabelsOutput>> {
  const keys = await mailboxLabelKeys([args.mailbox.mailboxId]);
  if (!keys.has(args.label)) return unknownLabel(args.label, keys);
  const previous = await labelMessages(scopeOf(args.userId, args.mailbox), args.ids, args.label);
  return {
    success: true,
    mailboxId: args.mailbox.mailboxId,
    label: args.label,
    count: args.ids.length,
    previous,
  };
}

export async function createLabel(args: {
  userId: string;
  mailbox: AgentMailbox;
  name: string;
  color?: LabelColor;
}): Promise<OrFailure<typeof createLabelOutput>> {
  const created = await createCustomLabel(scopeOf(args.userId, args.mailbox), {
    name: args.name,
    color: args.color,
  });
  if ("error" in created) return { error: created.error };
  return {
    created: true,
    mailboxId: args.mailbox.mailboxId,
    key: created.key,
    name: created.name,
    color: created.color,
  };
}

export async function updateLabel(args: {
  mailbox: AgentMailbox;
  key: string;
  name?: string;
  color?: LabelColor;
}): Promise<OrFailure<typeof updateLabelOutput>> {
  const custom = await listCustomLabels(args.mailbox);
  const label = custom.find((l) => l.key === args.key);
  if (!label) {
    return {
      error: `"${args.key}" is not a custom label in this mailbox — built-in labels cannot be changed. Custom labels here: ${
        custom.map((l) => l.key).join(", ") || "none"
      }`,
    };
  }
  const updated = await updateCustomLabel(args.mailbox, {
    id: label.id,
    name: args.name,
    color: args.color,
  });
  if ("error" in updated) return updated;
  return {
    updated: true,
    mailboxId: args.mailbox.mailboxId,
    key: updated.key,
    name: updated.name,
    color: updated.color,
  };
}

export async function deleteLabel(
  mailbox: AgentMailbox,
  key: string,
): Promise<OrFailure<typeof deleteLabelOutput>> {
  const custom = await listCustomLabels(mailbox);
  const label = custom.find((l) => l.key === key);
  if (!label) {
    return {
      error: `"${key}" is not a custom label in this mailbox — built-in labels cannot be deleted. Custom labels here: ${
        custom.map((l) => l.key).join(", ") || "none"
      }`,
    };
  }
  const deleted = await deleteCustomLabel(mailbox, label.id);
  if ("error" in deleted) return deleted;
  return { deleted: true, mailboxId: mailbox.mailboxId, key };
}

export async function clearLabel(
  userId: string,
  mailbox: AgentMailbox,
  id: string,
): Promise<Output<typeof clearLabelOutput>> {
  const cleared = await setMessageLabel(scopeOf(userId, mailbox), id, null);
  return {
    success: true,
    mailboxId: "error" in cleared ? mailbox.mailboxId : cleared.mailboxId,
    id,
  };
}

function scopeOf(userId: string, mailbox: AgentMailbox): LabelScope {
  return { userId, mailboxes: mailbox.mailboxes, isAggregate: mailbox.isAggregate };
}

function unknownLabel(label: string, keys: Set<string>): { error: string } {
  return {
    error: `Unknown label key "${label}". These are all of them: ${[...keys].join(", ")}`,
  };
}

export async function labelMessage(args: {
  userId: string;
  mailboxId: string;
  messageId: string;
  label: string;
  action: "add" | "remove";
  validate?: boolean;
  at?: Date;
}): Promise<{ error: string } | { mailboxId: string; messageId: string; label: string | null }> {
  if (args.action === "remove") {
    await clearUserLabel({ mailboxId: args.mailboxId, messageId: args.messageId });
    return { mailboxId: args.mailboxId, messageId: args.messageId, label: null };
  }
  if (args.validate !== false) {
    const keys = await mailboxLabelKeys([args.mailboxId]);
    if (!keys.has(args.label)) return unknownLabel(args.label, keys);
  }
  await setUserLabel({
    userId: args.userId,
    mailboxId: args.mailboxId,
    messageId: args.messageId,
    label: args.label,
    at: args.at,
  });
  return { mailboxId: args.mailboxId, messageId: args.messageId, label: args.label };
}
