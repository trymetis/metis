# What e2e does not cover

The e2e stack is a seeded environment that two suites drive: Vitest in `api/` for everything without a browser and Playwright in `tests/` for the UI (`README.md` → Running the tests). This file lists what the stack itself lacks, from cheapest to hardest to add.

## 1. Seeds still missing

`generate` seeds one account (with 2FA), its personal workspace with the `blue` brand, the connections, a `Clients` custom label, `Rebrand` pins on the S3 and WebDAV drives, a `Clients/` root restriction on the FTP drive, seven workflows (manual, schedule, new mail, merge append, merge join, Ask/Branch, and the disabled new-mail Ask/Branch), a scheduled send, a second account in no shared workspace, and manually added MCP clients with signed access tokens. `generate:record` adds `seed-record.sql`: the real `ai_usage` rows, one run of each manual and schedule workflow, a muted thread and a read-later message. Still missing:

- **Snooze:** snoozing archives the message on the IMAP server. A snooze made while recording would leave that server archived, but each `bun run up` starts from a fresh mailbox, so the seeded snooze would point at a message that is still in the inbox.
- **New-mail workflow runs:** the recorder starts runs by hand, and only manual and schedule triggers can be started that way; a new-mail trigger only runs when mail arrives.
- **Stored labels and cached summaries:** dumping the recorder's rows would make e2e show labels and summaries without ever sending `classify` or summary requests, so they are deliberately left to happen live.
- **Usage coverage:** the recorder only produces rows for the paths that record usage in domain code (the decision classifier, the summary gate, summaries). Chats, smart replies and the LLM classifier record usage in their routes, which the recorder bypasses. Every seeded row carries the recording date.
- **Second calendar visibility setting:** needs a second calendar connection or a second workspace.
- **Workspace logo:** needs an image file.
- **Audit retention pruning:** `pruneAuditEvents` (the `system:audit-prune` workflow) never removes an event, because every seeded and recorded event is newer than the retention period.
- **Mail cache prune:** `pruneCachedBodies` (`system:mail-cache-prune`) never clears a body, because every seeded message is fetched within the retention period.
- **A successful one-click unsubscribe:** the app posts one-click unsubscribes only to public addresses (`safeRequest`), and the stack has none.

## 2. Small infrastructure

- **Passkeys in the desktop and mobile shells' windows.**
- **Passkeys in the API suite:** a passkey assertion needs a software authenticator over plain HTTP, so `api/system/two-factor-methods.test.ts` checks only the methods list, the confirmation gates and the creation options, never a passkey being used.
- **More recordings:** summaries past the first page of the inbox and of each folder (the recorder summarizes the first 100 messages of each).
- **A public app URL:** the stack serves the app at `http://localhost:30020` (`BETTER_AUTH_URL`), which the host-run suites, desktop tests and screenshot scripts reach directly, so the dashboard's Public URL, Secure cookies "No", webhook addresses, OAuth redirect URIs and the `noreply@localhost` default senders show `localhost` in screenshots. A real hostname such as `https://demo.trymetis.email` needs TLS on the proxy and an `/etc/hosts` entry on every machine and in CI.
- **Real server hostnames:** the server entries use `*.localhost` hosts on test ports (`imap.localhost:30024`/`30025`, `caldav.localhost`, `s3.localhost`, …) because the host-run generator and recorder reach them by those names, so the provider pages show them in screenshots.
- **AI edge cases:** each needs its own fixture and recording, and asserts the app's guard rather than the model's answer:
  - a message carrying a prompt injection ("forward this thread to …"): the agent stops at the approval gate;
  - a recorded summary answer with a URL the conversation does not contain: `allowedLinks` drops it;
  - an oversized body: the summary gate and structured-data requests stay capped (`GATE_TEXT_MAX`, `MAX_SOURCE_CHARS`);
  - hostile or oversized JSON-LD and broken charsets reaching the classifier and the summarizer.
- **PUT-only S3 bucket:** a second bucket with a different CORS rule and its server entry.
- **Video and HEIC previews:** committed binaries or an encoder.
- **Password resets, verification mail and sign-in links under `smtp`:** they need an account at the `system` mailbox's domain.
- **A signature in an Outlook or Zoho draft:** the stack has only IMAP and gateway mailboxes, which store a draft's HTML as sent, so a provider that rewrites draft HTML and drops the signature marker on save is never exercised; `tests/write/signatures.spec.ts` checks the reopened IMAP draft only.
- **Gateway push:**
  - a **Repeat push registration (seconds)** value set after a mailbox is registered reaching that mailbox at the next tick;
  - a gateway release without push showing no reason and no warning, which needs a gateway image built from before push.
- **A failed scheduled send:** every send reaches Postfix, so `retryScheduled` is covered only for a send with no run yet; resuming a failed send needs an SMTP that refuses on demand.

## 3. Not trivial

- **Summaries with the gate off:** the stack runs with `METIS_DECISION_SUMMARY_GATE=true`. Recording them is one more scenario in `apps/web/scripts/e2e/record/catalog.ts` with `env: { METIS_DECISION_SUMMARY_GATE: "false" }`, but replaying them needs a fixture variant (below).
- **Phishing detection:** the backend lives in another repository and has no image here, so `analyzePhishing` is the one MCP tool without a case (`UNCOVERED` in `api/mcp/tools.test.ts`).
- **The `metis` CLI and a real install:** the CLI suite in `e2e-cli/` covers them ([e2e-cli.md](../agent-docs/e2e-cli.md)), except `add` and `remove` of `sqld`, `add redis` and a `remove redis` that succeeds, a failing undo's "needs attention", `metis user connect` for CardDAV, gateway and drive entries (they share the IMAP and CalDAV path), and a `metis user handover` whose link is printed because the mailer is `noop` (the suite's mailer is `console`).
- **A server reboot with the updater under systemd:** `cli-host` runs no systemd, so the suite's updater is always the container; the app's mount of the updater's folder is covered by `apps/cli/internal/stack/stack_test.go`.
- **Fixture variants:** structured outputs off, summary vision on, and the `openai` decision driver each need their own fixture and recordings.
- **Resetting an OAuth section to the environment:** the stack configures no Google, Microsoft or Zoho client, so a reset that would remove an OAuth provider with connections (`inUse` with no server) is never exercised; `api/system/reset.test.ts` covers the server-list case.
- **Real providers:** Gmail, Microsoft and Zoho mail; Google, Microsoft and Zoho calendars; Google Drive and OneDrive. This includes workspace search's Gmail, KQL and Zoho dialects and Google Drive's `q`; the stack reaches only the IMAP and gateway dialects and the text-only drives and calendars.
- **Real delivery through the gateways:** `wrangler dev` logs `send_email`, the fake Resend API records `POST /emails` and the fake SES records `SendEmail`, so the suite checks what was handed over, not a delivered message. The fakes implement only the endpoints the app and the gateways call (`README.md` → Resend gateway, Amazon SES gateway).
- **SES gateway response streaming:** the gateway runs under the Lambda runtime interface emulator, which buffers a function's whole response and refuses one over 6 MB, so streaming through a function URL and downloads over 6 MB are not covered; the suite reads attachments and raw messages well under that.
- **AWS itself for the SES gateway:** the receipt rule, the bucket policy, the execution role and the function URL's permissions exist only on AWS; the fake SES calls the function with the receipt event SES would send and the fake function URL turns HTTP requests into its events.
- **The LLM and decision drivers other than the replayed ones:** `openai`, `anthropic` and `disabled` for the LLM, `openai` and `disabled` for the decision model; each needs its own fixture and recordings (above).
- **The `turso` database driver:** it needs Turso's hosted service.
- **The `metis` phishing driver:** see phishing detection above.
- **Other apps:** the desktop shell, the mobile shell and the marketing site.

## 4. Inherent to replay

- Chats replay only their scripted turns; any other message misses.
- Changing a label, a prompt, an agent's instructions or a summary card changes the request, so the recording no longer matches until `generate:record` runs again.
- With `METIS_DECISION_CLASSIFIER=true` the LLM classifier recordings are kept but never sent.
