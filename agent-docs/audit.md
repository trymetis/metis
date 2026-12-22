# Audit log

What the audit log records, where each event is written, who reads which slice of it, how long it is kept, and what it may and may not be claimed to prove.
Paths are relative to `apps/web/`.
See also [AGENTS.md](../AGENTS.md), [workspaces.md](workspaces.md) (the data export), [dashboard.md](dashboard.md), [configuration.md](configuration.md), [workflow-graph.md](workflow-graph.md), [mcp.md](mcp.md).

## Code map

| Concern                   | Where                                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actions, channels, labels | `src/types/audit.ts` → `AUDIT_ACTIONS`, `USER_AUDIT_ACTIONS`, `WORKSPACE_AUDIT_ACTIONS`, `AUDIT_VIAS`, `AUDIT_RESOURCE_KINDS`, `AUDIT_ACTION_LABELS`, `auditEventTitle`                                                   |
| Search and filter         | `src/server/schema.ts` → `auditFilterSchema` · `src/audit/index.ts` → `filterScope` · `src/components/audit-event-list.tsx` → `useAuditFilter`, `auditPages`                                                              |
| Table                     | `src/db/schema.ts` → `auditEvent`                                                                                                                                                                                         |
| Writing and reading       | `src/audit/index.ts` → `recordAuditEvent`, `appActor`, `AuditActor`, `listUserAuditEvents`, `listWorkspaceAuditEvents`, `listInstanceAuditEvents`, `exportUserAuditEvents`                                                |
| Retention                 | `src/audit/prune.ts` → `pruneAuditEvents` · run by the `system:audit-prune` workflow (`src/workflow/builtins/system.ts`) · `METIS_AUDIT_RETENTION_DAYS` in `src/config/schema.ts` → `auditConfigSchema`                   |
| Procedures                | `src/server/routes/audit.ts` → `audit.mine`, `audit.workspace` · `src/server/routes/dashboard.ts` → `dashboard.audit` (`src/dashboard/stats.ts` → `dashboardAudit`)                                                       |
| Instance MCP tool         | `getInstanceAuditLog` in `src/mastra/roster/tools.ts` (body `src/ops/instance.ts` → `instanceAuditLog`)                                                                                                                   |
| Sentences                 | `src/audit/format.ts` → `formatAuditEvent` (one sentence per event), `auditPhrase` (its fixed wording, for search) · names looked up in `src/audit/index.ts` → `memberNames`                                              |
| UI                        | shared list `src/components/audit-event-list.tsx` → `AuditEventList` · `src/app/settings/security/_components/security-activity-section.tsx` · `src/app/w/[slug]/settings/activity/page.tsx` · `src/app/dashboard/audit/` |
| Export                    | `src/account/export.ts` → `securityActivity` ([workspaces.md](workspaces.md))                                                                                                                                             |

## Rules

### What is recorded

- **The log records security-relevant changes, never reads or mail content.**
  - Account: two-factor disabled, sign-in alerts turned off ([auth.md](auth.md)), account deleted, and an account created or handed over by `metis user` (`account.created`, `account.handed_over` with `detail.emailed`), recorded as the account itself with `via` `cli`.
  - Devices: a desktop or mobile app added from a signed-in device (`device.linked`), with the device's name as target and the new device's IP and user agent ([desktop.md](desktop.md)).
  - MCP: a client added by hand, a CIMD client approved at consent, a disabled client re-enabled, a sensitive tool switched on (`sensitiveToolsTurnedOn` in `src/mastra/roster/keys.ts`).
  - Resources: a grant revoked (`connection.deleted`), a mailbox, calendar, drive or address book connected (`resource.connected`), attached to a workspace (`resource.attached`), deleted or detached from a workspace, for all four kinds alike.
    - The action names the verb and `resource_kind` the kind, because providers do not map onto kinds one to one; `resource.connected` keeps `detail.provider`, and both keep `detail.server`, the entry's name, for a credential connection, which the sentence shows as "on “NAME”".
  - Workspaces: role changes, ownership transfers, member removals, workspace deletion, the mail footer changed or turned off (`workspace.mail_footer_changed`, [mail.md](mail.md)).
  - Invites, account and workspace alike: sent, accepted, declined and revoked, and the Owner being shown a link whose email failed (`invite.*`); a workspace invite's events carry its `workspace_id`.
  - Instance: an instance role granted or revoked (`instance_role.*`), a user banned or unbanned (`user.banned`, `user.unbanned`) and a user removed (`user.removed`) on the Users page ([dashboard.md](dashboard.md)).
  - Rows written before the single invite table keep their `workspace_invite.*` and `signup_invite.*` actions, which still read as sentences.
  - Workflows: created, edited, turned on, turned off and deleted (`recordWorkflowEvent` in `src/workflow/index.ts`), with `detail.runsAs` when the person acting is not the one the workflow runs as and `detail.sendPolicy` when it starts with **Before mail is sent**.
  - Instance: an upgrade undone from Dashboard → Updates or with `metis undo` (`instance.upgrade_undone`), which discards every write since that upgrade ([updater.md](updater.md)). A terminal undo has no user and `via` `cli`, shown as **Server CLI**.
- **An event is written after the change succeeds, in the function every caller shares.**
  - `removeWorkspaceMember` (`src/workspace/admin.ts`), `createInvite`, `acceptInvite`, `declineInvite`, `revokeWorkspaceInvite` and `revokeAccountInvite` (`src/invites/index.ts`), `setUserRole`, `banUser`, `unbanUser` and `removeUser` (`src/dashboard/users.ts`), and `signUpFromInvite` (the new account as actor), and `createUserWorkflow`, `updateUserWorkflow`, `toggleUserWorkflow` and `deleteUserWorkflow` (`src/workflow/index.ts`), and `setMailFooter` (`src/mail/signatures.ts`) take a `by: AuditActor`, so the app, the Workspace Assistant and MCP write the same event.
  - The ops layer builds the assistant and MCP actor with `auditedBy` (`src/ops/scope.ts`).
  - `attachOwnedMailbox`, `attachOwnedCalendar`, `attachOwnedDrive`, `attachOwnedAddressBook` and `addConnectionResource` (`src/connections/attach.ts`) take a `by` too; `addConnectionResource` serves the credential and OAuth connects alike and writes `resource.attached` only when it made a new link.
  - `provisionAccount` and `handOverAccount` (`src/auth/provision.ts`) write theirs for the admin socket ([auth.md](auth.md)).
  - An undone upgrade is the exception: restoring the snapshot would erase an event written before it, so `recordUndo` in `src/dashboard/updates.ts` writes it once the restored release first reports the finished undo, keyed by `detail.upgradeId`, with the requester the updater kept (`requested_by`) as actor and no network details.
  - Route-only changes record in their procedure (sign-in alerts in `user.updatePreferences`, only when the stored value goes from on to off).
  - A device added from a signed-in device records through the native plugin's `onDeviceLinked`, which `src/auth/server.ts` passes to `recordAuditEvent`, inside `/native/pair/redeem`.
  - Two-factor changes (adding or removing an authenticator app or a passkey, turning 2FA off) record through the two-factor plugin's `onTwoFactorEvent`, which `src/auth/server.ts` passes to `recordAuditEvent`, because the client calls Better Auth directly ([auth.md](auth.md)).
- **A failed audit insert never fails the change.** `recordAuditEvent` catches and logs `[audit] failed to record …`, because the change it describes has already happened.
- **`via` names the channel:** `app` (a signed-in request, with IP and user agent), `assistant` (the Workspace Assistant, with the chat request's headers), `mcp` (with `mcp_client_id`, no network details) or `cli` (the admin socket and `metis undo`, no network details).
  - `metis user connect` and `attach` sign in like a browser, so their events are `app`, with the CLI's request details.

### Shape and scope

- **Rows outlive what they describe, so every reference is a set-null FK beside a snapshot.** `actor_user_id`, `workspace_id` and `target_user_id` go null when the row behind them is deleted; `actor_email`, `workspace_name` and `target_label` keep the name, the way `ai_usage` keeps its rows.
  - `recordAuditEvent` looks each id up at write time; a missing row (the deleted account, the deleted workspace) is stored as null with the snapshot the caller passed.
  - So `account.deleted` and `workspace.deleted` are written after the delete, with no FK to the gone row.
- **A deleted account's email stays in the log until retention removes the row.** Erasure removes the account; the security record of what it did is kept for the retention period.
- **Nothing updates or deletes an event except the prune.** There is no procedure or tool that edits one.

### Who reads what

- **A user reads every event they did or that targeted them** (`audit.mine`, actor or target is the user), with IP and user agent.
- **Owners and admins read their workspace's events** (`audit.workspace`, keyed by `workspace_id`), without IP or user agent; members get `FORBIDDEN`.
- **Every instance role reads every event** (`dashboard.audit`, `dashboardSession`), Observers included, with IP and user agent; it is the only place account deletions stay visible, and a deleted workspace stays visible there and in the deleter's own feed.
- **Events with no workspace never reach a workspace's view**: deleting a resource from account settings and revoking a grant are account-level, even when the resource was linked to workspaces.
- **The instance MCP tool drops IP and user agent**, so no network detail reaches a model.
- **The data export carries the user's own events** as `securityActivity`, without row ids or the top-level `mcpClientId`; an MCP event's `detail.clientId` stays, because it names the user's own client ([workspaces.md](workspaces.md)).

### Search and filter

- **All three views search and filter on the server, inside their scope.** `audit.mine`, `audit.workspace` and `dashboard.audit` take `q` and `action` beside `cursor`, so paging stays correct; filtering loaded pages in the browser would miss older events.
- **Search matches the text a row shows:** its title and its sentence's fixed wording, the target, the actor's email, the workspace name, and the IP in the views that show IPs.
  - Titles and sentence wording live in code, not in the row, so `filterScope` matches `q` against every `auditEventTitle`, `AUDIT_ACTION_LABELS` entry (the Event type list's name, matched for every resource kind) and `auditPhrase` (action × resource kind) and turns the hits into `action`/`resource_kind` conditions.
- **Each row reads as one sentence led by the actor** (`formatAuditEvent`), with the workspace, channel, time and network details as a muted line under it; the instance audit-log tool returns the same `sentence`.
  - Names someone chose (passkeys, MCP clients, workflows, workspaces, removed or detached resources, ban reasons) are in curly quotes (`quoted`), so they don't run into the sentence; email addresses, people's names, roles and versions stay bare (`named` skips an address).
  - Actor and target names are looked up live from `actor_user_id` and `target_user_id` while listing; a deleted account, an invitee and anyone with no name fall back to the stored email, so names are not searchable and the data export carries no names.
  - The workspace view never searches IP, the same way it never returns it.
- **Each view's type filter lists only the actions it can contain.** The dashboard lists `AUDIT_ACTIONS`, Security activity `USER_AUDIT_ACTIONS` (no `account.deleted`, which no user's feed can hold), workspace Activity `WORKSPACE_AUDIT_ACTIONS`.
  - A new action written with a `workspaceId` joins `WORKSPACE_AUDIT_ACTIONS`, or workspace admins cannot filter for it.

### Retention and claims

- **Retention is boot config (`METIS_AUDIT_RETENTION_DAYS`, default 365, at least 1), never instance config**, so a leaked dashboard session cannot shorten it to erase events.
- **`system:audit-prune` deletes events older than the retention period once a day** (03:30 UTC).
- **Never describe the log as tamper-evident or tamper-proof for self-hosting.** The operator holds the database and can change any row; the dashboard says so.
  - Metis Cloud copy may claim restricted database access and the retention period, because those are operational facts of the hosted service, not properties of this code.

## How it works

- **Paging.** Every list is newest first (`created_at`, then `id`), 50 per page (`AUDIT_PAGE_SIZE`); `nextCursor` is `<created_at ms>.<id>` of the last row, and a malformed cursor reads the first page.
- **Describing an event.** Rows store machine values (`action`, `resource_kind`, `detail` such as `{ from, to }` for a role change or `{ tools }` for sensitive tools); `auditEventTitle` gives the title, shared with search, and `AuditEventList` builds the rest of the line a person reads.
- **Searching.** `useAuditFilter` debounces the search box and holds the type filter; `auditPages` puts both into each page's input and keeps the previous list on screen while a new search loads. `q` matches with SQLite `LIKE`, `%`, `_` and `\` escaped. The box's `maxLength` and the schema share `AUDIT_SEARCH_MAX_LENGTH`, so typing never trips server validation.

## Deliberate limits

- **No hash chain or signature.** It would prove nothing against an operator who holds the database and the app's keys.
- **Removing a member does not write a separate detach event per resource**; the `member.removed` event covers the links `removeMember` drops.
- **Search skips `detail` and the user agent.** Role names, sensitive tools and the browser a row shows are not matched.
- **Search is case-insensitive for ASCII only**, as SQLite `LIKE` is.
- **No date range filter**; the views page back from the newest event.
- **The instance MCP tool `getInstanceAuditLog` takes only a cursor** (`auditCursorInputSchema`), so its schema never advertises filters it does not apply.
