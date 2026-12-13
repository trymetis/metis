# Mail gateways — the `/v1` contract, Cloudflare Email, Resend and Amazon SES

The mail backends that are separate services speaking one HTTP contract, and the one client Metis uses for all of them. Paths are from the repository root. See also [AGENTS.md](../AGENTS.md), [servers.md](servers.md), [mail.md](mail.md), [search.md](search.md), `apps/gateway-cloudflare/README.md`, `apps/gateway-resend/README.md`, `apps/gateway-ses/README.md`.

## Code map

| Concern                            | Where                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Wire types, folders, limits        | `packages/gateway-contract/src/wire.ts` → `WireEmail`, `FOLDERS`                                                                                                                                                                                                                                 |
| The `/v1` route table + auth       | `packages/gateway-contract/src/router.ts` → `handleRequest`, `GatewayStore`, `Gateway`                                                                                                                                                                                                           |
| Push: routes, signing, challenge   | `packages/gateway-contract/src/push.ts` → `PushStore`, `pushMessage`, `runChallenge`, `signPush`, `verifyPush`, `challengeAnswer` · `router.ts` → `handlePush`, `pushStored` · each gateway's `push_subscription` table in `schema.sql` · Resend `apps/gateway-resend/src/push.ts` → `pushStore` |
| Shared helpers                     | `packages/gateway-contract/src/text.ts` → `snippetOf`, `firstMessageId`, `normalizeThreadKey`, `likePattern` · `cursor.ts` → `encodeCursor` · `crypto.ts` → `sha256Hex`                                                                                                                          |
| Token CLI                          | `packages/gateway-contract/src/token-cli.ts` (bin `metis-gateway-token`; each gateway's `bun run token`; usage printed by the CLI)                                                                                                                                                               |
| Cloudflare Worker                  | `apps/gateway-cloudflare/src/index.ts` → default export `email` / `fetch` · `apps/gateway-cloudflare/wrangler.jsonc` · `schema.sql`                                                                                                                                                              |
| Resend gateway: HTTP               | `apps/gateway-resend/src/app.ts` → `handleRequest` · `server.ts` · `env.ts` · `webhook.ts` → `verifyWebhook`                                                                                                                                                                                     |
| Resend gateway: ingest and storage | `apps/gateway-resend/src/ingest.ts` → `ingestReceived` · `poll.ts` → `startPolling`, `pollReceived` · `resend.ts` · `db.ts` · `blob.ts` → `blobs` · `apps/gateway-resend/Dockerfile`                                                                                                             |
| SES gateway: Lambda and HTTP       | `apps/gateway-ses/src/lambda.ts` → `handler` · `app.ts` → `handle` · `send.ts` → `sendMail` · `env.ts`                                                                                                                                                                                           |
| SES gateway: ingest and storage    | `apps/gateway-ses/src/ingest.ts` → `ingestReceipt` · `store.ts` → `store`, `deleteUnreferencedRaw` · `schema.sql` · `scripts/apply-schema.ts` · deployment list in `apps/gateway-ses/README.md`                                                                                                  |
| Metis's one client                 | `apps/web/src/mail/providers/gateway-client.ts` → `gatewayMail`, `GatewayTarget`, `registerPush`, `unregisterPush`                                                                                                                                                                               |
| Metis's adapter entry              | `apps/web/src/mail/adapter.ts` → `MAIL_ADAPTERS` (`cloudflare`, `resend` and `ses` all map to `gatewayMail`)                                                                                                                                                                                     |
| Metis-side verify                  | `apps/web/src/connections/drivers/gateway.ts` → `gatewayDriver`                                                                                                                                                                                                                                  |
| Server entries and logos           | `apps/web/src/config/schema.ts` → `gatewayServersSchema` (`METIS_GATEWAY_SERVERS`) · `apps/web/src/connections/types.ts` → `GATEWAY_LOGOS` · `apps/web/src/components/provider-meta.tsx` → `serverMeta`                                                                                          |

## Rules

### The contract

- **A gateway is a separate service that speaks `/v1` and owns the provider's secrets.** This repository ships three (Cloudflare Email, Resend, Amazon SES); Metis stores only a per-address gateway token.
- **The contract is provider-neutral (it is `MailAdapter` over HTTP), so Metis has one provider for every gateway: `gateway`.**
  - One server list (`gatewayServers`, seeded from `METIS_GATEWAY_SERVERS`), one connection provider, one `MAIL_ADAPTERS` entry (`gatewayMail` over a `GatewayTarget`) and one driver (`gatewayDriver`).
  - Nothing in Metis depends on which backend serves an entry; the entry's optional `logo` only picks the mark the UI shows ([servers.md](servers.md)).
- **Another backend is a new gateway service, with no change in Metis**: an operator adds its entry to the gateway server list.
- **The contract is written once, in `packages/gateway-contract`, using only APIs both the Workers runtime and Bun have.** A gateway supplies its storage behind `GatewayStore` (D1 + R2, libSQL + a directory or S3, or libSQL + S3), its sending through `Gateway.send`, its ingest, and any extra routes of its own (Resend's webhook). Nothing below `/v1` is shared between gateways: each runs in its own environment (a Worker, a container, a Lambda function).
- **The gateway owns its storage**; Metis's schema and migrations never include it.
- **Each gateway is its own release track, apart from the server's** (`gateway-resend-v*`, `gateway-ses-v*`, `gateway-cloudflare-v*`, each with a `CHANGELOG.md` in its folder), because each runs and is deployed on its own.
  - The contract's path is its version: every gateway speaks `/v1` and so does the server, so any gateway release works with any server release, and neither names the other.
  - The tag is the version; no file holds it.
  - `.github/workflows/gateways.yml` publishes one release: the Resend image `ghcr.io/trymetis/metis-gateway-resend:VERSION` (its own GHCR package, public like the `metis` image's) with `gateway-resend/vVERSION/image.txt` naming it, `gateway-ses.zip` under `gateway-ses/vVERSION/`, or `gateway-cloudflare.zip` under `gateway-cloudflare/vVERSION/` ([self-host.md](self-host.md)).
  - Each folder's `version.txt` names the newest release that is not a pre-release.
- **The `metis` CLI sets each gateway up from those artifacts** ([cli.md](cli.md)): `metis add gateway cloudflare`, `resend` and `ses` deploy the gateway's newest release (or the one `--version` names), create the provider's resources, write the admin `API_TOKEN` to `env/` and store a `metis-` server entry; `metis gateway token` mints, names and revokes mailbox tokens. Each README keeps the manual steps.
- **`snippetOf` builds every gateway snippet from the HTML's visible text, and from the plain text only when that is empty.**
  - It reads at most 64 KB from `<body>`, drops `head`, `title`, `style`, `script`, `noscript`, `template`, `xml`, `svg` and comments, decodes entities, and strips the invisible filler characters newsletters pad their preview text with.
  - It runs once at ingest and at send with a bounded cost, so it fits the Workers CPU limit; the list serves the stored snippet as is.
- **Gateway bodies are decoded once at ingest, and not by IMAP's charset rule** ([mail.md](mail.md)).
  - Cloudflare and SES take the text PostalMime decodes: by the part's label, through its aliases for labels such as `cp936`; with no label or one it does not know, as UTF-8 when the bytes are valid UTF-8 and as Windows-1252 otherwise. PostalMime has no hook for another decoder, and the Worker has no `nodejs_compat` for iconv-lite.
  - Resend's API returns `html` and `text` already decoded, so Resend decides those bodies.

### Push

- **A gateway pushes each new message's id to the Metis instance that registered for its address**, so Metis stops listing the mailbox for workflow mail triggers; what Metis does with it is in [workflow-graph.md](workflow-graph.md).
  - It pushes after ingest (`inbox`, or `spam` on SES), after `/v1/send` stores the Sent copy and after a restore puts a message back in a folder (`pushStored`).
  - Cloudflare pushes under `ctx.waitUntil` and Resend without awaiting (the gateway's `defer`); SES awaits the push before the handler returns, because Lambda freezes once it returns.
  - `GET /v1/health` answers `push: true` when the store implements all four `PushStore` methods; any gateway release still works with any server release, and a gateway without push keeps being listed.
- **Registration is per address, with the mailbox token.** `PUT /v1/push { url, secret }` and `DELETE /v1/push` are mailbox routes, so a token holder can point only its own address's pushes somewhere; the admin token is refused. One `push_subscription` row per address.
- **A callback is stored only after it answers a signed challenge.** The URL must be `https` with no credentials or fragment.
  - The gateway POSTs `{ type: "challenge", nonce }`, signed, and stores the row only if the 200 body is the HMAC-SHA256 of the nonce under the secret.
  - The same URL and secret again is a no-op without a challenge; the answer's `changed` says which happened.
- **Every push and challenge is signed with the registration's secret**: `Metis-Push-Timestamp` (Unix seconds) and `Metis-Push-Signature: sha256=<HMAC of "<timestamp>.<body>">`. The body is `{ type: "message", address, folder, id, created_at, missedSince? }`; the receiver allows a 300 s window (`PUSH_WINDOW_SEC`).
- **A push follows no redirects, times out after `PUSH_TIMEOUT_MS`, and never reads the response body.**
- **Failed pushes are recovered with writes only on failure.** A failed push (any non-2xx, a timeout, a network error) sets `failing_since` when the row has none; the next 2xx push carries it as `missedSince` and clears it; a `410` deletes the row, because Metis no longer watches that mailbox.
- **`GET /v1/messages` takes `since`**, served by each store's `(to_address, folder, date)` index, for the catch-up listing after missed pushes.
- **Revoking an address's token deletes its registration.**
- **Push secrets are stored in the gateway's database as they arrive**, like everything else a gateway stores; the signature, not the secret's storage, is what a callback trusts.

### Tokens

- **Every API token is scoped to one address and stored as a sha256 row.**
  - `/v1/send` sends only as the token's own address.
  - The admin `API_TOKEN` manages tokens; the mailbox routes refuse it.
- **A mailbox's sender name is gateway data: Metis sends only the bare address, and the gateway adds the name.**
  - `handleSend` reads `senderName` and passes it as `OutgoingMail.fromName`; `storeOutgoing` writes it on the Sent and draft copies.
  - `POST /v1/tokens` sets it when the body has `name` and keeps it otherwise, so rotating a token keeps the name; `PATCH /v1/tokens` changes or clears it without a new token; `DELETE` removes it with the token.
  - A name is trimmed, one line with no control characters, and at most `SENDER_NAME_MAX_CHARS` long; an empty name clears it.
- **Sender names live in a `sender_names` table keyed by address, not a `tokens` column**, because every deploy re-applies `schema.sql` and only `CREATE … IF NOT EXISTS` is idempotent there.
- **Each gateway puts the name in `From` its provider's way.** Cloudflare passes `{ name, email }` to the `send_email` binding; Resend gets `Name <address>`, quoted when the name holds characters outside RFC 5322 `atext`; SES builds `From` with `MailComposer` and keeps `FromEmailAddress` the bare address its IAM `ses:FromAddress` condition matches.
- **Metis refuses an admin token or a mismatched one at connect time** ([servers.md](servers.md)): `gatewayDriver`'s `verify` requires the email on the entry's domain, the health echo's domain to match the entry, and the token's address to equal the email.

### Cloudflare

- **Cloudflare Email is one Worker per domain, serving many mailboxes**: every row is keyed by the envelope recipient.
- **The Worker writes raw MIME to R2 before parsing it**, so a parse failure still leaves the raw message for the operator.
- **Cloudflare ingestion is idempotent per `(to_address, Message-ID)`**, because retries come from the sending MTA and carry no attempt marker.
- **The Worker hands `send_email` each attachment as bytes (`base64ToBytes`), never as a string.**
  - In production the binding treats a string `content` as the file's text and base64-encodes it again, so recipients get the base64 as the file; Cloudflare's docs call a string "Base64", which is wrong.
  - Cloudflare documents that wrangler's local `send_email` simulation cannot serialize binary content, so attachment sends are not exercised under `wrangler dev`; the e2e suite sends none through this gateway.

### Resend

- **Resend has to be a gateway, because no per-mailbox Resend credential can read mail.**
  - Its API keys are `sending_access` (send only, pinnable to one `domain_id`) or `full_access` (account-wide: mints keys, deletes domains), and reading inbound needs `full_access`.
  - An account-wide key in `connection.credentials` would break the encryption threat model ([connections.md](connections.md)), so the gateway holds it.
- **The Resend gateway is the archive.** Resend deletes inbound after 30 days, so the gateway copies raw MIME and attachments to its own storage at ingest.
- **Resend ingest is idempotent per Resend email id.**
- **A Resend domain receives as a catch-all, so the gateway keeps mail only for addresses with a token row.** Minting a token is what brings an address into existence and establishes ownership.
- **List and read traffic stay inside the Resend gateway's own store**, because Resend's rate limit is per team.
- **The Resend gateway stores every `date` as `toISOString()` text**, because keyset paging compares dates as strings.
  - `isoDate` (`src/ingest.ts`) parses Resend's `created_at`, rewrites its Postgres-style form (`2023-04-03 22:13:42.674981+00`) when plain parsing fails, and falls back to the time of ingest.
- **Directory blob keys are checked segment by segment** (`KEY_SEGMENT` in `src/blob.ts`), so a Resend attachment id cannot escape `BLOB_DIR`.

### Amazon SES

- **The SES gateway is a Lambda function behind a function URL, with rows in libSQL and raw mail and attachments in the receiving S3 bucket.**
  - It is a zip, not an image, because Lambda runs container images only from ECR in the function's own region.
  - The zip is one ESM bundle with no native modules (`@libsql/client/web`), so one artifact runs on `arm64` and `x86_64`.
- **The function URL streams responses** (`RESPONSE_STREAM`, `awslambda.streamifyResponse` in `lambda.ts`), so raw messages and attachments over Lambda's 6 MB buffered limit download from the same endpoint the server entry names.
  - The function stays outside a VPC, because function URLs do not stream inside one.
- **SES invokes the function with metadata only.** `Records[].ses.mail.messageId` is also the object key the receipt rule's S3 action wrote (no prefix), and `receipt.recipients` are the envelope recipients the rule matched.
- **One row per claimed recipient, all pointing at one raw object.**
  - A recipient is claimed when its lowercased address is on `MAIL_DOMAIN` and has a token row; mail with no claimed recipient has its raw object deleted.
  - Each row gets its own attachment copies under `att/ROW_ID/INDEX`, so the router's per-row attachment keys work unchanged.
  - The raw object is deleted with its last row: `deleteBlobs` deletes attachment keys directly and a raw key only when no row still names it (`deleteUnreferencedRaw`).
- **SES ingest is idempotent per `(to_address, ses_message_id)` and `(to_address, Message-ID)`**: a redelivered event finds its rows and stores nothing.
- **A spam or virus verdict of `FAIL` stores the message in the Spam folder.**
- **SES replaces any `Message-ID` a sender supplies**, so the gateway writes none and returns SES's own (`<MessageId@email.amazonses.com>` in us-east-1, `<MessageId@REGION.amazonses.com>` elsewhere), which threads the Sent copy.
- **The S3 client uses path-style requests and follows region redirects**, so the bucket may sit in another receiving region than the function.
- **The execution role sends only from the gateway's domain**: `Resource` names the domain identity and `identity/*@DOMAIN`, with `StringLike` on `ses:FromAddress`; `StringLike` is case-sensitive, so `MAIL_DOMAIN` is lowercased and `/v1/send` sends as the token's lowercased address. A new mailbox needs no IAM change.
- **The role may list the bucket**, so a missing object is a `NoSuchKey` (404 to the client), not a 403.
- **The gateway's rule joins the active rule set**; only when none is active is one created and activated, and removing the gateway deletes only its rule, because one active set per region governs all receiving.

## How it works

- **Cloudflare ingest.** The Worker's `email` handler normalizes the envelope recipient, skips a known `(to_address, Message-ID)`, puts the raw message in R2 (`RAW`), then indexes it in D1 (`DB`). Its `fetch` handler serves `/v1` through `handleRequest`.
- **Resend ingest.**
  - The webhook (`verifyWebhook`) delivers new email ids; with `POLL_INTERVAL_SEC` above 0, `startPolling` also polls `GET /emails/receiving` as a catch-up for local development and missed deliveries.
  - `ingestReceived` resolves the recipient (`received_for`, else `to`) and stores raw MIME and attachments in `blobs` (S3-compatible storage through the AWS SDK, or `BLOB_DIR` when none is configured) before writing the row in libSQL.
- **SES ingest.** SES receives for the domain, its receipt rule writes the raw message to the bucket and invokes the function asynchronously with the receipt event. `ingestReceipt` keeps the claimed recipients that have no row yet, reads and parses the object once (`postal-mime`), writes each row's attachments and row, and deletes the raw object when no row ended up naming it. A failed invocation falls to Lambda's asynchronous retries and the function's failure destination; the raw message stays in the bucket.
- **SES HTTP.** `lambda.ts` turns a function URL event into a `Request`, runs the contract's `handleRequest` and streams the `Response` through `awslambda.HttpResponseStream`. `/v1/send` builds the MIME message with nodemailer's `MailComposer` and sends it with SESv2 `SendEmail` (`Content.Raw`), naming every recipient in `Destination` so Bcc is delivered.
- **Threading and cursors.** Gateways synthesize threads from Message-ID headers (`firstMessageId`, `normalizeThreadKey`) and page with a keyset cursor (`encodeCursor`).

## Deliberate limits

- **A gateway body can read differently from the same message over IMAP.** On Cloudflare and SES, UTF-8 labelled Latin-1 reads as Windows-1252 and `utf-7`, `cp850` or `ibm437` bodies fall back as unknown labels; on Resend, Resend's decoding decides.
- **Gateways are degraded like IMAP**: SQL `LIKE` search (`likePattern`, [search.md](search.md); SQLite ignores case for ASCII only), synthesized threading, app-level folders, and no mail from before the gateway's setup.
- **The SES gateway has no catch-up poll**: a receipt event that keeps failing ends in the function's failure destination, with the raw message still in the bucket.
- **A sandboxed SES account sends only to verified addresses** until AWS grants production access for the region.
- **Gateway mailboxes exist only in self-hosted setups.** Metis Cloud does not support them, so they never count as "Metis storing mail".
