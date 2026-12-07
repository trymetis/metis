# Changelog

Notable changes to the Metis Suite server: the app, worker and preflight images, released together under `app-v<version>` tags. The server CLI, the mail gateways, the desktop app and the mobile app have their own changelogs in [`apps/cli/`](../cli/CHANGELOG.md), [`apps/gateway-resend/`](../gateway-resend/CHANGELOG.md), [`apps/gateway-ses/`](../gateway-ses/CHANGELOG.md), [`apps/gateway-cloudflare/`](../gateway-cloudflare/CHANGELOG.md), [`apps/desktop/`](../desktop/CHANGELOG.md) and [`apps/mobile/`](../mobile/CHANGELOG.md).

Each release's notes are in [`releases/`](../../releases/), listed under Releases below. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the major version is 0, any release may change behavior. Releases install forward only; **Upgrade notes** say what an operator does beyond clicking Upgrade.

## Unreleased

### Upgrade notes

- Contains a database migration that adds a column for the instance's gateway push secret; preflight generates the secret once, in a new config version that the history lists as a seed of Workflow runner.
- Gateway push needs Cloudflare Email, Resend and Amazon SES gateway releases with push; with an older gateway, its mailboxes keep being scanned as before.

### Added

- Workflow mail triggers on Cloudflare Email, Resend and Amazon SES mailboxes on Inbox, Spam and Sent are told about new mail by their gateway instead of listing the mailbox on every check, once the workflow public URL is set. Metis registers each watched mailbox on its gateway itself, and mail that arrived while Metis was unreachable starts its workflows when the gateway's next push succeeds.
- Cloudflare Email, Resend and Amazon SES server entries take an optional `pushReregisterSec`, which repeats each mailbox's push registration that often so a gateway that lost it gets it back.
- When a gateway refuses a push registration, the workflow trigger shows why in the editor and the dashboard's System overview counts the failing triggers; a workflow public URL that is not `https://` gets a warning on save and on the System overview.

### Fixed

- Compact summary cards on message rows and above an opened message no longer overlap the date or the next pane when the space is narrow, such as with a message or the agent open: they show fewer details and their buttons become icons until there is room.
- Links on summary cards, such as **Track**, **Join**, **Pay** and **View order**, are announced as links by screen readers instead of as buttons.
- In search, results from an earlier query no longer show under what you are typing, so a late answer can no longer move the highlight and make Enter open a message instead of the command you picked.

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
