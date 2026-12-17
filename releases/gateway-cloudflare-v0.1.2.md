---
date: 2026-12-17
---

### Upgrade notes

- The schema adds a `push_subscription` table; `metis add gateway cloudflare` applies it when it deploys the release; a gateway deployed by hand needs `bun run db:apply` before the new Worker runs.

### Added

- The gateway pushes each new message, each Sent copy and each restored message to the Metis instance that registered for the mailbox, so Metis no longer lists the mailbox on every check for workflow mail triggers. Metis registers itself through `PUT /v1/push` and `DELETE /v1/push` with the mailbox token; nothing needs configuring on the gateway. A failed push is recovered by the next one that succeeds. `GET /v1/health` reports `push: true`, and `GET /v1/messages` takes `since` to list only mail dated from that time.
