# Auth — accounts, sign-in, 2FA and the Better Auth schema

How accounts are created, how the instance owner is fixed, how invites work, how sign-in and the second factor (authenticator app, backup codes, passkeys) are enforced, and how Better Auth's own tables are regenerated.
Paths are relative to `apps/web/`.
See also [AGENTS.md](../AGENTS.md), [desktop.md](desktop.md), [connections.md](connections.md), [configuration.md](configuration.md), [dashboard.md](dashboard.md) (instance roles), [workspaces.md](workspaces.md) (workspace membership), [database.md](database.md).

## Code map

| Concern                                       | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Better Auth options and plugin list           | `src/auth/base.ts` → `authOptions`                                                                                                                                                                                                                                                                                                                                                                                                                         |
| The live instance, hooks, step-up             | `src/auth/server.ts` → `getAuth`, `Auth`, `verify2FA`                                                                                                                                                                                                                                                                                                                                                                                                      |
| Account creation                              | `src/auth/signup.ts` → `ownerSignup`, `createAccount`, `ownerHasAccount`, `hasAnyUser` · procedures in `src/server/routes/signup.ts` · page `src/app/(auth)/setup/`                                                                                                                                                                                                                                                                                        |
| Provisioned accounts and handover             | `src/auth/provision.ts` → `provisionAccount`, `handOverAccount`, `HANDOVER_LINK_MAX_AGE_SEC` · admin socket `src/admin-socket/server.ts` → `startAdminSocket` (from `src/instrumentation.ts`), `service.ts` → `adminRoutes`, `ADMIN_PROTOCOL` · protocol `proto/metis/admin/v1/admin.proto` · email `src/services/mailer/send.ts` → `sendAccountHandoverEmail`                                                                                             |
| Invites                                       | `src/invites/index.ts` → `createInvite`, `previewInvite`, `acceptInvite`, `declineInvite`, `signUpFromInvite`, `revokeWorkspaceInvite`, `revokeAccountInvite` · `invites.*` and `signup.invitePreview`, `signup.invite` · page `src/app/(auth)/invite/accept/`                                                                                                                                                                                             |
| Setup code                                    | `src/auth/setup-code.ts` → `verifySetupCode`                                                                                                                                                                                                                                                                                                                                                                                                               |
| Invite tokens                                 | `src/auth/invite-token.ts` → `newInviteToken` · `src/db/schema.ts` → `invite`                                                                                                                                                                                                                                                                                                                                                                              |
| 2FA gates                                     | `src/proxy.ts` → `proxy`, `protectedPath`, `config.matcher` · `src/server/middlewares/app-session.ts` → `appSession`                                                                                                                                                                                                                                                                                                                                       |
| 2FA step-up in procedures                     | `src/server/require-totp.ts` → `requireTotp`                                                                                                                                                                                                                                                                                                                                                                                                               |
| Code classification                           | `src/auth/two-factor-code.ts` → `twoFactorCodeKind` · client hook `src/hooks/use-two-factor-code.ts` → `useTwoFactorCode` · shared input `src/components/two-factor-input.tsx` → `TwoFactorInput`                                                                                                                                                                                                                                                          |
| The two-factor plugin                         | `src/auth/two-factor/` → `twoFactor` (`index.ts`), `twoFactorEndpoints` (`endpoints.ts`), schema `schema.ts`, events `events.ts`, client `twoFactorClient` (`client.ts`)                                                                                                                                                                                                                                                                                   |
| Two-factor internals                          | `verify.ts` → `checkFactor`, `requireSecondFactor` · `challenge.ts` → `challengeSignIn`, `finishSignIn` · `store.ts` → `loadFactors` · `webauthn.ts` · `secrets.ts`                                                                                                                                                                                                                                                                                        |
| Second factors in the browser                 | `src/auth/two-factor/passkey-client.ts` → `addPasskey`, `confirmWithPasskey`, `signInWithPasskey`, `usePasskeySupport` · `src/hooks/use-two-factor-methods.ts` → `useTwoFactorMethods` · setup `src/app/(auth)/2fa/setup/`                                                                                                                                                                                                                                 |
| Security page cards                           | `src/app/settings/security/_components/` → `authenticator-section.tsx`, `passkeys-section.tsx`, `default-method-section.tsx`                                                                                                                                                                                                                                                                                                                               |
| Return-to after 2FA                           | `src/auth/two-factor-callback.ts` → `rememberTwoFactorCallback`, `consumeTwoFactorCallback`, `TWO_FACTOR_CALLBACK_COOKIE`                                                                                                                                                                                                                                                                                                                                  |
| Native sign-in endpoints (Better Auth plugin) | `src/auth/native.ts` ([desktop.md](desktop.md))                                                                                                                                                                                                                                                                                                                                                                                                            |
| Bans                                          | `src/auth/ban.ts` → `isBanned`, `activeBan`, `userBanned`, `BANNED_MESSAGE` · columns `user.banned`, `ban_reason`, `ban_expires` (Better Auth `additionalFields` in `src/auth/base.ts`) · set in `src/dashboard/users.ts` → `banUser`, `unbanUser` ([dashboard.md](dashboard.md))                                                                                                                                                                          |
| Session lookup for the app                    | `src/auth/session.ts` → `getAppUser`                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Legal consent                                 | `src/auth/legal-consent.ts` → `legalConfig`, `enforceLegalConsent`                                                                                                                                                                                                                                                                                                                                                                                         |
| Rate limiting                                 | `src/services/rate-limit.ts` → `rateLimit` · client IP `src/services/client-ip.ts` → `clientIp`, `forwardedClient` · Better Auth rules in `src/services/rate-limits.ts` → `AUTH_RATE_LIMITS`, merged with overrides by `src/services/rate-limit.ts` → `authRateLimits` and mapped into `authOptions` → `rateLimit.customRules` · over-limit answers `src/auth/rate-limited.ts` → `rateLimitedAuthResponse`, called by `src/app/api/auth/[...all]/route.ts` |
| Sign-in alerts                                | plugin `src/auth/sign-in-notifier.ts` → `signInNotifier` · sender `src/auth/sign-in-alert.ts` → `sendSignInAlert` · email `src/services/mailer/send.ts` → `sendSignInAlertEmail` · switch `src/app/settings/security/_components/sign-in-alerts-section.tsx` · pref `user_prefs.sign_in_alerts`                                                                                                                                                            |
| Schema regeneration                           | `scripts/auth-generate.ts` · `src/auth/generate.ts` → `auth` (`{ options }`) · output `src/db/auth-schema.ts`                                                                                                                                                                                                                                                                                                                                              |

## Rules

### The instance and its config

- **Reach Better Auth only through `getAuth()`, resolved per request; types use `Auth`.** It caches one instance per version of the sections it depends on (`signup`, `cache`) and builds a new one on the first call after either changes; running requests finish on the instance they started with ([configuration.md](configuration.md)).
- **`BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are boot config.** Changing the secret breaks every session, TOTP secret, backup code and JWKS-signed token; the URL is baked into OAuth redirect URIs and the MCP issuer and audience, and its host is every passkey's relying party, so a new host makes every passkey stop working.
- **Sign-up mode and legal consent are database-backed and read per request** (`getInstanceConfig().signup.signupDisabled`, `legalConfig()`), so the sign-in page, `/setup`, invite creation, the invite page and the consent check follow a dashboard edit without a redeploy.
- **Sessions and verification tokens are stored in the database** (`storeSessionInDatabase`, `verification: { storeInDatabase: true }`), so a cache driver change drops only rate-limit counters.
  - Keep `verification.storeInDatabase`: with `secondaryStorage`, `getAuthTables` drops the `verification` table unless it is set, which would move verification, reset and magic-link tokens into the cache driver, where `memory` loses them on restart.

### Accounts

- **Accounts are created by writing their rows directly with Drizzle**, because `disableSignUp` blocks Better Auth's sign-up, `getAuth().api.signUpEmail()` included.
  - `createAccount` in `signup.ts` writes `user`, `account` (`providerId: "credential"`, hashed with Better Auth's `hashPassword`), `legal_consent`, the personal workspace and `defaultWorkspaceSlug`; `ownerSignup` and `signUpFromInvite` both call it.
  - The workspace and default slug are written explicitly because `databaseHooks.user.create.after` in `server.ts` fires only on Better Auth's own inserts.
  - Both pages then call `signIn.email` client-side and land on `/2fa/setup`.
- **`METIS_OWNER_EMAIL` is required and names the one instance owner.** Boot and preflight fail without it, naming the variable (`appConfigSchema` in `src/config/schema.ts`); `metis setup` refuses to run without it ([cli.md](cli.md)).
- **The owner account comes only from `/setup`, which needs `METIS_SETUP_CODE`.** `verifySetupCode` compares sha256 digests with `timingSafeEqual`; the code lives only in the operator's environment, so it protects a deployment nobody watches boot.
  - `/setup` is open exactly while no account has the owner address (`ownerHasAccount`), and only for that address: the page shows it read-only and `signup.first` refuses any other.
  - Handing over ownership is changing `METIS_OWNER_EMAIL` and restarting; the new owner signs in, or claims the address on `/setup` when it has no account yet. Preflight's `syncOwnerRole` makes the previous owner an Admin ([dashboard.md](dashboard.md)).
- **`/setup` fails shut and says only "not available".** With no setup code it 403s; the variable name goes to a server-side `console.warn` only.
- **The owner account can't be deleted, demoted, banned, removed or invited.** `assertCanDeleteAccount` in `src/server/routes/user.ts` refuses deletion, so the owner address never becomes free while it is the owner.
- **Every other account comes from an invite, or from self sign-up while sign-up is open.** One `invite` table carries account invites and workspace invites alike; the rules are under Invites below.
  - Self sign-up refuses the owner address (`hooks.before` on `/sign-up/email`, `OWNER_ADDRESS_SETUP_ONLY`), so the owner account only ever comes from `/setup`, and an unverified row can never close `/setup`.
- **The `signup.*` procedures are public and IP rate-limited** ([orpc.md](orpc.md)).
- **One rule finds the client IP: the rightmost `X-Forwarded-For` hop that is not in the `proxies` section's trusted list** (`clientIp`), with any `:port` stripped; the signup limits, Better Auth and the audit log all use it.
  - `cf-connecting-ip` counts only when every `X-Forwarded-For` hop is trusted, so Cloudflare's address is believed only when it arrived through a listed proxy; `x-real-ip` is never read, because Caddy passes it through from the caller.
  - The auth route (`src/app/api/auth/[...all]/route.ts`) drops any incoming `x-metis-client-ip` and sets it to `clientIp`; `authOptions` makes it Better Auth's only IP header (`CLIENT_IP_HEADER` in `src/lib/client-ip-header.ts`), so Better Auth's own `X-Forwarded-For` parsing never runs.
  - Behind Caddy or one appending load balancer the nearest hop is the caller, so nothing needs configuring.
  - The bundled Caddy (`caddy reverse-proxy`, no trusted proxies) replaces `X-Forwarded-For` with whatever connected to it, so behind a CDN the only hop is the edge: listing Cloudflare's ranges lets `cf-connecting-ip` through, and any other CDN's callers share the edge's bucket because no other CDN header is read.
- **Every account signs in with a password; a seeded account gets its first one through password reset.** Reset owns 0 → 1 passwords and `changePassword` owns 1 → 1′, so `POST /reset-password` stays unguarded.

### Invites

- **An invite is a fixed bundle set by the inviter:** the bound email, an optional workspace and workspace role, and for an account invite an optional instance role. The invitee supplies only name, password and two-factor; nothing on the acceptance page changes the bundle.
- **`createInvite` is the one creation function**, used by the dashboard Invites page, workspace Members, the Workspace Assistant and MCP, with a `by: AuditActor`. It checks in this order:
  - the inviter's permission: workspace invites need a workspace owner or admin; account invites need the instance Owner or an Admin, and an Admin role in the bundle needs the Owner (`canGrantInstanceRole`);
  - the owner address is refused, except a workspace invite once the owner has an account;
  - an account invite to an address with an account is refused; existing users are invited only into workspaces;
  - a workspace invite to an address with no account needs open sign-up or an inviter who is instance Owner or Admin, otherwise "Ask the instance owner or an instance admin to invite this person.";
  - the rate limit, one bucket per inviter and workspace (account invites share one), then the email.
- **Invite links travel only by email.** When delivery fails the invite is deleted and the inviter gets an error; only the instance Owner, and only from the app (`linkOnFailure`), keeps the invite and is shown the link, audited `invite.link_shown`.
  - The `noop` mailer counts as a failed delivery, because nothing would ever arrive; `log` counts as sent, since it is a development driver.
- **An invite is checked again when it creates an account** (`signUpRefusal`, in `previewInvite` and `signUpFromInvite`): an account invite needs a sender who still is instance Owner or Admin and may still grant its role, and a workspace invite needs open sign-up or such a sender.
  - So invites copied from the old tables, invites sent before sign-up turned invite-only, and invites whose sender lost their role or was deleted stop creating accounts.
- **Any instance role reads the pending account invites; only the Owner and Admins create or revoke them** (`listAccountInvites` takes the viewer's role, `createInvite` and `revokeAccountInvite` check `canManageAccountInvites`).
- **One pending invite per address and workspace** (`invite_pending_account_idx`, `invite_pending_workspace_idx`); an expired pending invite is replaced by a new one, a live one refuses it.
- **Invites are single-use, expire after 7 days and are revocable.** Accepting stamps `accepted_at` and `accepted_user_id`, declining `declined_at`; revoking deletes the row.
- **The acceptance page (`/invite/accept`) serves every state from `signup.invitePreview`:**
  - signed in as the invited address: Accept and Decline;
  - signed in as another address: refused without naming the invited address;
  - signed out with an account: Sign in to accept, which returns to the page;
  - no account: the sign-up form with the email locked (`signup.invite`); the account is created verified with its personal workspace, joins the invited workspace (made its default) and takes any instance role in the bundle, then goes to `/2fa/setup`.
- **Invite tokens are stored as sha256 hashes (`token_hash`, unique)**, because they are looked up by value and randomized GCM ciphertext is not searchable.
- **The e2e seed generator creates its member with `createAccount` directly**, since the e2e mailer only logs.

### Provisioned accounts

- **The app serves `metis.admin.v1.AdminService` on a Unix socket at `METIS_ADMIN_SOCKET`, mode `0600`; whoever can open it may call it.** Only the `metis` CLI sets the variable, so container platforms and Vercel serve no socket ([cli.md](cli.md)).
  - It holds only account creation and handover; every other action of `metis user` signs in as the user and uses the browser's routes, so 2FA, bans and rate limits apply to it.
  - `GetInfo` returns `ADMIN_PROTOCOL`, which the CLI checks before any call; a change the CLI must know about raises it.
- **`provisionAccount` is `createAccount` plus an authenticator, enrolled with `enrollTwoFactor`, and returns the setup URI, its base32 key and the backup codes once.** The key is the URI's `secret=`, which is what an authenticator app takes, not the raw secret the row seals. It refuses the owner address, which only `/setup` creates, and an address that has an account; sign-up mode does not apply, because the caller is root on the server.
- **`handOverAccount` takes the account's password and a current authenticator code**, so the CLI can hand over only an account whose credentials it holds.
  - It removes the credential password, the authenticator, every passkey and the backup codes, turns `two_factor_enabled` off and deletes every session (`deleteUserSessions`).
  - It then writes a `reset-password:` verification token that lives 7 days (`HANDOVER_LINK_MAX_AGE_SEC`) and emails its link with `sendAccountHandoverEmail`; Better Auth's own reset links keep 1 hour.
  - Under the `noop` or `log` mailer, or when the email fails, the link also goes back to the CLI with `emailed` false. Invites count `log` as sent, but `log` is the default driver, so a handover there would leave the link only in the app's log.
  - The person sets a password through `/reset-password` (reset owns 0 → 1 passwords), and the 2FA gates send them to `/2fa/setup` at first sign-in.
- **Both write their audit event as the account itself with `via: "cli"`** ([audit.md](audit.md)).

### Bans

- **A banned account can't hold a session, so it can't sign in on any path.** `databaseHooks.session.create.before` refuses with `ACCOUNT_BANNED` and `BANNED_MESSAGE`, which covers password, magic link, the 2FA step and native sign-in, since each creates its session through Better Auth.
  - Only the password form shows the message; requesting a magic link still answers as usual, and opening it ends in Better Auth's plain 403, because its verify endpoint does not catch the hook's error.
- **Revoking every session also expires the caller's session cookies.** Better Auth's `/revoke-sessions` only deletes the rows, so `hooks.after` in `server.ts` runs `deleteSessionCookie`; without it the cookie cache keeps this browser signed in until it expires. Other browsers' revoked sessions keep that window, as bans do.
- **Banning deletes the user's sessions** (`internalAdapter.deleteUserSessions`, which clears the secondary storage too); nothing checks the ban per request.
  - The cookie cache (`session.cookieCache.maxAge` in `authOptions`) keeps a deleted session readable until it expires, so a ban reaches open tabs within that window, and the dashboard's ban dialog and toast say so.
  - The window is kept short instead of adding a lookup to every request, because sessions can't be recreated once the ban is in place.
- **A ban also stops what acts as the user without a session:** `resolveMcpClient` returns `banned`, so MCP answers 403 with `BANNED_MESSAGE`, and `resolvePrincipal` blocks every run whose principal is banned.
  - A `user` run ends `blocked` and stays so after an unban; a `scheduled-send` or `snooze` run is put back with its attempt restored (`runOne` in `src/workflow/tick.ts`), so it goes out once the ban ends.
- **The owner is never banned.** `banUser` refuses the owner, and `syncOwnerRole` clears any ban on the `METIS_OWNER_EMAIL` account at preflight, so a handover to a banned account does not lock the instance out.
- **A ban touches nothing else.** Memberships, workspaces, connections and the resources the user linked stay as they are and stay usable by the other members; system workflows run with no principal and are unaffected.

### Sign-in

- **Every Better Auth 429 leaves the auth route with a standard `Retry-After`, and a browser-opened GET gets an HTML page instead of the library's JSON** (`rateLimitedAuthResponse`).
  - Better Auth answers with JSON and only `X-Retry-After`; an emailed sign-in link (`/magic-link/verify`) and MCP's `/oauth2/authorize` are opened by the browser, which would show that JSON as the page.
  - The page says "Too many requests" and `tryAgainIn` with the wait; every other caller keeps the JSON body, so the app's sign-in client still reads it.
  - Only the rate limiter's answers carry `X-Retry-After`; the two-factor lockout's 429 (`assertNotLocked`) has none and its message already names the wait, so it passes through untouched.
- **`/get-session` is exempt from Better Auth's per-IP rate limit** (`customRules["/get-session"]: false`).
  - Every page load calls it, so under the global rule many tabs, or many users behind one NAT, would hit 429; `useSession()` would then read no session and pages would sign the user out.
  - It is a cookie-cached read of the caller's own session.
- **Magic link must not reveal whether an address exists.** The plugin checks `disableSignUp` only at `/magic-link/verify`, so `hooks.before` resolves the email on `/sign-in/magic-link` and answers `{ status: true }` for an unknown one: no verification row, no mail, the same response as a real send.
- **Never put `~` in a Better Auth `callbackURL`.** It is rejected as `INVALID_CALLBACK_URL` and surfaces as a misleading "verify your email".

### Sign-in alerts

- **Every completed sign-in emails the account an alert unless the user turned alerts off** (`user_prefs.sign_in_alerts`, on when no row exists). The alert names the time in UTC, the device, the IP address and the method, and links to the sessions list in account settings.
- **A sign-in is complete when a session survives the second-factor challenge**, so one sign-in sends one alert.
  - `signInNotifier` must stay after `twoFactorPlugin` in `authOptions` → `plugins`. Better Auth runs `hooks.after` first and plugin hooks in plugin order, and the two-factor hook is what deletes the pre-challenge session and nulls `newSession`.
  - It fires on `/sign-in/email` and `/magic-link/verify` (no challenge: no 2FA yet, or a trusted device), `/two-factor/verify` (the challenge passed, the method read from the body) `/native/exchange` (the desktop and mobile apps, [desktop.md](desktop.md), [mobile.md](mobile.md)) and `/native/pair/redeem` (an app added from a signed-in device).
  - A second-factor request that already carries a session cookie is enabling 2FA or a step-up, never a sign-in, so it sends nothing.
- **`signInNotifier` reaches the database and mailer only through `AuthDeps.onSignIn`**, because `base.ts` must stay free of `server-only` imports (below).
- **A failed alert never fails the sign-in.** `sendSignInAlert` catches and logs `[auth] failed to send sign-in alert`; it is awaited inside the sign-in request, like every other auth mail.
- **Turning alerts off writes `sign_in_alerts.disabled`** in `user.updatePreferences`, the one procedure that changes the preference ([audit.md](audit.md)).

### Second factor

- **A session alone proves nothing: check 2FA wherever a session is trusted.** Better Auth issues a full session before 2FA exists (`/two-factor/enroll` needs one).
  - `proxy` runs on every path but built assets, the favicon and app icons, the health endpoints `/api/livez` and `/api/readyz` ([deployment.md](deployment.md)), `/rpc` and `/api/drive/relay/*`, because maintenance answers there first ([configuration.md](configuration.md)); Next buffers the body of every request it sees, so the two upload paths stay outside it.
  - `protectedPath` limits its session and 2FA gates to `/w/*`, `/settings/*`, `/dashboard/*` ([dashboard.md](dashboard.md)), `/invite/accept` and `/api/*`; every other path goes on untouched.
  - Within `/api/*` it skips `/api/auth/*`, `/api/mcp*` (bearer), `/api/workflows/tick` (secret), `/api/inbound/*` (each endpoint's own secret), `/api/drive/relay/*` (SigV4 signature) and the health endpoints.
  - `appSession` covers `/rpc` and in-process server calls, where no proxy runs; `/rpc` also carries the public `signup.*` procedures, so the proxy cannot gate it.
  - The native plugin endpoints `/api/auth/native/code`, `/api/auth/native/connect-ticket` and `/api/auth/native/pair` check 2FA themselves.
- **Every second-factor field takes a TOTP, a backup code or a step-up proof, and `verify2FA` is the only server entry point** for them; it calls the server-only `verifyStepUp`, which runs `requireSecondFactor`.
  - Its callers: `requireTotp` (oRPC), the `x-totp-code` header check on Better Auth endpoints in `server.ts`, and the procedures that rate-limit on their own scope.
  - The plugin's own endpoints that need a second factor take it as `code` in the body and call `requireSecondFactor` themselves.
- **User-facing copy never says "second factor" or "factor"; it says "Confirm it's you" or names the authenticator app, passkey or backup code.** The feature itself is "two-factor authentication".
- **Classify a step-up proof first, then 6 digits as TOTP, then 10 alphanumerics as backup**, so an all-digit backup code is never misread. Pages use `useTwoFactorCode()`; no `src/app/**` file imports the classifier.
- **The two-factor plugin is our own (`src/auth/two-factor/`), adapted from Better Auth's two-factor and passkey plugins at 1.7.13** (credited in `NOTICE`); a `better-auth` bump never changes it, and upstream fixes are ported on purpose.
  - `base.ts` builds it from `AuthDeps` (`onTwoFactorEvent`, `onTwoFactorRedirect`), so it imports nothing that reaches `server-only`.
- **Three tables, one per concern.** `two_factor` holds per-user state (backup codes, default method, lockout counters), `totp` the one authenticator app, `passkey` the passkeys; each `user_id` in the first two is unique.
  - `loadFactors` reads all three; `activeMethods` counts a verified `totp` row and any passkey.
  - `user.two_factor_enabled` means at least one active method, and the gates read only it.
- **Either method can come first.** `/two-factor/enroll` `{ method }` starts an authenticator (setup URI) or a passkey (creation options); `/two-factor/enroll/confirm` finishes it.
  - Before 2FA is on, enroll takes the password and issues the backup codes into `two_factor`, as the stock plugin did at enable, so the authenticator setup page shows them before the code is entered.
  - After that, both take the password; neither issues codes.
  - The first confirmed method turns 2FA on, refreshes the session cookie and becomes the default.
- **Adding a way in, revealing an authenticator secret and regenerating backup codes take the account password, never a second factor**, so a stolen code or passkey cannot mint or copy another way in: authenticator setup and adding a passkey (`/two-factor/enroll`), **Show QR code** (`/two-factor/totp-uri`) and `/two-factor/backup-codes`.
  - The Security page asks for it in `PasswordConfirmDialog` (`src/components/password-confirm-dialog.tsx`); **Add a passkey** puts the name field above the password in the same dialog.
- **`bun.lock` holds one `@peculiar/asn1-schema`.** It keeps its registered ASN.1 schemas in a module-level store, and `@simplewebauthn/server` parses EC2 (ES256) signatures with the schema `@peculiar/asn1-ecc` registers, so a second copy fails every ES256 passkey check with "Cannot get schema for 'ECDSASigValue' target".
  - Bun keeps a transitive version it already locked when a new dependency needs a newer one and nests the newer copy instead, which is how adding `@simplewebauthn/server` beside the older lock left two; `bun update @peculiar/asn1-schema` re-resolves it to one.
  - The e2e passkey spec creates its three passkeys with ES256, EdDSA and RS256, the algorithms the app accepts, by narrowing the creation options in the browser, because Chrome's virtual authenticator otherwise always picks EdDSA.
- **Backup codes stay as the stock plugin made them:** ten mixed-case 5-5 codes, sealed with `symmetricEncrypt` as one JSON list, matched exactly, and a used one is removed with a guarded swap. Regenerating takes the password.
- **One verify endpoint, the method in the body.** `/two-factor/verify` takes `{ method: "totp" | "backup_code", code }` or `{ method: "passkey", response }` and runs `checkFactor`.
  - During a pending sign-in (the `two_factor` cookie) it applies the attempt cap and lockout and finishes the sign-in, with the trusted-device choice.
  - With a session it mints a step-up proof: `proof-` plus 40 characters, stored as an HMAC under `2fa-step-up-…` in `verification`, bound to that user and session, valid for two minutes and not consumed, because the consent page sends one confirmation to two endpoints.
  - A passkey needs `/two-factor/challenge` `{ method: "passkey" }` first; the stored challenge is bound to the user and session, or to none for a sign-in.
- **The default second factor is `two_factor.preferred_method`**, set by `/two-factor/preferences`; `methodList` puts it first, and a default whose method is gone falls back to the first active one.
  - The sign-in challenge returns the list as `twoFactorMethods`, and `GET /two-factor/methods` answers a session (with the passkey list) or a pending sign-in (without it), so `/2fa/verify` and every step-up dialog open on the default.
- **Removing a method takes a second factor and never removes the last one** (`/two-factor/remove`, `LAST_METHOD`); turning 2FA off (`/two-factor/disable`) takes the password and a second factor and deletes all three tables' rows for the user.
- **Two-factor changes are audited through `onTwoFactorEvent`** (`authenticator.added`, `authenticator.removed`, `passkey.added`, `passkey.removed` with the passkey's name, `two_factor.disabled`), which `server.ts` passes to `recordAuditEvent` ([audit.md](audit.md)).
- **The relying party is `BETTER_AUTH_URL`:** its hostname is the RP ID and its origin the only expected origin.

### Better Auth schema

- **Never hand-edit `src/db/auth-schema.ts` except the `$type` pass below.** Regenerate with `bun run --cwd apps/web db:auth-schema`, then `bun run lint:fix` (the CLI writes unformatted), then re-apply the `$type` pass, then write the migration ([database.md](database.md)).
- **After a `better-auth` bump, regenerate before anything else.** `auth@latest` must match the installed `better-auth`: the CLI's own `@better-auth/core` decides the table shape, and startup schema validation rejects auth requests on a mismatch. When `latest` is ahead, run the CLI at the installed version with the script's arguments.
- **A `better-auth` bump also diffs upstream's two-factor plugin (`packages/better-auth/src/plugins/two-factor/`) and passkey package (`packages/passkey/`) from the adapted version to the new one, and ports the fixes and security changes that apply to `src/auth/two-factor/`.**
  - The adapted version is the one named in the two-factor plugin rule above and in `NOTICE`; update both after porting.
- **The `two_factor`, `totp` and `passkey` tables come from our plugin's schema (`src/auth/two-factor/schema.ts`)**, so a change there is a regeneration and a migration like any Better Auth table change.
- **Re-apply `$type<string[]>()` on every array-valued json column of the OAuth tables after every regen.**
  - SQLite has no array type, so the generator emits `text(…, { mode: "json" })` and drizzle infers `unknown` (`{}` when notNull).
  - The object-valued json columns (`metadata`, `customClaims`, `confirmation`) keep the inferred type.
  - A missed pass breaks the build in `src/server/routes/mcp.ts`, so it is loud.
- **`src/auth/base.ts` must import nothing that reaches `import "server-only"`**, because the Better Auth CLI refuses such a config.
  - Everything server-only (`config`, `db`, `MCP_AUDIENCE`, `rateLimit`) arrives through `AuthDeps`: `server.ts` passes the real ones, `generate.ts` passes placeholders and an in-memory libSQL.
  - `@/db` and `@/services/rate-limit` are `import type` only; `@/services/rate-limits` is a plain table and imported by value. The effective limits, overrides included, arrive as `AuthDeps.rateLimits`.
  - Keep the `server-only` imports in source; the CLI is what adapts.
- **`generate.ts` exports `auth = { options }`, not a `betterAuth()` instance.** Constructing one runs plugin `init`, whose oauth-provider resource seed queries `oauth_resource` and crashes the CLI against the empty database.

## How it works

- **Sign-in with 2FA.** The plugin's `hooks.after` challenges `/sign-in/email` with a JSON `twoFactorRedirect`, and `/magic-link/verify` (`redirectPaths`) with a redirect to `/2fa/verify`, after `onTwoFactorRedirect` stores the requested page in `metis-2fa-callback`.
- **The second-factor page.** `/2fa/verify` reads `GET /two-factor/methods` with the pending cookie and opens on the default; a passkey there runs `/two-factor/challenge`, the browser ceremony and `/two-factor/verify`, which creates the session.
- **Step-up dialogs.** `TwoFactorInput` offers the methods the account has plus backup codes; a passkey there fetches a proof (`confirmWithPasskey`) and puts it in the code field, so every caller sends it the same way it sends a code.
- **Setup.** `/2fa/setup` takes the password, then either the authenticator flow (QR and backup codes, then the code) or **Set up a passkey instead** (the backup codes, then the browser ceremony on **I've saved my backup codes, continue**, so 2FA turns on only after the codes were shown).
  - `startPasskeyEnrollment` and `finishPasskeyEnrollment` split the passkey enrollment for that; the creation options live five minutes, so the page starts again with fresh codes when the user takes longer (`PASSKEY_ENROLLMENT_MAX_AGE_MS`) or the server side of the ceremony failed.
- **Gate responses.**
  - No session: a redirect to `/` (401 JSON on `/api/*`).
  - No 2FA: a redirect to `/2fa/setup` (403 on `/api/*`) with the page stored in `metis-2fa-callback`, which `/2fa/setup` returns to.
  - `proxy` lets `/invite/accept` through without a session, connection callbacks through on their signed state and nonce cookie (the callback page and its Connect action, [connections.md](connections.md)), and native-ticket connection starts through on the ticket.
- **Pages that check 2FA too.** The server pages and layouts under `/w` that redirect before rendering check `twoFactorEnabled` after `getAppUser` and redirect to `/2fa/setup`.
- **Step-up on Better Auth endpoints.** `hooks.before` in `src/auth/server.ts` requires a code in `x-totp-code` for the password- and session-changing endpoints, for starting a device pairing (`/native/pair`, [desktop.md](desktop.md)) and for accepting `/oauth2/consent`.
- **Session cost.** `proxy` reads the real session (`getAuth().api.getSession`), which is cheap behind the cookie cache; turning 2FA on or off refreshes that cache.
- **Rate limiting.** Better Auth's limits run through `rateLimit` as its `customStorage` (scope `auth`), so their `X-Retry-After` is the bucket's time left, not the rule's window; `rateLimit` does an atomic `incr(key, ttl)` on the cache driver. It resolves the driver per call (`getCache()`), so a cache switch drops the counters and nothing else.
- **The CLI and the `@/` alias.** `scripts/auth-generate.ts` symlinks `apps/web/node_modules/@ → ../src`, runs `bunx auth@latest generate` against `src/auth/generate.ts`, and removes the symlink in a `finally`, because the CLI's jiti loader cannot resolve `@/`.

## Deliberate limits

- **A handover takes back the Metis account only.** Logins the operator entered for its connections stay known to them, and whoever can read the account's mailbox can use the emailed link, as with any reset by email.
- **A handover leaves what was made while the account was shared**: workflows, MCP clients and workspace members stay, for the person to review.
- **A ban reaches an open browser tab only when its cookie cache expires**, up to two minutes later, and a workflow run already executing a step finishes that step.
- **Removing a user deletes the account** through the same deletion path a user takes ([dashboard.md](dashboard.md)).
- **Magic link is sign-in only**; it never creates an account.
- **Passkeys are a second factor only.** There is no passkey sign-in without a password or magic link first.
- **An account has one authenticator app.** Another device scans the same secret (**Add another device**).
  - `/two-factor/totp-uri` takes the password (`checkPassword`), and the page shows the QR only in a dialog whose close drops the URI and the drawn QR from state.
- **Passkeys need a secure context**, so an instance served over plain HTTP on anything but `localhost` cannot add or use them; the card disables **Add a passkey** when the browser has no WebAuthn.
- **Backup codes are sealed, not hashed, mixed-case and matched exactly**, as in the stock plugin.
- **Whether passkeys work inside the desktop and mobile app windows is unchecked**; sign-in runs in the system browser, and a passkey-only account confirms changes in those windows with a backup code if they cannot.
- **Sign-in alerts are sent for every sign-in, not only from new devices**, and the first sign-in of a new account sends one too. Sessions are long-lived, so sign-ins are rare, and a per-device memory would be a second record of devices beside the session table.
- **Sign-in alerts need a mailer that delivers**; under `noop` or `log` the switch still saves but nothing arrives (`NOOP_DISABLED_FLOWS`, [configuration.md](configuration.md)).
