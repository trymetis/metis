# Contributing to Metis Suite

Thanks for thinking about contributing. This document explains how to
get involved and the few legal steps that protect both you and AstraQ
Cyber Defence Pvt. Ltd. ("AstraQ") so that contributions can be merged
without later disputes.

## Code of conduct

Be civil. Disagree with ideas, not people. AstraQ reserves the right to
remove contributors who are repeatedly hostile, harassing, or abusive
in issues, pull requests, or community channels.

## How to report a bug

1. Search existing issues at https://github.com/trymetis/metis/issues
   to avoid duplicates.
2. If your bug is a security vulnerability, please do not open a public
   issue. Follow SECURITY.md instead.
3. For non-security bugs, open a new issue with:
   - What you did
   - What you expected to happen
   - What actually happened
   - Your environment (OS, Node or Bun version, browser if relevant)
   - Steps to reproduce, ideally with a minimal example

## Issue first, then a pull request

We do not accept pull requests that were not discussed first. Every
pull request, bug fixes included, starts from an issue or discussion
that a maintainer has answered and agreed on a scope for. A pull
request with no agreed issue is closed without review.

Why we work this way:

- **Your change runs on other people's mail.** Self-hosted instances
  and Metis Cloud run the same released app. Metis holds sign-in
  grants and server logins for whole mailboxes, calendars, drives and
  address books, so any change to where data goes, who can reach it or
  how an account is created is a security change. We agree on the
  design before code, so review checks the code against that design
  instead of debating the design.
- **We promise what we store and for how long.** Our privacy policy
  lists what Metis keeps (for example, it caches only the messages a
  feature needs and never a full copy of a mailbox) and every place
  data is sent. A change that stores something new, keeps it longer or
  sends it somewhere new changes that promise, and we decide that
  before anyone writes the code.
- **Schema changes and releases are planned.** A database migration
  takes a number in a sequence and a note in the next release, and an
  upgrade has to work for every running instance. Two pull requests
  that each add the next migration collide.
- **The operator decides for the instance.** The person who runs a
  Metis server decides everything that applies to it: which servers
  and outside services it connects to (mail, calendar, drive and
  contacts servers, AI and decision models, mail delivery, storage),
  who gets an account and with which role, the security rules every
  account follows, the limits and what is stored and for how long.
  Workspace admins decide within their workspace, and users bring
  only their own login. A feature that lets someone override, bypass
  or work around a decision made at a level above them is out of
  scope, however well it is built.

### Opening the issue

1. Search existing issues and discussions first.
2. Describe the problem you are solving, not only the feature you
   want. For a bug, include the reproduction listed under "How to
   report a bug".
3. Say what you would change: the behavior, any new stored data or
   tables, any new outside service the server would contact, and
   what is deliberately left out.
4. Wait for a maintainer to agree on the scope. Then open one pull
   request per agreed issue, link the issue, and keep to that scope.
   Anything the work turns up beyond it goes in a new issue.

## How to send a pull request

1. Make sure a maintainer has agreed on the scope in an issue or
   discussion (see above).
2. Fork the repository.
3. Create a branch off `main` with a short descriptive name, for
   example `fix/zoho-token-refresh` or `feat/draft-templates`.
4. Make your change. Keep commits focused and reasonable in size.
5. Run the local checks before pushing:
   ```
   bun run typecheck
   bun run lint
   ```
   CI runs the same two checks on every push and pull request, plus
   `gofmt -l`, `go vet` and `go test` in the Go modules (`apps/cli`, `e2e/fakes`).
6. If you changed `package.json` dependencies: run `bun install` from the
   repository root, then check anything new is license-compatible with
   AGPL-3.0-or-later:
   ```
   bun run --cwd apps/web licenses
   ```
7. Open a pull request against `main` that links the agreed issue and
   meets everything under "What every pull request must include".

## What every pull request must include

### The root cause, fixed everywhere it occurs

- **Find the cause, not the symptom.** The description says what
  actually goes wrong and why, and the change fixes that.
- **Search the whole codebase for the same defect.** Mail, calendar,
  drive and contacts each have several providers, and most code paths
  have more than one caller. Check every provider, every caller and
  every other path that does the same thing, and fix them all in the
  same pull request. If something cannot be fixed there, name it in
  the issue.
- **No band-aids.** We close changes that hide a problem instead of
  fixing it, for example:
  - catching an error and carrying on as if it succeeded;
  - retries, sleeps or raised timeouts and limits that only make a
    failure rarer;
  - a special case for one input, provider or account when others
    share the problem;
  - patching, wrapping or overriding a dependency's internals;
  - trimming or dropping data to fit a limit without knowing why it
    grew.

### Tests

- **Every change comes with tests that fail without it and pass with
  it.** A bug fix adds a test that reproduces the bug.
- **Tests treat the app as a black box** and do only what a user or
  operator can do: the API suite (`e2e/api/`) and the browser suite
  (`e2e/tests/`) for the app, the CLI suite (`e2e-cli/`) for the
  `metis` binary, and `go test` for the Go modules. `e2e/README.md`
  explains how to run the stack.
- **Cover every provider and path the change touches**, not only the
  one you use.
- If your change alters what is sent to an AI model, say so in the
  pull request; the maintainers re-record those calls.

### Description, changelog and docs

- **The description states** the root cause, every other place you
  checked and what you found there, and how you tested: the commands
  you ran and their results.
- **A change users or operators notice adds a line** under
  `## Unreleased` in the changelog of the part it changes (for
  example `apps/web/CHANGELOG.md` or `apps/cli/CHANGELOG.md`).
- **Docs the change makes wrong are updated** in the same pull
  request (`agent-docs/` and `AGENTS.md`). For the user and
  self-hosting docs, list the pages that change and the maintainers
  update them.

## Developer Certificate of Origin (DCO)

Every commit in a pull request must be signed off using the
Developer Certificate of Origin v1.1 (https://developercertificate.org/).
This is a lightweight alternative to a Contributor License Agreement.
By signing off, you certify that you wrote the code or otherwise have
the right to submit it under the project's license.

To sign off, add the `-s` flag to your `git commit` command:

```
git commit -s -m "Fix Zoho token refresh"
```

This appends a line to your commit message:

```
Signed-off-by: Your Name <your.email@example.com>
```

Pull requests with commits that are not signed off will be asked to
amend their commits before review.

## License of contributions

By submitting a contribution you agree that your contribution is
licensed under the same GNU Affero General Public License v3.0 or
later as the rest of the work, as described in the LICENSE file. You
retain copyright in your contribution.

If you are contributing on behalf of your employer, please ensure your
employer is aware of and agrees to this arrangement before submitting.

## What we will accept

Only work whose scope a maintainer agreed on in an issue or
discussion, such as:

- Bug fixes with a clear reproduction and a fix.
- Documentation improvements.
- New features that align with the project roadmap.
- Performance improvements with benchmark numbers.
- Test coverage for existing untested code.

## What we will not accept

- Pull requests with no agreed issue or discussion, or that go beyond
  the scope agreed there.
- Code with unclear copyright or licensing provenance.
- Unsolicited refactors.
- Changes that break the public API of the mail adapters without a
  migration path.
- Issues or pull requests for the marketing site in `apps/www/`. AstraQ
  maintains it internally.

## Maintainer response times

Best effort. AstraQ is a small team. We aim to respond to new issues
and pull requests within seven days. If you have not heard back after
two weeks, feel free to ping the issue politely.

## Proprietary modules

The AstraQ phishing-backend is a separate proprietary product and is
not part of this repository.

## Thanks

Every contribution, large or small, helps. If something here is
unclear, open a discussion and we will fix the document.
