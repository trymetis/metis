import "server-only";
import { resolvedCalendarName } from "@/calendar/aggregate";
import { resolvedAddressBookName } from "@/contacts/aggregate";
import { driveName } from "@/drive/name";
import type { WorkspaceRole } from "@/types/workspace";
import {
  cancelWorkspaceRun,
  createUserWorkflow,
  deleteUserWorkflow,
  getWorkspaceRun,
  getWorkspaceWorkflow,
  listWorkspaceRuns,
  listWorkspaceWorkflows,
  requestWorkflowRun,
  resumeWorkspaceRun,
  toggleUserWorkflow,
  updateUserWorkflow,
  type WorkspaceScope,
} from "@/workflow";
import { previewDecision as previewAsk } from "@/workflow/preview";
import type { GraphNode } from "@/workflow/schema";
import { allSteps, CATEGORY_LABELS, nodeOutputs } from "@/workflow/steps";
import { typeLabel } from "@/workflow/values";

import { type Output, type OrFailure } from "./output";
import {
  applyWorkflowsOutput,
  cancelWorkflowRunOutput,
  deleteWorkflowOutput,
  getWorkflowRunOutput,
  listWorkflowRunsOutput,
  listWorkflowStepsOutput,
  listWorkflowsOutput,
  previewDecisionOutput,
  resumeWorkflowRunOutput,
  toggleWorkflowOutput,
  workflowWriteOutput,
} from "./schema";
import { type AgentMailbox, auditedBy, mailScopeFor, type WorkspaceCtx } from "./scope";

export async function workspaceScope(ctx: WorkspaceCtx): Promise<WorkspaceScope> {
  const me = (await ctx.members()).find((member) => member.userId === ctx.userId);
  return {
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    role: ctx.workspaceRole,
    person: { email: me?.email ?? "", name: me?.name ?? "" },
    mailboxes: ctx.mailboxes.map((m) => ({
      mailboxId: m.mailboxId,
      linkId: m.linkId,
      email: m.email,
      aiEnabled: true,
    })),
    calendars: ctx.calendars.map((c) => ({
      accountId: c.accountId,
      linkId: c.linkId,
      email: c.accountEmail,
      name: resolvedCalendarName(c, ctx.calendars),
      slug: c.accountSlug,
      aiEnabled: c.policy.ai,
    })),
    drives: ctx.drives.map((d) => ({
      driveId: d.driveId,
      linkId: d.linkId,
      email: d.email,
      name: driveName(d, ctx.drives),
      slug: d.driveSlug,
      aiEnabled: d.policy.ai,
    })),
    addressBooks: ctx.addressBooks.map((a) => ({
      addressBookId: a.accountId,
      linkId: a.linkId,
      email: a.accountEmail,
      name: resolvedAddressBookName(a, ctx.addressBooks),
      slug: a.accountSlug,
      aiEnabled: a.policy.ai,
    })),
  };
}

export async function listWorkflows(
  ctx: WorkspaceCtx,
): Promise<Output<typeof listWorkflowsOutput>> {
  const workflows = await listWorkspaceWorkflows(await workspaceScope(ctx));
  return {
    workflows,
    mailboxes: ctx.mailboxes.map((m) => ({ mailboxId: m.mailboxId, email: m.email })),
    calendars: ctx.calendars.map((c) => ({
      calendarAccountId: c.accountId,
      email: c.accountEmail,
    })),
    drives: ctx.drives.map((d) => ({ driveId: d.driveId, email: d.email })),
  };
}

export function listWorkflowSteps(args: {
  category?: string;
  decisionSteps: boolean;
}): Output<typeof listWorkflowStepsOutput> {
  const steps = allSteps().filter(
    (def) =>
      (def.scope === undefined || def.scope === "any") &&
      (!args.category || def.category === args.category) &&
      (args.decisionSteps || (def.key !== "ai.ask" && def.key !== "ai.branch")),
  );
  return {
    categories: CATEGORY_LABELS,
    steps: steps.map((def) => {
      const sample: GraphNode = { id: "n", step: def.key, position: { x: 0, y: 0 }, params: {} };
      const outputs = def.outputs
        ? nodeOutputs(sample, { nodes: [sample], edges: [] })
        : [{ id: "out" }];
      return {
        step: def.key,
        label: def.label,
        category: def.category,
        description: def.description,
        effect: def.effect,
        ...(def.trigger ? { trigger: def.trigger.kind } : {}),
        ...(def.many ? { passesOn: "one item per entry" } : {}),
        ...(def.merge ? { merge: def.merge } : {}),
        outputs:
          def.outputs &&
          outputs.length === 0 &&
          def.key !== "logic.stop" &&
          def.key !== "flow.return"
            ? "depends on its settings"
            : outputs.map((output) => output.id),
        params: Object.fromEntries(
          Object.entries(def.params).map(([name, spec]) => [
            name,
            {
              label: spec.label,
              kind: spec.kind,
              type: typeLabel(spec.type),
              ...(spec.required ? { required: true } : {}),
              ...(spec.bindable === false || !spec.bindable ? { literalOnly: true } : {}),
              ...(spec.options ? { options: spec.options.map((option) => option.value) } : {}),
              ...(spec.default ? { default: spec.default } : {}),
              ...(spec.help ? { help: spec.help } : {}),
            },
          ]),
        ),
      };
    }),
  };
}

export async function listWorkflowRuns(args: {
  ctx: WorkspaceCtx;
  workflowId?: string;
  limit: number;
}): Promise<Output<typeof listWorkflowRunsOutput>> {
  const runs = await listWorkspaceRuns({
    scope: await workspaceScope(args.ctx),
    workflowId: args.workflowId,
    limit: args.limit,
  });
  return { runs };
}

export async function getWorkflowRun(args: {
  ctx: WorkspaceCtx;
  runId: string;
}): Promise<OrFailure<typeof getWorkflowRunOutput>> {
  const run = await getWorkspaceRun(await workspaceScope(args.ctx), args.runId);
  if (!run) return { error: `No workflow run "${args.runId}" in this workspace` };
  return { run };
}

export async function cancelWorkflowRun(args: {
  ctx: WorkspaceCtx;
  runId: string;
}): Promise<OrFailure<typeof cancelWorkflowRunOutput>> {
  const result = await cancelWorkspaceRun(await workspaceScope(args.ctx), args.runId);
  if (!result) {
    return { error: `No workflow run "${args.runId}" in this workspace` };
  }
  return { runId: args.runId, ...result };
}

export async function resumeWorkflowRun(args: {
  ctx: WorkspaceCtx;
  runId: string;
}): Promise<OrFailure<typeof resumeWorkflowRunOutput>> {
  const result = await resumeWorkspaceRun(await workspaceScope(args.ctx), args.runId);
  if (!result) {
    return { error: `No workflow run "${args.runId}" in this workspace` };
  }
  return { runId: args.runId, ...result };
}

export async function createWorkflow(args: {
  ctx: WorkspaceCtx;
  workflow: unknown;
}): Promise<OrFailure<typeof workflowWriteOutput>> {
  const created = await createUserWorkflow(
    await workspaceScope(args.ctx),
    args.workflow,
    auditedBy(args.ctx),
  );
  if (typeof created === "string") return { error: created };
  return { workflow: created };
}

export async function updateWorkflow(args: {
  ctx: WorkspaceCtx;
  workflowId: string;
  workflow: unknown;
}): Promise<OrFailure<typeof workflowWriteOutput>> {
  const updated = await updateUserWorkflow(
    await workspaceScope(args.ctx),
    args.workflowId,
    args.workflow,
    auditedBy(args.ctx),
  );
  if (typeof updated === "string") return { error: updated };
  return { workflow: updated };
}

export async function toggleWorkflow(args: {
  ctx: WorkspaceCtx;
  workflowId: string;
  enabled: boolean;
}): Promise<OrFailure<typeof toggleWorkflowOutput>> {
  const toggled = await toggleUserWorkflow(
    await workspaceScope(args.ctx),
    args.workflowId,
    args.enabled,
    auditedBy(args.ctx),
  );
  if (toggled !== true) return { error: toggled };
  return { success: true, workflowId: args.workflowId, enabled: args.enabled };
}

export async function deleteWorkflow(args: {
  ctx: WorkspaceCtx;
  role: WorkspaceRole | null;
  workflowId: string;
}): Promise<OrFailure<typeof deleteWorkflowOutput>> {
  if (args.role !== "owner" && args.role !== "admin") {
    return { error: "Only a workspace owner or admin can delete workflows" };
  }
  const found = await deleteUserWorkflow(
    await workspaceScope(args.ctx),
    args.workflowId,
    auditedBy(args.ctx),
  );
  if (!found) {
    return { error: `No workflow "${args.workflowId}" in this workspace` };
  }
  return { success: true, workflowId: args.workflowId };
}

export async function applyWorkflows(args: {
  ctx: WorkspaceCtx;
  workflowId: string;
  inputs?: Record<string, unknown>;
}): Promise<OrFailure<typeof applyWorkflowsOutput>> {
  const existing = await getWorkspaceWorkflow(await workspaceScope(args.ctx), args.workflowId);
  if (!existing) {
    return { error: `No workflow "${args.workflowId}" in this workspace` };
  }
  const requested = await requestWorkflowRun(
    await workspaceScope(args.ctx),
    args.workflowId,
    args.inputs,
  );
  if (typeof requested === "string") return { error: requested };
  return {
    queued: true,
    runId: requested.runId,
    note: "The workflow runner picks this up on its next tick; check listWorkflowRuns for the outcome.",
  };
}

export async function previewDecision(args: {
  ctx: WorkspaceCtx;
  mailbox: AgentMailbox;
  node: Pick<GraphNode, "params">;
  limit: number;
}): Promise<OrFailure<typeof previewDecisionOutput>> {
  const preview = await previewAsk({
    userId: args.ctx.userId,
    mail: mailScopeFor(args.ctx, args.mailbox),
    node: args.node,
    limit: args.limit,
  });
  if (!preview.ok) return { error: preview.message };
  return {
    mailboxId: args.mailbox.mailboxId,
    count: preview.items.length,
    items: preview.items,
    note: "A preview only: nothing was saved, labelled or moved.",
  };
}
