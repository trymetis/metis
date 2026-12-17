# AI agents (Mastra)

The Mastra agents, `src/ops/` where every operation lives, the one tool roster every agent and MCP is built from, the workspace scope, the contexts the panel and workflow agents run in, inline references and the approval flow.
Paths are relative to `apps/web/`. See also [AGENTS.md](../AGENTS.md), [mcp.md](mcp.md), [mail-ai.md](mail-ai.md), [configuration.md](configuration.md), [e2e.md](e2e.md).

## Code map

| Concern                                   | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent registry + storage                  | `src/mastra/index.ts` → `mastra` · `src/mastra/storage.ts` → `storage` (`@mastra/libsql` on `MASTRA_DATABASE_URL`)                                                                                                                                                                                                                                                                                                                                                                                                                |
| The agents                                | `src/mastra/agents/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Chat routes                               | `src/app/api/ai/*/route.ts` (parse, session, rate limit) → `src/mastra/chat-streams.ts` → `stream*Chat` (`handleChatStream`, usage) · new assistant threads `src/mastra/memory.ts` → `createAssistantThread`                                                                                                                                                                                                                                                                                                                      |
| Every operation                           | `src/ops/`, one file per domain; `account.ts` and `instance.ts` hold the MCP-only operations · records `src/ops/records.ts` → `mailRecord`, `eventRecord`, `fileRecord`, `contactRecord` … · every record and tool output schema `src/ops/schema.ts` (client-safe) · `ops/output.ts` → `Output`, `OrFailure`, `failureOutput`                                                                                                                                                                                                     |
| The roster                                | `src/mastra/roster/tools.ts` → `TOOLS`, the table alone · `roster/entry.ts` → `tool`, the entry types, `Presenter` · `roster/keys.ts` → `ToolKey`, `toolEntry`, `keysFor`, `MCP_TOOL_MANIFEST`, `mcpToolsFor`, `isMcpToolEnabled` (all three client-safe) · `roster/fields.ts` → the shared Zod fragments, hints and texts · `roster/run.ts` → `RUN` · `roster/shapes.ts` → the record-to-tool mappers · `roster/ctx.ts` → `ToolCtx`, `resolveCtx` · `roster/build.ts` → `buildTools`, `agentTools`, `agentSurface`, `mcpSurface` |
| Tool errors                               | `src/mastra/toolkit/resolve.ts` → `withToolErrors`, `ToolRefusal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Resident tools and tool search            | `src/mastra/tool-search.ts` → `RESIDENT_TOOL_KEYS`, `workspaceResidentTools`, `workspaceToolSearch`, `sortedTools`                                                                                                                                                                                                                                                                                                                                                                                                                |
| MCP server                                | `src/mastra/mcp/server.ts` → `buildMcpServer` ([mcp.md](mcp.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Per-request scope                         | `src/ops/scope.ts` → `WorkspaceCtx`, `AgentMailbox`, `mailScopeFor` · `src/mastra/runtime-context.ts` → `AgentScope`, `resolveWorkspaceScope`, `workspaceRequestContext`, `panelRequestContext`, `principalRequestContext`                                                                                                                                                                                                                                                                                                        |
| Workflow agents                           | `src/mastra/agents/workflow-agents.ts` → `WORKFLOW_AGENTS`, `workflowWriterAgent` · the steps that call them `src/workflow/run/ai.ts` ([workflow-graph.md](workflow-graph.md))                                                                                                                                                                                                                                                                                                                                                    |
| Per-turn context injected into the prompt | `src/ai/turn.ts` → `TurnEnvelope`, `turnEnvelopeSchema` · `src/mastra/turn-envelope.ts` → `applyTurnEnvelopes` · `src/mastra/chat-context.ts` → `mailboxLabelDirectory`, the panel scope lines (`mailboxScope` …)                                                                                                                                                                                                                                                                                                                 |
| Chat step budget                          | `src/mastra/step-budget.ts` → `chatStopWhen`, `finalAnswerStep`, `searchBudget` and the limits                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Assistant threads                         | `src/mastra/memory.ts` → `workspaceMemory` · procedures `src/server/routes/assistant.ts` · UI `src/app/w/[slug]/assistant/`                                                                                                                                                                                                                                                                                                                                                                                                       |
| Inline references                         | `src/ai/references.ts` → `REFERENCE_TYPES` · `src/ai/reference-directory.ts` → `suggestReferences`, `resolveReferences` · `src/mastra/reference-legend.ts` → `referenceLegend` · composer node `src/components/agent/references/reference-node.tsx` · procedures `src/server/routes/agent-references.ts`                                                                                                                                                                                                                          |
| Tool rows and approval UI                 | `src/components/agent/agent-tool-call.tsx` → `toolCopy`, `AgentToolGroup`, `pendingApproval` · icons `src/components/agent/tool-icons.ts` → `TOOL_ICON_COMPONENTS` · names `src/components/agent/resource-names.ts` → `useResourceNames`, `namesOf` · `src/components/agent/agent-composer.tsx` → `AgentComposer` · `sendAutomaticallyWhen` in each chat panel                                                                                                                                                                    |
| Usage accounting                          | `src/ai/usage.ts` → `recordAiUsage` · `src/ai/usage-features.ts` → `AI_USAGE_FEATURES`                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Stream errors                             | `src/mastra/stream-error.ts` → `mapStreamError`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Rules

- **Every model call resolves its model for the person it runs for**: `getLlm(userId)` (`src/services/llm/user.ts`) returns their own key's models (`user_llm`) or the instance's.
  - Agents read the person from the request context (`src/mastra/llm-context.ts` → `modelFor`): the agent scope's user, or the one `llmRequestContext` sets for agents that run without a scope. A call with neither counts as nobody's, so it never uses a person's key.
  - The instance's `requireOwnKey` makes `getLlm` throw `OwnAiKeyRequiredError` for everyone but the owner; its message reaches the person as written.
  - A person picks a provider from `USER_LLM_PROVIDERS`, never a base URL: the server only connects to hosts the operator or this list names.
  - AI as a whole stays an instance switch: with the instance's LLM driver `disabled`, own keys do nothing.

### One switch

- **AI is one concept behind one switch.** Decision models count as AI exactly as the LLM does.
  - The workspace and per-resource AI switches gate every AI call, LLM and decision alike, through one check (`workspaceAllowsAi` plus the resource's `aiEnabled`, [workspaces.md](workspaces.md)).
  - Mailboxes, calendars, drives and address books use the same check.
- **Everything that depends on a database-backed setting is resolved per request** ([configuration.md](configuration.md)).
  - Every agent's `model` is a function (`() => getLlm().chat`, Mastra's `DynamicArgument`), and so are the panel and workflow agents' `tools` (`agentTools`) and both chat agents' phishing line in `instructions`.
  - Every builder takes the `Platform` (`platformPolicy()` in `src/workspace/policy.ts`: `ai`, `phishingDetection`, `decisionWorkflowNode`) and drops an entry whose `requires` flag is off; `PlatformPolicyProvider` hands the same object to the client, so the MCP settings and consent pages filter the manifest the same way.
  - The workspace agent picks one of four prebuilt `ToolSearchProcessor`s per request (`workspaceToolSearch()`): with and without `analyzePhishing`, each with and without the decision steps; filtering one would change the search index and with it the recorded prompts.
  - The decision-steps variants differ in `previewDecision` and in `DECISION_HINT`, which `withGraphHint` (`roster/fields.ts`) appends to the descriptions of `listWorkflows`, `createWorkflow` and `updateWorkflow`.

### The operations

- **Every operation lives once in `src/ops/`, and UI routes, agent tools, MCP tools, workflow step runners, trigger feeds and the built-in workflows all call it**; the `RUN` bodies and the routes are only surfaces.
  - An operation takes already-resolved primitives plus args: a `MailHandle` (`mailboxId`, `email`, `adapter`, which an `AgentMailbox`, a step's mailbox and `mailHandleOf(mail)` all provide), a `DriveSurface`, a `ResolvedCalendar` or `ResolvedAddressBook` (a list of them for listing and search).
  - Send and drafts also take the `SenderContext`; contact writes take the `workspaceId` for the list cache.
  - An operation that writes our own rows (labels, mute, read later, snooze) takes the caller's `MailScope` and scopes composite ids itself (`scopeMessage`); a route passes `context.mail`, a tool `mailScopeFor(ctx, mailbox)`.
  - A tool-only body (`listMuted`, `setLabel`, `listSignatures`) maps the core operation the route also calls (`listMutedThreads`, `setMessageLabel`, `workspaceSignatures`) to the tool's output.
- **An operation returns one full record, and each caller maps it to its own output.**
  - The records are the domain shapes the providers return (`src/ops/records.ts`): mail (`Email` plus `mailboxId`, `mailboxEmail` and plain-text `body`), thread, attachment, event (`CalendarEvent`), file (the tagged drive entry) and contact (with `addressBookId` and its primary `email`).
  - A field a provider may not send is optional or nullable; missing stays missing, and the workflow value layer fills the empty value an expression needs.
  - Routes keep their oRPC output schemas and map in the handler ([orpc.md](orpc.md)).
  - A tool's `output` is its own object schema from `src/ops/schema.ts`: the record schema when it returns the record, a smaller one when it does not; `src/ops/` never holds a tool shape's mapping.
  - The `RUN` body maps the record with the pure mappers in `roster/shapes.ts`: `toEmailSummary`, `toEntrySummary`, the 4,000-character event description and contact notes, the 8,000-character body (6,000 in the mailbox panel, through its middleware).
  - Write tools that create, update, move, rename, archive, restore, delete, send or draft return the operation's record; a delete returns the ids it deleted, and a caller that already holds the record returns that (`deletedFile` looks the file up first).
- **Side effects live inside the operation.**
  - `send` runs the before-send pass, the signature and the footer (`prepareOutgoing`) and returns the sent id and `addedBcc`.
  - Drafts add only the signature the caller chose; contact writes call `forgetBookLists`.
- **An operation file imports no agent or Mastra code**, because the workflow triggers import the operations and preflight bundles the triggers ([deployment.md](deployment.md)).
  - The triggers import `src/ops/mail.ts`, `calendar.ts`, `drive.ts` and `records.ts`. Operations that reach an agent or Mastra storage live in files no trigger imports: `summaries.ts`, `compose.ts` (smart replies, drafts, rewrite), `classify.ts`, `search.ts` (its local source lists assistant threads) and `inbox.ts` (the snooze and scheduled-send built-ins reach the step runners).
- **One label operation and one mute operation:** `labelMessage` returns `{ error }` naming every valid key for an unknown one, which tools return and steps throw; `muteThread` inserts one mute row.
- **An operation throws or returns a `Failure` (`{ error }`, typed `OrFailure`); each caller turns it into its own form.** Tools report it (`withToolErrors`, below), routes throw `fail(err)` / `adapterError(err)`, steps fail.
  - An operation over several resources returns its records plus per-resource `errors` (a mail failure keeps its `cause` so a route can rethrow it); a step throws when its one resource failed.
  - A listing takes a limit and a cursor and returns one page; workflow callers that want more pages loop (`listAll`).
- **Every record schema and every tool output schema lives in `src/ops/schema.ts`**, which re-exports `records.ts`; the records sit in their own leaf module because `src/workflow/values.ts` derives `RECORD_FIELDS` from them and `src/server/schema.ts` imports the workflow schemas.
  - An operation types its return through them (`Output<typeof schema>`, `OrFailure<typeof schema>` when it may answer `{ error }`), so an operation that drifts fails the build.
  - Every tool output is an object schema, because MCP requires an object `outputSchema`; a failure is never a variant of it.
  - Input and output are checked on every call on every surface: the builder passes `output` as Mastra's `outputSchema`, so a body whose result drifts from it at run time returns a validation error.
  - The instance System views also parse through the dashboard schemas after `withoutSecretHints`.
  - `ops/workflow.ts` takes the whole `WorkspaceCtx`, because a graph may reference several resources; its tools take no `mailboxId`, except `previewDecision`, which runs an Ask step on one mailbox's inbox.
  - A body that needs a route's mail scope builds it with `mailScopeFor(ctx, mailbox)`; `AgentMailbox` carries `mailboxes` and `isAggregate` for that ([mail.md](mail.md)).
- **Every shared tool runs the same domain function as its route, and a route's rate limit lives in that function** (`enforceRateLimit`), so a route never holds logic its tool needs.
  - The per-user bucket in `mailSession`, `calendarSession` and `driveSession` is a guard, not a route's limit, and stays in the middleware ([orpc.md](orpc.md)); tools are paced by the chat and MCP limits instead.
- **A chat route only parses, authorizes and rate-limits; everything that shapes the model request lives in `chat-streams.ts`**, so the e2e recorder sends byte-for-byte the request the UI sends ([e2e.md](e2e.md)). The same holds for `classifyMessages` and `generateSmartReplies` behind their procedures.
- **Per-request scope rides in Mastra `RequestContext`, which only the tool surfaces read.** Operations get resolved primitives.
- **Tools read request headers from `ctx.actor.headers`**, because they run during stream consumption, after the request handler returned and `next/headers` is gone.
- **Every surface takes the same arguments**, because each tool's `input` and `ctx` are written once; a surface differs only in which `ctx` ids it supplies itself (below).
- **One folder vocabulary:** `folderEnum` is `MAIL_FOLDERS`, used by every agent, MCP, and the `<@folder:key>` picker.
- **Resolver errors name every valid id**, and append the `<@…>` inline-reference hint only when `ctx.actor.kind === "session"` (an MCP client has no composer). A resolver or body that has to refuse throws `ToolRefusal`, which `withToolErrors` reports verbatim.
- **Role checks live in the shared function, which takes the caller's role** (`ctx.workspaceRole` on the tool path); the rule is in [workspaces.md](workspaces.md).
- **Personal rows are keyed by the calling user (`ctx.userId`)**: mutes, read-later, drive pins.

### The roster

- **Every agent and MCP tool is one entry in `TOOLS` and one body in `RUN`, under the same key.**
  - `TOOLS` (`roster/tools.ts`) holds everything but the body: `allowedAgents`, `sensitive`, `label`, `description`, `requires`, `ctx`, `input`, `output`, and the `mcp` and `ui` blocks. The file holds the table and nothing else; what is derived from it lives in `roster/keys.ts`.
  - Each entry spells out its own `allowedAgents` array and `mcp` block, so who gets a tool reads off the entry itself.
  - All three files are client-safe: the consent page, the MCP settings, the audit list, the chat UI and `server/schema.ts` (types only) read them.
  - `RUN` (`roster/run.ts`, server-only) holds the bodies, each an operation call plus the mapping to the tool's `output`, and optional per-agent middleware.
  - `RUN` is typed `{ [K in ToolKey]: RunEntry<K> }`, so a missing, extra or mistyped body, or one whose result drifts from `output`, fails the build.
- **Each entry is written through `tool()`, whose conditional types turn the entry rules into compile errors.**
  - `ui` exists exactly when a chat agent is in `allowedAgents`, and `ui.approval` exactly when `sensitive` is true; `mcp` exists exactly when `mcp` is listed; a `sensitive` tool that lists a workflow agent does not compile.
  - `tool()` also derives the entry's `present` (`Presenter`): the `ui` functions behind a parse of the raw call against the entry's own schemas, which the client calls.
- **`allowedAgents` is the one list of who gets a tool**: the five chat agents, the four workflow agents and `mcp`. It is the only guard against a write reaching a workflow agent, which today gets reads only.
- **`sensitive` is the one gate**: approval on every chat agent, off by default for MCP clients, and a hand-written `ui.approval` text.
- **Two kinds of argument.** `input` is always written by the model; `ctx` holds the ids that resolve to objects (`workspaceId`, `mailboxId`, `driveId`, `calendarAccountId`, `addressBookId`, `memberId`).
  - Each surface supplies the `ctx` ids it knows; every declared `ctx` id it does not supply becomes a model argument of that tool, placed before `input`.
  - `resolveCtx` turns each id into its object inside the surface's `WorkspaceCtx` (a supplied id included) and refuses with every valid id. An optional id that is absent resolves to `undefined`, and the body decides: `searchMail` searches every mailbox, `getEvent` falls back to the only calendar account (`soleCalendar`) or refuses with the list.
- **One description per tool, written for every agent**: the facts both surfaces need, no `<@…>` reference hints (the workspace agent's instructions explain references once), nothing that implies a person approves the call. `label` is shared; `mcp.summary` is the short text in the MCP picker and on the consent page.
- **Never rename a tool key.** `searchContacts` kept its key when it moved from mail history to saved contacts (`src/ops/contacts.ts`): it takes no `mailboxId` and searches the visible books of AI-enabled address books. MCP names are on the wire to external clients and are the JSON keys inside `mcp_client.capabilities.tools`, so a rename strands stored prefs.
- **The AI's own guards are human-only, and no tool lists hidden resources.** AI switches, calendar visibility, drive roots, sharing, detaching, joining a workspace, MCP client settings, member roles, workspace invites and anything behind TOTP have no tool.
- **`ui.icon` is an icon name, mapped to its lucide component in the client (`TOOL_ICON_COMPONENTS`).** `lucide-react` calls `createContext` when imported, which the `react-server` build of React that the worker and preflight run under does not have.

### Agents and scope

- **The workspace agent is scoped across every connected mailbox, calendar, drive and address book in the workspace, and carries every tool that lists it**; its gate, shell and prompt say so too.
  - `analyzePhishing` (`requires: "phishingDetection"`) and `previewDecision` (`requires: "decisionWorkflowNode"`) drop out when their platform flag is off, on every agent and on MCP alike.
- **The workspace agent's tool list stays byte-identical for identical turns.** `ToolSearchProcessor` appends loaded tools in an order that varies between runs, so `sortedTools` runs after it and sorts by name; prompt caching and the e2e replay depend on it.
- **A thread's pin is `metadata.pinnedAt`, an ISO time or `null`** (`assistant.pinThread`): Mastra's `updateThread` merges metadata, so unpinning writes `null` rather than dropping the key, and `ownsThread` still finds `metadata.workspaceId`. `listThreads` puts pinned threads first, then the rest by recency.
- **Assistant threads are personal.** `resourceId` is the user id and `metadata.workspaceId` the workspace; `ownsThread` checks both in every `assistant.*` procedure and in the chat route before it streams.
- **Deleting an account or a workspace deletes its threads (`deleteAssistantThreads`)**, because the Mastra database has no cascade.
- **The data export reads every thread of the user through `exportAssistantThreads`** ([workspaces.md](workspaces.md)).
- **Every agent runs on one `AgentScope` in the request context: a `WorkspaceCtx` and the `ctx` ids the surface supplies** (`runtime-context.ts`).
  - The workspace agent's scope is the whole workspace with `workspaceId` supplied.
  - A panel agent's scope is narrowed to the page (`panelRequestContext`): the page's AI-enabled mailboxes, calendar accounts, drives or address books, with that resource's id supplied when the page shows one.
  - On `/m/all`, `/c/all`, `/d/all` and `/p/all` no resource id is supplied, so the model passes it; panel tools are built per request, because the input schema depends on what is supplied.
  - The chat route adds one system line naming the resources in view and their ids (`chat-context.ts`), and says when the tools already act on one.
- **Composite ids never reach an agent.** Every agent addresses mail as a `mailboxId` plus a bare id and files as a `driveId` plus a bare `fileId`, resolved into that mailbox's adapter or that drive's surface (`driveSurfaceFor`, so root visibility applies).
  - The turn envelope carries each email's `mailbox-id` and each file's `drive-id`, and `applyTurnEnvelopes` strips the composite prefix the aggregate views put on the id; the drive panel sends the aggregate folder as `folderId` plus `folderDriveId`.

### Step budget

- **Every chat agent sets `defaultOptions.stopWhen` to `chatStopWhen` and never `maxSteps`**, because Mastra stops a run after 5 steps when a call passes neither.
  - `chatStopWhen` counts work steps (any step that is not only `search_tools` calls) and all steps, each against its own limit; steps Mastra marks `retry` count toward neither.
  - Steps are typed as the AI SDK v5 `StepResult` Mastra bundles (`ProcessInputStepArgs["steps"]`), never the app's `ai` package: the loop hands `stopWhen` its own step objects, processors a `DefaultStepResult`, and a resumed run steps rebuilt from its JSON snapshot. Tool calls are read from `content` (`tool-call` parts), the one field all three carry; `toolCalls` is a getter the snapshot drops.
  - The agent default also covers the approval resume, since `agent.resumeStream` merges `defaultOptions`; a call that passes its own `maxSteps`, like the workflow Agent step, overrides it.
- **A chat turn always ends in an answer.** `finalAnswerStep` turns the step before either limit into `toolChoice: 'none'` with a system reminder to answer now, so a run never stops on a tool call.
- **The workspace agent's tool searches have their own budget.** Once a turn has made the limit's worth of `search_tools` calls, `searchBudget` removes `search_tools` from the step's tools and tells the model to work with what is loaded.
  - It runs after `workspaceToolSearch()`, which adds `search_tools`, and before `sortedTools`.

### Workflow agents

- **A workflow's Agent step runs one of `WORKFLOW_AGENTS` (mailbox, calendar, drive or workspace) with read tools only**: only reads list `workflow-mailbox`, `workflow-calendar`, `workflow-drive` or `workflow-workspace` in `allowedAgents`, so the agent cannot send, change or delete anything, and needs no approval.
- **A background agent runs on a request context built from the run's principal, not from a request** (`principalRequestContext`).
  - It carries no request headers and applies the same AI policy as a chat: a mailbox, calendar or drive with AI off yields no context, and the step blocks.
  - The mailbox, calendar and drive agents get a `WorkspaceCtx` narrowed to the run's one resource, whose id is supplied; the workspace agent's comes from `resolveWorkspaceScope` with the actor `{ kind: "workflow", runId }`.
- **A workflow agent's turn is synthetic**: its instructions say it is unattended, may not ask questions, can only read and must treat mail, events and files as data; the task carries the run's time and time zone and the item. It has no memory and no tool search.

### Approval

- **Approval gates every write that cannot be quietly undone.** The `sensitive` entries in `TOOLS` are the list; the builder sets `requireApproval` from it on every chat agent.
  - Writes that send, retry a send, cancel, delete, unsubscribe or change the workspace take it, as does every workflow, calendar, drive (pins included) and contact write.
  - Reversible personal writes run without it: snooze, mute, read later, labels, `archiveEmail`.
- **Every approval-gated tool has its approval text in its entry (`ui.approval`)**: a title and detail lines written from the real arguments, with ids shown as names (`Names`, which falls back to the id).
- **At most one approval is ever pending.** Mastra runs a step's tool calls one at a time whenever any registered tool needs approval, as every chat agent's roster does, and the first gated call suspends the run before the rest of the step starts; answering resumes the step, so a later gated call asks next.
- **A pending approval shows as a card above the chat composer, never in the transcript** (`AgentComposer`, which all five chat panels use, fed by `pendingApproval`).
  - The card is inset from the composer's edges and rests on its top border; it shows the approval title, its detail lines and the call's arguments as labelled fields (`describeFields`), with **Decline** and **Approve** at its bottom right.
  - Ctrl/⌘ Enter approves while the composer is empty and submits the decline with reason while it holds text, in every panel (the Workspace Assistant's editor would otherwise take it as a line break); Escape declines unless the focused field holds text. Neither acts while focus is in another text field, so the search dialog keeps its own Ctrl/⌘ Enter. A bare Enter never approves, because send, delete and move cannot be undone.
  - Ids never show raw: `mailboxId`, `driveId`, `calendarAccountId`, `addressBookId` and `memberId` resolve to their names (`src/components/agent/resource-names.ts` → `useResourceNames`).
  - A path-like id shows as its path, a list of ids (`ids` included) or of records as a count, and any other id is left out.
  - Text sent while an approval waits declines it with that text as the reason, which reaches the model; the send button reads **Decline with reason** while the composer holds text.
- **A section shows no AI toggle, panel or `a` chord while AI is off for the place being viewed** (`src/components/agent/use-agent-available.ts` → `useAgentAvailable`: the platform switch and the scope policy); there is no disabled-panel state.
- **The four section panels are one component, `AgentPanel` (`src/components/agent/agent-panel.tsx`), each section passing a config** (`mail-agent-panel.tsx`, `calendar-agent-panel.tsx`, `drive-agent-panel.tsx`, `contacts-agent-panel.tsx`): its chat route (`/api/ai/chat/<section>`), the turn envelope, what can be attached, how a drag becomes an attachment and what reloads when a turn finishes.
  - Every panel reloads its own view after a turn, since the agent may have changed what the view shows; Mail refetches the loaded message lists (`refetchMailLists`), so rows the agent deleted leave, plus Read later and the label map.
  - Every panel takes drops: Mail emails and Calendar events through their existing drags, Drive entries and Contacts rows through `AgentDragContext` (`src/components/agent/agent-drag-context.tsx`), which their shells mount and whose rows are draggable only while the panel is open, by pointer only so Enter still opens a row.
  - Clear chat is the header's own button in every panel.
- **The section panels head with one line: a sparkle and the scope's name** (`AgentPanelHeader`, `use-scope-name.ts` → `useAgentScopeName`), such as the mailbox address or "All inboxes", and each section's toggle is `AgentToggle`, the last item of the section's header.
- **Consecutive tool calls show as one collapsed row group** (`AgentToolGroup`): the latest call stays visible, and each row opens to its arguments and result.
  - A row's icon and text come from the entry's `present` (`ui.running` while it runs, `ui.done` after); a call whose arguments or result do not parse, or a tool not in `TOOLS`, shows its label or name.
  - Tool search's own calls (`search_tools`, `load_tool`) never show; they are how the agent finds tools, not actions on the user's data (`isInternalTool`).
- **Suggestion chips show only before a chat's first message**; once a thread has started, the composer stands alone.

### References

- **An inline reference is a hint**: it saves a listing call and never narrows what may be read. Access is still workspace membership plus per-resource AI policy.
- **Reference resolution is the authorization check.** `reference-directory.ts` filters by `policy.ai` and validates every id against the caller's scope, and the tool boundary checks again.

### The AI SDK version

- **`ai` and every `@ai-sdk/*` package in `package.json` are pinned exactly, to the releases that depend on the `@ai-sdk/provider` and `@ai-sdk/provider-utils` versions `@mastra/core` pins as `@ai-sdk/provider-v7` and `@ai-sdk/provider-utils-v7`.**
  - Mastra types agent models against its own pinned copy, so a newer provider whose `LanguageModelV4` widened (a new finish reason) fails `tsc` on every agent's `model` and on `workspaceMemory`.
  - A caret range lets the lockfile keep a newer release than the floor, so the pins carry no `^`.
  - Bump the set when a Mastra release moves its pin: read `dependencies` of the new `@mastra/core`, then pick each package's newest release on that provider version.

## How it works

- **The chat agents.** The four panel agents run the shared tools that list them on the page's narrowed scope.
  - `mailboxAgent`: stateless chat at `/api/ai/chat/mail`. Each turn carries a `MailTurnEnvelope` (the open folder and the emails in view), and the route adds the mailbox scope line and the label directory (`mailboxLabelDirectory`).
  - `calendarAgent`: stateless chat at `/api/ai/chat/calendar`, on the page's calendar accounts with AI on; writes go through `assertWritable`, so a hidden calendar is unreachable.
  - `contactsAgent`: stateless chat at `/api/ai/chat/contacts`, on the page's address books with AI on; reads and writes go through `src/contacts/aggregate.ts`, so a hidden book is unreachable. Each turn carries a `ContactsTurnEnvelope` with the attached contacts.
  - `driveAgent`: stateless chat at `/api/ai/chat/drive`, on the page's drives with AI on, each reached through `driveSurfaceFor` ([drive.md](drive.md)).
  - `workspaceAgent`: persistent chat at `/api/ai/chat/workspace` with `@mastra/memory`, rendered at `/w/[slug]/assistant`.
- **The other agents** return JSON in a requested schema: `drafterAgent` (reply drafts in `src/server/routes/ai.ts`, smart replies in `src/mail/smart-replies.ts`), `summarizerAgent` and `classifierAgent` ([mail-ai.md](mail-ai.md)).
  - `workflowWriterAgent` serves the workflow AI steps and fills their declared fields through `structuredOutput`.
- **Models.** Each agent runs on one `getLlm()` slot from `src/services/llm`, rebuilt on the first call after the LLM section changes: the four chat agents and the workflow agents on `chat`, `drafterAgent` on `smartReply`, `summarizerAgent` on `summary`, `classifierAgent` on `classifier` ([configuration.md](configuration.md)).
- **Streaming.** Chat routes stream via `handleChatStream` → `createUIMessageStreamResponse` into the AI SDK's `useChat`; the UI is AI Elements (`src/components/ai-elements/*`) on Base UI shadcn ([ui.md](ui.md)).
  - Each chat route validates the posted messages with `parseUIMessages` (`src/ai/messages.ts`, the AI SDK's `safeValidateUIMessages`) and answers 400 when they do not validate; stored threads read back through it too.
- **Resident vs searchable tools.** Only `RESIDENT_TOOL_KEYS` are always loaded; the rest load through `workspaceToolSearch` (Mastra's `ToolSearchProcessor`), and both are built by `buildTools` on the workspace surface. The workspace agent's instructions name only the resident tools and the capability areas.
- **Building a tool** (`buildTool`). Per key it creates one `createTool`: the key as id, the description resolved against the `Platform`, `input` plus the unsupplied `ctx` ids as `inputSchema`, and `requireApproval` from `sensitive` on a chat agent.
  - Its `execute` resolves the `ctx`, then runs the agent's middleware and the body inside `withToolErrors`.
  - On a chat or workflow agent the `outputSchema` is the output or a failure, and a failure is an `{ error }` result the model reads.
  - On MCP the `outputSchema` is the output itself, and a failure comes back as an `isError` result ([mcp.md](mcp.md)).
- **Cross-drive search.** `searchFiles` without a `driveId` searches every drive (`searchAcross`), like `searchMail`.
- **The workspace scope is one builder for two callers.** `resolveWorkspaceScope(session, actor)` checks `workspaceAllowsAi`, loads mailboxes, calendars, drives and address books (all `aiEnabled`-filtered) and a lazy members loader, and returns the `WorkspaceCtx` both the assistant and MCP run on.
  - `actor` is `{kind:"session", headers}`, `{kind:"mcp", clientId}` or `{kind:"workflow", runId}`: the only difference, and the only reason an operation may know which surface called it.
- **Inline references.** The assistant's composer is a TipTap editor whose atom nodes `renderText` to `<@type:id>`, so `editor.getText()` is the wire format.
  - Multi-part ids are packed `a|b|c`; `<@file:driveId|fileId>` resolves through that one drive's surface, so root visibility applies, and `<@addressbook:addressBookId|bookId>` and `<@contact:addressBookId|bookId|contactId>` resolve only in a visible book.
  - `referenceLegend` turns the tokens into a system block naming exact tool arguments; an unresolvable id is listed UNRESOLVED and degrades to literal text in the transcript.
  - The `@` picker stays closed while `agentReferences.suggest` is rate-limited: `reference-composer.tsx` records the wait and its suggestion's `allow` refuses to start until it passes, so `@` is typed as plain text instead of opening an empty picker.
  - Chips also open things in the UI: a `<@member:id>` chip opens a view-only member panel beside the assistant chat (`MemberPreview`), a `<@contact:…>` chip opens the contact in the Contacts section, an `<@addressbook:…>` chip opens nothing, and the search dialog's "Ask the assistant" prefills a new chat with a chip ([search.md](search.md)).
- **Approval flow.** A gated tool emits `approval-requested` with `approval.id = "${runId}::${toolCallId}"`. The client's `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses` resubmits once every approval is answered, and `handleChatStream` resumes the run through `agent.resumeStream`.

## Deliberate limits

- **No `uploadFile` or `shareFile` tool**: an upload tool would push bytes through the server, and a public-link primitive is a one-call exfiltration of a whole drive.
- **No tool for credentials or sessions, for resolving an unconfirmed send ([workflow-runs.md](workflow-runs.md)), for smart replies (the model writes its own replies), or for the workspace logo (an image upload).**
- **The mailbox, calendar, drive and contacts agents are stateless**: the client sends the conversation each turn.
