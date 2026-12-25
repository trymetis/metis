# AI over mail — phishing detection, labels and thread summaries

The three AI features that run over message content: phishing analysis (the external phishing backend), label classification (LLM or decision model) and thread-summary cards (json-render).
Paths are relative to `apps/web/`.
See also [AGENTS.md](../AGENTS.md), [ai-agents.md](ai-agents.md), [mail.md](mail.md), [workspaces.md](workspaces.md), [configuration.md](configuration.md).

## Code map

| Concern                                  | Where                                                                                                                                                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phishing backend                         | a separate proprietary service, not part of this repository                                                                                                                                                                  |
| Phishing request                         | `src/services/phishing-detection/backend.ts` → `analyzeEmail` · registry `src/services/phishing-detection/registry.ts` → `getPhishingDetection` · drivers `src/services/phishing-detection/drivers/{metis,disabled}.ts`      |
| Phishing backend token                   | `src/auth/backend-token.ts` → `mintBackendToken`                                                                                                                                                                             |
| Phishing entry points                    | the one analysis `src/ops/phishing.ts` → `analyzeMessage` (refusals as `PhishingRefusal`) · tool body `analyzePhishing` · procedure `ai.analyzePhishing` in `src/server/routes/ai.ts`                                        |
| Labels: entry and path choice            | `src/mail/classify.ts` → `classifyMessages` (picks the decision or LLM path) · rate limit `src/ops/classify.ts` → `classifyLabels` · procedure `mail.labels.classify` in `src/server/routes/mail/labels.ts`                  |
| Labels: decision path and storage        | `src/mail/labels.ts` → `awaitingDecision`, `classifyByDecision`, `setUserLabel`, `DECISION_LABEL_MIN` · `src/mail/classify-unsure.ts` → `unsureMessages`, `markUnsure`, `forgetUnsure`, `UNSURE_TTL_SEC` · table `mailLabel` |
| Labels: LLM path                         | prompt `src/mail/classify-prompt.ts` → `classifyPrompt` · call `src/mail/classify.ts` through `generateObject` ([ai-agents.md](ai-agents.md))                                                                                |
| Label vocabulary                         | `src/mail/label-meta.ts` → `LABEL_DESCRIPTIONS`                                                                                                                                                                              |
| Decision options                         | `src/services/decision/decide.ts` → `neutralOptions`                                                                                                                                                                         |
| Summary build, refine, gate, link filter | `src/mail/thread-summary.ts` → `buildThreadSummary`, `gateSummary`                                                                                                                                                           |
| Card schema and spec                     | `src/mail/summary-catalog.ts` → `summaryCardSchema`, `buildSummarySpec`, `summarySpecSchema`                                                                                                                                 |
| Card wording                             | `src/mail/summary-prompt.ts` → `CARD_DEFINITIONS`                                                                                                                                                                            |
| Input bounding (the caps)                | `src/mail/summary-conversation.ts` → `loadConversation` · `src/mail/structured-data.ts` → `prepareHtml` · `src/mail/attachment-data.ts` → `parseAttachment`, `ATTACHMENT_PARSERS`                                            |
| Summary cache                            | `src/mail/cache.ts` → `getThreadSummary` · table `mailThreadSummary`                                                                                                                                                         |
| Rendering and card actions               | `src/app/w/[slug]/m/[mailbox]/[folder]/_components/thread-summary/` → `ThreadSummaryCards`, `SummaryActionsProvider`, `add-to-calendar.tsx`                                                                                  |

## Rules

### Phishing

- **Phishing analysis is a per-workspace mailbox switch, separate from AI.** `ai.analyzePhishing` and the `analyzePhishing` tool body (used by the chat agents, workflow agents and MCP) both run `analyzeMessage` (`src/ops/phishing.ts`), which refuses a mailbox whose resolved policy has `phishingDetection` off ([workspaces.md](workspaces.md)).
  - `analyzeMessage` holds the cache read, the `phishingAnalyze` rate limit (only on a cache miss) and the cache write; the procedure maps a `PhishingRefusal` to its HTTP code and the tool to `{ id, error }`.
- **The phishing driver and its on/off are database-backed.** `getPhishingDetection()` rebuilds on the first call after the section changes; `phishingDetectionEnabled()` gates `ai.analyzePhishing`, the toolkit and both tool rosters per request ([configuration.md](configuration.md)).
- **The decision driver and its switches are database-backed too.** `getDecision()` rebuilds on the first call after the `decision` section changes, and `decisionEnabled(feature)` gates the label path and the summary gate per call ([configuration.md](configuration.md)).
- **Phishing analysis must work without a cookie.** The backend verifies a Better Auth JWT against `/api/auth/jwks`.
  - Cookie requests get it from `getAuth().api.getToken({ headers })`.
  - MCP carries only a bearer token, so `mintBackendToken(userId)` signs the same `{ sub, email }` payload through `auth.api.signJWT`.
- **Phishing analysis reads the raw MIME** (`getRaw`); the rendering pipeline never touches it ([mail-rendering.md](mail-rendering.md)).

### Labels

- **The classifier prompt uses short ref tokens (`e1`, `e2`…) in place of provider ids**, because long Microsoft and Zoho ids get mangled by the model.
- **One label per message per mailbox**, with `source` = `provider | ai | user`.
  - Classification runs once per mailbox ([workspaces.md](workspaces.md) has the scope rule).
  - A user label upserts over the AI one and is never overwritten.
- **The decision classifier writes only confident labels.**
  - The top label at p ≥ `DECISION_LABEL_MIN` is written, with p as its confidence.
  - Below that, or on a refusal, nothing is written and the message is flagged in its mailbox's `classify-unsure:` cache hash (`markUnsure`, `UNSURE_TTL_SEC` from the hash's first flag), which stops it being asked again; flagged items are filtered out before any call, read in one `hmget` per mailbox.
  - Creating, renaming or deleting a custom label drops the mailbox's unsure hash (`forgetUnsure` in `createCustomLabel`, `updateCustomLabel` and `deleteCustomLabel`), because the new set of labels may fit a message the old one did not.
- **A failed decision call leaves only its own message unlabeled**, asked again on the next render, with no LLM fallback; the other calls still write their labels, unsure keys and usage.
- **Summaries, phishing results and smart replies are kept in the browser for the session** (`staleTime: Infinity` in `src/hooks/use-email-detail.ts`), since each is keyed by message.
  - A rate-limited smart-replies call retries quietly after the wait; a rate-limited summary or phishing check shows its wait message and retries on its own after it (`retryWhenRateLimited`, `waitingOnRateLimit`).
- **Only a classify request that asks the model counts toward `mailClassify`.** The list cannot tell a flagged message from a new one, so it sends flagged messages again each time it opens.
  - `classifyMessages` drops labeled messages and those `awaitingDecision` leaves out, then calls `beforeAsking`, where `classifyLabels` counts the request.
- **A rate-limited `mail.labels.classify` batch is retried once its wait has passed** (`email-list.tsx`), and no other batch starts meanwhile; any other failure is not retried in that session.
- **The LLM prompt and the decision options render the label names and descriptions from one table**, `LABEL_DESCRIPTIONS`.

### Summaries

- **A conversation gets one summary card or none: the model returns `{ card }`** (`summaryOutputSchemaFor`), the single type that holds everything the conversation is about, or a TL;DR when no single type can; an automated notification no type fits gets `card: null`.
  - "Summary" names the whole family of cards, on screen (**Show summary**, **Hide summary**) and in code; "TL;DR" names only the fallback type (`Tldr`, its sentence in `text`), labelled **TL;DR** on screen. Every other kind is labelled by its own kind.
  - Every type but Tldr holds one item; two or more items, even of one type, go to a Tldr, as does a conversation about several things.
  - Tldr is always allowed, whatever the gate narrows the other types to.
  - The system prompt describes only the types the request's schema allows (`systemFull` and `systemRefine` in `src/mail/summary-prompt.ts` take the gate's types), and every type when the gate is off or refuses, because a prompt describing types the schema rejects makes the model reason at length over the mismatch.
  - The model-facing text never says "TL;DR card" for the family, because a family name that matches one type's name makes the model argue over which card it is asked for.
  - `cardsFromOutput` and `outputFromCards` keep the stored shape a card list of at most one, which the reading pane, the list previews and the `summarizeThread` tool read.
- **The server builds the json-render spec** (`buildSummarySpec`) and `summarySpecSchema` validates it, because json-render's `elements` map cannot be expressed in strict JSON Schema.
- **The card registry is our own, on base-nova** (`@json-render/react`), because `@json-render/shadcn` pulls in Radix.
- **Summary input is bounded so a huge or hostile email cannot reach the model whole.** The caps (HTML and text sizes, base64 and data-URI stripping, body caps, JSON-LD / microdata pruning, nested `message/rfc822` depth, per-attachment `maxBytes`) live in the input-bounding files in the code map.
- **Images reach the summarizer only while the stored LLM section has summary vision on** (seeded from `METIS_LLM_SUMMARY_VISION`, read per summary).
- **Every `url` / `*Url` a card returns, at any depth, is dropped unless it appears in the conversation's own links** (`allowedLinks`).
- **Card actions reuse existing procedures and reading-pane handlers** through `SummaryActionsProvider`.
- **An action sits next to what it acts on** (`card-parts.tsx`): a whole-card action goes in the `CardShell` header (`aside`), a per-value action in its `Detail`'s `action`, and both render compact (`CompactActions`); a universal action (copy, download, directions, call, email) is icon-only with a tooltip (`iconOnly`).
  - A link action (`CardLink`) is a plain `<a>` styled with `buttonVariants`, never Base UI's `Button` rendering an anchor: `nativeButton={false}` makes `useButton` add `role="button"`, so screen readers would announce the link as a button.
- **Every card file exports a compact component next to its full one, taking the same props** (`<Kind>Compact`, such as `ShipmentCompact`): one row written for that card, with its own actions, inside the shared `CompactShell` container (`card-parts.tsx`: a plain flex row, no background, border or chevron). The reading pane shows it with its own open button and the list row shows the same component (`SummaryCardCompact`); the full card's header carries the collapse button (`CardShell` reads `CollapseContext`); the open/closed choice is a per-browser view preference (`useStoredItem`, `metis:mail-summary-expanded`).
- **A compact row fits whatever width it gets, because the list pane and the reading pane beside the agent leave it as little as a few hundred pixels.** `CompactShell` is a container query that clips sideways; any other layout overlaps the row's date and the next pane.
  - Only icons, icon buttons and the right-end group (`ml-auto shrink-0`: badges and actions) are `shrink-0`; text truncates (`min-w-0 truncate`), so at the narrowest width the right-end actions are what stays.
  - A card whose amount or code must outlast its title (Bill, Transaction, Subscription, Otp) puts the title and its details in `CompactLead`, which takes only the space left over, so the value right after it truncates only once the lead is gone.
  - The title is a `CompactTitle` and the value people look for (amount, code, arrival) a `CompactValue`: in the mail list (`CompactInListContext`) both are smaller and the title is grey at normal weight, so the subject above it leads.
  - Lesser details sit in `CompactOptional`, shown from the container's `sm` or `xl` width; `keep` shows an alert badge (overdue, expired, failed) at every width.
  - Inside `CompactShell` a labelled `CardAction` collapses to its icon below `lg`, keeping its label for screen readers and as a tooltip (`CompactRowContext`).
- **"Add to calendar" adds the meeting without its guests**, because Google and Outlook mail every guest of a created event ([calendar.md](calendar.md)); the card asks **Going?** only when the event invites you (`src/calendar/answer.ts` → `invitesYou`).
- **The Contact card saves to an address book or downloads a `.vcf`.** Save contact opens the address-book picker with the card's fields, or Open contact when `contacts.lookup` finds one of its emails; Download keeps the `.vcf`; the card schema is unchanged ([contacts.md](contacts.md)).
- **Summary output is capped (`maxOutputTokens`)**, because without a cap an OpenAI-compatible endpoint such as OpenRouter reserves the model's full maximum against the account's credit.
- **Bump `SUMMARY_FORMAT` when the card format changes after a release**; it is the suffix of the cached `model` (`#cards-v<n>`), so old rows rebuild. Changes between two releases share one bump, since only released rows need rebuilding.
- **A summary is built only from a complete conversation.** `loadConversation` lets a failed `getHeaders` fail the build, because the prompt's `Mailing headers:` block is what the summarizer and the gate read as the automated-mail signal.

## How it works

- **Decision classifier (`decisionEnabled("classifier")`).** `classifyByDecision` asks one `choice` question per message (state `{ from, subject, snippet }`, options through `neutralOptions`), `decisionClassifierBatch()` calls at a time.
- **Summary cache.** `mail_thread_summary` caches per `(mailboxId, threadKey)`.
  - A cached row is current while the thread's message count and last message's key match it. A message's key is its `Message-ID` header, falling back to its message id (Zoho, and threadless messages).
  - Moving mail between folders changes IMAP and Microsoft message ids but not the `Message-ID`, so archive, delete and restore reuse the cached cards instead of calling the summarizer mid-move, when the label row may not have followed the message yet.
  - `loadConversation` keeps one copy per `Message-ID`, preferring a labelled copy, so a thread listed mid-move with both copies never counts as a new message.
  - New messages `refine()` the cards in place, with a full rebuild after `REBUILD_AFTER` refinements.
  - A failed generation is cached too (`failedAt`, previous cards kept) and retried only after `FAILURE_RETRY_MS` or when the thread changes.
  - `ai.threadSummary` returns `failed` with the spec, so a failed generation with no previous cards shows "Couldn't summarize this thread." and when it is tried again, never "No summary for this email", which means the gate skipped it or no card fit.
- **Summary gate (`decisionEnabled("summaryGate")`).** After the cache check, `gateSummary` makes one decision call over the messages about to be sent (each capped at `GATE_TEXT_MAX` chars): `worth`, plus one `card:<type>` question per card type other than `Summary`, worded from `CARD_DEFINITIONS`.
  - Below `GATE_WORTH_MIN`, a full build caches `{ cards: [], skipped: true }` without calling the summarizer.
  - Below it on a refine, the previous cards and `incrementCount` stay and the message count advances.
  - Otherwise the summarizer gets the schema `summaryCardsSchemaFor` builds from `Summary` and the card types at or above `GATE_CARD_MIN`, or the full schema when none pass.
  - A gate error, a refusal or a missing answer runs the summarizer un-gated. With the switch off, a `skipped` row counts as stale and rebuilds.
