# Changelog

Notable changes to the Metis server CLI, the `metis` binary that installs and runs a server, released under `cli-v<version>` tags. The server app has its own [changelog](../web/CHANGELOG.md).

Each release's notes are in [`releases/`](../../releases/), listed under Releases below. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the major version is 0, any release may change behavior.

## Unreleased

### Upgrade notes

- The app container gets a folder for its admin socket, `admin/` in the install folder, so applying this CLI's catalog after `sudo metis self-update` recreates the app once.
- `metis.json` moves to schema 3: the domain moves from `components.caddy` to a top-level `domain` entry. This CLI reads older files as they are and saves the new format the next time it changes the install (a change, an apply, an upgrade, an undo or an export); older CLIs then refuse the file until `sudo metis self-update`.

### Added

- `metis domain set HOST --behind-proxy` and `metis setup --domain HOST --behind-proxy` serve the domain through your own proxy or tunnel, such as Cloudflare Tunnel, nginx or Traefik, with no Caddy. `--listen IP` sets the address the app listens on for that proxy (default `127.0.0.1`). The Resend gateway and `--direct` object storage stay available on fixed ports 8787 and 9000 of that address. The CLI prints the route your proxy needs for each host and creates no A record.
- `metis status` shows the domain and whether Caddy or your proxy serves it.
- `metis user create EMAIL --name NAME` creates a user with a password and an authenticator app, and prints the authenticator secret and backup codes once.
- `metis user connect imap|caldav|carddav|gateway|s3|webdav|ftp|sftp EMAIL` signs in as the user and connects an account on one of the server's entries, optionally into a workspace with `--workspace`; `metis user attach mailbox|calendar|drive|address-book EMAIL ID` attaches one to a workspace of theirs.
- `metis user handover EMAIL` hands a set-up account to its person: it removes the password, authenticator app, passkeys and backup codes, ends every session and emails a link to set a password, valid for 7 days, or prints it when the server cannot send email. After that the CLI can no longer act for the account.
- The `metis user` commands read passwords and codes from standard input, never from flags, print their results as JSON, and need a server release with the admin socket.

### Changed

- Mail gateways are one component: `metis add gateway cloudflare`, `metis add gateway resend` and `metis add gateway ses` replace `gateway-cloudflare`, `gateway-resend` and `gateway-ses`, and `metis remove gateway …` replaces the three remove commands. A domain has one gateway, `metis status` lists every gateway on one **gateway** line, and removing any gateway warns that its mailboxes are quarantined.
- Every gateway's server entry is stored in `METIS_GATEWAY_SERVERS` with the id `metis-gateway-DOMAIN` and a `logo` naming its backend, and the remote commands print that line.

## Releases

- [0.1.2](../../releases/cli-v0.1.2.md) - 2026-11-25
- [0.1.1](../../releases/cli-v0.1.1.md) - 2026-11-17
- [0.1.0](../../releases/cli-v0.1.0.md) - 2026-11-13
