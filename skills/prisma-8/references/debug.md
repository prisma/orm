
# Prisma 8 — Debug

> **Edit your data contract. Prisma handles the rest.**

When a Prisma 8 call fails, the framework returns a **structured envelope**. The agent's job is to read the envelope, route on the `code`, and chain to the right authoring skill for the actual fix. This skill teaches the envelope shapes and the routing — it does not duplicate sibling-skill workflows.

## When to Use

- User pastes an error envelope (CLI failure, runtime exception, `--json` output).
- User says *"my query won't typecheck"*, *"my migration won't apply"*, *"my emit failed"*, *"the runtime crashed"*.
- User mentions a stable code (`CONFIG.*`, `CLI.*`, `CONTRACT.*`, `MIGRATION.*`, `ORM.*`, `RUNTIME.*`, `DRIVER.*`, `PLAN.*`). A `PN-CLI-4001`-style numeric code is from a pre-0.17 release; the crosswalk to the dotted name is in ADR 239 and the [error reference](https://www.prisma.io/docs/orm/reference/error-reference).
- User mentions: *Studio, EXPLAIN, query log, prepared statements, drift, hash mismatch, capability, planner*.

## When Not to Use

- User wants to author a query / model / migration → the matching authoring skill.
- User wants to *prevent* errors (a checking middleware, type-level guards) → `references/runtime.md`.
- User wants the framework changed because the surface itself is the problem (no envelope to route on, capability genuinely missing) → `references/feedback.md`.

## Key Concepts

### Three error shapes

An error arrives in one of **three shapes**, depending on where it was raised. Find out which one you have *before* routing.

**1. CLI envelope** — produced by `prisma ...` commands (emit, db init/update/verify/sign/schema, migration plan/status/show, init). With `--json` a command prints one envelope on stdout; when it failed, `ok` is `false` and `error` holds one diagnostic:

```json
{
  "formatVersion": 1,
  "ok": false,
  "commandId": "migration.plan",
  "exitCode": 2,
  "error": {
    "code": "MIGRATION.UNFILLED_PLACEHOLDER",
    "severity": "error",
    "summary": "Unfilled migration placeholder",
    "why": "...",
    "nextActions": [
      {
        "kind": "user-choice",
        "label": "Open migration.ts and replace the `placeholder(...)` call with your actual query."
      }
    ],
    "where": { "path": "...", "line": 42 },
    "meta": { "slot": "..." },
    "docsUrl": "https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.UNFILLED_PLACEHOLDER"
  },
  "diagnostics": [],
  "nextActions": [ ... ]
}
```

When the command ran, `ok` is `true` and `result` holds its answer, an object with no `ok`, no `summary` and no `null`; warnings are in `diagnostics`. A command that checks something reports what it found in `result.outcome` (`db verify`: `match`, `signature-mismatch` or `schema-drift`; `migration check`: `passed` or `failed`). The JSON Schema of each command's result is `@prisma/orm-toolchain/cli/<command>-output.schema.json`, such as `cli/db-verify-output.schema.json`.

Every code is a dotted `NAMESPACE.SUBCODE`; the namespace is the prefix (`CONFIG`, `CLI`, `CONTRACT`, `PSL`, `ORM`, `RUNTIME`, `DRIVER`, `MIGRATION`, `PLAN`, plus one per extension). The full catalogue, one entry per code with its payload, is the [error reference](https://www.prisma.io/docs/orm/reference/error-reference), where each code has the address `https://www.prisma.io/docs/orm/reference/error-reference#<CODE>`. Severity is `error | warn | info`, and exit codes carry meaning: `2` is "could not run", `3` is a user abort, and `4` is "ran and found something" — `db verify` exits `4` with its findings as `error` diagnostics on a completed envelope, and `migration status` exits `0` with `warn` diagnostics. Route on **severity + code together**, not on exit code alone.

**2. Thrown error with a code** — thrown by your code's call to Prisma, in one of two forms:

```ts
{ name: 'StructuredError', code: 'ORM.COLUMN_AMBIGUOUS', message: '...', why: '...', fix: '...', meta: { ... } }
{ name: 'RuntimeError', code: 'RUNTIME.ABORTED', category: 'RUNTIME', severity: 'error', message: '...', details: { ... } }
```

The first has its structured context in `meta`, and advice in `nextActions` or `fix`. The second has its context in `details`, and rarely any advice; `category` is the prefix of `code`. Some codes come in both forms, so read whichever of `meta` and `details` is there. Recognise either with `isStructuredError`, imported from the database package's `runtime` (`import { isStructuredError } from '@prisma/orm-postgres/runtime'`), and match on `error.code` — never `instanceof`. The CLI envelope is JSON output, with `summary` and no `message`, so `isStructuredError` does not recognise it; a script reads `code` from the parsed JSON instead.

**3. SQL driver errors** — surface as `SqlQueryError` / `SqlConnectionError` (see `packages/2-sql-family/1-core/errors/`). Fields on `SqlQueryError`: `kind: 'sql_query'`, `sqlState` (Postgres SQLSTATE, e.g. `'23505'`), `constraint`, `table`, `column`, `detail`, `cause`. These carry no dotted code — route on `sqlState` and the constraint metadata. ORM calls, SQL builder queries and raw SQL all reject with them directly, so `error.sqlState` is on the caught error. The exceptions are a failed commit or rollback of a transaction: `RUNTIME.TRANSACTION_COMMIT_FAILED` has the commit error in `cause`; `RUNTIME.TRANSACTION_ROLLBACK_FAILED` has the callback's error in `cause` and the rollback error in `details.rollbackError`.

### What the error advises

**Where it is.** In `nextActions`, a list of actions. Some thrown errors have it as text in `fix`.

| What you have | Where to look |
|---|---|
| `--json` of a failed command | `error.nextActions` (the top-level `nextActions` repeats it), and the `nextActions` of each entry in `diagnostics` |
| `--json` of a completed run that found something | the `nextActions` of each entry in `diagnostics` |
| A thrown error | `error.nextActions` and `error.fix`; either can be missing |
| What `node migration.ts` prints | the text of `fix`, or the actions when the error has no `fix` |

When a thrown error has both, they describe the same way out. Carry out the actions, and use `fix` only for a detail or an alternative that they leave out. A `prisma` command shows only the actions of such an error, and `node migration.ts` only its `fix`.

**Which actions to carry out.** The list has no field for order or choice, so the labels say it. Read them all before you act.

- Actions follow each other as steps. "Then ..." says so outright.
- "Or ..." and "Otherwise ..." start another way to solve the problem, in place of everything before it. Choose one way and carry out all its steps.
- Labels that name the same step for different things, such as "Plan from staging" and "Plan from production", are a choice too.
- Skip an action whose condition ("If an earlier release wrote the file, ...") doesn't hold.
- Choose what fits what the user wants. Ask them when that isn't clear.

For example, `db update` refused to convert a field with these actions:

1. Write what these statements ask for in the migration.ts of the migration on disk that changes the field, and run that migration.ts with `node`
2. Then apply the migrations on disk: `prisma db migrate`
3. Or run db update without these statements

There are two ways: 1 and 2, or 3 alone. Never 1 and then 3.

**How to carry out an action.** Its `kind` says how:

- `run-command`: do first what the label says to do before the command, such as deleting a folder. Then run `command`, or each of `commands` in order. The label also says what the command changes, such as a database or a ref.
- `open-url`: read the page at `url`.
- `edit-file`: change the file that the label names.
- `user-choice`: do what the label says, including any command in it. Ask the user when it needs a decision.
- `done`: nothing is left to do.

Replace `<angle brackets>` with the value they describe. `{bin}` stands for `prisma`: `{bin} db sign` is `prisma db sign`.

### Migration apply failures

`db migrate`, `db init`, and `db update` report a failure of the migration runner with the runner's own code, such as `MIGRATION.SCHEMA_VERIFY_FAILED`, `MIGRATION.PRECHECK_FAILED`, `MIGRATION.POSTCHECK_FAILED` or `MIGRATION.EXECUTION_FAILED`, and its `meta` unchanged. The facts are typed `meta` keys: `schemaIssues` (the schema check's issues), `failedCheck` (`operationId`, `phase`, `description`), `failedTypeChange`, `rowsWithoutValue`, and `failingSpace`, the contract space whose plan failed. Read `why` for what failed and `nextActions` for the way out.

### How to ask for the full envelope

If the user only pasted the human summary, ask for `--json` output (machine envelope) or re-run with `-v` (CLI prints the full structured fields). `--json` and `-v` are global flags on every CLI command.

## Routing — script teardown and closed client

These symptoms are not structured envelopes — route on the message text and chain to `references/runtime.md` § *Running as a script (teardown)*.

| Symptom | Next move |
|---|---|
| `TypeError: db.end is not a function` | The runtime client does not expose `db.end()` — that's the `node-postgres` pool API (`pool.end()`). The right call is `await db.close()`. See `references/runtime.md` § *Running as a script (teardown)*. |
| Script hangs after queries print / process won't exit | On Postgres the `pg.Pool` that the database package owns keeps the event loop alive. Call `await db.close()` before the script returns, or `await using db = postgres({ contract, ... })` at the top of a script module (do NOT put `await using` inside a request handler — block-scoped, would close per-request). See `references/runtime.md` § *Running as a script (teardown)*. |
| `Error('Postgres client is closed')` / `Error('SQLite client is closed')` / `Error('Mongo client is closed')` | The client was closed via `db.close()` (terminal state). Remove the early `close()`, reorder so `close()` runs last after all queries, or construct a new `db` if reconnection is intended. See `references/runtime.md` § *Running as a script (teardown)*. |

## Routing — symptom and code → next move

1. **Find the row by `code`.** It tells you what the error means, which reference to read, and what not to do.
2. **Carry out the advice of the error itself** (see *What the error advises*). Where a command in the row differs from it, the error's advice wins, because it knows this database and this command line. What a row forbids stays forbidden, and so does resetting or dropping a database.
3. **No row, no advice, or the advice doesn't help:** read the entry for the code, at `https://www.prisma.io/docs/orm/reference/error-reference#<CODE>`.
4. **Still stuck:** go to `references/feedback.md`.

| Code | Where it surfaces | Next move |
|---|---|---|
| `CONFIG.FILE_NOT_FOUND` | Most `prisma` commands | Run `prisma orm init`, or pass `--config <path>`. |
| `CONFIG.CONTRACT_MISSING` | `contract emit`, `db *` | Add `contract: './src/prisma/contract.prisma'` to the `ormConfig({...})` section of `prisma.config.ts`. The schema lists its required capabilities in its `capabilities` block. See `references/contract.md`. |
| `CONFIG.VERSION_MARKER_MISSING` | Any command loading config | The default export was not built by the current `definePrismaConfig` / `ormConfig` pair (plain object, spread copy, or a Prisma 7 config). Rewrite to the envelope form in `references/contract.md`. |
| `CONFIG.VALIDATION_FAILED` | Any command reading the malformed section | `meta.section` / `meta.field` name the config section. Fix `prisma.config.ts`. |
| `CONTRACT.VALIDATION_FAILED` | `contract emit`, `db *` | Re-run `pnpm prisma contract emit` after fixing the contract source named in `where.path`; `meta.errors` lists the issues. See `references/contract.md`. |
| `CONFIG.DB_CONNECTION_REQUIRED` | `db *`, `db migrate`, `migration status` / `log`, `contract infer` | Pass `--db <url>` or set `db.connection` in `prisma.config.ts`. If the connection string is missing or there is no database yet, follow [`database-connection.md`](database-connection.md). |
| `DRIVER.CONNECTION_FAILED` | CLI commands that connect (`db *`, `migration status` / `log`, `contract infer`); serverless `connect({ url })` | Read `why`, `cause`, `nextActions` and `fix`, then follow [`database-connection.md`](database-connection.md). |
| `CONFIG.MISSING_EXTENSION_PACKS` | `contract emit` (e.g. contract uses `pgvector.Vector(...)` but config does not list the pgvector descriptor) | Add the descriptors named in `meta.missingExtensions` to `extensions` in `prisma.config.ts`. See `references/contract.md`. |
| `MIGRATION.PLANNING_FAILED` | `db init`, `db update`, `migration plan` | Inspect `meta.conflicts`. Recovery is per-conflict — chain to `references/migrations.md`. When `migration plan` raises it for a first migration whose contract describes nothing to create (conflict kind `nothingToCreate`), the conflict's `why` gives the next step: `migration new`, with the operations written by hand. A plan from an earlier contract with no operations is not refused: it is written, and `db migrate` moves the contract signature. |
| `CLI.INIT_MISSING_FLAGS` / `CLI.INIT_INVALID_FLAG_VALUE` / `CLI.INIT_REINIT_NEEDS_FORCE` / `CLI.INIT_*` | `prisma orm init` | Re-run with the flags listed in `meta.missingFlags` or `meta.allowed`; a re-init needs `--confirm <directory name>`. `CLI.INIT_INSTALL_FAILED` and `CLI.INIT_EMIT_FAILED` fail the run at exit 2; what init already changed is in the error's `meta` (`filesWritten`, `filesDeleted`, `filesRenamed`, and after an install `packagesInstalled`). Fix the cause and run the step the next action names. |
| `MIGRATION.UNFILLED_PLACEHOLDER` | `node <package dir>/migration.ts` (self-emit) or `db migrate` | Edit `migration.ts`, replace the `placeholder("<slot>")` named by `meta.slot` with a real query closure, self-emit. See `references/migrations.md`. |
| `MIGRATION.FILE_MISSING` | Reading a migration package | Restore from version control or scaffold a fresh package with `migration plan` / `migration new`. |
| `MIGRATION.INVALID_DEFAULT_EXPORT` | Loading `migration.ts` | Use `export default class extends Migration<Start, End> { ... }` (or a factory returning `{ operations, targetId, destination }`). See `references/migrations.md`. |
| `MIGRATION.DATA_TRANSFORM_CONTRACT_MISMATCH` | Building a data-transform query plan | Keep `this.endContract` as the first argument of `this.dataTransform(this.endContract, …)`, and build the queries with `postgres({ contract: contractFromJson<End>(endContract) }).sql`. |
| `MIGRATION.HASH_MISMATCH` | Any read of a migration package (`plan`, `list`, `db migrate`) | `ops.json` / `migration.json` were edited by hand or only partly written. If a database has applied the migration, restore the package from version control. Otherwise run `node <package dir>/migration.ts` to re-emit. |
| `CONTRACT.SIGNATURE_MISSING` | `db verify` (`error` diagnostic, exit 4), runtime startup (warning) | DB has no signature yet. Run `prisma db init --db <url>` (baseline empty DB), `db update --db <url>` (apply contract directly), or `db sign --db <url>` if the schema already matches the contract. |
| `CONTRACT.SIGNATURE_MISMATCH` | `db verify` (exit 4), runtime startup (warning) | Signature disagrees with contract hash (`meta.expected` / `meta.actual`). Either migrate forward (`db migrate` / `db update`), or — if the DB is correct after a manual fix-up — `db sign`. See `references/migrations.md`. |
| `ORM.CAPABILITY_MISSING` naming a `conn.` key, or a type error on `transaction()` naming `` `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions` `` | Calling a feature such as `transaction()`; type-checking the call when the contract's type is known | Use the key the message names; the error's `meta.capability` may leave out the prefix. If the contract's list lacks the key, as with a `capabilities` block of `+postgres18` alone, add the driver's list (`+postgresDriver` in the block, or `...postgresDriver` in `requiredCapabilities`), emit, and re-sign as below. If only the type error appears and `contract.json` already requires the key, the contract's TypeScript type is too wide, such as `Contract<SqlStorage>`: type it with the emitted `Contract` from `contract.d.ts` instead of changing the list. |
| `ORM.CAPABILITY_MISSING` naming a `db.` key | Calling a feature, such as an ORM write or `prepare` with a list parameter | First check whether the database's version list provides the key. If it does, the contract leaves it out: add the key, or include that version's list, emit, and re-sign as below. If no version of the database provides it, adding it does not help, because signing would refuse the database: write the query another way. For example, MySQL and MariaDB provide no `db.returning`, so for an `update()` that sets a key column by an expression, set the key to a plain value or use a write that returns no rows, such as `updateAndCount()`; only PostgreSQL provides `db.scalarList`, so on SQLite, MySQL and MariaDB use a fixed list of parameters, such as `fns.in(f.id, [p.a, p.b])`, in place of a list parameter (`many`). Re-signing after a change to the list: emit, then sign each database that is already signed once the new code is live, with `prisma db sign --no-advance-ref` (see `references/contract.md`); if its change policy refuses `db sign`, follow the `MIGRATION.CHANGE_POLICY_FORBIDS` row. |
| `CONTRACT.TARGET_MISMATCH` | `db verify`, runtime startup | Contract target ≠ config target; align them (see `meta.expected` / `meta.actual`). |
| `CONTRACT.SCHEMA_VERIFICATION_FAILED` | `db verify` (exit 4 with the finding), `db sign` (exit 2: `MIGRATION.SIGN_SPACES_NOT_SIGNED`, with this diagnostic for the unsigned space) | Live schema does not satisfy the contract; `meta.schemaIssues` lists the schema diff issues per `meta.spaceId`, in the same shape as `MIGRATION.SCHEMA_VERIFY_FAILED`. Run `db update` to reconcile, or adjust the contract. |
| `MIGRATION.SCHEMA_VERIFY_FAILED` | `db migrate`, `db update`, `db init` | The schema after apply does not satisfy the contract; the signature stays at its origin, and on Postgres and SQLite the apply rolled back (on MySQL and MongoDB the operations that ran stay applied). `meta.schemaIssues` lists the issues and `why` names them. When `db migrate` fails because a table the migration creates was already there, with columns missing or different, the runner skipped creating it. On Postgres and SQLite the run rolled back, so if `db schema --db <url>` still shows the table, it was there before the run. Then do not change the contract source, and follow `references/deployed-migrations.md` § *Workflow — A deploy refused because the database already has part of a migration*. Otherwise change the contract source to resolve the issues, re-emit, and re-run; `db migrate` also says how to plan the failed migration again, which changes where it ends, so do it only when no `migrate`-only database has passed it (`references/deployed-migrations.md` § *Key Concepts*). |
| `MIGRATION.PRECHECK_FAILED` | `db migrate`, `db update`, `db init` | An operation's check before it ran did not hold (`meta.failedCheck`); the apply rolled back on Postgres and SQLite (on MySQL and MongoDB the operations before it stay applied). `meta.rowsWithoutValue` is set when a field becoming required has rows with no value. Follow `nextActions`. When `db migrate` fails because a column or index the migration creates is already there with another definition, see `references/deployed-migrations.md` § *Workflow — A deploy refused because the database already has part of a migration* for a database with a contract signature, and `references/migrations.md` § *Common Pitfalls*, "Replaying migrations onto a database that is already ahead", for one without. |
| `CLI.CONSENT_REQUIRED` | `migration plan` / `db update` when a plan would lose data (or, on `db update`, widen access) and nobody can answer (`--no-interactive`, CI, `--yes`) | `meta.unanswered[]` and `nextActions` list each question with its flags. Re-run with `--delete <subject>`, `--rename <subject>:<new name>` or `--allow <Model>` as each subject means. `--confirm` and `--yes` answer none of them. `db migrate` does not ask. |
| `CLI.CONSENT_UNUSED` | `migration plan` / `db update` | Every question was answered, and a `--delete` or `--allow` was left over: a typo, a subject the plan does not touch, or a `--confirm` (which consents to nothing). Fix or drop the flag. A typo next to a question nobody answered is reported as `CLI.CONSENT_REQUIRED` instead, which names the flag that matched nothing. On `db update --dry-run` the same mistake is `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`. |
| `MIGRATION.STATEMENT_DID_NOT_RESOLVE_LOSS` | A rename typed at the data-loss prompt | The rename still loses the subject's data. Answer with `delete`, or give a rename whose old name is the subject. |
| `MIGRATION.NO_INVARIANT_PATH` / `MIGRATION.UNKNOWN_INVARIANT` | `db migrate`, its dry run, `migration status` (with `--to <ref>` for the application space; any run for an extension space) | Concurrent-migration and invariant flows — `references/migration-review.md`. |
| `DRIVER.NOT_CONNECTED` with message `Runtime is closed` | A query, prepared statement or `db.runtime().connection()` that starts after `db.close()` and after the runtime was idle for one turn of the event loop, or after the `await using` scope that held a serverless connection ended | The work started after the runtime closed. Almost always it is a lazy read (`db.orm...all()`, `db.query(...)`) returned without `await`, which starts only when the caller awaits it, or work that waited on something other than the database first. Write `return await ...`, or move the call before `close()`. See `references/runtime.md` § *Workflow — Serverless and per-request runtimes*. |
| `await db.close()` or the end of an `await using` scope never settles in a test | A test that installed fake timers (`vi.useFakeTimers()`, Jest's modern fake timers) before the Prisma runtime module was imported | `close()` waits one turn of the event loop through a `setTimeout(0)` that the runtime module takes when it loads. Install fake timers after the imports, or advance the fake clock (`await vi.runAllTimersAsync()`) before awaiting the close. |
| `MIGRATION.SIGNATURE_NOT_IN_GRAPH` | `db migrate`, `db migrate --dry-run`, a Composer deploy | The database's signature is not in the migration graph, usually because a migration it applied was planned again or deleted. `why` names the last graph contract it applied and the missing migrations. `nextActions` gives the one recovery the database's change policy permits. Follow `references/migrations.md` § *A database whose signature is not in the migration graph*. Never reset or drop the database. |
| `MIGRATION.CHANGE_POLICY_FORBIDS` | `db init`, `db update`, `db sign`, `db migrate` | The database's change policy does not include what the command does. When `db init`, `db update` or `db sign` is refused, follow its advice: apply the migrations on disk that already lead to the target with `db migrate`, or author one (with `migration plan`, or with `migration new` when the database is already at the target and lacks only invariants) and apply it with `db migrate`. To see the database's change policy and data protection policy, run `migration status --db <url>`: its text shows them, and its `--json` result has them as `policies`. See `references/migrations.md` § *Policies*. |
| `MIGRATION.DATA_PROTECTION_FORBIDS` | `db update`, `db migrate`, `migration plan --to <ref>`, a Composer deploy | The database's data protection policy (or the ref's, for `migration plan --to <ref>` and a run given `--permit-policy-change`) forbids an operation that loses data or changes who can read or write rows. `meta.operations` lists them. The operation cannot run on that database. For `db update` and `migration plan`, a refused data loss: state a `--rename` if it was only a rename; for a type change, plan it with `migration plan --from db --convert <field>`, write the conversion in the migration.ts that plan writes, run that migration.ts with `node`, then apply it with `db migrate`; if the refused command had `--to <ref>`, pass the same `--to <ref>` to both `migration plan` and `db migrate`, as the CLI's advice does (running the refused command again would plan the same type change); otherwise put back in the contract source what the operations remove. A refused access change: put the access rules back as they were. After putting something back, run `contract emit`; then run again without `--to`, without `--permit-policy-change` (it needs `--to`), and without the consent of each refused setting: `--delete` for data loss, `--allow` for access. For `db migrate`, first find out whether another database has applied the refused migration; if one has, keep it as it is and tell the user that this database cannot run it. If none has, delete it and every later migration no database has applied, and plan once from where the first one started, with `--rename`, `--convert`, or after putting back in the contract what it removes; never only take the operation out of the migration. The full steps (saving hand-written operations, `--from`, `contract emit`, moving refs) are in `references/migrations.md` § *Policies*. For `db migrate` and `db update`, an operation in an extension's contract space belongs to the extension: do not edit or delete its migration; ask the extension's author for a version without the operation, and tell the user. `--delete` and `--allow` do not help. Never change a database's or a ref's policy to make a deploy pass, and never suggest that anyone does. See `references/migrations.md` § *Policies*. |
| `MIGRATION.POLICY_MISMATCH` | `db migrate --to <ref>`, `db update --to <ref>`, a Composer deploy | The ref declares a policy that differs from the database's, and nothing runs while they differ. The error says to report the difference to whoever owns the database: tell the user. Never change the ref's or the database's policies to make them match, and never suggest that anyone does. See `references/migrations.md` § *Policies*. |
| `MIGRATION.PATH_UNREACHABLE` | `db migrate`, a Composer deploy | The signature is in the graph but no migration reaches the target from it. Run the two commands the error prints: a `migration plan --from <contract>`, with `--to <target>` unless the target is the emitted contract (a contract change emitted but not planned), then the `db migrate` that was run, with its flags. To the emitted contract, `--from` is where the history that continues from the signature ends, so the new migration extends the history instead of forking it; to any other target it is the signature. On an empty database, `--from` is where the migration history ends. When the history has more than one end, the error names each end for you to choose from. A database with no signature in a project with no migrations gets the plan from `@empty` as a choice: run it only on an empty database, and adopt one that already has tables with `db sign` first. When the path ends at the empty contract (`--to @empty`), or the project has migrations and the path starts at a contract none of them records, no plan can author it, and the error prints only `migration list`. In a project with no migrations yet, the plan starts from the ref that names the database's contract, and with no such ref the error prints no plan and says why. When an extension space has no path, the error says to install a version of the extension whose migrations start where the database is. `migration list` audits the graph. |
| `MIGRATION.PLAN_ORIGIN_UNKNOWN` / `MIGRATION.HASH_NOT_IN_GRAPH` / `MIGRATION.SNAPSHOT_MISSING` | `migration plan`, `migration new` | Origin resolution — `references/migration-model.md` § *The trap* and `references/migrations.md` § *Dev → ship transition*. |
| `MIGRATION.MISSING_INVARIANTS` | `migration status` `warn` diagnostic (exit 0) | The live signature reached the destination hash structurally but doesn't carry all invariants the target ref requires. Run `db migrate --to <name> --db $URL` to take a path that covers the missing invariants. See `references/migration-review.md`. |
| `MIGRATION.SIGNATURE_NOT_IN_GRAPH` / `CONTRACT.UNREADABLE` | `migration status` `warn` diagnostics (exit 0) | Read `severity` *and* `code`. Up-to-date / pending / no-signature / no-path states are not codes — read `spaces[].state` and `migrations[].status` in the `--json` result. `references/migration-review.md` covers the signature-out-of-history flow. |
| `PLAN.HASH_MISMATCH` | Runtime, executing a precompiled plan | The contract the plan was built against does not match the runtime contract. Re-emit, rebuild, redeploy. |
| `RUNTIME.TEMPORAL_UNAVAILABLE` | Runtime, first read or write touching a Temporal-backed column (`DateTemporal`, `TimestampTemporal(p)`, `TimestampInstant(p)`, `TimestamptzTemporal(p)`, `TimeTemporal(p)`, and `DateTime`, `Date` or `Time` with `as: temporal`) | No global `Temporal`. Node.js 26.8.2 and later ship `globalThis.Temporal`; 26.8.1 and earlier — including every 22 and 24 — do not. Either `import 'temporal-polyfill/full/global'` before the first query, or write the field as a convenience type at its default (`DateTime`, `Date`, `Time`), which reads a JavaScript `Date` or a string. |
| `ORM.OPERATION_UNSUPPORTED` | ORM operation used where it is not supported; `meta.reason` says why | With `reason: 'junction-required-columns'` (nested `create` / `connect` on an N:M relation whose junction has required payload columns): write the junction table directly or use the SQL builder (`meta.junction`). Other reasons: `https://www.prisma.io/docs/orm/reference/error-reference#ORM.OPERATION_UNSUPPORTED`. |
| `ORM.OPERATION_UNSUPPORTED` with `reason: 'required-foreign-key'` | ORM nested `disconnect()` on a relation whose foreign key is required, or `deleteFirst()` on a relation the record holds a required key for (`meta.model`, `meta.fields`) | For `disconnect`: if `meta.model` is the model being updated, the record holds the key (a many-to-one relation, such as `Post.author`): `connect` it to another row or delete the record. Otherwise the related rows hold it (one-to-many, or one-to-one from the side without the key): connect them to another record or delete them. For `deleteFirst` (the record holds the key): `connect` the record to another row, or delete the record, before deleting the related row through its own collection. Or make the key optional. |
| `ORM.ARGUMENT_INVALID` with `problem: 'undefined-filter-value'`, or a compile error that says a value may be `undefined` | `where`, `first`, `firstOrThrow`, `whereUnique`, `cursor`, a relation filter (`some`, `every`, `none`, `count`), a nested write's `where`, `connect` / `disconnect`; `meta.field` names the field | A filter field, or the filter itself, is `undefined`; leaving it out would match more rows than meant. If the value is required, check it before the query. If the filter is optional: for an equality filter in `where` in the SQL ORM client, write `.with(optionalFilters({ field: value }))`, importing `optionalFilters` from the ORM client (the MongoDB ORM has none: write `.with((q) => value !== undefined && q.where({ field: value }))`); for any other `where`, write `.with((q) => value !== undefined && q.where(…))`; for a relation filter, put the whole relation condition inside `with`, as in `.with((q) => title !== undefined && q.where((u) => u.posts.some({ title })))`; for a nested write's `where`, call it only when there is a value, as in `(posts) => (id !== undefined ? posts.where({ id }).updateAll(data) : posts.updateAll(data))`, where the second form writes every related row. To match rows that have no value, pass `null`. See `references/queries-postgres.md` § *Workflow — ORM reads*, under *Optional filters*. On MongoDB, `where` refuses it also for a key of an embedded document and an item of a list (`meta.field` is the dotted path, `meta.item` the index); see `references/queries-mongo.md`, under *Optional filters*. |
| `ORM.ARGUMENT_INVALID` with `problem: 'not-a-filter'` | The same methods, given a promise, a `Map`, a `Set`, a `Date` or a primitive; all but `connect` and `disconnect` also refuse a list, and `disconnect` refuses anything but a list | Await a promise and pass its result. For several conditions, use `or(…)` in a callback, not a list. Give `disconnect` a list of keys, as in `disconnect([{ id: 1 }])`. |
| `ORM.CURSOR_VALUE_MISSING` | `cursor()` with a field whose value is `undefined` | If the cursor is required, check it before the query. For the first page, which has no cursor, write `.with((q) => lastId !== undefined && q.cursor({ id: lastId }))`. |
| `ORM.ARGUMENT_INVALID` with `problem: 'undefined-comparison-value'` | A comparison on a field, in `fns` or in `having`, an extension operation such as `ilike`, an `in` / `notIn` list item; `meta.operator` names it | The value is `undefined`; a comparison with it would match no row, or rows the filter does not name. If the value is required, check it before the query. If the filter is optional, put the whole `where` inside `.with((q) => value !== undefined && q.where((a) => a.field.eq(value)))`. Pass `null` to `eq` or `neq` (`fns.eq` or `fns.ne`) to compare with no value. Inside `first` or `firstOrThrow`, check the value before the query instead of using `with`. Inside a relation filter, put the whole relation condition inside `with`; in a nested write's `where`, call `where` only when there is a value. For a list item (`meta.item`), remove `undefined` items before the call. On MongoDB it comes from a filter expression given to `where`, such as `MongoFieldFilter.eq('status', status)`, for any operator; the driver would send `undefined` as `null`, which also matches documents without the field. Write the optional filter as `.with((q) => status !== undefined && q.where(MongoFieldFilter.eq('status', status)))`. |
| `ORM.ARGUMENT_INVALID` with `problem: 'undefined-argument'` | A method called through `using`, such as pgvector's or PostGIS's `_nearest` or a full-text `using.<index>(query)`; `meta.method` and `meta.argument` (its position) name it | An argument was passed as `undefined`, or an option of an object argument, such as `{ maxDistance: undefined }` (`meta.field`). Leave an optional argument or option out, as in `embedding_nearest(v)` to order without a limit. If the value is required, check it before the call. If the whole call is optional, write `.with((q) => query !== undefined && q.using.post_search(query))`. |
| `ORM.ARGUMENT_INVALID` with `problem: 'option-invalid'` | pgvector's or PostGIS's `<field>_nearest`; `meta.field` names the option | pgvector: an unknown `distance` (`'cosine'`, `'l2'`, `'innerProduct'`, `'l1'`) or `precision` (`'half'`), or a `maxDistance` that is `NaN`, not a number, or negative for any distance but `'innerProduct'`. PostGIS: an option other than `maxDistance`, or a `maxDistance` that is `NaN`, negative or not a number. Fix the value. |
| `ORM.ARGUMENT_INVALID` with `problem: 'not-a-condition'` | A callback given to `where`, `first`, `firstOrThrow`, `having`, a relation filter or a nested write's `where`, or a part of `and`, `or` or `not` | The callback returned something that is not a condition, often `undefined` from `value && a.field.eq(value)`. Return a condition. Put an optional filter inside `.with(...)`; inside `first` or `firstOrThrow`, check the value before the query; in a nested write's `where`, call `where` only when there is a value. Build optional parts of `and` / `or` as `...(value !== undefined ? [a.field.eq(value)] : [])`. |
| `RUNTIME.PREPARE_MISSING_PARAM` with `problem: 'undefined-param-value'` | Running a prepared statement, from the ORM or the query builder, on SQL or MongoDB; `meta.name` names the parameter | A declared parameter was given as `undefined`. For a value to write, pass `null` to store no value. For a value in a filter, `null` is a value, not "no filter": it never removes the condition. If the filter is optional, prepare a second statement without the parameter, and run it when there is no value. |
| `ORM.ARGUMENT_INVALID` with `problem: 'with-result-invalid'`, or a compile error on `with()` | `with()` whose function returned `0`, `true`, a string or another value that is not a collection | Check the value first: `value !== undefined && …`, or `value === true && …` for an optional flag. Return the collection, or `undefined`, `null`, `false` or `''` to leave it unchanged. If the function only reads, call it directly. |
| `ORM.VARIANT_REQUIRED`, or a compile error that says to call `variant(value)` | ORM `create`, `createAll`, `createAndCount`, `upsert`, or a nested `create`, on a model with `@@discriminator`; `meta.variants` lists the values | Call `.variant('<value>')` before the create, as in `db.orm.public.Task.variant('bug').create(…)`, and leave the discriminator out of the data. In a nested write, `tasks: (tasks) => tasks.variant('bug').create(…)`. |
| `ORM.FIELD_REQUIRED`, or a compile error that a variant's field is missing | ORM create or `upsert` through `variant(...)`, or a nested `r.variant(...).create(…)`; `meta.field` names the field | The variant declares the field required, and the row has no value or `null` for it. Give a value. If rows may have none, make the field optional in the schema, emit the contract again and migrate the database. |
| `ORM.FIELD_REQUIRED` on MongoDB, or a compile error that the id is missing | MongoDB ORM create or `upsert`; `meta.field` names the field stored as `_id` | MongoDB fills a missing `_id` with an ObjectId, so an id of another type needs a value. Pass it, in the `create` half of `upsert` too. Do not change the type of the id only to get past the error: the documents already stored keep theirs. Declare the field `ObjectId` in a new collection where MongoDB should make the ids, or where the ids were meant to be ObjectIds and every stored `_id` is one. |
| On MongoDB, an id typed `string` or `number` reads back as an `ObjectId` object, and `where({ id })` with the value you expect finds nothing | An earlier release stored the document, by a create that left the id out | MongoDB made up the `_id`. Search `upgrading/app` in this skill for `mongo-document-id-required`: it says how to find and replace such documents. |
| `ORM.WHERE_MISSING` | ORM `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` or `deleteFirst` on a collection whose filter has no condition, such as after `where({})`, a filter built from data that came out empty, or `variant(...)` alone; or a nested write on a to-many relation: `updateFirst()` / `deleteFirst()` without a condition that names the row (`where(all())` does not count there), `updateAll()` / `deleteAll()` after a `where` with no conditions (`meta.relation`) | Check first whether the code is meant to change every row. If not, make sure the filter has a condition, and check its values before the query. To change every row on purpose, write `.where(all())` before the write. In a relation callback, name the related row with `where(...)` for `updateFirst` / `deleteFirst`, and leave the `where` out of `updateAll` / `deleteAll` to change every related row. The MongoDB ORM raises it from the same six writes and `upsert`; there `where(all())` satisfies only `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount`, so give `updateFirst`, `deleteFirst` and `upsert` a condition that names the document. |
| `RUNTIME.ABORTED` (`details.phase` = `encode\|decode\|stream\|beforeEncode\|onRow`) | Runtime, when an `AbortSignal` fires mid-execute | Cancellation, not a bug; surface to the caller. |
| `RUNTIME.TRANSACTION_COMMIT_FAILED` with `cause.code` `DRIVER.TRANSACTION_ROLLED_BACK` | `db.transaction(...)` on Postgres and Supabase | The database refused a statement on `tx` and the callback caught the error and returned, so nothing was saved. `error.cause.cause` is the failed statement's error, when the driver saw it. Let it through, or run that statement in a nested `tx.transaction(...)` and catch it outside that call: `references/queries-postgres.md` § *Workflow — Transactions*. |
| `permission denied for database …`, `for table …` or `for schema auth` (sqlState `42501`) | `db init`, `db update`, `db migrate`; a query | The role lacks a privilege. For `database`, a step creates a schema, which needs CREATE on the database: its owner runs `GRANT CREATE ON DATABASE <database> TO <role>`. On Supabase, see `references/supabase.md`: § *Workflow — Grants* for a table, § *Workflow — A custom `prisma` role* for the database or `auth`. |
| `SqlQueryError` (no dotted code) | ORM calls, SQL builder queries and raw SQL, when the database refuses a statement | Inspect `sqlState` + `constraint` + `table` + `column`. Postgres `23505` = unique violation, `23503` = foreign-key violation, etc. Fix the data or the schema. |
| TypeScript error mentioning a capability (e.g. `returning()` not on the type, `include` of a many-relation off a many-load) | Authoring-time, before any envelope fires | A method is offered only when the contract requires its capability. The error message names the key to add. Add it where the contract's list is written: a Prisma 8 schema in its `capabilities` block, or, if the project keeps it in the config (until 9.0), in `requiredCapabilities` beside the contract path; a Prisma 7 schema in the `requiredCapabilities` of its `prisma7Schema` options; a TypeScript contract in `defineContract`. A schema's list is in the block or the config, never both. Route to `references/contract.md` for the list and to `references/queries.md` for which method gates on which capability. Re-emit (`pnpm prisma contract emit`) after adding it. |
| TypeScript error mentioning a missing field/method on `db.orm.<ns>.<Model>` or a stale `Contract` shape | Authoring-time | Re-emit (`pnpm prisma contract emit`); confirm `db.ts` builds its contract with `contractFromJson<Contract>(contractJson)` and passes it to `postgres({ contract })` (the client infers the contract types from it). See `references/runtime.md` and `references/contract.md`. |

## Common Pitfalls

1. **Reading only `summary`, not the rest of the envelope.** `code`, `severity`, `why`, `nextActions`, `meta`/`details`, and (for CLI errors) `where` all carry information the recovery depends on. The agent routes on `code`; the user sees `summary`.
2. **Ignoring `severity`.** `migration status` emits warn-level diagnostics and **exits 0**. An agent that only checks exit code misses every concurrent-migration warning.
3. **Matching `MIGRATION.RUNNER_FAILED`.** That code no longer exists: an apply failure carries the runner's own code, and its facts are in typed `meta` keys.
4. **Treating drift as something to silence with `db sign`.** `db sign` writes the contract signature from the current contract hash and, by default, advances the `db` ref to it (`--no-advance-ref` skips the ref), but it requires schema verification to pass first. Run `db verify` before reaching for `db sign`.
5. **Re-running `db migrate` after a partial failure without inspecting state.** `db schema --db <url>` shows the live shape; `migration status --db <url> --json` shows where the signature actually is.

## Look at the data

**Browse and edit data with Prisma Studio.** Run `prisma studio`.

- It opens Prisma Studio in your browser, served from a local web server, and runs until you stop it with Ctrl-C.
- It listens on port 5555, or on the next free port. `--port <n>` picks the port, and `--no-browser` only prints the address.
- It connects to the database `db.connection` names in `prisma.config.ts`, or to `--db <url>`.
- It works with PostgreSQL (Prisma Postgres included), MySQL and SQLite, not MongoDB.
- Its Migrations view lists the migrations Prisma recorded in the database. For a migration whose contract the database did not store (`db.ledgerContracts: false`), Studio 0.39.0 and later show the migration and its SQL, with the line "This migration's contract is not available, so its schema change cannot be shown." in place of its schema change: without the contract, no version can show it. Earlier versions draw such a migration as every model removed or every model added, which is not a real change. Until the `prisma` CLI serves Studio 0.39.0 (it served 0.38.0 when this was written), read that diff as unreliable.

For the live schema as a tree in the terminal, run `prisma db schema --db <url>`.

## What Prisma 8 doesn't do yet

- **First-class query logger middleware.** No built-in "log every query" middleware ships with the framework. Workaround: write a small custom middleware that wraps each operation (see `references/runtime.md` for middleware composition). If you need a built-in query log, file a feature request via `references/feedback.md`.
- **`EXPLAIN` integration.** No first-class `.explain()` on plans. Workaround: write the EXPLAIN as a raw query (``db.raw.sql`EXPLAIN ANALYZE ...` ``; see `references/queries.md`). If you need first-class EXPLAIN, file a feature request via `references/feedback.md`.
- **Prepared statements are not a gap.** `db.prepare(declaration, (params) => plan)` (or `tx.prepare(...)` inside a transaction) builds a statement once; a row-returning statement runs with `ps.query(target, params)`, an affected-count one with `ps.execute(target, params)`, where `target` is the runtime, a connection or a transaction's `tx`. See *Prepared statements* in `references/queries.md`. TypedSQL (`.sql` files compiled to callables) is the thing that does not exist.

## Asking for help when the envelope doesn't route

1. Re-run with `-v` (or `--json` for machine output) to get the full envelope.
2. If the envelope is genuinely uninformative — no `nextActions` and no `fix`, missing `meta`, generic `summary`, and an entry in the error reference that doesn't help — that's a framework affordance gap; route to `references/feedback.md` with the envelope, the contract source (sanitised), and the reproduction steps.

## Checklist

- [ ] Identified which shape the error has (CLI envelope, thrown error with a code, `SqlQueryError`).
- [ ] Read every field — `code`, `severity`, `why`, `nextActions` and `fix`, `meta` (or `details`), `where` if present.
- [ ] For an apply failure, read the typed `meta` keys (`schemaIssues`, `failedCheck`, `rowsWithoutValue`, `failedTypeChange`).
- [ ] Routed on `code` to the next move (and chained to the matching authoring skill where the table says so).
- [ ] Re-verified with the relevant CLI command (`db verify`, `migration status --json`, `contract emit`, `db migrate`).
- [ ] Did not confabulate an EXPLAIN / query-log API — used the documented workaround and routed unmet capability gaps to `references/feedback.md`.
