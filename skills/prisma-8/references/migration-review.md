
# Prisma 8 — Migration Review (Deployment + Concurrency)

> **Edit your data contract. Prisma handles the rest.**

This skill is about *reviewing* migrations, not authoring them. It covers the questions that come up at deploy time and when multiple developers are landing migrations concurrently.

The skill teaches *the system's mental model* — what a ref is, what a contract signature is, what the migration graph is — and shows how to ask the system for its state. It does **not** prescribe rigid step-by-step procedures: most "review" questions are answered by understanding the model and querying the right thing. Rigid procedures are reserved for the rare case where there's literally one safe path. Bringing `main` into a branch that has a migration is such a case: its steps must happen in order, so *Workflow — bring `main` into your branch* lists them.

With `prisma6Schema` as the contract source, run only `contract emit` and `db sign`, never `db init` or `db update`: Prisma 6 owns the database, so change it with that one.

## When to Use

- User asks *"what migrations will run when I merge this?"* or *"what's about to run on deploy?"*.
- User hit a concurrent-migration conflict (`main` advanced while their branch was open).
- User wants to wire up a `staging` / `production` ref so CI can deploy against it.
- User wants to run a migration against a deployed environment.
- User asks about CI integration for migrations.

## When Not to Use

- User wants to *author* a migration → `references/migrations.md`.
- User wants to fix a hash-mismatch / drift in a single env → `references/migrations.md` (re-plan path) or `references/debug.md` (envelope-driven).
- User wants to edit the contract → `references/contract.md`.

## Key Concepts — the navigation model

**Every migration question is a navigation from an *origin* to a *destination*.** Once you have this model, the rest of the skill is just "which command asks the system about which navigation."

### Origin

The **origin** is the database's *current contract hash*. The database carries a row in Prisma 8's contract signature table that records *"this database is at hash X"*. The database is named with `--db <url>`, or by `db.connection` in `prisma.config.ts`, and Prisma 8 reads the signature there; that hash is the origin. Without a database there is no origin: `migration status` and `db migrate --dry-run` refuse with `CONFIG.DB_CONNECTION_REQUIRED`, and `migration list` or `migration graph` show the migrations on disk.

A live DB is therefore the authoritative source of origin. The "recorded signature" in any other artifact (refs, local cache, your assumptions) is a working copy that can drift; the live DB never does.

### Destination

The **destination** is the contract hash you want the database to be at. Two ways to name a destination:

- **A `--to <name>`** — a named pointer to a hash, stored under `migrations/app/refs/<name>.json`. Refs are named after environments by convention (`staging`, `production`) to communicate *"this is where production is expected to be"*. The ref itself is just a hash + an optional set of required invariants; it has nothing to do with which database you connect to.
- **The current contract head** — implicit when no `--to` is passed. This is the hash of the current `contract.json` on disk.

`--to staging` does **not** mean "connect to the staging database." It means "navigate the database I connected to (via `--db` or config) toward whatever hash this ref points at." Database selection is orthogonal: pass `--db $STAGING_DATABASE_URL` to actually point at staging.

### The migration graph

The on-disk migrations form a directed graph: **nodes are contract hashes; edges are migrations.** Each migration declares a `from` hash and a `to` hash. A migration applies only when the database's current contract signature matches its `from` hash; running it advances the signature to its `to` hash.

The graph is a static, committed artifact. Several branch tips may coexist, rollback edges may form cycles, and no node is privileged — "where is my database" is answered by the signature and refs, never by the graph itself. `references/migration-model.md` carries the full model, including how `migration plan` chooses its origin.

`migration status` finds the path `db migrate --to <destination>` would take from the origin, and gives each migration a status:

- **pending** — on that path, so `db migrate` would run it. This includes a migration the ledger records as applied, when `db migrate` would run it again. That happens when the database was rolled back past the migration. It also happens when a data-only migration provides a data change the target requires and the signature does not record: the ledger records the migration as applied, and it runs again because the signature does not record its data change. The tree marks such a migration `pending, runs again`; `--json` gives it `pending`. A data transform that runs again is skipped when its `check` finds nothing left to do; on SQLite, which has no `check`, its `run` must change nothing where the work is done (`references/migrations.md` § *Data changes go in a data transform*).
- **applied** — the ledger records the migration, and it is not on that path.
- **`null`** — neither: the migration is off the path to the destination. In data lines this is an empty field.

### Diagnostic codes

`migration status --json` answers with `result.spaces[]`, each with `spaceId`, `origin`, `state`, `currentContract` (the contract hash the status starts from; left out when `origin` is `unsigned`), `targetContract`, and `migrations[]` (`dirName`, `migrationHash`, `from`, `to`, …) carrying the `applied` / `pending` status above, left out for a migration on neither side of the path. Read these instead of the summary line the human output prints. `origin` says where the status starts: `signed` (the database's signature), `unsigned` (the database has no signature for the space, so it starts from the empty contract), or `signature-not-in-graph` (the signature names a contract no migration reaches). `state` says where the space stands against its target: `up-to-date`, `pending` (`db migrate` would run migrations; they are the ones marked `pending`, including any data-only migration that provides a data change the target requires) or `no-path` (no migration path to the target, always so for `signature-not-in-graph`). Findings are in the envelope's `diagnostics`, each with `code`, `summary`, `why` and `nextActions`, the same advice the CLI prints under the summary line. The three it can attach are all `warn`:

| Code | Meaning in the navigation model | Next move |
|---|---|---|
| `MIGRATION.SIGNATURE_NOT_IN_GRAPH` | Online; signed contract hash is not a node in the graph. The database was changed outside the migration system. | The same explanation and advice `db migrate` gives for it, read from the database's ledger and change policy, which `migration status` also shows (`policies` in `--json`): when the policy includes `reconcile`, preview and run the `db update` it prints; when it is `migrate` alone, author migrations that bring the database back onto the graph. When the policies cannot be read, it recommends no command: have them corrected first: on Postgres the `policies` column of `prisma.config`, on SQLite, MySQL and MariaDB the `policies` column of `prisma_config`, and on MongoDB the `policies` field of the one document of the `prisma_config` collection. `db migrate` (before any DDL) and `db migrate --dry-run` refuse with the same code as an error. With `prisma6Schema` as the contract source, run only `contract emit` and `db sign`, never `db init` or `db update`: Prisma 6 owns the database, so change it with that one. If the error stays, signing again does not help: `migrations/` holds Prisma 8 migrations that this project should not have yet, so ask the user about them. |
| `MIGRATION.MISSING_INVARIANTS` | With `--to <ref>`, for the application space only: the database reached the ref's contract, but its signature does not record data changes the ref requires. The summary line counts the migrations that provide them as pending; it does not say "Up to date". | `db migrate --to <name> --db $URL` to take a path that covers them. |
| `CONTRACT.UNREADABLE` | `contract.json` couldn't be read. | `contract emit` to regenerate it. |

Conditions that make the run *refuse* instead (exit `2`) arrive as ordinary errors:

- **`MIGRATION.NO_INVARIANT_PATH`**: no migration path from the database's contract to the target provides every data change the target requires. `db migrate`, its dry run and `migration status` report the same error: for the application space with `--to <ref>`, and for an extension space on any run.
  - `meta.missing` names the data changes no path provides. When it is empty, each one is on some path but no single path has them all.
  - `meta.providedBy` names the data changes the fix asks for, and the migrations that provide each one elsewhere.
  - Application space (`meta.spaceId` is `app`): follow the `fix`. It says to add one migration, from the target's contract to itself, that provides each data change in `meta.providedBy`. Keep the ref as it is: it names what the user wants.
  - Extension space: do not write a migration, because the extension ships its migrations. Install a version of the extension whose migrations provide the data changes.
  - The fix's last command repeats the `db migrate` that was run. From `migration status`, it is `db migrate` with the same `--to`.
- `MIGRATION.UNKNOWN_INVARIANT` (the ref names an invariant no migration provides; run that migration's `migration.ts` with `node` if no database has applied it, otherwise provide the id in a new migration from the ref's contract to itself (`migration new --from <ref>` while the emitted contract is the ref's contract) and run its `migration.ts` with `node`, or replace a misspelt id as the error says).
- The ref-resolution errors for a bad `--to`.

### Graph-tree output

`migration status` (and `migration list`) render the migration graph as a colored lane tree in the terminal. Two flags control the rendering:

- `--legend` — prints the key for the tree glyphs and lane colors before the tree.
- `--ascii` — replaces box-drawing glyphs with pipe-safe ASCII characters (useful in CI logs or environments that don't support Unicode).

Both flags are also available on `migration list` and `migration graph`. `migration log` supports `--ascii` only (it renders a flat chronological table, not a tree).

### Plan- and apply-time diagnostics

These codes surface on `migration plan`, `migration ref set`, and `db migrate` — not on `migration status`. See [Migration System § Recovery affordances](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/subsystems/7.%20Migration%20System.md#recovery-affordances) and [ADR 218](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md).

| Code | When | Meaning | Next move |
|---|---|---|---|
| `MIGRATION.HASH_NOT_IN_GRAPH` | `migration plan` or `migration new` (non-empty graph), or `migration ref set` | Resolved hash is not a node in the on-disk migration graph — typical when the `db` ref points at a contract no migration ends at, after `db update` cycles or a `db.json` from another branch. | For the `db` ref: run the command the error prints from `--from <migration-dir>`, which goes to the emitted contract, then the `db update` it prints when the ref is at another contract. For another ref: run the `migration plan --from <migration-dir> --to <ref>` it prints, then your command again. For a full hash: `migration plan --from <reachable-ref>` (e.g. `--from production`). With `prisma6Schema` as the contract source, run only `contract emit` and `db sign`, never `db init` or `db update`: Prisma 6 owns the database, so change it with that one. |
| `MIGRATION.SNAPSHOT_MISSING` | `migration plan` | A named ref has no pointer file (`<name>.json`), and the hash being resolved isn't a node in the migration graph either. | `migration ref set <name> <hash>` to create the ref, `db update --advance-ref <name>` to advance it, or pass a hash that is a graph node. With `prisma6Schema` as the contract source, run only `contract emit` and `db sign`, never `db init` or `db update`: Prisma 6 owns the database, so change it with that one. |
| `MIGRATION.SIGNATURE_NOT_IN_GRAPH` | `db migrate` (pre-DDL, before the runner), `db migrate --dry-run` | Live contract hash the database is signed with is not a graph node. Usually a migration the database applied was planned again or deleted. | Follow the error's next actions, and `references/migrations.md` § *A database whose contract signature is not in the migration graph*. Never reset the database. |
| `MIGRATION.PATH_UNREACHABLE` | `db migrate` (path resolution) | No migration path from the current signature to the resolved target in the on-disk graph. | Read the improved `fix` payload — it names `fromHash` / `targetHash` and prints the `migration plan` and `db migrate` commands to run, with `--to <target>` unless the target is the emitted contract. On an empty database the plan starts from where the migration history ends. When the space named is an extension's, it prints no plan command: install a version of the extension whose migrations start from the contract the database is at; run `migration list` to inspect the graph. |

## Workflow — *"What's about to run on deploy?"*

The user asks: *"I'm about to merge this PR. What migrations are going to run when I deploy to staging?"*

This is the navigation question: **origin** = staging's live contract signature; **destination** = the ref `staging` (or the contract head if you haven't set one). Ask the system:

```bash
pnpm prisma migration status --to staging --db "$STAGING_DATABASE_URL"
```

The command:

1. Reads the staging DB's signature (the origin).
2. Resolves `staging` to a contract hash (the destination).
3. Renders the path between them as an ordered list of migrations, with per-edge `applied` / `pending` status (none for an edge off the path), and an explicit summary line of the form *"N migration(s) behind ref 'staging'"*.
4. Prints a header that names the config, migrations directory, the active ref, and the database connection (masked) — so the framing is visible in the output.

It needs staging's database: without `--db`, it reads the database `db.connection` names, and with neither it refuses. For *"what's on this branch?"* without a database, use `migration list`. To see the exact migrations the deploy would run, in order, and whether it would be refused before any of them runs, run `db migrate --dry-run --to staging --db "$STAGING_DATABASE_URL"`: `migration status` shows where the database stands against the ref, and the dry run previews the deploy itself.

If you omit `--to`, the destination defaults to the contract head — which answers *"is this branch's contract reachable from the database, and how?"*, not *"what runs on deploy"*. Pass the ref explicitly when the question is about a specific environment.

`migration status` summarises each pending migration's operations by class (`additive`, `widening`, `data`, `destructive`) and reports a destructive-op count when destructive operations are present. Surface that count to the user before they merge or deploy. Review `destructive` and `data` operations before deploy: both can change stored data. Then read each pending `migration.ts` against `references/migrations.md` § *Data changes go in a data transform*. These are findings:

- A step that breaks the version of the app that is running, such as a dropped or renamed column its contract still has (`references/migrations-live-app.md`).
- An insert, update or delete outside a data transform or the one `rawSql` form `references/migrations-live-app-cases.md` § *SQLite and MySQL* allows.
- A Postgres or Mongo data transform without `check`.
- A migration that changes only rows and has no `invariantId` that the deploy's ref requires, since the deploy skips it.
- Any other hand-written `rawSql` step, unless it is DDL that no operation factory expresses and has both a precheck and a postcheck that test the live schema.

Raw SQL (`fns.raw` or `raw.sql`) inside a data transform that has a `check` is not a finding: ask whether the SQL query builder could have done it, and whether the migration ran on awkward rows. `rawSql` steps the planner rendered itself are not findings; if you cannot tell who wrote a step, ask the author.

## Workflow — *"What state is each environment at?"*

Just `migration status --db $URL` for each environment's DB. The contract signature (origin) comes back from the DB itself; the summary line tells you whether the environment is at the contract head, at a named ref, ahead of head, or on a divergent branch.

## Concept — concurrent migrations on the same branch point

This used to be called *diamond convergence* in some Prisma 8 docs; the situation is the same regardless of the label.

**What's happening.** Two topic branches each authored a migration off the same parent contract hash. The first branch merges to `main`; the destination ref (e.g. `production`) advances to that branch's `to` hash. Your branch's migration still has its `from` hash pointing at the *old* parent. Once you merge `main` in (or rebase onto it), the migration graph no longer has a clean path through your migration:

- Your migration's `from` is no longer an ancestor of the new head.
- Or your migration's `from` is reachable, but the path through your migration arrives at a hash that's not the union of both branches' changes.

Either way, the on-disk plan is stale.

**Resolution.** The on-disk plan is stale because its `from` hash is no longer the contract the deploy starts from. Plan the change again from the contract the destination ref names (`migration plan --from <ref>`), which is where the deployed database is if its last deploy succeeded (`migration status --to <ref> --db <url>` shows whether it is); `migration plan` never chains from the newest migration on disk, so name the ref. The new migration's `from` is then where the deploy starts. Step by step, for a branch and `main`: *Workflow — bring `main` into your branch* below.

**The one thing the planner can't do for you** is port custom data-transform logic from the abandoned `migration.ts` into the new one — schema deltas are derived from the contract, but any hand-written `data` operations are yours to carry across before applying. There is no separate "revalidate" step, no special "diamond apply" flow.

## Workflow — bring `main` into your branch

This is a one-safe-path case, so the steps are fixed: done in another order, they plan from the wrong contract or drop a data change the deploy must run.

Use it when `main` has moved on since your branch began and your branch has a migration: the pull request is out of date or has conflicts, or `main` has new commits since your branch began. Bring `main` in the way your team updates branches, by merging it in or by rebasing onto it; the steps below are written for a merge, and the last paragraph says what changes for a rebase. Don't throw your branch away and make the changes again, which gets harder with every commit on it.

1. **`git fetch`, then `git merge origin/main`** (or `git rebase origin/main`). Your migration directories and `main`'s don't conflict. Expect conflicts in these files:
   - `contract.prisma` (or `contract.ts`), if both sides changed the same lines: settle it like code.
   - `contract.json` and `contract.d.ts`: don't edit them. `prisma contract emit` writes them from the merged source.
   - `migrations/app/refs/<ref>.json` for the ref your deploy goes to (`production`, say). A ref file holds the `hash` of the contract the deploy goes to, and in `invariants` the ids of the data changes its database must have had (step 3 explains them). Take `main`'s `hash`, and keep the ids of both sides.
   - `migrations/app/refs/db.json`: take `main`'s side. Step 5 moves it to the merged contract.

   Then run `prisma contract emit`, whether or not git reported a conflict: git can merge `contract.json` as text without a conflict and still leave it wrong.
2. **Read the migrations that came from `main`:** `git diff --stat ORIG_HEAD...origin/main -- migrations` straight after the merge or the rebase (both set `ORIG_HEAD` to your branch's tip before them; a merge without conflicts commits at once, so `<your branch>...origin/main` is then empty), then each one's `migration.ts`. Your data changes run after them, so they must work with the schema and the data as `main` left them.
3. **Plan your change again from where the deploy starts.**
   1. Run `prisma migration plan --from <ref> --name <name>`, with the ref your deploy goes to. After step 1 the ref names `main`'s contract, so the new migration should contain only your changes. If it has operations for changes you didn't make, the ref's `hash` is not `main`'s: fix the ref file as step 1 says, delete the new migration, and plan again. Pass the statements your old migration was planned with (`--backfill`, `--convert`, `--rename`, `--delete`) that the new plan still needs: without `--backfill`, for example, a new required field gets a temporary value and no slot for your fill. Leave out a statement about a change `main` already made, such as a `--delete` of a model `main` also deleted; the plan refuses a `--delete` it has no use for with `CLI.CONSENT_UNUSED`, and a `--rename`, `--convert` or `--backfill` of a change already made with `MIGRATION.STATEMENT_UNRESOLVED`. If your branch changed only rows, or `main` already made your schema change, `migration plan` finds no changes: run `prisma migration new --from <ref> --name <name>` instead.
   2. Copy the data transforms of your branch's old migration into the new one, and on SQLite, MySQL and MariaDB its `rawSql` steps that change only rows, each with the same `invariantId`; copy a transform that has none without one, except into a migration from step 3.1's `migration new`, which starts and ends at the same contract and runs only for an id the ref requires: give such a transform an id, and once step 3.4 has run the file, add the id to the ref with `prisma migration ref invariant add <ref> <invariantId>` (before that, the migration on disk does not provide it, and `add` refuses with `MIGRATION.UNKNOWN_INVARIANT`). On SQLite, MySQL and MariaDB, the step that takes the id is a `rawSql` one (`references/migrations-live-app-cases.md` § *SQLite and MySQL*). Where the plan wrote slots (`placeholder(...)`) for a `--backfill` or `--convert`, put your transform's logic in them. If your branch moved a variant's rows to other storage, the new plan starts with the planner's check `requireNoVariantRows.<table>.<value>` again: follow steps 1 to 3 of `references/migrations.md` § *A variant that gains or loses a table of its own* in the new migration. Carry the copy across, including a `rawSql` copy on MySQL; put it after the steps that create the new storage and before those that drop the old; then delete that check. An `invariantId` names a data change. The ref lists the ids its database must have had, and a deploy takes a route that runs each one the database has not had, so with the same id the new migration provides what the ref requires, and the deploy has to run it.
   3. Rewrite each transform against the merged contract and against what `main`'s migrations did to the data it reads and writes. Check each one against the findings in *Workflow — "What's about to run on deploy?"*.
   4. Run `node <migration dir>/migration.ts`.
   5. Your branch's old migration is now abandoned: no deploy goes through it. Delete its directory, unless a database whose change policy is `migrate` only has passed it: keep it then, so that database's contract stays in the migration graph, and tell the user that database needs migrations to the merged contract. A preview or staging database that ran it, whose policy includes `reconcile`, is brought to the merged contract with `prisma db update`. `references/deployed-migrations.md` § *Key Concepts* says how to read a database's policy and whether it passed a migration.
4. **Point the ref at the new migration:** `prisma migration ref set <ref> <migration dir>`. Then check that the ref's file still lists both sides' ids.
5. **Bring your development database to the merged contract with `prisma db update`.** A development database whose change policy is `migrate` only refuses it with `MIGRATION.CHANGE_POLICY_FORBIDS`; tell the user, since it then needs migrations from its contract to the merged one (`references/migrations.md` § *Workflow — A database whose contract signature is not in the migration graph* says how to author them). It asks about each change that would lose data. Answer each with the flag the question names, the way `main`'s migrations answered it: a rename in their `migration.ts` is `--rename`, a drop is `--delete`. It runs no data transforms, so `main`'s data changes don't reach your development rows; that is acceptable for development data. Never change the database by hand with SQL, and never edit or delete rows in Prisma's own tables.
6. **Rehearse the deploy** on an empty scratch database that you create for this, for example with `createdb <name>` on your local Postgres server. Bring it to where the deployed database is, with `main`'s ref and its data changes, then run what the deploy will run:

   ```bash
   git show origin/main:./migrations/app/refs/<ref>.json > migrations/app/refs/main-<ref>.json
   prisma db migrate --db <scratch> --to main-<ref> --permit-policy-change
   rm migrations/app/refs/main-<ref>.json
   prisma db migrate --db <scratch> --to <ref>
   ```

   - Run the commands from the directory that holds `prisma.config.ts`; the `./` makes `git show` read the path from there. `migrations` is the default migrations directory; if `prisma.config.ts` sets `migrations.dir`, put that directory in place of `migrations` here and in step 2. In the `git show` argument, write it as a path relative to the directory you run from (or, without `./`, from the repository root), never as an absolute path: git reads that argument inside the repository. If `main-<ref>.json` already exists, pick a name no ref file has. Delete the copy even when a command fails, and never commit it.
   - `--permit-policy-change` records the ref's policies in the scratch database, as the deployed database records them. Without it, a ref that declares policies is refused with `MIGRATION.POLICY_MISMATCH` before anything runs. Pass it only on a scratch database you created, never on a shared one.
   - If the first command is refused because no migration starts at the empty contract (a project adopted with `db sign` and no baseline migration), this rehearsal cannot run. Skip it, and run `prisma db migrate --dry-run --to <ref> --db <url>` against the deployed database instead, if you may connect to it; it only reads.
   - A refusal of the last command (`MIGRATION.PATH_UNREACHABLE`, `MIGRATION.NO_INVARIANT_PATH`, `MIGRATION.POLICY_MISMATCH`) is the deploy's refusal: fix it before you push.
   - Drop the scratch database when you are done. It is not a recovery, so the rule against dropping databases does not cover it.

Commit the merge, then push. If `main` moves again before your push, do this again. If you rebase instead, run `git rebase origin/main` in step 1 and settle the same files the same way at each stop where they conflict. Once the rebase is done, run `prisma contract emit`, then do steps 2 to 6, with step 2's command for a rebase, and push with `git push --force-with-lease`: the rebase rewrote the branch, so a plain push is refused. Don't pull to get past that refusal; it would bring the old commits back.

## Workflow — set, list, get, delete refs

Refs are small artifacts. There's no per-environment lifecycle; you just point a name at a hash.

```bash
pnpm prisma migration ref set production <contract-hash>
pnpm prisma migration ref list
# `migration ref get` was removed — use `migration ref list` and filter by name
pnpm prisma migration ref list | grep production
pnpm prisma migration ref delete production
```

`migration ref set` writes a file at `migrations/app/refs/<name>.json` carrying the hash and any required invariants. Given another ref (`migration ref set production staging`), it also gives the ref every invariant the other ref requires, so a promotion keeps staging's data changes; record an invariant with `migration ref invariant add <ref> <id>` (`references/migration-model.md` § *Refs — version-controlled pointers*). Refs are commit-friendly artifacts — keep them in git; the team agrees on what `production` points at the same way they agree on what `main` is. The hash being set must be the `to` of an on-disk migration, or the command refuses — see `references/migration-model.md` for the refusal codes.

Two ref roles, one mechanism: environment refs like `production` are the contract CD will migrate that environment to (a forward promise), while the `db` ref is a checkpoint of where the project's dev database was last brought to — written by `db init`, `db update` and `db migrate` when the connection comes from the config outside CI, and by `db sign` by default (`--advance-ref <name>` targets another ref, `--no-advance-ref` skips the write), consumed by `migration plan` as its default origin. `references/migration-model.md` covers the `db` ref, advancement rules, and plan-origin resolution.

## Workflow — apply a migration against an environment

```bash
pnpm prisma db migrate --to production --db "$PRODUCTION_DATABASE_URL"
```

The destination is the ref's hash; the origin is the production DB's live contract signature. The command computes the path between them and applies each pending migration in order, advancing the signature.

`--db` is the environment selection knob. `--to` is the destination-hash knob. They're independent.

## Concept — ref-mismatch on CI / deploy

CI reports: *"the recorded ref `production` is at hash X; the live DB is at hash Y."*

The mismatch is a fact about *two pieces of state that disagree*. The investigation is the same regardless of which piece is wrong:

- **DB ahead of the ref.** Someone applied a migration outside CI without updating the ref in git. Re-record the ref with `prisma migration ref set <ref-name> <db-signature-hash>` (commit + push); then audit how the out-of-band apply happened.
- **DB behind the ref.** A previous deploy was rolled back, or the DB was restored from an older backup. Either re-apply forward with `prisma db migrate --to <ref-name> --db $URL`, or re-route the ref backward to match what's actually deployed with `prisma migration ref set <ref-name> <db-signature-hash>`. The choice is the user's — name both options.
- **DB on a different branch.** An out-of-band schema change (manual SQL, ad-hoc migration) wrote something the migration graph doesn't model. Run `prisma db verify` to inspect the drift, then either `prisma contract infer` to re-derive the contract from the database, or edit the contract and run `prisma migration plan` so the database is the eventual destination.

`migration ref set` to silently align the ref with whatever the DB happens to be at is almost never the right move. It papers over drift that you'll pay for later.

## Workflow — CI: deploy to an environment

The whole job is one command:

```yaml
- name: Migrate staging
  run: pnpm prisma db migrate --to staging --db "$STAGING_DATABASE_URL"
```

`db migrate` is safe to run unattended, by design. Before any operation runs it reads the live contract signature and refuses with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` if that hash is not a node in the on-disk graph, which is what a database changed outside the migration system looks like. Each operation then evaluates its own `precheck[]` and stops if the database is not in the state the operation expects. A successful run writes the destination hash as the new signature. Nothing runs before `db migrate` in the job.

`db migrate --dry-run --to staging --db $URL` is what a human, an agent or a CI job runs to answer *"what will run on deploy?"* before merging: it reads that database and lists the migrations the deploy would run, refusing (exit `2`) where the deploy would refuse before it runs any operation. A preview that passes does not promise that the deploy succeeds: an operation's precheck or postcheck that finds the data not as it expects, an error the database returns, or a server that lacks a capability the contract requires can still stop it. It writes nothing and takes none of the locks the deploy takes, so a connection whose role may only read Prisma's own tables (on PostgreSQL, the schema `prisma`) is enough. That job holds a credential to the environment's database: run it only where the pull request's code is trusted, never on pull requests from forks. On a database whose Prisma tables a Prisma 8 release candidate left where it kept them, the run moves them first, and the dry run refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` until a command on the new release that changes the database, such as the deploy, has moved them. It has no `--from`: offline, nothing knows where the database is or which data changes it has had, so a CI job without a connection has no preview, and the deploy itself refuses before it applies any migration, for every reason the dry run gives except a database a Prisma 8 release candidate left behind. `migration status --to staging --db $URL` reports the same database's position against the ref; `migration log --db $URL` gives the applied history after a deploy.

`db migrate` is interactive-free and asks nothing — the questions about data loss are asked by `migration plan` when it writes the package, and by `db update` (see the `references/migrations.md` skill). Whatever the planner put in the migration graph is what `db migrate` runs; review happens at `migration plan` and at `migration status` time, before the apply step.

## Common Pitfalls

1. **Reading `migration status` without `--to` for a deploy question.** That asks *"can this branch's contract reach the head?"*, not *"what's about to run on staging?"*. Always pass the ref when the question is about a specific environment.
2. **Reading `migration status` against the wrong database for a deploy question.** Without `--db` it reads the database `db.connection` names, usually your development database. Pass the environment's `--db $URL`.
3. **Confusing the ref with a DB connection.** `--to staging` selects the destination hash, not the database. Pass both `--to` and `--db` explicitly.
4. **Inventing a special apply flow for concurrent migrations.** There is none. You plan your change again from the deploy's ref and apply it like any other migration, carrying your data transforms across from the old `migration.ts`. *Workflow — bring `main` into your branch* lists the steps.
5. **Running `migration ref set` to silence a CI mismatch without understanding the cause.** That can mask out-of-band changes or rollback drift. Investigate first.

## What Prisma 8 doesn't do yet

- **Per-environment migration ordering beyond the default chain.** If you need staging to skip a migration that production requires (or vice versa), the supported path is to author the per-env divergence as separate migrations and gate them in your deploy script. If you want first-class per-env routing, file a feature request via the `references/feedback.md` skill.
- **A built-in side-by-side "branch diff" view.** There is a full-graph render (`migration graph`) that shows branches, but no `git diff`-style comparison between two branches' migration sets. Workaround: run `migration status` on each branch and `diff` the output. If you want a built-in branch-comparison view, file a feature request via the `references/feedback.md` skill.

## Reference Files

This skill is intentionally body-only; the underlying CLI reference (`prisma migration status --help`, `prisma db migrate --help`, `prisma migration ref --help`) is the authoritative surface for flag-level detail. When in doubt, run `--help` and read the actual command's description rather than guessing from this skill.

## Checklist

- [ ] Named both the **origin** (live contract signature) and the **destination** (ref or contract head) for the question the user asked.
- [ ] Passed `--db $URL` whenever the question involves a specific environment.
- [ ] Passed `--to <name>` whenever the question is about deploying *to* a named environment, not just *from* the current branch's head.
- [ ] Read the `migration status` header (it names config, ref, database) and the summary line (it names the origin/destination distance) before reading the per-edge list.
- [ ] For concurrent-migration conflicts: followed *Workflow — bring `main` into your branch*. Planned the change again from the deploy's ref, carried the data transforms (on SQLite, MySQL and MariaDB, also the `rawSql` steps that change only rows) across from the abandoned `migration.ts` with their `invariantId`s, and deleted the abandoned migration unless a `migrate`-only database passed it.
- [ ] For a ref-mismatch: investigated *which* piece of state is wrong (DB ahead, DB behind, DB on a divergent branch). Did NOT `migration ref set` to silence the mismatch.
- [ ] Surfaced the destructive-op count from `migration status` before the user merges or deploys, and reviewed every `destructive` and `data` operation.
- [ ] Flagged inserts, updates and deletes outside a data transform or the `rawSql` form SQLite, MySQL and MariaDB need, Postgres and Mongo transforms without `check`, rows-only migrations whose `invariantId` the ref doesn't require, and other hand-written `rawSql` steps, unless they are DDL that no operation factory expresses and have both a precheck and a postcheck that test the live schema. Did NOT flag `rawSql` steps the planner rendered, or raw SQL inside a data transform with a `check`.
- [ ] In CI: the deploy job is `prisma db migrate --to <ref> --db $URL` and nothing else. A preview before merging is `prisma db migrate --dry-run --to <ref> --db $URL` against that environment's database; there is none without it. Its role reads only Prisma's own tables, and the job does not run on pull requests from forks.
- [ ] Did NOT confuse `--to` with database selection (`--to` picks the destination hash; `--db` picks the database).
- [ ] Did NOT use `--ref` (removed; use `--to`).
- [ ] Did NOT confabulate a "branch diff" CLI subcommand, a `migration revalidate` step, or any other API the skill above doesn't reference.
