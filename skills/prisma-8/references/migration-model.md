
# Prisma 8 — The Migration Graph and Refs (Mental Model)

> **Edit your data contract. Prisma handles the rest.**

This reference teaches the model behind migration planning: what the migration graph is, what refs are, how `migration plan` chooses where to start, and the one silent mistake the model exists to prevent — a plan that starts from an empty database while migrations already exist. Hold this model and both authoring loops (dev-database loop, deploy-first loop) follow from it; skip it and the planner's defaults will eventually produce a migration you didn't intend.

With `prisma6Schema` as the contract source, run only `contract emit` and `db sign`, never `db init` or `db update`: Prisma 6 owns the database, so change it with that one.

## When to Use

- Deciding where the next `migration plan` should chain from.
- `migration plan` output shows `from: (baseline)` and you didn't expect a from-scratch plan.
- Setting up on-disk migrations for a project whose databases are managed by a deploy pipeline (Prisma Composer or your own CD) rather than by `db init` / `db update`.
- A database already exists (marked and accurate) but the repo has no on-disk migrations for it — retrofit.
- Questions about refs: `migration ref set` / `list` / `delete`, what the `db` ref means, `--advance-ref`, why a ref is stale.

## When Not to Use

- Filling placeholders, applying migrations, hash mismatches, drift recovery → `references/migrations.md`.
- What runs on deploy, environment refs in CI, concurrent-migration conflicts → `references/migration-review.md`.
- First-time adoption of an existing database (`contract infer` + `db sign` mechanics) → `references/quickstart.md` § *Brownfield-DB*.

## Key Concepts

### The graph is a static artifact

The on-disk migrations under `migrations/<space>/` form a directed graph. **Each migration is an edge recording a `from` and a `to` contract storage hash** (in its `migration.json`; `from: null` denotes an edge from the empty database). Nodes are the hashes those edges mention. That is the whole structure — the graph records which contract states migrations exist between, and nothing else.

Consequences worth internalising:

- **No node is privileged.** There is no "current" node, no HEAD, no special tip the planner chains from. Multiple branch tips are legal (two migrations planned off the same node). Cycles are legal (a rollback edge back to an earlier hash creates one).
- **The graph does not know where your database is.** "Where is my database" is answered by the database's **contract signature** (a live-DB record of "this database is at hash X") and, offline, by **refs**. Never by the graph.
- **The graph does not know where your next migration should start.** The planner has to be told an origin. That is the entire job of refs and `--from`.

### What a migration may contain

Because a migration is an edge, `db migrate` can run it on any database whose contract signature is at its `from` hash, however that database got there: created by `db init`, adopted with `db sign`, restored from a backup, or brought along a different path through the graph. Those databases share a schema but not their rows, so every operation must be correct on any of them. A schema change tests the live schema before and after it runs. Most operation factories do this for you, but not all: on Postgres, `createNativeEnumType` and `dropNativeEnumType` emit no checks. A `rawSql` DDL step you write must carry its own precheck and postcheck. A data change is a data transform; on Postgres and Mongo its `check` decides on each database whether there is work to do. `references/migrations.md` § *Data changes go in a data transform* gives the rule, the reason, and what each target checks.

### Refs — version-controlled pointers

A ref is a small committed file, `migrations/<space>/refs/<name>.json` (for your app: `migrations/app/refs/<name>.json`), containing `{ hash, invariants }` and, optionally, `policies`: the change policy and data protection policy its database should have (`references/migrations.md` § *Policies*). Two roles, by convention:

- **The `db` ref** records which contract hash the project's dev database has been brought to. It is a **checkpoint, not a promise**: dev commands write it after the fact so the offline planner knows where dev iteration left off, without opening a database connection.
- **Environment refs** (`staging`, `production`, …) name **the contract CD will migrate that environment to** — a forward promise the repo makes, consumed at deploy time. See `references/migration-review.md` for the deploy-side workflows.

`db` is a **default name, not a magic one**. It gets no special storage, no protection; dev commands simply default to advancing a ref of that name. You can point it anywhere with `migration ref set db <hash>` and a later `db update` on the default URL will overwrite it.

Manage refs with:

```bash
pnpm prisma migration ref set <name> <hash-or-ref>
pnpm prisma migration ref list
pnpm prisma migration ref delete <name>
pnpm prisma migration ref invariant add <ref> <id>...
pnpm prisma migration ref invariant delete <ref> <id>...
```

A ref's `invariants` are the data changes a database must have had to reach its contract: each id is the `invariantId` of a `dataTransform` in a migration, and a deploy to the ref takes a route that runs the ones the database has not had. Record one with `migration ref invariant add`; do not type it into the JSON. `add` refuses an id no migration provides with `MIGRATION.UNKNOWN_INVARIANT`: run the `migration.ts` that has the `dataTransform` with `node` first, which writes the id into its `migration.json`, when no database has applied that migration; running it changes the migration's hash, so for a migration a database has applied, provide the id in a new migration from the ref's contract to itself: while the emitted contract is the ref's contract, run `migration new --from <ref> --name <name>`, add the `dataTransform` to the `migration.ts` it writes, run that file with `node`, and run `add` again. A deploy to the ref ends at the ref's contract, so a migration from there to another contract (what `migration new` writes when the emitted contract has moved on) is not on its route, and the deploy refuses with `MIGRATION.NO_INVARIANT_PATH`. `migration ref invariant delete` stops a ref requiring an id; a refused deploy is not a reason to use it, because the deploy is refusing to reach the contract without that data change. Every command writes the ids sorted.

`migration ref set <a> <b>` with `<b>` another ref promotes: `<a>` takes `<b>`'s contract and the ids of both refs, keeps its own policies, and prints the ids it added. Given a hash or a migration instead, it keeps `<a>`'s ids as they are.

A ref's `policies` are read and written with `migration ref policy show`, `set` and `delete`; `references/migrations.md` § *Policies* says what each does.

`migration ref set` requires the target to be the `to` hash of an on-disk migration. A hash outside the graph is refused (`MIGRATION.HASH_NOT_IN_GRAPH`); a hash that appears in the graph only as a `from` — no bundle produces it — is refused too (`MIGRATION.REF_SET_BUNDLE_NOT_FOUND`). Find node hashes with `migration list`.

### Who advances refs

| Command | Ref advancement |
|---|---|
| `db init` / `db update` | Advance `db` when the connection comes from `prisma.config.ts` and the CLI does not detect CI, by the same rule as `db migrate` below: never when `--db` is passed without `--advance-ref`, regardless of the URL (even `--db $DATABASE_URL` pointing at the default database), and never in CI (the run then reports `MIGRATION.REF_NOT_ADVANCED_IN_CI`). `--advance-ref <name>` advances that ref instead, in every case; `--no-advance-ref` advances none. A ref that cannot be written is a warning (`MIGRATION.REF_NOT_WRITTEN`), not a failure; its next action is the command the warning prints: `migration ref set` when a migration ends at that contract, otherwise the run's command with `--advance-ref <name>` and without its statements (`--rename`, `--delete`, `--allow`), which applies nothing if the contract has not changed since. Without a ref they also store no snapshot, which a later `db update --rename` needs |
| `db sign` | Advances `db` after a successful signature (override the name with `--advance-ref <name>`; `--no-advance-ref` skips it, writing no ref and no snapshot); an existing ref is overwritten and the previous hash is reported in the human output (the JSON `advancedRefs` lists `{ space, name, hash }` for each contract space it advanced). `--db` and CI do **not** suppress it, unlike init/update/migrate: sign never mutates the schema, and adoption is normally done via `--db` |
| `db migrate` | Advances `db` after a successful apply when the connection comes from `prisma.config.ts` and the CLI does not detect CI, and also after one that failed but had recorded migrations, as on MySQL, MariaDB and MongoDB: `db` then names the contract those migrations reached, so the next `migration plan` starts there. If the process was killed or the connection lost, `db` can stay behind the database: run `db migrate` again until it finishes, or plan with `--from <contract the database is at>`. Never with `--db`, and never in CI (unless the `CI` environment variable is `false`, which turns detection off whatever else is set, the CLI detects CI when `CI` is set or when a variable that CI services set is present, such as `BUILD_NUMBER`, `BUILD_ID` or `GITHUB_ACTIONS`; the run then reports `MIGRATION.REF_NOT_ADVANCED_IN_CI`), so deploys and pipelines write no ref. `--advance-ref <name>` advances that ref instead, also with `--db` and in CI, but only after success; `--no-advance-ref` advances none. A run that ends at the empty contract, which a ref cannot name, leaves `db` unchanged and, when `db` exists and the run passes neither `--db` nor `--no-advance-ref`, warns (`MIGRATION.REF_NOT_ADVANCED_TO_EMPTY`; when that database is your development database, remove the stale ref with `migration ref delete db`), and refuses an explicit `--advance-ref` before applying. A ref that cannot be written is a warning (`MIGRATION.REF_NOT_WRITTEN`), not a failure: the migrations have already applied |
| `migration plan` | Never advances anything — chaining discipline is yours |
| deploys (Composer / CD) | Write the database's contract signature; structurally cannot and do not touch repo refs |

### How `migration plan` picks its origin

`migration plan` resolves its origin in exactly this order:

1. Explicit `--from <ref-name | hash | hash-prefix | migration-dir | migration-dir^ | @empty>` — `@empty` names the empty database deliberately. The reserved forms `@db` and `@contract` exist in the shared ref grammar but do not resolve here: `migration plan` is offline, so `@db` (the live contract signature) has nothing to read, and `@contract` needs a contract hash the plan resolver does not pass. Use them with `db migrate --dry-run` / `migration status`, not with `plan`.
2. No `--from` → the `db` ref (`migrations/app/refs/db.json`).
3. No `db` ref → **greenfield: the plan starts from the empty database.** On an empty graph the human output adds a muted notice beneath the summary — `No db ref set — planning from an empty database. Run db init, db update, or db sign if a database already exists.` — and the JSON document carries `fromDefaulted: true`, so this case is distinguishable from an explicit `--from @empty`.

It is **offline** — it never consults a database, never reads a signature (which is why `--from @db` is not an option here). Whatever the refs on disk say is what it believes. The destination defaults to the emitted `contract.json` (`--to` overrides).

When the origin came from the `db` ref by default and that node **already has an outgoing migration**, the plan still succeeds but warns: planning from there forks the graph. Pass `--from` to name the origin deliberately if that is what you want.

**`migration new` picks its origin the same way, with one difference.** With `--from <hash-or-prefix>` it uses that migration's `to` hash. Without `--from`: the `db` ref (which must be a graph node: when it is not, both commands refuse with `MIGRATION.HASH_NOT_IN_GRAPH` and print the same command from the end of the migration graph (`--from <migration-dir>`), which goes to the emitted contract, then `db update` when the ref is at another contract; see `references/migrations.md` § *Dev → ship transition*), else greenfield on an empty graph, else `MIGRATION.PLAN_ORIGIN_UNKNOWN`. The difference: on an empty graph that has a `db` ref, `migration plan` writes the baseline (auto-baseline above) while `migration new` refuses with `MIGRATION.HASH_NOT_IN_GRAPH` and tells you to run `migration plan` first. Neither command ever chains from "the newest migration on disk" — there is no such node.

The human output names the resolved origin on its `from:` line. **`from: (baseline)` means the origin resolved to nothing — the plan starts from an empty database** and will contain a create for every object in the contract.

**Auto-baseline.** When the graph is *empty* and the origin resolved through a ref to a real hash (the typical first plan after `db update` cycles), the planner emits **two** bundles in one invocation — a baseline `null → ref-hash` plus the delta `ref-hash → contract` — so the ref's hash becomes a graph node and the plan can be applied. Expect two new directories in `git status`. Details and the related refusals (`MIGRATION.HASH_NOT_IN_GRAPH`, `MIGRATION.SNAPSHOT_MISSING`) are in `references/migrations.md` § *Dev → ship transition*.

## The trap — a greenfield plan over existing migrations

**A plan whose origin is the empty contract while migrations already exist on disk is almost always a mistake.** A full-create migration cannot do what you meant: a database that has the prior migrations applied refuses it (`MIGRATION.PATH_UNREACHABLE` — no path from its contract signature to the new plan's destination), and running its create statements against any populated schema fails outright. The CLI refuses this at plan time: when origin resolution falls all the way through (no `--from`, no `db` ref) and migrations exist, `migration plan` stops with `MIGRATION.PLAN_ORIGIN_UNKNOWN` instead of writing the package — the error's suggestions are the three exits below; do not reflexively take the `--from @empty` one, pick by intent.

How the fall-through happens: a project whose only commands run in CI or deploys (the deploy-first path below) never acquires a `db` ref, so *every* default plan resolves to the empty origin. Running the dev loop with an explicit `--db` has the same effect: `db init`, `db update` and `db migrate` with that flag never advance the ref, whatever URL it carries (`db sign` is the exception — it advances the ref with or without `--db`). The first time that is correct (it is the baseline; an empty migration graph plans with only the muted notice); every later time it is the trap the refusal catches.

**Recognize a from-empty plan** that was produced anyway (an explicit `--from @empty`, or an older CLI without the refusal), at either layer:

- Plan output says `from: (baseline)` — while `migrations/app/` already contains migration directories.
- The new package's `migration.json` has `"from": null` — while sibling migrations exist.
- The planned operations create objects you know already exist.

**Three exits.** Pick by intent, delete the mistaken package directory first if one was written:

1. **Set a ref to the intended origin, then re-plan with the default.** Usually the last shipped migration's `to` hash: `migration list` to find it, `migration ref set db <hash>`, `migration plan --name <slug>`. Do this when you want future plans to chain without flags.
2. **Pass the origin explicitly:** `migration plan --from <ref-or-hash-or-migration-dir> --name <slug>`. Do this for a one-off, or when a different ref (e.g. `production`) is the honest origin.
3. **You genuinely mean the empty origin** — a first baseline, or a deliberate rebuild of everything. Say it explicitly: `migration plan --from @empty --name <slug>`. This is the only case where `from: (baseline)` over a non-empty directory is right, and it should be rare enough to say out loud.

## Workflow — the dev loop

The concept: while the schema is in flux, iterate the dev database with `db init` / `db update` — they apply the contract *and* keep the `db` ref current. When the shape settles, plan and apply: the plan chains from the ref, the auto-baseline covers the case where the graph is still empty, and `db migrate` on the config's database moves the ref to what it applied.

```bash
pnpm prisma db init                                     # once; advances the db ref
pnpm prisma contract emit && pnpm prisma db update      # iterate; each advances the db ref
pnpm prisma contract emit && pnpm prisma migration plan --name <slug>
pnpm prisma db migrate                                  # applies it; advances the db ref
```

Full mechanics, refusals, and recovery: `references/migrations.md` § *Dev → ship transition*.

## Workflow — the deploy-first loop (Composer / CD-managed databases)

The concept: the deploy pipeline owns the databases, so `db init` / `db update` never run, `db migrate` runs only in CI or with `--db`, and nothing ever advances a `db` ref for you. A deploy runs `db migrate --to <target>` on each database it manages and applies whatever is pending from the database's contract signature. Composer takes the target from the database node's required `targetRef`: a ref name migrates to the contract that ref names, under the policies it declares, and `@contract` migrates to the contract emitted at build time. Deploys never write to `migrations/app/refs/`, so for a database whose `targetRef` names a ref, moving that ref to a new migration (`migration ref set <ref> <hash>`) and committing it is what makes the next deploy go there; with `@contract`, the next deploy goes to the contract emitted with it. Two disciplines keep this loop safe:

**Author the baseline before the first deploy.** Before anything is deployed:

```bash
pnpm prisma contract emit
pnpm prisma migration plan --name init      # from: (baseline) — intended, this once
git add migrations/ && git commit
```

This is the one intended greenfield plan. With the baseline committed, the deployed database's signature always corresponds to a graph node, and every later state is reachable by planned migrations.

**Chain every later plan from the last shipped contract.** Nothing advances refs in this loop, so either keep the `db` ref current yourself — after each plan, `migration ref set db <new-migration-to-hash>` (the hash is a graph node as soon as the plan is written; `migration list` shows it) — or pass `--from <last-migration-dir>` on every plan. Committing the ref together with the migration keeps teammates' default plans chaining correctly too.

If you skip the chaining, the next default plan resolves to greenfield: the trap above. And note the planner accepts *any* graph-node origin without complaint — planning from a stale ref silently creates a second branch tip (legal, occasionally intended, usually not). Check `migration list` when in doubt.

## Workflow — adopt a pre-existing database

The concept: a database that predates Prisma 8 enters the system by describing it, not migrating it — `contract infer` derives the contract from the live schema, and after review + `contract emit`, `db sign` records the contract signature. Full recipe: `references/quickstart.md` § *Brownfield-DB*.

```bash
pnpm prisma contract infer --db "$DATABASE_URL" --output src/prisma/contract.prisma
# review and re-author, then:
pnpm prisma contract emit
pnpm prisma db sign --db "$DATABASE_URL"                # advances the db ref even with --db
```

By default `db sign` sets the `db` ref to the signed contract's hash and stores its snapshot, so the next `migration plan` chains from the adopted schema (`--advance-ref <name>` writes another ref instead, and `--no-advance-ref` writes none; after either, set the `db` ref yourself with `migration ref set db <hash>` or pass `--from` on the next plan): the graph is still empty at that point, so the plan auto-emits the baseline `null → signed-hash`, plus a delta `signed-hash → contract` once the contract has moved on from the signed one. No baseline is written at sign time. If the graph is already non-empty and the signed hash is not a graph node, the next plan refuses with `MIGRATION.HASH_NOT_IN_GRAPH`, exactly as after `db update`.

## Workflow — retrofit a database that has no on-disk migrations

The concept: the database exists and its contract signature is accurate (hash **M**) — it was built by `db update` or signed with `db sign` in another checkout, or built by a deploy pipeline — but the migration graph doesn't reach M. (A database adopted with `db sign` in *this* checkout already has its ref set; retrofit is for the case where the ref was never set here.) The goal is to **make the graph reach the signature's hash**: once a baseline `null → M` exists, applying against the marked database is clean by construction — the runner starts at the signature, so the baseline never executes; only real deltas past M run.

- **It's your dev database.** Run `db update` (default URL; no-op on the DB when the contract already matches) — outside CI it advances the `db` ref and stores the contract snapshot; with `--db` or in CI it does neither unless you pass `--advance-ref db`. The next `migration plan` auto-emits the baseline plus your delta. This is just the dev loop's dev → ship transition.
- **It's a deployed database you must not touch.** Build the baseline offline, at the deployed contract state:
  1. Bring the contract source back to the deployed state (check out the deployed revision of the contract file, or stash your edits), then `contract emit`.
  2. `migration plan --name baseline` — greenfield, intended: one bundle `null → M`. Confirm its `to` matches the database (`db verify --db "$URL"` is clean at this revision).
  3. Restore the current contract source, `contract emit`.
  4. `migration ref set db <M>` (M is now a graph node), then `migration plan --name <slug>` — the delta `M → current`.

  `db migrate` against the marked database applies only the delta.

## Common Pitfalls

1. **Assuming `migration plan` or `migration new` chains from the newest migration on disk.** Neither does. The origin is `--from`, else the `db` ref. With neither, only an empty graph plans from scratch (with the muted `No db ref set` notice); once migrations exist, both commands refuse with `MIGRATION.PLAN_ORIGIN_UNKNOWN`.
2. **Expecting `migration plan`, or `db migrate` with `--db` or in CI, to keep the `db` ref current.** None of them touches refs. `db init`, `db update` and `db migrate` advance `db` only when the connection comes from `prisma.config.ts` and the CLI does not detect CI; `db sign` advances it even with `--db`. Elsewhere, pass `--advance-ref db`.
3. **Expecting a deploy to update refs.** Deploys write the database's contract signature; the files under `migrations/app/refs/` only change when you change them.
4. **Reading `from: (baseline)` as informational.** Over a non-empty migrations directory it is the trap announcing itself. Stop and pick an exit before applying or committing.
5. **`migration ref set` with a hash no on-disk migration produces.** A ref target must be the `to` hash of an on-disk migration bundle. A hash outside the graph is refused (`MIGRATION.HASH_NOT_IN_GRAPH`); a from-only graph node is refused with `MIGRATION.REF_SET_BUNDLE_NOT_FOUND`, whose fix text points at fixtures and is unhelpful here. Either way: plan the edge whose `to` is the hash first (baseline or delta), then set the ref.
6. **Treating `db` as reserved.** It's a naming default. Setting it yourself is fine and sometimes exactly right (deploy-first chaining, retrofit); just expect dev commands on the config's database (`db init`, `db update`, and `db migrate` outside CI) to overwrite it.
7. **Authoring the first migration after the first deploy.** Then no graph node corresponds to what shipped, and every incremental path needs the retrofit. Baseline before the first deploy — it's one command.

## What Prisma 8 doesn't do yet

- **No plan-time ref advancement.** `migration plan` cannot advance a ref for you; keeping the chain current is manual (`migration ref set` after each plan, or `--from` every time). If you want a plan-time advancement flag, file a feature request via the `references/feedback.md` skill.

## Checklist

- [ ] Named the intended origin before planning — a ref, a hash, or a deliberate `--from @empty`.
- [ ] Read the plan output's `from:` line and confirmed it names that origin — not `(baseline)` over an existing graph.
- [ ] In a deploy-first project: baseline authored and committed before the first deploy; every later plan chained via the `db` ref or `--from`.
- [ ] After each plan in a loop where nothing advances refs: advanced the `db` ref (`migration ref set db <to-hash>`) or resolved to pass `--from` next time.
- [ ] For a marked database with no on-disk migrations: made the graph reach the contract signature's hash (auto-baseline via `db update` or `db sign`, or an offline baseline plan) before planning deltas.
- [ ] Expected plain `db init`, `db update` and `db migrate` to advance `db` only when the connection comes from `prisma.config.ts`, the CLI does not detect CI and neither `--advance-ref` nor `--no-advance-ref` is passed; expected `--advance-ref <name>` to advance `<name>` with `--db` and in CI too; did NOT expect `migration plan`, or any of them with `--db` or in CI and without `--advance-ref`, to advance any ref.
- [ ] Did NOT apply or commit a `from: (baseline)` plan without confirming the empty origin was the intent.
