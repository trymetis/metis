# Changelog

Notable changes to the Metis server CLI, the `metis` binary that installs and runs a server, released under `cli-v<version>` tags. The server app has its own [changelog](../web/CHANGELOG.md).

Each release's notes are in [`releases/`](../../releases/), listed under Releases below. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the major version is 0, any release may change behavior.

## Unreleased

### Upgrade notes

- On a server whose updater runs under systemd, applying this CLI's catalog after `sudo metis self-update` recreates the app once.

### Fixed

- The app starts again by itself after a server reboot when the updater runs under systemd.

## Releases

- [0.2.0](../../releases/cli-v0.2.0.md) - 2026-12-17
- [0.1.2](../../releases/cli-v0.1.2.md) - 2026-11-25
- [0.1.1](../../releases/cli-v0.1.1.md) - 2026-11-17
- [0.1.0](../../releases/cli-v0.1.0.md) - 2026-11-13
