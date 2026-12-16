# Changelog

Notable changes to the Metis Suite server: the app, worker and preflight images, released together under `app-v<version>` tags. The server CLI, the mail gateways, the desktop app and the mobile app have their own changelogs in [`apps/cli/`](../cli/CHANGELOG.md), [`apps/gateway-resend/`](../gateway-resend/CHANGELOG.md), [`apps/gateway-ses/`](../gateway-ses/CHANGELOG.md), [`apps/gateway-cloudflare/`](../gateway-cloudflare/CHANGELOG.md), [`apps/desktop/`](../desktop/CHANGELOG.md) and [`apps/mobile/`](../mobile/CHANGELOG.md).

Each release's notes are in [`releases/`](../../releases/), listed under Releases below. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the major version is 0, any release may change behavior. Releases install forward only; **Upgrade notes** say what an operator does beyond clicking Upgrade.

## Unreleased

### Upgrade notes

- Contains a database migration that adds a column for the instance's gateway push secret; preflight generates the secret once, in a new config version that the history lists as a seed of Workflow runner.
- Gateway push needs Cloudflare Email, Resend and Amazon SES gateway releases with push; with an older gateway, its mailboxes keep being scanned as before.
- Contains a database migration that adds a column recording whether the process that runs workflows has a spool folder.
- Contains a database migration that renames the fields of mail, attachment, event, file, folder and contact values in saved workflows and their run history: `mailbox` becomes `mailboxEmail`, an attachment's `name` becomes `filename`, an event's `calendar` becomes `calendarName` and its `organizer` holds the organizer's `email` and `name`, a file's or folder's `url` becomes `webUrl`, and a contact's `name`, `emails` and `phones` hold their parts (`name.display`, each entry's `value`). Expressions in saved workflows are rewritten to match; a workflow with an expression the upgrade cannot convert is turned off with a note naming the steps to fix.
- A workflow **Copy a file** within an FTP or SFTP server whose Pool size is 1 now needs `METIS_WORKFLOW_SPOOL_DIR` set to a writable folder on the process that runs workflows (the worker under `bullmq`, else the app); without it the step is blocked. Deploy checks, the System overview and every settings save warn about such servers until the process that runs workflows reports a writable spool folder, and warn when the folder it is given cannot be written.
- `METIS_CLOUDFLARE_SERVERS`, `METIS_RESEND_SERVERS` and `METIS_SES_SERVERS` are replaced by one list, `METIS_GATEWAY_SERVERS`, and are no longer read. Move their entries into it, adding `"logo":"cloudflare"`, `"resend"` or `"ses"` to keep each server's mark; on a server the `metis` CLI runs, do this in `/opt/metis-suite/.env` before upgrading, and rename each `metis-cloudflare-…`, `metis-resend-…` or `metis-ses-…` id to `metis-gateway-…` with the same ending.
- Contains a database migration that merges the stored Cloudflare Email, Resend and Amazon SES server lists into the mail gateway list, with each server's logo set to its backend, and moves their mailboxes onto it; ids made by the `metis` CLI become `metis-gateway-` plus the domain. Connected mailboxes move with their server and keep working; a server whose name another gateway server already has gets its backend's name appended, such as `example.com (Resend)`. Saved searches that use `provider:cloudflare`, `resend` or `ses`, workflow expressions that compare a mailbox's provider to one of them, and workflow run values, are rewritten to `gateway`.

### Added

- On servers the `metis` CLI runs, the app serves an admin socket (`METIS_ADMIN_SOCKET`) that `metis user create` and `metis user handover` use to create accounts with an authenticator app and to hand them over to their people.
- A handed-over account's person gets an email with a link to set their own password, valid for 7 days, and sets up two-factor authentication at their first sign-in.
- The audit log records accounts created and handed over by the server CLI, and every mailbox, calendar, drive and address book connected or attached to a workspace, whether from the app, the assistant, MCP or the CLI.
- Workflow mail triggers on Cloudflare Email, Resend and Amazon SES mailboxes on Inbox, Spam and Sent are told about new mail by their gateway instead of listing the mailbox on every check, once the workflow public URL is set. Metis registers each watched mailbox on its gateway itself, and mail that arrived while Metis was unreachable starts its workflows when the gateway's next push succeeds.
- Cloudflare Email, Resend and Amazon SES server entries take an optional `pushReregisterSec`, which repeats each mailbox's push registration that often so a gateway that lost it gets it back.
- When a gateway refuses a push registration, the workflow trigger shows why in the editor and the dashboard's System overview counts the failing triggers; a workflow public URL that is not `https://` gets a warning on save and on the System overview.

### Changed

- Cloudflare Email, Resend and Amazon SES servers are one kind, mail gateways: Dashboard → System lists them all on one **Mail gateways** page, and each server's optional **Logo** picks the mark shown next to its mailboxes in the app, with a generic mark when none is set. In search and workflows, these mailboxes' provider is `gateway`.
- The assistant's and MCP's create, update, move, rename, archive, restore, delete and send tools return the item they created or changed instead of a confirmation: the event, contact, file or folder, the message's id, the draft's id, or the ids that were deleted.
- Checking an email for phishing through the assistant or a connected AI client counts toward the same per-user limit as the check in the mail app; a result already checked is reused without counting.
- Workflow mail, event, file and contact values carry everything the app shows about them, such as each recipient's name, the reply-to address, the conference details of an event, the parts of a contact's name, its addresses, websites, birthday and groups, and whether a file is a provider document.
- Workflow run history and pending approvals show email addresses as they are, instead of replacing addresses outside the workspace's own accounts with "[hidden address]".
- Mail sent by the AI assistant, a connected AI client or a workflow's **Send mail**, **Reply** or **Forward** step now gets the Bcc that **Before mail is sent** workflows add, like mail sent from the composer. The assistant and AI clients are told which addresses were added when they send or schedule, and a workflow run shows them on the step.
- **Pin folder** and **Unpin folder** are off by default for connected AI clients, like every other tool the assistant asks approval for; a client that never switched them on loses them until someone turns them on in its settings.
- Connected AI clients get each tool's result as structured content that matches the tool's published output schema, and a tool that fails or refuses comes back as an error result instead of a successful result with an `error` field.
- A connected AI client's tool settings and the consent page no longer offer **Analyze phishing** while phishing detection is off, or **Preview decision** while the decision workflow step is off.
- The assistant's approval card describes the change from the call itself, such as the mailbox, calendar, drive or address book it touches, instead of a summary the assistant wrote.
- The Mail, Calendar, Drive and Contacts assistants use the same tools as the Workspace Assistant; on All inboxes and All drives they act on each email's own mailbox and each file's own drive.

### Fixed

- Forwarding a message from the mail app includes its attachments, up to 25 MB in total; they show in the composer, where you can remove any before sending. Files that are too big or can't be fetched are named in a notice, and a file that can't be fetched can be retried without leaving the forward.
- An expired or already used password reset link shows "This reset link is invalid or has expired." instead of an empty form.
- Compact summary cards on message rows and above an opened message no longer overlap the date or the next pane when the space is narrow, such as with a message or the agent open: they show fewer details and their buttons become icons until there is room.
- Links on summary cards, such as **Track**, **Join**, **Pay** and **View order**, are announced as links by screen readers instead of as buttons.
- In search, results from an earlier query no longer show under what you are typing, so a late answer can no longer move the highlight and make Enter open a message instead of the command you picked.
- The assistant and MCP keep a message's new id after archiving, restoring or deleting it on IMAP, Outlook and Zoho, so the next action on that message works.
- The assistant and MCP return a file's new id after renaming or moving it on S3, WebDAV, FTP and SFTP drives, so the next action on that file works.
- Workflow **Move a file** and **Rename a file** steps work on S3, WebDAV, FTP and SFTP drives.
- Workflow **Copy a file** copies files larger than 10 MB, and copies within one Google Drive.
- Contacts that a workflow creates, edits or deletes show in Contacts straight away.
- The workflow **Read text** step reads files on Google Drive, OneDrive and S3 drives that download straight from the bucket, and reads the start of a text file larger than 10 MB instead of failing.
- Editing a draft through the assistant or MCP on a Zoho mailbox no longer loses the draft when saving the new version fails.

## Releases

- [0.4.2](../../releases/app-v0.4.2.md) - 2026-11-25
- [0.4.1](../../releases/app-v0.4.1.md) - 2026-11-17
- [0.4.0](../../releases/app-v0.4.0.md) - 2026-11-13
- [0.3.1](../../releases/app-v0.3.1.md) - 2026-11-08
- [0.3.0](../../releases/app-v0.3.0.md) - 2026-11-07
- [0.2.2](../../releases/app-v0.2.2.md) - 2026-11-05
- [0.2.1](../../releases/app-v0.2.1.md) - 2026-10-30
- [0.2.0](../../releases/app-v0.2.0.md) - 2026-10-28
- [0.1.2](../../releases/app-v0.1.2.md) - 2026-10-27
- [0.1.1](../../releases/app-v0.1.1.md) - 2026-10-26
- [0.1.0](../../releases/app-v0.1.0.md) - 2026-10-24
