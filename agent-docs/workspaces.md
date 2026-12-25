# Workspaces — membership, resource links and data scope

What a workspace is, how it borrows mailboxes, calendars, drives and address books, which scope each table is keyed by, how membership changes cascade, and what the account data export holds. Paths are relative to `apps/web/`. See also [AGENTS.md](../AGENTS.md), [connections.md](connections.md), [auth.md](auth.md), [search.md](search.md) (Settings → Members), [mail-rendering.md](mail-rendering.md).

## Code map

| Concern                                  | Where                                                                                                                                                                                                                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables                                   | `src/db/schema.ts` → `workspace`, `workspaceMember`, `invite` ([auth.md](auth.md)), the link tables `mailboxWorkspace`, `calendarWorkspace`, `driveWorkspace`, `userPrefs`                                                                                                               |
| Workspace and membership ops             | `src/workspace/index.ts` → `createWorkspace`, `resolveDefaultWorkspaceSlug`, `changeMemberRole`, `transferOwnership`, `removeMember` · invites `src/invites/index.ts` → `createInvite`, `acceptInvite`, `declineInvite`                                                                  |
| Role-checked ops shared with agent tools | `src/workspace/admin.ts` → `removeWorkspaceMember`, `setWorkspaceTheme`, `saveWorkspaceTheme`, `deleteWorkspaceTheme` · `src/invites/index.ts` → `listWorkspaceInvites`, `revokeWorkspaceInvite`                                                                                         |
| Attaching an owned resource              | `src/connections/attach.ts` → `attachOwnedMailbox`, `attachOwnedCalendar`, `attachOwnedDrive`, `attachOwnedAddressBook`                                                                                                                                                                  |
| AI and per-resource policy               | `src/workspace/policy.ts` → `workspaceAllowsAi`, `resolveMailboxPolicy`                                                                                                                                                                                                                  |
| Typed routes and reserved slugs          | `src/workspace/path.ts` → `workspacePath`, `onboardingPath`, `RESERVED_MAILBOX_SLUGS`, `RESERVED_CALENDAR_SLUGS`, `RESERVED_DRIVE_SLUGS`                                                                                                                                                 |
| Page titles                              | `src/workspace/titles.ts` → `mailboxTitle`                                                                                                                                                                                                                                               |
| Landing                                  | `src/app/w/page.tsx` (default workspace) · `src/app/w/[slug]/page.tsx` (first resource, else onboarding)                                                                                                                                                                                 |
| "This workspace lacks X" chooser         | `src/workspace/gate.ts` → `getWorkspaceGateData` · `src/components/workspace-gate.tsx`                                                                                                                                                                                                   |
| Link procedures                          | `src/server/routes/workspace-{mailboxes,calendars,drives}.ts` · account-level `src/server/routes/{mailboxes,calendars,drives}.ts` · `src/server/routes/workspaces.ts`                                                                                                                    |
| Slug allocation                          | `src/lib/slug-ladder.ts` · `src/{mail,calendar,drive}/slug.ts`                                                                                                                                                                                                                           |
| Workspace AI and role on the client      | `src/components/workspace-access.tsx` → `WorkspaceAccessProvider` (set by `src/app/w/[slug]/layout.tsx`)                                                                                                                                                                                 |
| Data export                              | `src/account/export.ts` → `buildDataExport` · threads `src/ai/threads.ts` → `exportAssistantThreads` · procedure `src/server/routes/user.ts` → `exportData` · file shape `src/server/schema.ts` → `dataExportSchema` · UI `src/app/settings/account/_components/data-export-section.tsx` |

## Rules

### Resources

- **A workspace only borrows a resource; the link row carries everything per-workspace.**
  - `mailbox_workspace`, `calendar_workspace`, `drive_workspace` and `address_book_workspace` hold the per-workspace `slug` and `ai_enabled`, unique per (resource, workspace) and per (workspace, slug).
  - The mailbox link also carries `phishing_detection_enabled`, the calendar link `visible_calendar_ids` ([calendar.md](calendar.md)), the drive link `visible_root_ids` ([drive.md](drive.md)), the address-book link `visible_book_ids` ([contacts.md](contacts.md)).
- **Each kind's links are ordered by their `sort_order`, and the first is that kind's default** (`firstMailboxSlug` and its siblings, `workspaces.list` → `first*Slug`).
  - Attach appends (`nextSortOrder`); a workspace admin reorders with `workspaceMailboxes.reorder` and its three siblings, which take the full list of link ids the workspace shows and refuse a list that no longer matches it (`planOrder` in `src/connections/link-order.ts`); links it hides, such as quarantined ones, keep their relative order after them.
  - The order lives on the link rows, never in a JSON list, so it can't drift from the links that exist; the settings pages drag it through `src/components/sortable-list.tsx`.
- **Every member sees every resource linked to the workspace; a resource is hidden from a workspace by detaching it.**
  - `visibilityWhere` in `src/connections/{mailbox,calendar,drive,address-book}-store.ts` filters only by workspace and quarantine, so lookups take no user or role.
  - A link's `visible_calendar_ids`, `visible_root_ids` and `visible_book_ids` narrow what the workspace shows of a resource, for every member alike.
- **Three distinct verbs.**
  - Attach inserts a link.
  - Detach deletes a link; the resource keeps working everywhere else.
  - Delete resource deletes the row and cascades its links; whether it revokes the grant is in [connections.md](connections.md).
- **An attached resource starts with AI off** (`ai_enabled` defaults false), so attaching, from the app or an MCP tool, exposes nothing to any AI surface until a person turns it on with TOTP.
- **Mailboxes, calendars, drives and address books are equal reasons for a workspace to exist.** Mail and workflows need a mailbox; Workspace AI needs any of the four (`getWorkspaceGateData` with destination `assistant`).

### Membership

- **Every user has a personal workspace**, created at signup ([auth.md](auth.md)).
- **Losing membership drops the member's four link kinds in the same transaction as the `workspace_member` row.**
  - `removeMember` matches them through `connection.user_id`, because no FK can express "links to resources this user owns".
  - It is the only place a membership is deleted directly; user and workspace deletion reach the links by cascade.
  - It refuses to remove the last owner.
- **One owner per workspace.** Roles are `owner` / `admin` / `member`.
  - `transferOwnership` promotes the new owner and demotes the old one to `admin`; its route requires TOTP.
  - `changeMemberRole` refuses to touch the owner role.
- **Sending, listing and revoking invites, removing members and changing the theme need an owner or admin.** The checks take the caller's role (`src/workspace/admin.ts`, `src/invites/index.ts`), so `workspaces.*` and the agent/MCP tools enforce the same rule.
- **Workspace roles stay owner, admin and member**, independent of instance roles ([dashboard.md](dashboard.md)).
- **A workspace invite grants membership when the account it was sent to accepts it**, or when the invitee creates their account from it; who may invite an address with no account depends on the sign-up mode ([auth.md](auth.md)).
  - `acceptInvite` compares the signed-in account's email with `invite.email` (case-insensitive), so a forwarded or leaked link joins nobody else, and the `memberJoined` event names the right person.
  - The error does not repeat the invited address, so a stray link holder learns nothing from it.
  - An invitee may decline instead; the invite then stays as a record and stops working.

### Navigation and preferences

- **The URL slug is the source of truth for the current workspace**, so switching workspace is a navigation.
- **`user.default_workspace_slug` can go stale**, so `resolveDefaultWorkspaceSlug` re-checks membership on read.
- **User preferences live in `user_prefs`**, with no row until the first write. The one exception is `default_workspace_slug`, a Better Auth `additionalFields` entry so it rides in the session.
- **Every clock time the app shows a user follows `user_prefs.time_format` (`auto`, `12h`, `24h`; `src/lib/time-format.ts`), set under Settings › Account › Date and time.**
  - Components read it through `useTimeFormat()` (`src/hooks/use-time-format.ts`): date-fns patterns come from `timePattern` / `hourPattern` / `dateTimePattern`, `Intl` formatters get `hour12` (`useDateTimeFormat`), and helpers take the resolved `twelveHour` as an argument.
  - `auto` resolves from the browser's language (`localeUsesTwelveHour`), so en-US reads 12-hour and the e2e browser keeps today's labels.
  - The server applies it where it writes a time for the user: the print page gets the resolved clock as `clock=12h|24h` beside `tz`, and the sign-in alert reads the row (`auto` stays en-GB 24-hour there).
  - Machine-facing times stay 24-hour on purpose: workflow schedule summaries (`describeSchedule`), workflow expressions, search date parsing and what agents and MCP tools read.

### Data scope

- **Rows are keyed by the narrowest scope that is true for everyone who can see them, always with a real FK**, so a wrong scoping choice is a constraint violation at write time instead of an empty read.
  - Keyed by **mailbox** (true for anyone who can see it): the message cache with its phishing verdict (`src/mail/cache.ts`), thread summaries, unsubscribe results, labels and mailbox signatures ([mail.md](mail.md)).
  - Keyed by **user × mailbox** (personal): mutes, read later and personal signatures; drive pins are user × drive.
  - Keyed by **user × workspace** (personal): saved searches ([search.md](search.md)).
  - Keyed by **workspace**: workspace signatures and the mail footer (`workspace.mail_footer_html`, `mail_footer_enabled`).
  - Keyed by **workspace** with a principal: user workflows, whose mailbox references hang off `workflow_resource` ([workflow-graph.md](workflow-graph.md)).
- **Never add a per-user toggle over per-mailbox data.** One user's "on" would cache a verdict another user's "off" was meant to prevent, so summaries and phishing analysis run for everyone who can see the mailbox.

### Data export

- **The data export (`user.exportData`) is the account's own settings and history, never a mailbox archive.**
  - It holds preferences with the remote-content allowlist, workspace memberships (each with the name of the theme it uses), signatures (personal ones and those on mailboxes the user connected), labels, user workflows, Workspace Assistant threads and the user's own audit events (`securityActivity`, [audit.md](audit.md)).
  - Mail, events, files and contacts stay with the provider; the settings section and the file's `notice` both say so.
- **It follows ownership, not visibility.**
  - Resource links and labels come only from resources the user connected (`connection.user_id`), for all four kinds.
  - Workflows are the live `user` workflows whose principal is the user; threads are every thread whose `user_id` is the user, archived ones and threads from a workspace the user has left included.
  - A label on a mailbox another member attached belongs to that member's export.
- **It carries no credential and no instance-internal reference a reader cannot resolve.**
  - Tokens and sealed credentials never leave; workspace ids become slugs, resources are named by provider and email.
  - Workflow graphs keep the stored mailbox ids, with an id → email map beside each graph.
- **The file is versioned (`format: "metis-suite-export"`, `version`); renaming or removing a field bumps `version`.**
- **Threads carry `archived`, and their messages are TanStack AI UI messages**, the shape `assistant.threadMessages` returns.
- **The procedure is per-user rate-limited (scope `data-export`) and takes no TOTP step-up**: it changes nothing, and `appSession` already requires 2FA.

## How it works

- **Landing.** `/w` redirects to the default workspace, or to `/settings/workspaces` when there is none. `/w/[slug]` redirects to Mail when the workspace has a mailbox, else Calendar, else Drive, else Contacts, else onboarding (`onboardingPath`, the mailboxes settings page).
- **Each section root (`/m`, `/c`, `/d`, `/p`) opens what this browser last had open there** (`src/workspace/last-opened.ts`, `localStorage`, one slug per workspace and section, composite `all` included).
  - `RememberOpened` in the workspace layout records the slug from the URL. The root page lists the slugs that exist and `OpenLast` picks in the browser, because the server cannot read `localStorage`.
  - With nothing remembered, or a slug that is not in the workspace, Mail and Drive open the first link and Calendar and Contacts open `all`.
  - A link to a section goes to its root path, never to a resource it picked as the default.
  - It never reaches the server, so no record exists there of what someone was working in, and each device keeps its own. The key names no user, so `clearLocalData` clears it on every web sign-out.
- **Gate.** When the current workspace lacks what a surface needs and another workspace has it, `workspace-gate.tsx` renders an in-place chooser from `getWorkspaceGateData(userId, workspaceId, destination)`, ordered by `user_prefs.workspace_order`.
- **AI policy.** A resource reaches any AI surface only when `workspaceAllowsAi` holds (the instance LLM is on and the workspace's `ai_policy` is not `off`) and its own link has `ai_enabled`.
- **Phishing policy** resolves per mailbox link (`resolveMailboxPolicy`), and nothing runs while `phishingDetectionEnabled()` is false. The workspace's `phishing_detection_policy` is:
  - `off`;
  - `optional`: the link's `phishing_detection_enabled` decides;
  - `required`: on for every mailbox, whatever the link says.
- **Turning a policy on takes TOTP.** `ai_enabled` on for a mailbox, calendar, drive or address book, or `phishing_detection_enabled` on for a mailbox, through `setPolicy` / `setPolicyEverywhere`; and every change through `workspaces.setPolicy` (owners and admins only).
- **The data export** runs every read in parallel in `buildDataExport` and returns one JSON document; the settings section serializes it into `metis-suite-export-<date>.json` in the browser.

## Deliberate limits

- **The data export has no import.** It is a portable copy for the user, not a backup the app restores.
- **The data export leaves out the built-in workflows (scheduled sends, snoozes), workflow runs, mutes, read later, saved searches, drive pins, unsubscribes, sent invites, the mailbox caches (messages, thread summaries, phishing verdicts), AI usage and MCP clients.**
- **A resource the user connected but linked to none of their workspaces appears only through its labels**, because resource links are exported per workspace.
