# Mail — sessions, adapters and providers

How a mail request reaches a provider: `MailSession`, the `MailAdapter` interface and its providers, the `all` aggregate mailbox, drafts, signatures and the workspace footer, personal mail state and undo send.
Paths are relative to `apps/web/`.
See also [AGENTS.md](../AGENTS.md), [gateways.md](gateways.md), [mail-ai.md](mail-ai.md), [mail-rendering.md](mail-rendering.md), [servers.md](servers.md), [workflow-graph.md](workflow-graph.md), [orpc.md](orpc.md).

## Code map

| Concern                                             | Where                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session (user → workspace → mailboxes → fresh auth) | `src/mail/session.ts` → `MailSession`, `MailScope`, `scopeMessage`, `mailboxIds`, `sendingMailbox`, `forSender` · middleware `src/server/middlewares/mail-session.ts`                                                                                                                                                                                                            |
| Adapter interface + factory                         | `src/mail/adapter.ts` → `MailAdapter`, `MailChanges`, `getMailAdapter` · rows that follow a move `src/mail/moves.ts` → `followMoves`, `carryMessageRows`, `MESSAGE_ROWS`                                                                                                                                                                                                         |
| The `all` mailbox                                   | `src/mail/aggregate.ts` → `getAggregateAdapter`                                                                                                                                                                                                                                                                                                                                  |
| Providers                                           | `src/mail/providers/gmail.ts` → `gmailMail` · `microsoft.ts` → `microsoftMail` · `zoho.ts` → `zohoMail`, `detectRegion`, `loadAccount` · `imap.ts` → `imapMail` · `imap-pool.ts` → `withImap`, `lockMailbox`, `SEARCH_FOLDERS`, `retireImapServers` · IMAP body charsets `src/mail/charset.ts` → `decodeBody` · `gateway-client.ts` → `gatewayMail` ([gateways.md](gateways.md)) |
| Procedures                                          | `src/server/routes/mail/` (one file per area) · sender choice `src/server/routes/mail/sender.ts` → `resolveSender`                                                                                                                                                                                                                                                               |
| Message cache, summaries cache                      | `src/mail/cache.ts` → `cacheMessage`, `getThreadSummary` ([mail-ai.md](mail-ai.md))                                                                                                                                                                                                                                                                                              |
| Unsubscribe                                         | `src/mail/unsubscribe.ts` → `parseUnsubscribeHeader` · `src/mail/subscriptions.ts` → `scanSubscriptions`, `unsubscribeSenders` · table `mailUnsubscribe`                                                                                                                                                                                                                         |
| Personal state                                      | `src/mail/mute.ts`, `src/mail/read-later.ts` · tables `mailMute`, `mailReadLater` in `src/db/schema.ts`                                                                                                                                                                                                                                                                          |
| Mail list state (client)                            | `src/mail/mail-cache.ts` → `useMailList`, `useReadLaterList`, `refreshMailListHead`, `refreshReadLaterList`, `holdRemoved`, `setCachedLabels`, `mutedThreads`, `readLater` · `src/store/mail-store.ts` → `listTabs`, `selectedView`, `submittedSearch`, `updateEmail`, `removeEmail`, `removeEmails` · `src/lib/in-order.ts` → `inOrder`                                         |
| Custom labels, contacts, raw source                 | `src/mail/custom-labels.ts` · `src/mail/contacts.ts` → `suggestContacts` · `src/mail/raw.ts` → `rawText`                                                                                                                                                                                                                                                                         |
| Signatures and the footer                           | `src/mail/signatures.ts` → `composeSignatures`, `saveSignature`, `setMailFooter`, `finishOutgoing` · `src/mail/signature-markup.ts` · table `mailSignature` · procedures `src/server/routes/mail/signatures.ts`, `workspace-signatures.ts`                                                                                                                                       |
| Signature UI                                        | composer node `src/app/w/[slug]/m/[mailbox]/_components/signature-block.ts` · settings `src/app/w/[slug]/settings/signatures/` · sanitizer `src/lib/sanitize-html.ts` → `sanitizeSignatureHtml`                                                                                                                                                                                  |
| Composer and drafts                                 | `src/app/w/[slug]/m/[mailbox]/_components/compose-dialog.tsx` → `ComposeDialog` · `src/store/compose-store.ts` → `useComposeStore` (`open`, `openDraft`, `close`, `finish`), `composePayload`                                                                                                                                                                                    |
| Undo send                                           | `src/store/undo-send-store.ts` → store action `startSend` · `src/components/undo-send-toast.tsx`                                                                                                                                                                                                                                                                                 |
| Body rendering, labels                              | `src/mail/render/` ([mail-rendering.md](mail-rendering.md)) · `src/mail/labels.ts` ([mail-ai.md](mail-ai.md))                                                                                                                                                                                                                                                                    |
| Workspace search over mail                          | `MailAdapter.searchAst` in every provider · `src/mail/search.ts` → `searchMail` ([search.md](search.md))                                                                                                                                                                                                                                                                         |
| Opening a message after navigating                  | `src/mail/pending-open.ts` → `stashPendingOpen`, `takePendingOpen` (read by `src/app/w/[slug]/m/[mailbox]/[folder]/_components/folder-view.tsx`)                                                                                                                                                                                                                                 |
| Provider list                                       | `src/connections/types.ts` → `CONNECTION_PROVIDERS`                                                                                                                                                                                                                                                                                                                              |

## Rules

### Sessions and ids

- **Routes use `context.mail.adapter`.** The session already holds the right adapter, aggregate or single ([orpc.md](orpc.md)).
- **Mail domain functions take a `MailScope`, the session fields they read.** `MailScope` is user, workspace, role, adapter, resolved mailboxes and `isAggregate`.
  - A procedure passes its session; an agent tool passes `mailScopeFor(ctx, mailbox)` ([ai-agents.md](ai-agents.md)).
- **Composite ids never reach our DB.** Every `(mailboxId, messageId)` write goes through `scopeMessage(mail, id)`, whose branded `ScopedMessage` stops a composite id double-keying any mailbox-keyed table.
  - Reads use `mailboxIds(mail)` and re-compose ids on the way out when `mail.isAggregate`.
- **Writes are scoped by `mailboxIds(mail)` (mailbox rows) or `mail.mailboxes[].linkId` (workspace-link rows).** Server components pass route params; oRPC procedures take the slugs from their own validated input.
- **The aggregate adapter never guesses a sender.** `sendMessage` and draft writes throw on it, so those paths take an explicit `fromMailboxSlug` (the compose From picker, also carried on undo-send state).
- **Background behavior runs only in the workflow engine** ([workflow-runtime.md](workflow-runtime.md)); an inbox fetch triggers nothing.

### Moves

- **A move returns the message's new id, and callers keep it.**
  - `archiveMessage` and `restoreMessage` return the id after the move: IMAP reads the new UID from `COPYUID` and encodes `[folder, uidvalidity, uid]`; Zoho re-encodes `[folderId, messageId]` with the destination folder; Graph returns the moved message; Gmail and the gateways keep the id.
  - `deleteMessage` returns the id in Trash, or `null` when the message is gone for good (IMAP from Trash, the gateways always).
  - `updateDraft` returns the draft's id after the update (IMAP and Zoho replace the draft; Zoho creates the new draft before deleting the old one, so a failed save never loses it).
  - The workflow archive, restore and delete steps pass the new id downstream, and the agent/MCP `archiveEmail`, `restoreEmail`, `deleteEmails` and `updateDraft` return it (`src/ops/mail.ts`), so a later call never targets a moved message.
  - Trashing one message uses `deleteMessage` and several use `batchDelete`; marking one read uses `markRead` and several `batchMarkRead` (`trash` and `markRead` in `src/ops/mail.ts`).
  - Star and mark read return nothing; the caller holds the state it set.
- **`getMessage` returns the whole message on every provider: the envelope a list row carries (sender, recipients, subject, date, flags) plus the body**, so the message view, the assistant's and MCP's `getEmail`, the mail cache and every other caller get the same fields.
  - Gmail builds the envelope from its `format=full` headers, Graph selects `LIST_SELECT` with the body, Zoho reads `/details` beside `/content`; IMAP and the gateways already parse both.
  - Graph's envelope leaves out `folder`, because a message read by id does not say which well-known folder holds it.
- **List rows read by id use `getEnvelopes(ids)`, never `getMessage`**, so a label or Read later page downloads no bodies.
  - Gmail serves them from the envelope cache (`readEnvelopes`); Graph sends one `$batch` of `LIST_SELECT` reads per 20 ids; IMAP fetches each folder's UIDs in one `FETCH`; Zoho reads `/details` per id; the gateways read each message.
  - An id the provider no longer has is left out, never an error; the aggregate adapter groups ids by mailbox and leaves out a mailbox whose read failed.
  - IMAP envelopes carry no snippet, as on its folder lists.
- **`getMessage` returns the attachments its read already fetched**, so reading a message is one provider call: Gmail collects them from its `format=full` payload, IMAP and the gateways from their own parse.
  - Graph and Zoho leave `attachments` out; the `getMessage` operation (`src/ops/mail.ts`) calls `listAttachments` only when the provider left them out and the message does not say it has none, and callers that need no attachments (the message view, the agent's `getEmail`) pass `lookupAttachments: false`.
- **`changes` is the one optional adapter method: a change cursor over one folder for workflow feeds** ([workflow-graph.md](workflow-graph.md)).
  - Gmail reads history from a `historyId` (messages added or labelled into the folder); a 404 means the id expired.
  - Microsoft reads a messages delta filtered to mail received from the first call on; a 410 means the token expired.
  - IMAP keeps `uidvalidity:uidnext` and searches UIDs from it; a changed `uidvalidity` expires it.
  - It answers `null` where a folder has no cursor (Gmail archive, starred on Microsoft and IMAP) and the feed lists instead; Zoho and the gateways leave it out.
- **A message's own rows follow it when a move changes its id.** `getMailAdapter` wraps every adapter in `followMoves`, which re-keys the `MESSAGE_ROWS` tables (`mail_label`, `mail_read_later`) after `archiveMessage`, `restoreMessage`, `deleteMessage` and `batchDelete`.
  - So an IMAP or Outlook message archived and restored keeps its AI label (which the summarizer prompt carries) and its read-later mark.
  - `batchDelete` returns the ids that changed (old → new): IMAP from `COPYUID`, Graph from each batched `move` to Deleted Items (the same move `deleteMessage` makes), Zoho by re-encoding each id with the Trash folder; Gmail and the gateways keep their ids and return none.
  - A failed re-key logs `[mail]` and leaves the move, which already happened at the provider, in place.
- **A failed mail action is reported, never swallowed** (`src/mail/failed-action.ts` → `reportFailedAction`): the row, toolbar, selection bar and shortcut handlers show the server's message as a toast, undo their own optimistic star or read change, and refetch the lists; `removeEmail` and `removeEmails` in the mail store report the request they hold.
  - Opening a message marks it read quietly, since the reader did not ask for that change and the reading pane already shows a message that is gone.
- **An IMAP action that changed nothing is an error, never a success** (`src/mail/providers/imap.ts`).
  - A server answers OK to a `UID MOVE` or `UID STORE` that matches no message, so every move, archive, restore, delete, star and mark read first searches for its UIDs; a single message that is gone throws `MessageGoneError` (`src/mail/gone.ts`, status 404).
  - imapflow's `messageMove`, `messageFlagsAdd`, `messageFlagsRemove` and `messageDelete` return `false` on a NO without throwing, so each `false` throws.
  - A batch (`batchDelete`, `batchMarkRead`) acts on the messages still there and then throws `messagesGone` (an `ItemsGoneError`, `src/lib/errors/items-gone.ts`) with the count, carrying the moved ids so `followMoves` still re-keys their rows; `base` answers it as `CONFLICT`, and `sanitizeError` passes its text to agents and workflows. The aggregate adapter sums its mailboxes' counts, and a mailbox that failed for any other reason fails the whole call (`runGrouped`), so the count never claims work a failed mailbox did not do.
  - Without UIDPLUS there is no `COPYUID`, so a move reads each message's Message-ID first and finds it in the target folder afterwards (`locateMoved`); a single move whose message cannot be found there says so.
  - Deleting a draft that is already gone is not an error, since the draft is gone either way.
- **A missing IMAP message is an error**: `getHeaders` throws "Message not found" like `getMessage`, so a stale id is never read as a message without headers.
- **IMAP decodes each text body by its own charset** (`src/mail/charset.ts` → `decodeBody`), because imapflow's `downloadMany` undoes only base64 and quoted-printable and hands back the part's original bytes.
  - The label comes from the part's MIME headers, else from the body structure; a body with no label, or a label nothing knows, reads as UTF-8 when its bytes are valid UTF-8 and as Windows-1252 otherwise.
  - `TextDecoder` decodes every WHATWG label (ISO-2022-JP among them); iconv-lite decodes the labels it refuses, such as `cp936`, `utf-7`, `cp850` and `ibm437`.
  - Under a single-byte label (US-ASCII, ISO-8859-x, Windows-125x, KOI8, the DOS code pages), bytes that are valid UTF-8 read as UTF-8: older mail programs send UTF-8 labelled Latin-1, and real Latin-1 text with accents is almost never valid UTF-8. Multibyte labels always decide.
  - A message with no body structure is parsed whole by PostalMime, which follows the gateways' rule ([gateways.md](gateways.md)).
  - Gmail's `format=full` returns text parts already converted to UTF-8, and Graph and Zoho return text as JSON strings, so only IMAP decodes charsets itself.
  - A `format=flowed` plain-text part is joined back into paragraphs after decoding (`libmime.decodeFlowed`, with `delsp=yes` honoured), because `downloadMany` skips imapflow's flowed step.
- **`getRaw` returns the message's original bytes on every provider**, and each use converts them itself, so no byte is lost before parsing.
  - Print and View original hand the bytes to PostalMime, which decodes each part by its own charset; **Download original** and the agent's `.eml` blob send them unchanged; phishing checks send them as base64.
  - Text views (`mail.messages.getRaw`, the agent's `getRawEmail`, the Zoho and gateway header readers) decode them once with `rawText`: UTF-8 when the bytes are valid UTF-8, Windows-1252 otherwise.
  - Graph's `$value` and the gateway and Zoho raw endpoints are read as bytes; Zoho's JSON-wrapped answers carry the message as text, so those are re-encoded as UTF-8.

### Personal state and the list

- **Mute and read later are personal rows with no provider write**, keyed user × mailbox.
- **The list's tab lives in `mail-store` (`listTabs`, keyed workspace/mailbox/folder).** `FolderView` mounts `EmailList` in a different tree with and without an open message, and the remount must keep the tab rather than fall back to Primary, which hides transactions.
- **A custom label's color is a palette name or a `#rrggbb` hex** (`customLabelColorSchema`).
  - A palette name resolves to the `--label-custom-*` tokens of the current theme; a hex is the mark as-is, and chip text takes its hue at the theme's `--label-custom-text-l` lightness (`customLabelColor`), so any pick stays readable in light and dark.
  - Labels exist only in Metis, so no provider palette limits the colors.
  - Mailbox colors hash over the fixed eight-color list in `src/lib/palette.ts` (`paletteMark`, `paletteText`), shared with calendars that have no provider color, so a new label color never recolors a mailbox or a calendar.
- **Editing a custom label changes its name and color, never its key** (`updateCustomLabel`), because label rows and workflows store the key.
- **The list, its search results, labels, mute and read later live in the TanStack Query cache** (`mail-cache.ts`); `mail-store` keeps only UI state and the `updateEmail` / `removeEmail(s)` actions, which write into every cached list and search result.
  - `useMailList` pages `messages.list` with `useInfiniteQuery` (staleTime `Infinity`); polling and re-entering a folder fetch the first page and merge it in (`refreshMailListHead`), so loaded pages stay.
  - The merge puts each new message where the refreshed page has it (`mergeHead`), never simply on top: a mailbox that answers late, one added to the workspace, or mail leaving a full first page all bring in older messages.
  - It keeps the provider's order instead of sorting by date, because Gmail's and IMAP's dates come from the sender's `Date` header, which can be wrong; the date only places a message among rows the refreshed page does not have.
  - Such a refresh can stretch the first page into the next one, so `uniqueEmails` drops the repeats.
  - The list polls every 5 minutes (`MAIL_POLL_MS`), because each tick is a provider list call per mailbox; the header's **Refresh** runs the same refresh at once (a search or a filtered tab refetches its own list) and pushes the next tick back (`markRan`).
  - Other readers of the list (shortcuts, agent panel, detail) observe the cache without fetching (`useCurrentEmails`); `selectedView` tells them whether the folder list or the read-later list is showing.
- **The unread badge on Inbox is the provider's own count of the inbox, never a count of loaded rows** (`MailAdapter.inboxUnread`, `mail.messages.unreadCount`, `useInboxUnread` in `mail-cache.ts`).
  - Gmail reads the `INBOX` label's `messagesUnread`, Graph the inbox folder's `unreadItemCount`, IMAP the length of `SEARCH UNSEEN`, because `STATUS` is not meant for the mailbox a connection has selected and the pool keeps the inbox selected.
  - Zoho documents no unread count and the gateway contract has none, so both leave `inboxUnread` out: the procedure answers `null`, no badge shows and All inboxes leaves them out of its sum.
  - The browser asks per mailbox and sums All inboxes itself, so a mailbox that fails or is slow holds back no other, and the sidebar and the mailbox switcher share one cached count.
  - The sidebar refreshes the mailboxes on screen every 5 minutes (`UNREAD_REFRESH_MS`), on **Refresh**, when the list brings in a new unread message, and after each request that can change it (`thenRefreshUnread`). A new client action that reads, moves or deletes mail wraps its request in it.
  - The switcher asks only when it opens, and only for counts older than `UNREAD_REFRESH_MS`.
  - It counts messages of the whole inbox, so it can exceed the unread rows shown: Primary hides labels, muted conversations are hidden and rows are conversations.
- **Opening a message marks its whole conversation read, so the unread badge never counts mail with no unread row** (`src/hooks/use-open-email.ts`).
  - `useOpenEmail` marks the conversation's loaded messages at once; when the thread arrives, `EmailDetail` marks the ones the list had not loaded, once per opened message, so marking the open message unread with `m` `u` sticks.
  - It sends message ids (`markRead`), never a provider's thread call: only Gmail and Zoho have one, and it would also mark a reply nobody has seen.
  - A row looks unread while any of its loaded messages is unread (`ThreadGroup.hasUnread`), and bulk **Read** and **Unread** change every loaded message of the selected rows.
- **Read later is its own list, not a filter over a folder's pages.** The `[folder]` route serves `read-later` as `FolderView` with `view="read-later"`, so it keeps the list and reading pane; `mail.readLater.listEmails` (`listReadLaterEmails`) reads the saved ids' envelopes from the provider (`readListedEmails`).
  - A saved message shows wherever it was moved: `followMoves` re-keys its read-later row, and the list never pages the folder to find it.
  - The rows are filtered by the read-later id cache, so taking a message off the list hides its row at once and a refresh in flight cannot bring it back.
  - The page has no tab row; muted conversations stay hidden, as in the Inbox.
- **The Unread and Starred tabs and the sidebar label filters list from the server, never by filtering the folder's loaded pages** (`useEmailSource`, `listSource`), so a match on a later page shows and a sparse filter never pages through the whole folder.
  - Unread and Starred run the provider search for `mail-folder:<folder> is:unread|starred` (`mail.messages.listInState` → `src/ops/inbox.ts` → `listMessagesInState` → `listMailInState`), paged like search; IMAP pages a one-folder search by UID ([search.md](search.md)).
  - These lists and the sidebar label list keep their pages (staleTime `Infinity`) and refresh only when the user switches to them (`refreshListOnSwitch` remembers the list last shown).
  - `FolderView` remounts `EmailList` when a message opens or closes; a refetch then would drop the message just opened from **Unread**.
  - A sidebar label lists the mailbox's `mail_label` rows for that label from every folder, since a label row carries no folder (`mail.labels.listEmails` → `src/ops/labels.ts` → `listLabelledMessages` → `listLabelledEmails`); each page reads its messages' envelopes from the provider in one `getEnvelopes` call (`readListedEmails`) and skips any that are gone.
  - The other tabs (Primary and the label tabs) still filter the loaded pages.
  - **An empty filter with more pages shows a Load more button, never an automatic walk.** Outlook, Zoho and the gateways cannot push `is:unread` / `is:starred` down, so a page of 25 folder messages may hold no match; the button fetches the next page on click.
- **The mail list renders only the rows near the viewport** (`useVirtualizer` from TanStack Virtual in `email-list.tsx`, measured per row, `ROW_OVERSCAN` rows above and below), so a folder with thousands of loaded threads stays responsive.
  - The scroll element is the `ScrollArea` viewport (`[data-slot="scroll-area-viewport"]`), found through a ref on the root, because the shadcn primitive does not expose the viewport and is generated code.
  - The overscan is wide enough that the first loaded pages are all in the DOM, so the e2e tests can find any row of the seeded folders by its subject without scrolling.
  - The open thread is scrolled into view (`scrollToIndex`, `align: "auto"`) once per newly opened message (`scrolledTo`), so next and previous in the reading pane never land on an unrendered row, while new mail at the top or a removed row above never pulls the list back to the open row.
  - A row is one DOM for both widths: container queries on the list (`@min-[480px]:` in `EmailRow`) put the subject beside the sender in a wide list and on its own line in a narrow one, so a selector always finds one subject.
  - The width is the list's, not the screen's, because a message open on a desktop leaves the list as narrow as a phone.
  - In the last line only the mailbox address gives way, and a label has a maximum width, so the paperclip and the compact card keep their room.
  - The Inbox shows its loading rows until the muted conversations are known too (`useMutedThreads`), so a muted row never shows and then drops out; if that request fails, the mail still shows.
  - The last line keeps its height when it is empty, because labels and summaries load after the rows and a list that grows under the pointer loses clicks.
  - The infinite-load sentinel stays after the sized list, so loading more still starts 200 px before the end.
- **A cached message body is cleared once the message has not been opened for `mailCache.retentionDays`** (instance config, default 30, `METIS_MAIL_CACHE_DAYS`; `pruneCachedBodies` in `src/mail/cache.ts`, run daily at 03:45 UTC by `system:mail-cache-prune`).
  - Only `body_html` and `body_text` are cleared; subject, sender, snippet and the phishing verdict stay, because the read later and muted lists render from them and the verdict costs an AI call to redo. Opening a message from the stored copy refreshes `synced_at` (`touchCachedMessage` in `mail.messages.get`), and opening one whose body was cleared fetches and stores it again, so the period counts from the last open.
- **Contact suggestions are cached in the cache driver for 10 minutes, cleared by any send from a mailbox in the set** (`suggestContacts` in `src/mail/contacts.ts`).
  - An entry for a mailbox set is written into every member mailbox's `contacts:` hash and used only when all of them still hold the same value, so a send from any member invalidates it.
  - `getMailAdapter` wraps `sendMessage` to call `forgetContacts(mailboxId)` after a send, so every send path (compose, agents, MCP, workflows) clears it without each caller doing so.
  - A result built while the sent or inbox listing failed is returned but not stored, so a brief provider error never pins empty suggestions.
  - The browser keeps no copy of its own past one request (`useContactSuggestions`, default `staleTime`), and a sent message refreshes it (`undo-send-store.ts`), so the server cache is the only wait.
- **A refresh in flight cannot undo a personal toggle.** The client sends each item's add/remove in order (`inOrder`), and every local edit of mute, read later or labels records its time (`markEdited`); a fetch that started before the edit keeps the edited cache instead of its response (`keepingEdits`), so no request is aborted and an older response never overwrites the edit.
- **A move or delete refreshes the label map and the read-later queries once its request settles** (`refreshMessageRowsAfter` in `removeEmail(s)`), because `followMoves` may have re-keyed their rows to a new id.
- **A list reload never brings back a row the user just removed.**
  - Archive, delete, restore, snooze and bulk delete remove the row first and pass their request to `removeEmail` / `removeEmails`, which hold the id (`holdRemoved`) until that request settles.
  - Every list and search fetch takes the time it started and drops a held id unless it started after the request settled; an earlier fetch may have read the folder before the provider moved the message.
  - The hold ends with the first fetch that started after the request settled, so a failed request lets the row return, and a message that comes back under the same id (a short snooze on Gmail or Outlook) stays visible.

### Signatures and the footer

- **A signature belongs to one of three owners, and the most personal default wins, separately for new mail and for replies** (`composeSignatures`).
  - Personal (user × mailbox), mailbox, workspace; one `mail_signature` table holds all three, its check constraint ties each `scope` to its owner columns.
  - A personal signature without a reply default falls through to the mailbox's reply default, then the workspace's.
- **Each owner has its own editor:** personal signatures by their user, mailbox signatures by the person who connected the mailbox (`getMailbox(mailboxId, userId)`), workspace signatures and the footer by workspace owners and admins.
  - `signatureOwnerFor` and `canEditWorkspaceSignatures` (`src/mail/signatures.ts`) hold these checks for the procedures and the tools alike.
- **The agents and MCP manage signatures with `listSignatures`, `saveSignature`, `deleteSignature` and `setMailFooter`** (bodies in `src/ops/mail.ts`).
  - The three writes are `sensitive` in `TOOLS`, so they need approval in the assistant and are off by default for MCP clients, because a signature or footer goes out on other people's mail.
- **The composer inserts the signature in the browser; every other send path inserts it on the server in `finishOutgoing`.**
  - The composer adds the new-mail default to a new message and the reply default to a reply or forward, swaps it when the From mailbox changes, and offers every option plus No signature in its toolbar picker.
  - A reopened draft never gets a signature added. Outlook (Graph) is reported to strip `data-` attributes from stored draft HTML, so the `data-metis-signature` marker cannot be trusted after a provider round trip.
  - The editor holds the signature as one atom node with the sanitized HTML as an attribute, because StarterKit has no image or table nodes and drops unknown attributes.
- **Agent, MCP and workflow mail gets the default new-mail signature unless the caller opts out.**
  - `sendEmail`, `createDraft` and `scheduleEmail` take `signature` (default true); the workflow steps Create a draft, Send mail, Reply and Forward have **Add signature** (default on), Reply and Forward using the reply default and the workflow's principal as the user.
  - `updateDraft` never adds one, and a body that already holds `data-metis-signature` is left alone.
- **The footer goes on every message sent through Metis from the workspace, after any quoted text, and never into a draft.**
  - Every send gets it in `prepareOutgoing`: app sends, scheduled sends (when queued, so `mail.sendScheduled` does not add it again), agent and MCP sends (`send` in `src/ops/mail.ts`) and the workflow Send mail, Reply and Forward runners; drafts get the signature only (`finishOutgoing` with no footer).
  - It is added after the before-send Bcc policy runs, so policies match what the sender wrote.
  - The unsubscribe `mailto:` send calls the adapter directly and gets neither signature nor footer.
- **Signature and footer HTML is sanitized on save and again when rendered** (`sanitizeSignatureHtml`): no script, style, form or media tags, no `id`, `class` or `data-` attributes, links only `http(s)`, `mailto` and `tel`, images only `https`.
- **`{{name}}` and `{{email}}` are filled per sender** with the user's account name and the sending address, in signatures and in the footer (`withFooter`).
  - The settings previews fill them too: a mailbox's lists with the signed-in user's name and that mailbox's address, the workspace signatures and the footer with the mailbox picked in **Preview as**.
- **Changing the footer writes `workspace.mail_footer_changed`** in `setMailFooter` ([audit.md](audit.md)).

### The composer and drafts

- **There is one composer, `ComposeDialog`, mounted once by `MailShell`; every way to write a message opens it** (`useComposeStore` → `open`, `openDraft`).
  - New message, Edit draft, reply, reply all, forward, smart replies, the AI drafts, the search actions and Undo all feed the same dialog, on every mail page.
  - It is a large `Dialog` on desktop and a bottom `Sheet` on phones. It closes with its close button or Escape, never with a click outside, so a misclick cannot drop a long message.
  - Callers pass the kind (`new`, `reply`, `forward`) and, for a reply, the sender's name for the title; nothing infers the kind from the fields.
  - Reply, reply all and forward are built once, in `src/hooks/use-reply-actions.ts` → `useReplyActions`, which both the message toolbar and the `m r` chord use, so the chord opens the same reply as the toolbar's **Reply**.
  - On a draft the `m r` chord does nothing, as the toolbar shows **Edit draft** instead of **Reply** there.
  - A reply or forward starts its sender on the message's own mailbox (`mailboxSlug`, which only `all` lists set), so a reply from `all` never goes out from another mailbox and keeps its `replyToMessageId` through `forSender`.
  - Mail shortcuts do nothing while a compose session is open (`useKeyboardShortcuts` checks the store at key time): focus can rest on a composer button, and a bare `j` or `m e` must never act on the message behind the dialog.
- **A reply, forward or draft puts the cursor at the start of the body only when no other field has focus** (`focusBodyStart` in `compose-dialog.tsx`, from the editor's `onCreate`).
  - TipTap's own `autofocus` focuses one frame after the editor is created, which takes the cursor out of a To field the user already clicked; the forward composer mounts its form only when its attachments arrive, so that frame lines up with a user or test reaching for To.
- **The To, Cc and Bcc suggestion popup is always mounted** (`recipient-field.tsx`), hidden by `data-empty` when nothing matches, so the combobox closes on focus-out even before suggestions load; suggestions that arrive after the field lost focus never open it.
- **Undo reopens exactly the payload that was about to go out** (`undo-send-store` → `cancel`): recipients, Bcc, attachments, the sending mailbox, the threading headers, and the compose kind and title carried as `ComposeReopen`.
  - `ComposeReopen` also carries the editor body and the quote apart, so a reply or forward comes back with its quote folded and **Stance** never rewrites or counts it.
  - `cancel` schedules a save itself (`touch`), because a body without the quote may have no text and `open` saves only typed text.
  - The signature is marked settled (`keepSignature`), so the composer never adds one the sender had removed.
- **The draft lives in the store, not the component** (`ComposeSession`): recipients, subject, body, quote, attachments, threading headers, draft id and save status.
  - The editor writes its HTML into the session on every transaction, and the form renders the session; nothing is copied back out of the component.
  - `ComposeDialog` binds the live mailbox scope and default sender (`bind`), so the store saves, closes and deletes drafts without the component.
- **Edit draft loads the whole draft before the form shows** (`openDraft` → `loadDraft`): body, Bcc, References and the attachments' content, so a save never rewrites the draft with less than it had.
  - In-Reply-To is the last Message-ID in References, because that is how the composer builds a reply; a draft with References opens titled Reply.
  - The composer shows what the provider stores and works around nothing: IMAP keeps Bcc in a draft because `createDraft` builds its MIME with `keepBcc` (the sent copy never carries it), Gmail returns the stored Bcc and References from `getMessage`, Graph the stored Bcc.
- **Forward downloads the original's attachments before the form shows** (`openForward` → `attachForwarded`), so a send can never go out before they are attached.
  - The attachment list comes through the query cache the message view already filled, so a forward of a message without attachments opens at once.
  - Attachments past the composer's 25 MB limits (`MAX_ATTACHMENT_BYTES`, `MAX_TOTAL_BYTES`) are left out, and the toast names them and which limit they broke.
  - A file that fails to download is left out alone; its toast names it and carries **Retry**, which downloads only the failed files into the same session, so a retry never leaves a second draft.
  - While a **Retry** downloads, the session's `attaching` line names the files and the composer blocks Send and scheduling, so a send never drops files still on the way.
  - A rate-limited failure says when to try again (`rateLimitWait`); a failed list retries the whole load.
  - The forward toasts are dismissed whenever the session is replaced or finished, so a **Retry** never outlives its composer.
  - Files added by the first load do not schedule a save; a **Retry** does when the session already has a draft, so that draft keeps up with the composer.
- **Drafts save debounced and one at a time** (`schedule` and `flush` in `compose-store.ts`; the debounce window and the maximum wait are its constants).
  - A change during a save waits for that save and then saves the latest content, so two saves never race into two drafts.
  - Only a user change schedules a save. Seeding the editor dispatches no transaction and an automatic signature is tagged `SIGNATURE_META`, so an untouched reply never becomes a draft.
  - Closing, or opening another compose, saves a pending change first. Send stops saving and deletes the draft once an in-flight save has landed; a scheduled send stops saving and leaves the draft.
- **In `all`, a draft id is composite and stays composite** (`src/server/routes/mail/drafts.ts`): save and delete resolve it to the draft's own mailbox, and a save returns the new id composite again, so the lists and the next save match.
  - Edit draft starts the sender on the draft's mailbox.
- **A saved draft's sender is fixed: the composer locks From once the session has a draft id**, because a draft id names a message in one mailbox and no provider can update it through another; the save route rejects a composite id from another mailbox.
- **IMAP replaces a re-saved draft with a new id and deletes the old message**, so each save that returns a new id removes the old one from the lists and the selection (`removeEmail`) and refreshes the Drafts head; a list never offers a draft that no longer exists.
- **The formatting bar sits above the message area and is always shown** (`compose-formatting-bar.tsx` → `ComposeFormattingBar`); it reads the editor through `useEditorState`, since Tiptap 3 does not re-render on every transaction.
  - It only offers what `EXTENSIONS` installs; text colour and highlight would need new extensions.
- **The composer's AI prompts (Rewrite, Stance, Draft apology) live in `src/mail/compose-ai.ts`**, called by the `ai.*` procedures and by the recorder's `compose-ai` scenario, so a recorded request matches the UI's byte for byte ([e2e.md](e2e.md)).
- **Rewrite follows the sending mailbox's AI switch; Stance follows the answered message's mailbox** (`composeAi` and `stanceAi` from `useWorkspaceMailboxes` → `ai`), never the open folder's.
- **A Rewrite or Stance edit is its own undo step** (`replaceAsOneStep` in `signature-block.ts` closes the history group first), so Undo brings back the text from before the edit even when the answer lands within the editor's 500 ms grouping of the last keystroke.
  - `ComposeSession.replyMailbox` holds the answered message's mailbox, because **From** can change before the first save and `ai.draftStance` checks the message's mailbox; `useReplyActions` sets it from the message, `ComposeReopen` carries it through Undo after a send, and without it the URL's mailbox is used (or **From** in All inboxes).
  - **Rewrite** sends the selected text, cut at the signature (`typedEnd`), to `ai.rewriteText` (rewrite, shorten, formal, friendly) and replaces it with the answer as paragraphs.
  - **Stance** in a reply sends the text above the signature (`typedParagraphs`) as `draft` to `ai.draftStance`, and the answer replaces everything before the signature (`replaceTypedContent`); the editor's Undo brings the text back.
  - One runs at a time (`busy` greys both menus), and the editor is read-only meanwhile (`setEditable(false, false)`, no update event) so nothing typed is overwritten.
  - Toolbar commands still apply while it is read-only, so **Rewrite** maps its range through every transaction (`transaction.mapping`) and drops the answer if the range collapsed.
  - Both refuse more than 4,000 characters in the browser with a toast saying so (`AI_TEXT_MAX`, matching the schemas), instead of the server's generic validation error.
- **Discard deletes at once and offers Undo** (`useComposeStore` → `discard`, `restore`): it snapshots the session, deletes the saved draft through `finish("delete")`, and Undo reopens the snapshot as a new draft; a session with nothing worth keeping closes with no toast.
  - A failed delete shows an error toast through `finish`'s `onDeleteFailed`; the send path passes none.
- **The message area is the dialog's only scroll container, inside a dialog of fixed height.** ProseMirror scrolls the caret into view in its nearest scrolling ancestor (with `scrollThreshold` and `scrollMargin` on the editor); a composer that grows with its content has nothing to scroll and types below the screen.

### Other rules

- **Unsubscribe results are mailbox-scoped**: the sender dropped the address, not the person.
- **The message toolbar holds icons only, `size-10` buttons with `size-5` icons and tooltips** (`IconToolBtn` and `ToolMenu` in `email-detail.tsx`): small or grey icons were not legible, and labels crowd the row.
  - The controls people set once and rarely look at again (Read later, Mute, Print, View original) sit in **More** with their names, so the row fits beside the open list at 1440 px. A new control goes there unless it is used on most messages.
  - In a pane narrower than `COMPACT_PANE_PX` (a phone, or a tablet beside the list) the buttons are `size-9`, and Forward, Star and Unsubscribe move into **More** too. The pane's own width decides (`useNarrowerThan`, container queries), never the window's.
  - The root font size is 14 px, so a rem size is 7/8 of its usual pixels: `size-10` is 35 px.
  - A tooltip can carry more than the name: the current label on **Change label** (also its `aria-description`), Unsubscribe's state or wait, and it shows on a disabled button.
- **Replying lives on the subject row, which stays in place while the message scrolls** (`SmartReplies` and `ReplyButtons` in `reply-actions.tsx`): smart replies, **Reply**, **Reply all** and the **Reply menu** with the stances and **Draft apology**.
  - The subject takes at most two lines and `ReplyButtons` sits beside it, moving under it only when under 9rem would be left for the subject. The smart replies share its line only when the whole subject fits on one, else they take the line below; Message details shows the full subject.
  - Nothing overlays the message, and a message is never cut short, because its end holds nothing to reach but the attachments.
  - The AI parts render only where AI is on (`aiEnabled`, which in All inboxes reads the message's own mailbox policy from `workspaceMailboxes.list`); in a compact pane the smart replies move into the Reply menu.
- **The sender line names the sender only; everyone and everything else is in Message details** (`MessageDetails` in `message-details.tsx`).
  - `+4` beside the arrow counts the other recipients, the warning before **Reply all**. In Sent and Drafts the line names the first recipient, because the sender is the reader.
  - A row shows only when the provider gave the value: Zoho lists carry no Message-ID or Reply-To, the gateways no Reply-To.
  - **Security** asks for the `Authentication-Results` header when the panel opens (`mail.messages.authentication`), parsed by the same `authenticationResults` as View original (`src/mail/authentication.ts`).
- **A subscriptions scan lists the inbox every time and caches each message's unsubscribe methods by message id for a week, none included** (`scanSubscriptions` → `runScan`, key over the sorted mailbox ids and the message id), so new list mail shows at once and a rescan looks up only senders whose latest message is new; a failed lookup is not cached; the scan limit counts per mailbox set, only when a scan has such lookups, and the unsubscribe statuses are read fresh every time.
- **A message's unsubscribe check (`mail.subscriptions.infoForMessage` → `src/ops/inbox.ts` → `unsubscribeInfo`) is fetched once per message per session** (`useUnsubscribeInfo`, `staleTime: Infinity`), because a message's `List-Unsubscribe` headers never change and each check is a provider call.
  - Over its limit, the toolbar shows **Unsubscribe** disabled with the wait as its tooltip and the query retries after the wait.
- **The RFC 8058 one-click POST is SSRF-guarded**: https only, no IP literal, no localhost, sent through `safeRequest` (`src/lib/ssrf.ts`).
- **`undo-send-toast.tsx` is presentational and imports no store.** `startSend` schedules `fire()` and calls `showUndoSendToast` itself, so the send does not depend on a mounted component and the two stay out of an import cycle.
- **Codes, OTPs and links in mail are stored and cached like any other content.** An "Expires in X min" label is display only; a derived copy adds no protection to a mailbox that has leaked.
- **IMAP needs a long-lived process** (Docker / `next start`): the pool lives in module memory, so on a serverless host every invocation reconnects.
- **A list row is two lines** (`EmailRow` in `email-list.tsx`): checkbox, star, sender and subject, then at most `MAX_ROW_TAGS` tags with "+N", a paperclip, the preview and the date.
  - The mailbox chip and the provider tag show only in All inboxes (`scope.mailboxSlug`), where they tell mailboxes apart, even though some single-mailbox search results also carry `mailboxEmail`.
  - The paperclip reads `Email.hasAttachments`, which each adapter sets from data its list call already returns: Graph's `hasAttachments`, Zoho's `hasAttachment`, a gateway row's attachments, and a top `Content-Type` of `multipart/mixed` for Gmail and IMAP (`isMixedMultipart` in `src/mail/headers.ts`), so inline-only images do not count.
  - The preview is the thread's cached summary card in its compact component when one exists (`ai.summaryPreviews` → `cachedSummaryCards` in `src/mail/thread-summary.ts`, a stored-summary read for mailboxes with AI on that never runs a model, rendered by `SummaryCardCompact`), else `snippet`.
  - Only a row stored under the current summary model and `SUMMARY_FORMAT` is used, the same rule the reading pane uses to reuse a row, because a row in an older card format fails the procedure's output schema ([mail-ai.md](mail-ai.md)).
  - The row ignores keys from inside it and clicks on its links and buttons or from outside its DOM, since React bubbles clicks from portaled menus and dialogs (Add to calendar, Save contact) to the row.
  - The summary card is used only when the stored summary was saved after the row's latest message's date, so a thread with newer mail shows its snippet until it is opened and summarized again; the date, not the message id, is compared because the summary's last message can sit in another folder (a sent reply). A summary that loads in the reading pane refreshes the previews (`refreshSummaryPreviews`); one made by the Workspace Assistant or an MCP client shows when the previews next refetch.
  - **Refresh** surfaces a failed refetch as a toast on every list (`throwOnError` on the refetch helpers), while polling stays silent.
- **A Gmail list or search page reads each message's envelope once per mailbox for `ENVELOPE_TTL_SEC`** (`readEnvelopes` in `src/mail/providers/gmail-envelopes.ts`), because `messages.list` returns only ids and each `messages.get` costs 20 of the 6,000 quota units Google gives a user per minute.
  - The envelopes (headers, snippet, label ids) sit in one cache-driver hash per mailbox (`gmail:envelopes:<mailboxId>`) whose lifetime starts when it is created and is never extended; nothing reaches the database.
  - The hash also holds a history id (`@cursor`). Before reusing envelopes, a page reads `history.list` from it (2 units a page) and applies label changes and deletions to every cached envelope it names, so read, star, archive and label changes made anywhere show on the next load.
  - Replaying label changes from an older history id onto a newer envelope ends in the current state, so a cursor that lags is safe; an envelope is stored only when the cursor is still the one the page started from, so an envelope never sits behind a newer cursor.
  - A history id Google no longer has (404) or more than `HISTORY_SYNC_PAGES` pages of changes clears the hash, and the page fetches every envelope again.
  - A message deleted between the list and its `messages.get` (404) is left out of the page instead of failing it.
- **Bulk Gmail changes are one `batchModify` per 1,000 ids** (`batchMarkRead`, `batchDelete`), 50 units each, never one `messages.modify` per message.
- **A Graph page token is the whole `@odata.nextLink`, and only a link on `https://graph.microsoft.com` is followed** (`src/lib/graph-link.ts` → `followGraphLink`, shared with OneDrive, [drive.md](drive.md)).
  - Graph pages messages with `$skip`, which its docs say never to lift out of the link, and the link already carries the first request's `$select`, `$filter`, `$orderby` and `$top`.
  - The token comes back from the browser, so a link on any other origin is refused rather than fetched.
- **Graph list, search and conversation reads `$select` only `LIST_SELECT`**, the envelope fields `msMessageToEmail` reads; without it every row carries the message's full HTML body.
- **A Graph message `$filter` with an `$orderby` names the ordered property first**, or Graph answers `InefficientFilter`.
  - Starred filters `receivedDateTime ge` the earliest date before the flag, so the newest-first order stays on the server.
  - `getThread` sends no `$orderby`, follows every page of the conversation and sorts by date itself.
- **Bulk Graph changes go through `$batch` in Graph's 20-request chunks** (`graphBatch`: `batchDelete`, `batchMarkRead`).
  - A call answered 429 is sent again after its `Retry-After` (capped at `BATCH_MAX_WAIT_SEC`), up to `BATCH_ATTEMPTS` times; any other failure fails the whole call with that call's status.
- **The list row shows `snippet` as the adapter returns it, so every adapter returns plain text.**
  - IMAP builds it with the gateways' `snippetOf` ([gateways.md](gateways.md)).
  - Gmail's API returns `snippet` HTML-escaped, so `gmail.ts` decodes it with `decodeHTML`; Graph's `bodyPreview` and Zoho's decoded `summary` are already plain text.
- **Adding a provider**: implement `MailAdapter` (including `searchAst` with a `Dialect` for what its search can express, [search.md](search.md)), add it to `MAIL_ADAPTERS` in `src/mail/adapter.ts`, add a connections driver ([connections.md](connections.md) or [servers.md](servers.md)) and extend `CONNECTION_PROVIDERS`.

## How it works

- **Session.** `getMailSession(headers, workspaceSlug, mailboxSlug)` joins app user → workspace by slug → `mailbox_workspace × mailbox × connection` → fresh auth. A `MailSession` carries `mailboxSlug`, `isAggregate`, a ready-built `adapter` and `mailboxes: ResolvedMailbox[]`.
- **`all`.** A reserved slug served through the ordinary `/w/[slug]/m/[mailbox]/…` tree, so every folder, action and shortcut works unchanged.
  - `listMessages` / `search` fan out to every mailbox, merge-sort by date and pack the per-mailbox page tokens into one base64url cursor; a failing mailbox lands in `mailboxErrors` and the rest still render.
  - The cursor holds only the mailboxes that answered, so scrolling never brings in the older mail of one that failed.
  - So the banner over the list names a mailbox that failed while a page loaded until the user reloads the list, from its **Reload** or **Refresh** (`refreshMailList`); the 5-minute check adds that mailbox's new mail and leaves the banner.
  - `refreshMailList` asks for the first page before it reloads, and reloads only when a failed mailbox answers, because a reload without it would drop its rows from the list.
  - A mailbox that fails only in that check has no mail missing, so its error (`refreshErrors`) goes with the next check that reaches it.
  - Every per-message method resolves the composite id `<mailboxId>:<providerId>` and delegates to that mailbox's adapter.
- **Drafts live at the provider** (`createDraft` / `updateDraft` / `deleteDraft`). Zoho has no in-place patch, so its update creates the new draft and deletes the old one.
  - IMAP also replaces a draft on each save: `updateDraft` appends the new copy and expunges the old one.
  - Zoho deletes a draft for good (`DELETE … ?expunge=true`), never through Trash, so replaced and sent drafts leave no copies.
  - Gmail lists drafts by their message id, but `drafts.update` and `drafts.delete` take the draft's own id; `withDraftId` in `gmail.ts` retries a rejected id through `drafts.list` to find the draft that holds that message.
- **A reply names its original by `replyToMessageId`, and both send and draft save pass it through `forSender`**, which maps a composite id to the provider id and drops it when the sending mailbox is not the original's.
  - Gmail and IMAP thread by the `In-Reply-To` and `References` headers they write; Zoho posts the reply against the original.
  - Graph cannot take those headers (custom headers must start with `x-`), so `microsoft.ts` builds a reply with `createReply` on the original, patches subject, body and recipients, adds the attachments, and a send then sends that draft. `sendMail` and a plain `/me/messages` draft are unlinked messages.
  - When the original is gone (404 from `createReply`), Outlook falls back to an unlinked message rather than failing the send.
- **Undo send** is a hold of `UNDO_SEND_HOLD_MS` in `undo-send-store`; send later and snooze are built-in workflows ([workflow-graph.md](workflow-graph.md)).
- **A Zoho message id carries its folder**: base64url of `[folderId, messageId]` (`encodeMessageId` in `zoho.ts`), because Zoho's per-message calls (content, attachment info, attachment content) all need the folder in the path.
  - Ids are built from the `folderId` Zoho reports on each listed message, so a message in a user-made folder resolves exactly; bulk `updatemessage` calls send only the decoded `messageId`.
- **A Zoho mailbox reads and sends through the Zoho mail account whose address is the connection's email** (`src/connections/zoho-accounts.ts` → `pickZohoAccount`), because `/api/accounts` can list several accounts per login, such as an external `IMAP_ACCOUNT` beside the `ZOHO_ACCOUNT`, in no documented order.
  - With no address match it takes the first `ZOHO_ACCOUNT`, then the first account; connecting (`getProfile` in `src/connections/drivers/zoho.ts`) uses the same pick when the login has no profile email.
  - `zohoMail` binds a `ZohoSession` (`accessToken`, `email`); the account, its folder ids and its From address are cached per token for `ACCOUNT_CACHE_TTL_SEC`.
- **Zoho region.** Every Zoho mail call goes through `detectRegion(session)`, which probes each DC's `/api/accounts` and pins the first 200 per token, in memory and in the cache driver.
- **IMAP pool.** One `ImapFlow` per credential fingerprint in a module-level map, idle-evicted; `getMailboxLock` serializes access, so one account never exceeds one connection (Dovecot caps 10 per IP).
  - Every mailbox access goes through `ctx.lock(path)` (`lockMailbox`), which sends a `NOOP` when the pooled connection already has that mailbox selected.
  - A server reports another session's changes only around a command, and a `SEARCH` sees only messages the session was told about, so without the `NOOP` the first list after new mail arrives misses that mail.
  - The folder map is discovered once per connection; a lookup that finds no folder clears it, so a folder created later is found on the next call.
  - When a server entry changes, `retireImapServers` drops that entry's pooled connections: idle ones log out at once, busy ones close after their last lease.
- **IMAP threading is synthesized.** `threadId` is the first Message-ID in `References`, else the message's own, computed from the envelope fetch with no extra round trip.
- **IMAP sending.** SMTP does not file sent mail, so every send APPENDs to `\Sent` itself; a failed APPEND logs and still reports success, because the send succeeded.

## Deliberate limits

- **An edited Zoho reply draft sends as a new message.** Zoho threads by the original's id (`replyToMessageId`), which a stored draft does not carry, and the app keeps no draft-to-message table.
- **A reopened draft holds only what the provider stored.**
  - Zoho drafts carry no attachments (`createDraft` sends none) and `getMessage` returns no Bcc.
  - Graph's `updateDraft` patches recipients and body but not attachments, so an Outlook draft keeps the attachments of its first save.
  - Outlook and Zoho reply drafts reopen titled Draft, since neither returns References.
  - A reopened Outlook reply draft sends as a new message: the send builds a fresh message from the payload, and Graph returns nothing that names the original.
- **The footer reaches only mail sent through Metis.** Mail sent from the provider's own app, including a Metis-created draft sent there, goes out without it.
- **Signature images are hosted `https` links.** Embedded (`cid:`) images would need inline attachments in `DraftPayload` and every adapter.
- **A reopened Outlook draft's signature is ordinary text** when Graph stripped the marker, so the composer picker appends the chosen signature instead of replacing it.

- **IMAP is known-degraded.**
  - Search is `SEARCH TEXT` over `SEARCH_FOLDERS` (Inbox, Archive, Sent): substring, no ranking.
  - `starred` is a `\Flagged` search.
  - Folders map through SPECIAL-USE with name fallbacks.
