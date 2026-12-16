# The `metis` CLI — installing and running a server

The Go binary that installs Metis on a Linux server, adds and removes its components, runs the dashboard's updater, and sets up Google and the three mail gateways, on the server or from any machine. Paths are relative to `apps/cli/` unless they name another folder.
See also [AGENTS.md](../AGENTS.md), [deployment.md](deployment.md), [updater.md](updater.md), [self-host.md](self-host.md), [configuration.md](configuration.md), [gateways.md](gateways.md), [database.md](database.md).

## Code map

| Concern                         | Where                                                                                                                                                                                                                                                                                   |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commands, modes and root checks | `cmd/metis/root.go` → `newRootCommand` · `modes.go` → `checkMode`, `modes`, `needsRoot`, `strictGroup` · `change.go` → `change`, `addComponent`, `removeComponent` · one file per command in `cmd/metis/`                                                                               |
| Setup and the release pin       | `cmd/metis/setup.go` → `runSetup`, `setupForm`, `pinRelease` · `internal/updater/meta.go` → `NewestCompatible`, `FetchMeta`, `CLISatisfies`                                                                                                                                             |
| Mode detection                  | `internal/mode/mode.go` → `Detect`, `Record` (`/etc/metis/install-dir`)                                                                                                                                                                                                                 |
| `metis.json` and its lock       | `internal/state/state.go` → `State`, `Load`, `Update`, `Create` · `lock_unix.go` → `Acquire`, `TryAcquire`                                                                                                                                                                              |
| The service catalog             | `internal/catalog/services.yml` (embedded, compose format) · `catalog.go` → `Load`, `Environment`, `Order`, `Pins`                                                                                                                                                                      |
| The stack engine                | `internal/stack/stack.go` → `Plan`, `Apply`, `Maintenance`, `RunOnce`, `Wait`, `Pull`, `Exec` · `spec.go` → `BuildSpec`, `Hash`, labels · `engine.go` → `Engine`                                                                                                                        |
| Env files                       | `internal/envfile/envfile.go` (raw `KEY=VALUE`, mode 600)                                                                                                                                                                                                                               |
| Secrets and the sqld key        | `internal/secrets/secrets.go` → `Token`, `EncryptionKey`, `NewSqldAuth`                                                                                                                                                                                                                 |
| sqld namespaces                 | `internal/sqld/sqld.go` → `CreateNamespaces`, `DeleteNamespace`                                                                                                                                                                                                                         |
| Components and a change         | `internal/components/components.go` (sqld, caddy, redis, worker, objstore) · `updater.go` (the updater and its systemd unit) · `gateways.go` · `install.go` → `Install`, `Runner.Change`, `Runner.First`                                                                                |
| Dashboard-setting keys          | `internal/components/keys.go` → `InstanceKeys` (checked against `apps/web/src/config/sections.ts` by `keys_test.go`)                                                                                                                                                                    |
| The domain and its proxy routes | `internal/components/domain.go` → `setDomain`, `removeDomain`, `ProxyRoutes`, `ListenAddress` · `internal/state/state.go` → `Domain`, `BehindProxy`, `ListenAddress`, `LocalAddress` · `cmd/metis/proxy_routes.go` → `printRoutes`                                                      |
| The Caddyfile                   | `internal/caddy/caddy.go` → `Sites`, `Render`, `Page`, `Write`, `WriteMaintenance`, `Ensure`, `Fronts`, `Frozen` · templates `Caddyfile.tmpl` and `maintenance.html`, embedded                                                                                                          |
| Docker install                  | `internal/docker/docker.go` → `Ensure`, `Install`                                                                                                                                                                                                                                       |
| Integrations                    | `internal/google`, `internal/cloudflare`, `internal/resend`, `internal/ses` · artifacts and tokens `internal/gateways`                                                                                                                                                                  |
| Export and import               | `cmd/metis/keygen.go`, `db_*.go`, `export_*.go` · `internal/keys`, `internal/archive`, `internal/hrana`, `internal/dbcopy`, `internal/export` ([export.md](export.md))                                                                                                                  |
| Users and handover              | `cmd/metis/user*.go` (`user create`, `user connect PROVIDER`, `user attach KIND`, `user handover`) · shared `cmd/metis/provisioning.go` → `secretReader`, `signInAs`, `appTarget` · `internal/users/admin.go` → `ConnectAdmin`, `MinProtocol` · `session.go` → `SignIn`, `Session.Call` |
| Config, Google, gateway tokens  | `cmd/metis/envchange.go` → `runConfig`, `runRemoteConfig` · `connect_google.go` → `connectGoogle` · `gateway_token.go` → `gatewayTokenFlags.access`                                                                                                                                     |
| Self-update                     | `cmd/metis/self_update.go`                                                                                                                                                                                                                                                              |
| The e2e build and suite         | `cmd/metis/e2e_trust.go` (`//go:build e2e`, `-X main.e2eCA`) · its test `e2e_trust_test.go` · the suite that runs the binary `e2e-cli/` ([e2e-cli.md](e2e-cli.md))                                                                                                                      |
| Forms and output                | `internal/ui/ui.go`                                                                                                                                                                                                                                                                     |
| The release track               | `CHANGELOG.md` · `bootstrap.sh` (the shim) · `licenses.tpl` · `.github/workflows/cli.yml` ([self-host.md](self-host.md))                                                                                                                                                                |

## Rules

### Commands

- **Every action is its own cobra subcommand, with only the flags and positional arguments it uses.** An action is never chosen by a positional argument or a flag (`domain set HOST` and `domain remove`, `gateway token name ADDRESS NAME`).
  - Shared flags go on the parent as persistent flags (`gateway token --endpoint`); `--accessible` is the one global flag.
  - `add`, `remove`, `domain` and `gateway token` refuse an unknown subcommand ("Unknown command") through `strictGroup`, so a script still on an argument form such as `metis domain mail.example.com` fails instead of printing help and exiting 0.
- **Each command and subcommand is its own file in `cmd/metis/`, named after its command path** (`add_worker.go`, `gateway_token_create.go`).
  - The file holds the command, its flags and the logic only it uses; a parent's file adds its children.
  - Code several commands share lives in files that name no command (`change.go`, `identity.go`, `install_data.go`, `upgrade.go`).

### Modes

- **The mode is decided once per run by whether `/etc/metis/install-dir` exists.** It names the install folder (`/opt/metis-suite` unless `metis setup --dir` chose another).
  - **Server mode**: Linux (amd64 or arm64) with Docker; every command that changes the server runs as root.
  - **Remote mode**: any machine, no root, no Docker needed. Anything but the commands below stops with "This machine has no Metis install".
  - Remote commands touch only outside services: `connect google`, `config set` and `unset` with `--env-file`, the gateway commands with `--remote` or `--endpoint`, `gateway token` with `--endpoint`, `sqld-auth`, `version` and `self-update`.
  - The export commands run in both modes: `keygen`, `db export` with `--env-file`, `db load`, `export decrypt` and `export inspect` ([export.md](export.md)); `db export` without `--env-file`, `db move` and `export recipients` run only on a server, as root.
  - The macOS and Windows builds always run in remote mode.
- **A remote command takes what it needs from flags or `--env-file` and caches nothing.**
  - Commands that run a server release's artifact away from a server (the preflight image for `config set`) take `--version X.Y.Z`, because the app does not expose its version.
  - The gateway commands take the gateway's own newest release unless `--version` names one.
- **Only a `-tags e2e` build trusts the e2e CA.** `cmd/metis/e2e_trust.go` adds the CA from `-X main.e2eCA` (base64) to the system roots in memory before anything dials, so the CLI and the updater container, which runs the host binary, trust the CLI suite's stand-ins ([e2e-cli.md](e2e-cli.md)); a release build never compiles the file.
  - It hands the system pool plus the CA to `x509.SetFallbackRoots`, and its `//go:debug x509usefallbackroots=1` line makes Go use that pool on a machine that has system roots; nothing is written to disk.
- **Fresh installs only.** `metis setup` refuses a folder that is not empty and a machine that already has an install; nothing reads or converts a bootstrap or compose install.

### The install folder

| Path                                                                                        | What it is                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metis.json`                                                                                | The state: components and their options, the app's pinned images, the updater's record. Mode 600, no secrets                                                                          |
| `metis.lock`                                                                                | The `flock` target of every mutating command and the updater                                                                                                                          |
| `.env`                                                                                      | The app's environment, mode 600                                                                                                                                                       |
| `env/objstore.env`, `env/sqld-resend.env`                                                   | RustFS's keys; `sqld-resend`'s JWT key                                                                                                                                                |
| `env/gateway-resend.env`, `env/gateway-cloudflare-DOMAIN.env`, `env/gateway-ses-DOMAIN.env` | Each gateway's environment or admin `API_TOKEN`                                                                                                                                       |
| `caddy/Caddyfile`                                                                           | Written from the components that need a public host; Caddy mounts the `caddy/` folder, so it reads a rewritten file. `caddy/maintenance.html` is the page Caddy serves in maintenance |
| `admin/admin.sock`                                                                          | The socket the app serves for `metis user create` and `handover`, mode 600; the app container bind-mounts `admin/` at `/run/metis-admin`                                              |
| `exports/`                                                                                  | Export archives `sudo metis db export` writes, mode 700 ([export.md](export.md))                                                                                                      |
| `snapshots/pending`, `snapshots/current`                                                    | The updater's sqld snapshots ([updater.md](updater.md))                                                                                                                               |
| `cache/gateways/VERSION/`                                                                   | Downloaded gateway zips                                                                                                                                                               |

- **Secrets live only in the env files.** `metis.json` holds names, versions, ids and options.
- **`metis.json` also holds `exportRecipients` (public key PEMs) and `running` (an export or a database move in progress)**, so a command that finds the lock taken says which one runs instead of waiting through it.
- **`metis.json` is written by one package** (`internal/state`): under `metis.lock`, re-read, changed, written to `metis.json.tmp` and renamed.
  - Reads take no lock, because the rename is atomic; the updater holds the lock for a whole upgrade, so a shared lock would block the dashboard's status reads.
  - A file with a newer `schemaVersion` is refused with `metis.json was written by Metis CLI 0.4.0; run sudo metis self-update`.
  - An older file is converted when loaded: schema 1 per-backend gateway maps merge into `gateways` (`mergeGateways`), and schema 2's `components.caddy.domain` becomes the top-level `domain` (`liftDomain`).
- **The domain is its own entry in `metis.json`, `domain`, apart from the `caddy` component** (`state.Domain`: `host`, `proxy`, `listen`), because the operator's own proxy or tunnel can serve it with no Caddy running.
  - `components.caddy` exists only while the Caddy container runs; `caddy.Fronts` is true only for a domain without `proxy`.
- **A mutating command fails at once while an upgrade holds the lock** (`An upgrade is running (started 14:02). Run metis status to follow it.`) and waits when another short command holds it.
- **Gateway resources are named from the domain** (`metis-mail-example-com`, `metis-ses-example-org`), so `remove` finds them in remote mode, where there is no state.

### The catalog and the stack

- **Service definitions are the embedded `internal/catalog/services.yml`, in compose format, loaded with compose-go; it is never published and never run by compose.** The CLI drives the Docker Engine API through the Moby Go modules and never runs `docker` or `docker compose`.
  - `${…}` in it resolves from `metis.json` (`APP_IMAGE`, `PREFLIGHT_IMAGE`, `WORKER_IMAGE`, `GATEWAY_RESEND_VERSION`, `APP_PORT`, `APP_ADDRESS`, `METIS_INSTALL_DIR`, the updater socket source, the object storage data source) and from `.env` (sqld's keys).
  - Every third-party image is pinned by digest; a CLI release that bumps one lists it in `apps/cli/CHANGELOG.md`.
- **Only containers labelled `email.trymetis.managed=true` are ever touched.** `email.trymetis.component` names the component and `email.trymetis.spec` the spec hash.
- **A container is recreated only when its spec hash changes**: the SHA-256 of its config, host config and network config, the image's local id and the hash of every env file it reads.
- **Apply order**: network and volumes, then sqld and `sqld-resend` (healthy, then the namespaces), Redis and object storage, preflight, the app, the workers, the Resend gateway, Caddy, the updater in docker mode.
  - Preflight runs when the app is created or recreated, or when a change forces it; an unchanged Caddy is reloaded.
  - Managed containers of components that are off are removed last.
- **Volumes are removed only by `metis remove … --purge`.**
- **Preflight runs once before a new app container, and a failed preflight leaves the old app running** with the last 2000 bytes of its log in the error.
- **`stack.Maintenance` keeps visitors answered while the app is away, through Caddy when Caddy serves the domain and through the app itself otherwise**, a domain behind the operator's proxy included ([configuration.md](configuration.md)).
  - With Caddy (`caddy.Fronts`), on: `caddy.WriteMaintenance` writes the page and then the Caddyfile with the app's site as the maintenance answers, Caddy reloads, then the app and every worker are stopped.
  - In maintenance Caddy serves `maintenance.html` from its folder with status 503 to a `GET` or `HEAD` that accepts `text/html`, and answers any other request with the 503 JSON; both carry `Retry-After`, `Cache-Control: no-store`, `Metis-Maintenance` and `Metis-Version`.
  - **No Caddy or HTML text lives in Go strings.** `Caddyfile.tmpl` is a `text/template` for every site, `maintenance.html` an `html/template`, and the JSON body comes from `encoding/json`.
  - With Caddy, off: the app and workers are started, `waitUpstream` asks the app's `/api/readyz` from inside the Caddy container until it answers, then the Caddyfile is written as usual and Caddy reloads.
  - The hand-back is tried three times (`thaw`, `handBacks`); a caller that still gets an error warns and names `sudo metis apply`.
  - While the Caddy container still has the single-file mount of an older CLI (`caddyReadsFolder`), a reload cannot see the new file, so maintenance goes the way of a server without a domain until an apply recreates Caddy.
  - The other sites in the Caddyfile (the Resend gateway, direct storage) stay proxied during maintenance.
  - Without Caddy, on: the app and every worker are recreated from their catalog spec with `METIS_MAINTENANCE` set to the current UTC time in the container's environment only; `.env` never holds it.
  - Without Caddy, off: each is recreated from its catalog spec as it is, which is the spec an apply wants, so an unchanged container is only started if stopped.
  - It never runs preflight and touches no container but `app` and `worker`.
- **A full apply ends a maintenance the CLI left on; an apply that keeps `caddy` leaves the site as it is.**
  - `Plan` lists stopped containers under `Start` and sets `Site` when the Caddyfile holds the maintenance answers (`caddy.Frozen`), so `sudo metis apply` sees work to do after `db export --keep-down` or a failed hand-back.
  - `Apply` starts the containers, waits for the app with `waitUpstream`, then writes the Caddyfile as usual and reloads Caddy (`thaw`); without Caddy the changed spec hash recreates the app and workers.
  - The updater's switch keeps `caddy` (`appComponents`), so it stays behind the maintenance answers until the release is ready; it writes the Caddyfile only when the file is missing (`caddy.Ensure`).

### Components

| Component  | Requires                                                                            | Add                                                                                                                                                            | Remove                                                                                                                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sqld`     | —                                                                                   | On in setup unless another database is chosen; the stack URLs and a JWT pair in `.env`                                                                         | Refused while `DATABASE_URL`, `MASTRA_DATABASE_URL` or the Resend gateway with `--database stack` uses it                                                                                                                                       |
| `caddy`    | a domain                                                                            | `metis domain set HOST`: `domain`, `METIS_DOMAIN`, `BETTER_AUTH_URL=https://HOST`, the Caddyfile; with `--behind-proxy` the same without Caddy                 | `metis domain remove`: `BETTER_AUTH_URL=http://localhost:PORT`; refused under `objstore --direct` or the Resend gateway                                                                                                                         |
| `updater`  | —                                                                                   | `--systemd` (default when systemd is PID 1) or `--docker` ([updater.md](updater.md))                                                                           | The app loses `METIS_UPDATER_SOCKET`, so the Updates page disappears                                                                                                                                                                            |
| `redis`    | —                                                                                   | Valkey with `noeviction`                                                                                                                                       | Refused while `worker` is on                                                                                                                                                                                                                    |
| `worker`   | `redis` (added with it)                                                             | `--replicas N`; forces the runner to `bullmq` on `redis://redis:6379`                                                                                          | Forces the runner to `internal`, then stops the workers                                                                                                                                                                                         |
| `objstore` | —                                                                                   | RustFS with a `drive` bucket, created once it runs; `--data-dir` binds a host folder; `--direct` adds `storage.` plus the domain and CORS for the app's origin | Removes the `metis-objstore` server entry; connected drives are quarantined at preflight; a `--data-dir` folder is kept even with `--purge`                                                                                                     |
| `gateway`  | per backend: `caddy` (resend), a Cloudflare zone (cloudflare), an AWS account (ses) | `metis add gateway BACKEND` (`cloudflare`, `resend`, `ses`); see Integrations                                                                                  | Warns that its mailboxes are quarantined; Resend deletes the webhook (`--purge` also the volumes or the `resend` namespace), Cloudflare its rules and Worker (`--purge` also D1 and R2), SES its rule and resources (`--purge` also the bucket) |

- **A domain behind the operator's proxy (`--behind-proxy` on `domain set` and `setup`) runs no Caddy and publishes every public host on the listen address over plain HTTP** (`components.ProxyRoutes`).
  - The app is on `LISTEN:APP_PORT`, the Resend gateway on `LISTEN:8787` and `--direct` storage on `LISTEN:9000` (`catalog.ResendPort`, `catalog.StoragePort`, added in `catalog.Load` → `proxyPort`).
  - `domain set`, `setup`, `add objstore --direct` and `add gateway resend` print each `https://HOST → http://ADDRESS` route the proxy needs, and warn when the address is not loopback.
  - No A record is published for the domain or the Resend host, because the proxy or tunnel brings its own DNS.
  - `domain set HOST` without the flag returns to Caddy and to loopback.
- **The listen address exists only behind the operator's proxy** (`--listen IP`, default `127.0.0.1`), because with Caddy or no domain an address past loopback would serve plain HTTP with a `localhost` sign-in URL.
  - `127.0.0.1` is stored as no address; `0.0.0.0` and `::` are allowed.
  - Anything on the host that asks the app goes to `state.LocalAddress` (loopback for an unspecified address), such as the systemd updater's readiness URL.
- **The CLI prints an error as it was written** (`cmd/metis/error_text.go` → `printError`, `sentenceStart`): the first letter is capitalized only when the first word is plain lowercase letters, so a message that starts with a setting's name or an address keeps it.
  - fang's default handler title-cases the whole first word, which turns `METIS_DRIVE_RELAY_MAX_MB` into `Metis_drive_relay_max_mb`.
  - The handler adds a period, so `withoutFinalPeriod` drops one the message already ends with and the terminal shows a single period.
- **Every change runs in one order**: under the lock, the component edits `metis.json` and the env files, the Caddyfile is rewritten, then one apply runs, with one preflight forcing the keys the change owns ([configuration.md](configuration.md)).
- **Re-running `metis add` changes a component in place** and moves a gateway to its newest release, or to the one `--version` names.
- **The runner switch forces the whole `workflowRunner` section**, so runner settings changed on the dashboard return to their `.env` values or defaults; `add worker` and `remove worker` say so before they run, and `--yes` accepts it.
- **CLI-owned server entries carry `metis-` ids** (`metis-objstore`, `metis-gateway-DOMAIN`), so forcing a server list replaces only them.
- **A gateway is one component, `gateway`, with the backend as the subcommand** (`metis add gateway cloudflare`, `resend` or `ses`, the same under `remove`), because Metis treats every gateway the same ([gateways.md](gateways.md)).
  - `metis.json` keeps them in one `gateways` map keyed by domain, each naming its backend (`state.Gateway`), so a domain has one gateway; a `metis.json` of schema 1 has its per-backend maps merged into it when loaded.
  - Each is an entry in `METIS_GATEWAY_SERVERS` with the id `metis-gateway-DOMAIN` and a `logo` naming its backend.
  - One install runs at most one Resend gateway, because its container and database are singletons in the catalog.

### Users

- **`metis user` acts only on accounts whose password and authenticator secret it holds**, so 2FA still applies and the operator's root gives no way into anyone else's account ([auth.md](auth.md) → provisioned accounts).
- **Creating and handing over go through the app's admin socket; connecting and attaching sign in as the user and call the same procedures the browser calls.**
  - `create` and `handover` call `metis.admin.v1.AdminService` (`proto/metis/admin/v1/admin.proto`) over `admin/admin.sock`; whoever can open the socket may call it, which is root.
  - `connect PROVIDER` and `attach KIND` sign in through `/api/auth/sign-in/email` and `/api/auth/two-factor/verify` at `state.LocalAddress` and the app port, call `connections.createCredential` or `workspace…s.attach` on `/rpc` with `{"json": input}`, and sign out.
  - Requests carry `Origin` set to `BETTER_AUTH_URL`'s origin, because Better Auth checks it on every request that sends cookies; cookies are kept by hand, since a `Secure` cookie arrives over the loopback HTTP.
- **Every `metis user` command first asks the socket's `GetInfo` and refuses a missing socket or a protocol below `users.MinProtocol`**, naming `sudo metis apply` and `sudo metis update`. `minCli` covers the other direction ([updater.md](updater.md)).
- **Secrets come from standard input, one per line, never from flags**: the account password, then a current authenticator code, then what the provider needs (a login password, a mailbox token). On a terminal they are asked for instead.
- **Results go to standard output as JSON and errors to standard error with exit 1**, so a script tells them apart by the exit code.
- **The provider and the resource kind are subcommands** (`user connect imap`, `user attach calendar`), each with only the flags it uses; the server entry is named by `--server NAME` or `--server-id ID`.

### Configuration

- **`metis config set` and `unset` force only the dashboard settings among their keys**, because preflight refuses anything else; `InstanceKeys` is the CLI's copy of `SECTION_ENV_VARS`, and a test fails when they drift.
- **`metis config set METIS_MAINTENANCE=…` on a server warns and goes ahead.** The value lands in `.env`, so the app stays in maintenance through every update, undo and apply until `config unset`; the updater's own maintenance lives only in the container environment ([updater.md](updater.md)).
- **`METIS__UPDATER__FORCE_UPDATE_CONFIG_KEYS` reaches one preflight container and no file**, so later preflights, upgrades included, never re-apply it ([configuration.md](configuration.md)).
- **Remote `config set --env-file` updates the file, lists the values to set on the platform, and stores dashboard settings once** through the release's preflight image when Docker runs on the machine, or prints that `docker run` line.

### Integrations

- **Cloud credentials are read from the environment, otherwise asked for, and never written to disk:** `CLOUDFLARE_API_TOKEN`; the AWS SDK's default chain; `RESEND_API_KEY` (which the Resend gateway's own env file then holds, because the gateway needs it).
- **Gateway artifacts are downloaded or pulled, never built on the server**, from each gateway's own release track ([gateways.md](gateways.md)): the newest release named by `GATEWAY/version.txt`, or `--version` (`apps/cli/internal/gateways` → `Resolve`, `Artifact`, `SourceFile`).
  - The Resend image is pulled by that version's tag.
  - `gateway-cloudflare.zip` and `gateway-ses.zip` are checked against `GATEWAY/vVERSION/SHA256SUMS` and cached under `cache/gateways/GATEWAY/VERSION/`.
  - Schemas and `wrangler.jsonc` come from the `GATEWAY-vVERSION` tag on GitHub.
- **DNS records go through Cloudflare when a token is set and the zone is on that account; otherwise they are printed.** Resend and SES verification is polled every 15 s for up to 10 minutes, and re-running the command resumes.
- **Every resource a gateway command creates is named from the domain** (`metis-mail-DOMAIN` for Cloudflare, `metis-ses-DOMAIN` for SES, with dots as dashes), so `metis remove` finds them even in remote mode, where there is no `metis.json`.
- **`metis add gateway cloudflare` builds the gateway on the zone's account** (`apps/cli/internal/cloudflare/cloudflare.go` → `DeployGateway`).
  - It creates or reuses the D1 database `metis-mail-DOMAIN` (and runs the tag's `schema.sql` in it), the R2 bucket `metis-mail-DOMAIN-raw` and the Worker `metis-mail-DOMAIN` with its bindings, then turns on the Worker's workers.dev address, which becomes the endpoint.
  - Email Routing gets its DNS records; with `--addresses`, one literal rule per address points at the Worker and the catch-all goes off, otherwise the catch-all points at it. Email Sending gets the domain and its DNS records.
  - The Worker's `API_TOKEN` goes to `env/gateway-cloudflare-DOMAIN.env`. `metis remove` deletes the routing rules and catch-all that point at the Worker, and the Worker; `--purge` also D1 and R2.
- **`metis add gateway resend` runs the gateway in the stack and wires Resend to it** (`apps/cli/internal/components/gateways.go` → `addResend`).
  - `--database own` (default) runs `sqld-resend` with its own key in `env/sqld-resend.env`; `stack` uses the `resend` namespace on the server's sqld, which Undo last upgrade then rolls back with the app.
  - `--blobs dir` (default) keeps raw mail in `/data/blobs` on the gateway's volume; `objstore` uses a `gateway-resend` bucket on the server's RustFS.
  - `--host` defaults to `resend.` plus the app's domain, which Caddy serves, or the operator's proxy at `LISTEN:8787`; behind the proxy the CLI waits for the gateway on that address instead of its HTTPS host. The key must have full access; receiving is turned on for the domain, and the webhook's id stays in `metis.json` so a re-run keeps it.
  - `env/gateway-resend.env` holds the database, blobs, `MAIL_DOMAIN`, `API_TOKEN`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` and `POLL_INTERVAL_SEC=300`, the polling backstop for missed webhooks.
- **`metis add gateway ses` creates the deployment `apps/gateway-ses/README.md` lists** (`apps/cli/internal/ses/ses.go`).
  - The bucket, the IAM role, the function (`nodejs24.x`, `arm64`) and its function URL in `RESPONSE_STREAM` mode with the public invoke permission.
  - The `-failed` SQS queue for receipts that keep failing (two retries, kept up to six hours), and the receipt rule.
  - It refuses a region that receives no SES mail and, while the account is in the sandbox, offers the production access request.
  - The function's `API_TOKEN` goes to `env/gateway-ses-DOMAIN.env`; `metis remove` deletes the rule, function, URL, queue and role, and `--purge` also the bucket.
- **The SES gateway's rule joins the active rule set; a set is created only when none is active, and removing deletes only that rule.**
- **The SES database must be reachable from Lambda over the internet**; the server's own sqld is never offered.
- **In remote mode the gateway commands print instead of storing.** They print the admin token once, the server entry and the `METIS_GATEWAY_SERVERS` line, for Dashboard → System or `metis config set --env-file`. `gateway-resend --endpoint` does only the Resend side for a gateway that runs elsewhere and prints the values to set on it.
- **The objstore server entry, `metis-objstore`, uses the relay**: `http://objstore:9000` with path-style requests, so files pass through the app. With `--direct` it points at `https://storage.` plus the domain and moves files straight between browsers and storage, which is why RustFS then allows the app's origin ([drive.md](drive.md)).
- **Google OAuth clients cannot be created by API.** `metis connect google` uses `gcloud`'s token, when gcloud is signed in, only to create the project and turn on the APIs, then guides the consent screen and the client with deep links and checks the pasted pair against Google's token endpoint (`invalid_grant` means it is right).
  - The audience step says Internal for a Google Workspace (only its members connect), otherwise External and then Publish app, with Google's unverified-app screen and its lifetime limit of 100 new users; it never suggests Testing, whose tokens expire after 7 days.

### Releases

- **The CLI is its own release track, `cli-v*`**, published to `sh.trymetis.email/cli/` with the root `bootstrap` shim ([self-host.md](self-host.md)); `metis setup` and the updater install only app releases whose `metis.json` names a `minCli` this CLI meets.
- **The CLI never updates itself on its own.** `sudo metis self-update` checks the binary against `SHA256SUMS`, replaces it by rename, restarts the updater and applies the new catalog after asking.

## How it works

- **Setup.** Checks root, Linux and an empty folder, installs Docker on Debian or Ubuntu, then runs the form; every field is also a flag, and with no terminal a missing value fails at once naming its flag.
  - It pins the release, writes `.env` (the auth and relay secrets, the encryption key, the setup code, the owner, the database) and `metis.json`, records `/etc/metis/install-dir` and applies.
  - It prints the URL, the setup code and the encryption key warning; gateways and Google chosen in the form are set up after the first apply.
- **The shim** (`bootstrap.sh`) downloads `metis-linux-ARCH` and `SHA256SUMS` from `cli/` (or `cli/vMETIS_CLI_VERSION/`), checks it, installs it as `/usr/local/bin/metis` and runs `metis setup` with its own arguments.
- **Status.** `metis status` lists each component with its health, every managed container, the app version and the last upgrade; each gateway shows its version and, when its folder's `version.txt` answers within 3 s, a newer release that is out; an SES gateway also shows its failed receipts.
- **Domain.** `metis domain set HOST` also creates the A record for the server's public address (from `https://1.1.1.1/cdn-cgi/trace`) through Cloudflare when it can; with `--behind-proxy` it creates none.
- **`metis status` names the domain and who serves it** (`domain` in `--json`: `host`, `servedBy` `caddy` or `proxy`, `listen`).

## Deliberate limits

- **One server.** The CLI manages the Docker Engine it runs on; workers scale with `--replicas` on the same host.
- **Gateways move to a newer release only when an operator re-runs `metis add`**; `metis status` says when one is out. The Cloudflare and SES gateways need cloud credentials the server does not keep.
- **Google stays partly manual**: the consent screen, publishing and the client are made in the Cloud Console.
- **`--direct` object storage needs a domain**, because browsers fetch files from its public host.
- **Behind the operator's proxy the CLI checks nothing past the listen address**: routing, TLS and DNS for every printed host are the operator's, and a client that reaches the listen address directly can set its own `X-Forwarded-For` ([auth.md](auth.md)).
- **The Resend gateway and storage ports are fixed** (8787, 9000), so another service on those ports of the listen address makes the apply fail.
- **Self-update is manual**, so a compromised app cannot make root replace its own binary.
- **Gateways in setup are interactive only**, because each needs a domain; unattended installs add them with `metis add` afterwards.
