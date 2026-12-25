---
title: Manage components
description: Add, change and remove the parts of a server the metis CLI runs, such as the updater, workers, object storage and mail gateways.
---

On a server the `metis` CLI runs, the app always runs. Everything around it is a component: a part you add or remove with one command. This page lists the components and what each command does. Run every command on the server, with `sudo`.

## The commands

| Command                     | What it does                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `sudo metis add worker`     | Adds a component, or changes one that is already on. Ends with "✓ worker is on".                                       |
| `sudo metis remove worker`  | Removes a component. Ends with "✓ worker is off".                                                                      |
| `sudo metis status`         | Shows each component, marked "ok" or "NOT HEALTHY".                                                                    |
| `sudo metis logs worker`    | Shows a component's log. See [Health checks](/self-hosting/operate/health-checks#check-the-server-with-the-metis-cli). |
| `sudo metis restart worker` | Restarts a component's containers.                                                                                     |

Each change shows what it does to the containers, for example:

```
  + create   metis-worker-1
  ~ recreate metis-app
  - remove   metis-redis
  > run preflight
```

When the app is created again, preflight runs first. If preflight fails, the app that was running keeps running, and the error shows the end of preflight's output.

Each component takes only its own flags. Both `add` and `remove` take `--yes` for every component, to go ahead without asking. `remove` also takes `--purge` for every component except `worker`. `--purge` deletes the component's data too: its Docker volumes, or its resources at a cloud provider. Without `--purge`, the data stays.

A flag that belongs to another component is refused. For example, `sudo metis remove worker --purge` stops with "Unknown flag: --purge." and then "Try --help for usage."

An unknown name is refused. For example, `sudo metis add redis2` stops with "Unknown command "redis2" for "metis add"." (or "for "metis remove"." with `remove`). Run `metis add` or `metis remove` alone to see the list of components. `metis logs` and `metis restart` refuse an unknown name with, for example, "redis2 is not a component; the components are sqld, caddy, updater, redis, worker, objstore, gateway." Removing a component that is not on is refused with, for example, "Worker is not on."

## Run add again to change a component

`metis add` on a component that is on changes it in place. It uses exactly the flags you give it. A flag you leave out goes back to its default:

- `worker` without `--replicas` goes back to one worker.
- `objstore` without `--data-dir` moves back to the Docker volume, and without `--direct` back to relayed transfers.
- `gateway resend` without `--database` and `--blobs` goes back to `own` and `dir`.
- A mail gateway without `--version` moves to its newest release.

Nothing copies data when a component moves, for example from a folder to a volume.

## Questions before a change

Some changes warn you and ask "Go ahead?" first. Answer **Yes**, or pass `--yes`:

- Adding or removing `worker`: the workflow runner settings go back to their `.env` values or defaults.
- Adding `sqld` on an install that uses another database: the app moves to an empty database.
- Removing `objstore` or any mail gateway: drives or mailboxes connected through it are quarantined (hidden from every workspace) when the app restarts. Removing a mail gateway that is not there stops with an error instead, with no warning and no question. See [Mail gateways](#mail-gateways).

If you answer **No**, the command stops with "Nothing changed."

Some components need another one. Adding `worker` adds `redis` too, with the notice "Added redis, which worker needs". The Resend gateway and `objstore --direct` need a domain: set one first with `sudo metis domain set mail.example.com`. A domain behind your own proxy counts too. See [Domain and HTTPS](/self-hosting/install/domain-and-https).

## sqld

The database server. It holds the app's database, in the `metis-sqld` volume. `metis setup` adds it unless you choose another database. `metis status` shows it as "namespace app".

- `sudo metis add sqld` on an install that uses another database, such as Turso, warns, for example: "DATABASE_URL is libsql://metis-app-acme.turso.io. The app moves to an empty database on the server's sqld; nothing is copied from the current one."
- `sudo metis remove sqld` is refused while something uses it, for example: "Sqld is in use by DATABASE_URL; move the app's database with sudo metis db move, or point them at another database first." The Resend gateway on `--database stack` counts too. The message then reads "DATABASE_URL, the Resend gateway's `--database stack`".
- `sudo metis db move` copies the database to Turso or another sqld and runs the app on it. The old copy stays in sqld until you remove it with `sudo metis remove sqld --purge`. See [Move the database off the server](/self-hosting/operate/export-and-import#move-the-database-off-the-server).
- `--purge` deletes the `metis-sqld` volume, with the database in it.

## caddy

The web server that serves the app over HTTPS. It comes and goes with your domain, so you never add or remove it yourself. `sudo metis domain set` adds it, and `sudo metis domain remove` removes it.

When your own proxy or tunnel serves the domain (`sudo metis domain set mail.example.com --behind-proxy`), Caddy does not run. `metis status` then shows no `caddy` line, and `sudo metis logs caddy` and `sudo metis restart caddy` say "Caddy has no containers."

See [Domain and HTTPS](/self-hosting/install/domain-and-https).

## updater

Runs upgrades and undo, and gives the dashboard its **Updates** page. `metis setup` adds it unless you leave it out.

```bash
sudo metis add updater
```

| Flag        | What it does                                                                   |
| ----------- | ------------------------------------------------------------------------------ |
| `--systemd` | Run it as a systemd service. This is the default when the server runs systemd. |
| `--docker`  | Run it as a container.                                                         |

Pass one of them, not both ("Pass `--systemd` or `--docker`, not both."). On a server without systemd, `--systemd` is refused with "`--systemd` needs systemd as PID 1; use `--docker`."

`sudo metis remove updater` prints "The Updates page disappears from the dashboard; upgrade with metis update". You can still upgrade and undo with `sudo metis update` and `sudo metis undo`. See [Upgrade and undo](/self-hosting/operate/upgrade-and-undo).

## redis

Redis (Valkey) for the workers' queue. `metis status` shows it as "Valkey, noeviction". `metis add worker` adds it for you. Removing it while the workers run is refused with "The workers use redis; run metis remove worker first." `--purge` deletes the `metis-redis` volume.

## worker

Workers run background work outside the app. `--replicas` sets how many worker containers run (default 1). `sudo metis remove worker` takes only `--yes`. See [Workers on a server the metis CLI runs](/self-hosting/configure/background-work#workers-on-a-server-the-metis-cli-runs).

## objstore

S3-compatible object storage on the server, listed as **Server storage** for drives. `--data-dir` keeps the files in a folder of the server, and `--direct` lets browsers transfer files through `storage.` followed by your domain. Behind your own proxy, `sudo metis add objstore --direct` ends with the routes your proxy needs, the storage host included. See [Storage on your server](/self-hosting/configure/drive-transfers#storage-on-your-server).

## Mail gateways

`gateway` sets up a mail gateway for a domain, and adds it to the **Mail gateways** server list, with the matching **Logo**. The word after `gateway` names the gateway: `cloudflare` (Cloudflare Email), `resend` (Resend) or `ses` (Amazon SES). For example:

```bash
sudo CLOUDFLARE_API_TOKEN=your-cloudflare-token metis add gateway cloudflare --domain example.com
```

Run `metis add gateway` or `metis remove gateway` alone to see the three. Each one has its own flags. `--domain` is required, except on `sudo metis remove gateway resend`, which finds the server's one Resend gateway. If the server has other gateways but no Resend gateway, that command stops with "Pass `--domain example.com`." instead. Without `--domain`, the other commands stop with the same message, also when you run them from your computer with `--remote` or `--endpoint`. On `remove`, every gateway takes `--domain`, `--purge` and `--yes`, plus:

| Gateway              | Other `remove` flags                                               |
| -------------------- | ------------------------------------------------------------------ |
| `gateway cloudflare` | `--remote`                                                         |
| `gateway resend`     | `--endpoint`                                                       |
| `gateway ses`        | `--remote`, and `--region` (with `--remote`: the gateway's region) |

Adding a gateway ends with, for example, "✓ the Cloudflare Email gateway for example.com is on". Behind your own proxy, adding the Resend gateway then prints the routes your proxy needs, the gateway's host included. See [Other hosts behind your proxy](/self-hosting/install/domain-and-https#other-hosts-behind-your-proxy). Removing one ends with "✓ the Cloudflare Email gateway for example.com is off".

- **One gateway per domain.** Adding a different gateway for a domain that already has one is refused, for example: "example.com already has the Cloudflare Email gateway; remove it first with sudo metis remove gateway cloudflare --domain example.com." Remove the gateway the message names, then add the new one. Running `add` again with the same gateway and domain changes that gateway instead.
- **One Resend gateway per server.** A second Resend gateway, for another domain, is refused: "The Resend gateway already serves example.com; remove it first with sudo metis remove gateway resend."
- **Removing a gateway that is not there** is refused. With no gateway on the server at all, the command stops with "Gateway is not on." With no gateway of that kind for the domain, it stops with, for example, "No Cloudflare Email gateway on this server serves example.org." These errors, and "Pass `--domain example.com`.", appear right away. The command shows no warning, asks nothing and changes nothing, with or without `--yes`.

See:

- [Set up the Cloudflare Email gateway](/self-hosting/mail-gateways/cloudflare-email)
- [Set up the Resend gateway](/self-hosting/mail-gateways/resend)
- [Set up the Amazon SES gateway](/self-hosting/mail-gateways/amazon-ses)

Mail gateways have their own releases, separate from Metis Suite releases, and any gateway release works with any Metis Suite release. Upgrading your instance never changes a gateway. To move a gateway to its newest release, run its `metis add` command again. To stay on one release, pass `--version`, such as `--version 0.1.0`. `metis status` compares each gateway with its newest release and shows when a newer one is out, for example "0.1.0, 0.2.0 is out: run metis add again to move it".

## While a change runs

Only one command changes the server at a time. While an upgrade runs, every command that changes the server stops at once with, for example, "An upgrade is running (started 14:02). Run metis status to follow it." Wait until it ends, then run the command again.

The same happens while an export or a database move runs, with "An export is running (started 14:02); the app is in maintenance until it ends. Try again then." or "A database move is running (started 14:02); the app is in maintenance until it ends. Try again then." See [While an export or a move runs](/self-hosting/operate/export-and-import#while-an-export-or-a-move-runs).
