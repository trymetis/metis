# Changelog

Notable changes to the Metis server CLI, the `metis` binary that installs and runs a server, released under `cli-v<version>` tags. The server app has its own [changelog](../web/CHANGELOG.md).

Each release's notes are in [`releases/`](../../releases/), listed under Releases below. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the major version is 0, any release may change behavior.

## Unreleased

### Changed

- Mail gateways are one component: `metis add gateway cloudflare`, `metis add gateway resend` and `metis add gateway ses` replace `gateway-cloudflare`, `gateway-resend` and `gateway-ses`, and `metis remove gateway …` replaces the three remove commands. A domain has one gateway, `metis status` lists every gateway on one **gateway** line, and removing any gateway warns that its mailboxes are quarantined.
- Every gateway's server entry is stored in `METIS_GATEWAY_SERVERS` with the id `metis-gateway-DOMAIN` and a `logo` naming its backend, and the remote commands print that line.

## Releases

- [0.1.2](../../releases/cli-v0.1.2.md) - 2026-11-25
- [0.1.1](../../releases/cli-v0.1.1.md) - 2026-11-17
- [0.1.0](../../releases/cli-v0.1.0.md) - 2026-11-13
