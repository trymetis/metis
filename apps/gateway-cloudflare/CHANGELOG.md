# Changelog

Notable changes to the Cloudflare Email gateway, the Worker that receives and sends a domain's mail through Cloudflare Email Routing and Email Sending, released under `gateway-cloudflare-v<version>` tags. The server app has its own [changelog](../web/CHANGELOG.md).

Each release's notes are in [`releases/`](../../releases/), listed under Releases below. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the major version is 0, any release may change behavior.

## Unreleased

### Upgrade notes

- The schema adds a `push_subscription` table; `metis add gateway-cloudflare` applies it when it deploys the release; a gateway deployed by hand needs `bun run db:apply` before the new Worker runs.

### Added

- The gateway pushes each new message, each Sent copy and each restored message to the Metis instance that registered for the mailbox, so Metis no longer lists the mailbox on every check for workflow mail triggers. Metis registers itself through `PUT /v1/push` and `DELETE /v1/push` with the mailbox token; nothing needs configuring on the gateway. A failed push is recovered by the next one that succeeds. `GET /v1/health` reports `push: true`, and `GET /v1/messages` takes `since` to list only mail dated from that time.

## Releases

- [0.1.1](../../releases/gateway-cloudflare-v0.1.1.md) - 2026-11-17
- [0.1.0](../../releases/gateway-cloudflare-v0.1.0.md) - 2026-11-13
