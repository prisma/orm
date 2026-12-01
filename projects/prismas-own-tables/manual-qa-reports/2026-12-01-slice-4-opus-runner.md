# Manual QA run, 2026-12-01: "marker" is now "signature" (slice 4)

Branch `own-tables-signature-rename` at `3e2c96cce2`. Script: `projects/prismas-own-tables/manual-qa.md`, last part, scenarios 1 to 7.

Result: 3 pass, 2 pass with wording findings, 2 fail.

| Scenario | Result |
| --- | --- |
| 1. The happy path, in words | Pass. No "marker" in any output; `--json` field names are right; `--help` lists `--signature-only` only |
| 2. The old flag | **Fail** on the wording check: the user is not told to use `--signature-only` |
| 3. Each signature error | **Fail.** A role with no privilege on `prisma.signatures` is told the database is not signed (`CONTRACT.SIGNATURE_MISSING`), not `CONTRACT.SIGNATURE_READ_FAILED`. The other five codes appear as expected, and every docs anchor exists |
| 4. The application's check on first use | Pass, with wording findings. `verifyMarker` is rejected by the type checker, and ignored at run time |
| 5. SQLite | Pass. The table is still `_prisma_marker`, and no message says "marker" |
| 6. The upgrade script | Pass, with findings: it renamed the project's own `currentMarker` and `markerHash`, and missed `--marker-only` on a line without `verify` |
| 7. The docs a user reads | Pass, with wording findings. No "marker" for this record in the pages read |

## Setup

- **Build:** `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm build`, once. Exit 0, 103 of 103 tasks, 46 from cache (log `wip/qa/s4/build.log`).
- **CLI:** `./node_modules/.bin/prisma` through `mise exec --`, in scratch projects under `wip/qa/s4/`. Each project is a copy of slice 3's `wip/qa/s3/base` (`node_modules` symlinked to `examples/prisma-8-demo/node_modules`). Contract v1 `User { id, email @unique }` (`89b425ae…`), v2 adds `name String?` (`20f81b5c…`); migrations `20261130T1115_initial` and `20261130T1115_add_name`. Two further contracts with no migration: v3 adds `bio` (`03b8f469…`), v4 adds `bio` and `age` (`9c54bcdd…`).
- **Database server:** the cluster at `wip/qa/pgdata` (Homebrew PostgreSQL 17.11), started with `pg_ctl -D wip/qa/pgdata -l wip/qa/s4/pg.log -o "-p 55433 -c unix_socket_directories=''" start` (TCP only, because the worktree path is too long for a Unix socket), and stopped at the end with `pg_ctl -D wip/qa/pgdata stop` ("server stopped"; `status` then says "no server running"). A new database per scenario, `qa6_*`.
- **Transcripts:** `wip/qa/s4/s1.log` to `s6.log`, `help.log`. The helper is `wip/qa/s4/lib.sh`.
- Two of my own setup mistakes are in the transcripts and marked: in `s1.log` the first seven `--json` runs passed the command as one word (zsh does not split a variable), giving `CLI.UNKNOWN_COMMAND`; in `s5.log` the first config passed `contract` as an object, giving `CONFIG.EVALUATION_FAILED` "input.replace is not a function". Both were rerun correctly.

## Scenario 1: the happy path — Pass

Project `wip/qa/s4/s1`, database `qa6_s1`, contract v2.

```
$ prisma db init
The records Prisma keeps for itself in this database were brought up to date.
▸ Introspecting database schema
✔ Introspecting database schema
▸ Planning migration
✔ Planning migration
▸ Initialising database across spaces
✔ Initialising database across spaces
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55433/qa6_s1

✔ Applied 2 operation(s) across 1 contract space

App space
├─ Create table "User"
├─ Add unique constraint on "User" (email)
└─ signature 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Confirm the space is up to date: prisma migration status
exit 0

$ prisma db migrate
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa6_s1

✔ Already up to date

App space
├─ (no operations)
└─ signature 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Check every space against the database: prisma migration status
exit 0

$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✔ Verifying contract signature...
▸ Introspecting database schema
✔ Introspecting database schema
▸ Verifying contract spaces
✔ Verifying contract spaces
│  contract:  src/prisma/contract.json
│  mode:      full (signature + schema, tolerant)
│  database:  postgres://****@localhost:55433/qa6_s1

✔ Contract signature and schema match contract

storageHash:  20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
profileHash:  f4faf93e1cddab09bdeafc949a76b457e79e08c78c276f7a8a57a5997d19b622
exit 0

$ prisma db verify --signature-only
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✔ Verifying contract signature...
▸ Verifying contract spaces
✔ Verifying contract spaces
│  contract:  src/prisma/contract.json
│  mode:      signature only
│  database:  postgres://****@localhost:55433/qa6_s1

✔ Contract signature matches contract

storageHash:  20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
profileHash:  f4faf93e1cddab09bdeafc949a76b457e79e08c78c276f7a8a57a5997d19b622

⚠ Schema verification skipped because --signature-only was provided
exit 0

$ prisma db sign
▸ Connecting to database...
✔ Connecting to database...
▸ Introspecting database schema
✔ Introspecting database schema
▸ Signing database
✔ Signing database
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55433/qa6_s1

✔ app: unchanged, already signed with 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Database signed
✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509 (was 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509)
app	unchanged	20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
exit 0

$ prisma migration status
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa6_s1

○   20f81b5  @contract @db (db)
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops
○   ∅

✔ Up to date
app	20261130T1115_initial		89b425ae1a2919ae7c5592b57b061126dc6da9f58239ba66b7dfd98c8da67ea9	3	
app	20261130T1115_add_name	89b425ae1a2919ae7c5592b57b061126dc6da9f58239ba66b7dfd98c8da67ea9	20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509	1	
exit 0

$ prisma migration log
│  database:  postgres://****@localhost:55433/qa6_s1

Applied at                  Migration  Change       Ops
2026-12-01 02:48:36 +11:00  —          ∅ → 20f81b5  2 ops
2026-11-30T15:48:36.207Z	app			20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509	2
exit 0
```

The same seven with `--json` (step events trimmed; full lines in `s1.log`):

```
$ prisma db init --json
{"kind":"result","envelope":{"ok":true,"commandId":"db.init","result":{"ok":true,"mode":"apply","plan":{"targetId":"postgres","destination":{"storageHash":"20f81b5c…"},"operations":[]},"execution":{"operationsPlanned":0,"operationsExecuted":0},"signature":{"storageHash":"20f81b5c…"},"perSpace":[{"spaceId":"app","kind":"app","operations":[],"signature":{"storageHash":"20f81b5c…"}}],"advancedRef":{"name":"db","hash":"20f81b5c…"},"plannedAdvanceRef":null,"summary":"Applied 0 operation(s) across 1 space(s), database signed","timings":{"total":135}},"exitCode":0,…}
exit 0

$ prisma db migrate --json
{"kind":"result","envelope":{"ok":true,"commandId":"db.migrate","result":{"ok":true,"migrationsApplied":0,"migrationsTotal":0,"signatureHash":"20f81b5c…","applied":[],"summary":"Already up to date","perSpace":[{"spaceId":"app","kind":"app","operations":[],"signature":{"storageHash":"20f81b5c…"}}],"pathDecision":{…},"timings":{"total":42},"advancedRef":{…}},"exitCode":0,…}
exit 0

$ prisma db verify --json
{"kind":"result","envelope":{"ok":true,"commandId":"db.verify","result":{"ok":true,"summary":"Contract signature and schema match contract","mode":"full","contract":{"storageHash":"20f81b5c…","profileHash":"f4faf93e…"},"signature":{"storageHash":"20f81b5c…","profileHash":"f4faf93e…"},"target":{"expected":"postgres"},"codecCoverageSkipped":true,"schema":{"summary":"Database schema satisfies contract","strict":false,"warnings":[]},"unclaimed":[],"meta":{"contractPath":"","schemaVerification":"performed"},"timings":{"total":46}},"exitCode":0,…}
exit 0

$ prisma db verify --signature-only --json
{"kind":"result","envelope":{"ok":true,"commandId":"db.verify","result":{"ok":true,"summary":"Contract signature matches contract","mode":"signature-only","contract":{…},"signature":{"storageHash":"20f81b5c…","profileHash":"f4faf93e…"},"target":{"expected":"postgres"},"codecCoverageSkipped":true,"warning":"Schema verification skipped because --signature-only was provided","meta":{"contractPath":"","schemaVerification":"skipped"},"timings":{"total":26}},"exitCode":0,…}
exit 0

$ prisma db sign --json
{"kind":"result","envelope":{"ok":true,"commandId":"db.sign","result":{"ok":true,"summary":"Database signed","spaces":[{"space":"app","contract":{"storageHash":"20f81b5c…","profileHash":"f4faf93e…"},"status":"unchanged"}],"advancedRefs":[{"space":"app","name":"db","hash":"20f81b5c…"}]},"exitCode":0,…}
exit 0

$ prisma migration status --json
{"kind":"result","envelope":{"ok":true,"commandId":"migration.status","result":{"ok":true,"spaces":[{"space":"app","currentContract":"20f81b5c…","targetContract":"20f81b5c…","migrations":[…]}],"summary":"Up to date","diagnostics":[]},"exitCode":0,…}
exit 0

$ prisma migration log --json
{"kind":"result","envelope":{"ok":true,"commandId":"migration.log","result":{"ok":true,"records":[…],"summary":"2 migration(s) applied"},"exitCode":0,…}
exit 0
```

`db update` after a contract change, plain (v3) and `--json` (v4):

```
$ prisma db update
…
✔ Applied 1 operation(s) across 1 contract space
⚠ control policy suppressed: namespace "__unbound__" — namespace '__unbound__' has effective control 'external' but declared 'external'

App space
├─ Add column "bio" to "User"
└─ signature 03b8f46940d5edebca2ac8ca4d6b013b980ca14be9ad51a501055ab618a43be5

✔ Advanced ref "db" → 03b8f46940d5edebca2ac8ca4d6b013b980ca14be9ad51a501055ab618a43be5
→ Confirm the space is up to date: prisma migration status
exit 0

$ prisma db update --json
{"kind":"result","envelope":{"ok":true,"commandId":"db.update","result":{"ok":true,"mode":"apply","plan":{…},"execution":{"operationsPlanned":1,"operationsExecuted":1},"signature":{"storageHash":"9c54bcdd…"},"perSpace":[{"spaceId":"app","kind":"app","operations":[…],"signature":{"storageHash":"9c54bcdd…"}}],…,"summary":"Applied 1 operation(s) across 1 space(s), signature updated","timings":{"total":142}},"exitCode":0,…}
exit 0
```

`db verify --help`:

```
prisma db verify → Check whether the database's contract signature and live schema match your contract

│  Usage
│    $ prisma db verify [options]
│
│  Verifies the database's contract signature first, then checks the database
│  schema
│  matches your contract. Use `--signature-only` for signature-only
│  verification,
│  `--schema-only` to skip contract signature checks and inspect only the live
│  schema,
│  and `--strict` to fail if the database includes elements not present in
│  the contract.
│  Exit codes: 0 = the database matches the contract, 2 = the check could
│  not run (conflicting mode flags, no emitted contract, unreachable
│  database), 4 = drift or a contract signature finding.
│
│  Options
│      --db <url>        Database connection string
│      --signature-only  Skip schema verification and only check the database's contract signature
│      --schema-only     Skip contract signature verification and only check whether the live schema satisfies the contract
│      --strict          Treat schema elements not present in the contract as an error
│ …
│  Examples
│    …
│    $ prisma db verify --signature-only
│ …
exit 0
```

Checks: `grep -i marker` over the whole of `s1.log` finds only scenario 2's runs of the old flag. The `--json` fields are `signature` (`db init`, `db verify`, `db update`), `signatureHash` (`db migrate`) and `perSpace[].signature` (`db init`, `db migrate`, `db update`); there is no `marker` or `markerHash`. The `db verify` mode is `signature-only`. `--help` lists `--signature-only` and not `--marker-only`.

Wording a user may stumble on:

- `└─ signature 20f81b5c…` in the tree of `db init`, `db migrate` and `db update` is the first mention in that output and says only "signature", not "contract signature". A reader could take it for a cryptographic signature, since it is a long hex string.
- "✔ Contract signature and schema match contract" says "contract" twice and reads oddly. "The contract signature and schema match the contract" or "The database matches the contract" would read better.
- The `db verify --help` description is broken across lines in odd places ("checks the database / schema / matches your contract", "for signature-only / verification,"). Probably a hard-wrapped string wrapped again; it is not new wording, but it is the text that introduces `--signature-only`.
- `db sign --help` says "writes or updates the signature of each that does. A signature records…": the first mention is "signature", not "contract signature".
- Not from this slice: `⚠ control policy suppressed: namespace "__unbound__" — … effective control 'external' but declared 'external'` (noted in slice 3's run too).

## Scenario 2: the old flag — Fail (wording)

```
$ prisma db verify --marker-only
✘ [CLI.INVALID_ARGUMENTS] No flag registered for --marker-only
exit 2

$ prisma db verify --marker-only --json
{"kind":"result","envelope":{"ok":false,"commandId":"db.verify","error":{"code":"CLI.INVALID_ARGUMENTS","severity":"error","summary":"No flag registered for --marker-only","nextActions":[]},"diagnostics":[],"nextActions":[]},…}
exit 2
```

It fails as an unknown flag, as it should. **But the user does not learn what to use.** There is no "did you mean", no pointer to `--signature-only`, and no `nextActions`. For comparison, near-misses of real flags do get a suggestion:

```
$ prisma db verify --signature
✘ [CLI.INVALID_ARGUMENTS] No flag registered for --signature, did you mean --signatureOnly?
exit 2

$ prisma db verify --schema-onl
✘ [CLI.INVALID_ARGUMENTS] No flag registered for --schema-onl, did you mean --schemaOnly?
exit 2
```

A CI log that fails on the release with this line gives no hint that the flag was renamed. Also (not from this slice): the suggestion names the flag in camelCase, `--signatureOnly` and `--schemaOnly`, which are not the flags' names.

## Scenario 3: each signature error — Fail

Project `wip/qa/s4/s3` (v2, two migrations). Database `qa6_s3` brought up with `db migrate`, then copied with `CREATE DATABASE qa6_s3a … qa6_s3e TEMPLATE qa6_s3`.

```
$ prisma db migrate        (qa6_s3)
The records Prisma keeps for itself in this database were brought up to date.
…
✔ Applied 2 migration(s) (4 operation(s)) across 1 contract space(s)

App space
├─ Create schema "public"
├─ Create table "User"
├─ Add unique constraint on "User" (email)
├─ Add column "name" to "User"
└─ signature 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
…
exit 0
```

### `CONTRACT.SIGNATURE_MISSING` — as expected

`qa6_s3a`: `delete from prisma.signatures where space='app'` → `DELETE 1`.

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✘ Verifying contract signature...
│  contract:  src/prisma/contract.json
│  mode:      full (signature + schema, tolerant)
│  database:  postgres://****@localhost:55433/qa6_s3a

✘ Contract signature missing

✘ [CONTRACT.SIGNATURE_MISSING] Database not signed
  why: The database has no contract signature
→ Sign the database: prisma db sign --db <url>
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_MISSING
exit 4
```

`--json` carries the same diagnostic (`"code":"CONTRACT.SIGNATURE_MISSING","summary":"Database not signed","why":"The database has no contract signature"`). `--signature-only` prints the same. `migration status`:

```
$ prisma migration status
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa6_s3a

○   20f81b5  @contract (db)
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops  ✓ applied
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops  ✓ applied
○   ∅  @db

✔ Up to date

ℹ [CONTRACT.SIGNATURE_MISSING] Database not signed
  why: No contract signature is found in the database, and the application has migrations left to apply.
→ The database has no contract signature, so `db migrate` applies the migrations on disk from the first one, which fits only an empty database. A database that is not empty needs adopting first: record the contract it is at with `prisma db sign <contract>`, naming the migration whose result it matches (`prisma migration list` shows them), and `db migrate` then applies only the migrations after it
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_MISSING
…
exit 0
```

Wording: "✔ Up to date" and both migrations "✓ applied" (read from the ledger) stand next to "the application has migrations left to apply" and `@db` at `∅`. A user cannot tell which to believe. The advice paragraph has no full stop. Neither is new wording from this slice.

### `CONTRACT.SIGNATURE_MISMATCH` — as expected

`qa6_s3b`, project `s3b` with contract v4 emitted (`9c54bcdd…`), no migration to it.

```
$ prisma db verify
…
✘ Hash mismatch

✘ [CONTRACT.SIGNATURE_MISMATCH] Hash mismatch
  why: Contract storageHash does not match the database's contract signature
→ Migrate database or re-sign if intentional
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_MISMATCH
exit 4
```

`--signature-only --json` carries `"meta":{"expected":"9c54bcdd…","actual":"20f81b5c…"}` and the result's `signature` object.

Wording: the summary "Hash mismatch" does not say what does not match; a user reading only the headline has no idea it is about the contract signature. "Contract storageHash does not match the database's contract signature" compares a hash with a signature, and uses the field name `storageHash`. The plain output does not show the two hashes. "Migrate database or re-sign if intentional" names no command.

### `CONTRACT.SIGNATURE_ROW_CORRUPT` — as expected

`qa6_s3c`: `alter table prisma.signatures alter column core_hash drop not null` → `ALTER TABLE`; `update prisma.signatures set core_hash = null where space='app'` → `UPDATE 1`.

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✘ Verifying contract signature...
✘ [CONTRACT.SIGNATURE_ROW_CORRUPT] Contract signature row is corrupt or incompatible
  why: Invalid contract signature row: core_hash must be a string (was null)
→ The prisma.signatures row for space "app" contains invalid data. Where the database's change policy permits reconcile, delete the row, then run `prisma db sign --db <url>` to write a fresh signature; where it does not, report the row to whoever owns the database.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_ROW_CORRUPT
exit 2
```

`db sign` and `migration status` print the same error, exit 2. `--json` has `"meta":{"space":"app"}`. The wording reads well; "write a fresh signature" is fine after "contract signature row" in the summary.

### `CONTRACT.SIGNATURE_READ_FAILED` — **Fail**

`qa6_s3d`, role `qa6_noread` with `USAGE` on `prisma` and `public`, `SELECT` on `public."User"` and `prisma.config`, and **no privilege at all** on `prisma.signatures`. As `qa6_noread`:

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✘ Verifying contract signature...
│  contract:  src/prisma/contract.json
│  mode:      full (signature + schema, tolerant)
│  database:  postgres://****@localhost:55433/qa6_s3d

✘ Contract signature missing

✘ [CONTRACT.SIGNATURE_MISSING] Database not signed
  why: The database has no contract signature
→ Sign the database: prisma db sign --db <url>
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_MISSING
exit 4

$ prisma migration status
…
○   20f81b5  @contract (db)
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops  ⧗ pending
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops  ⧗ pending
○   ∅  @db

⚠ 2 pending — run `prisma db migrate --to 20f81b5c3244`

ℹ [CONTRACT.SIGNATURE_MISSING] Database not signed
  why: No contract signature is found in the database, and the application has migrations left to apply.
→ (same adoption paragraph as above)
exit 0
```

**Failure:** the database is signed. A role that cannot read the signatures is told the database has none, is told to sign it, and `migration status` tells it to run both migrations again. The script expects `CONTRACT.SIGNATURE_READ_FAILED`. The cause is visible in the source: the PostgreSQL reader checks `information_schema.tables` first (`packages/3-targets/postgres/2-adapter/src/core/signature-ledger.ts`, line 143, and `control-adapter.ts`), and PostgreSQL hides from `information_schema.tables` a table the role has no privilege on, so the table reads as absent. The error reference says `CONTRACT.SIGNATURE_READ_FAILED` covers "connectivity, permissions, or locking problems". I did not run `db migrate` as this role.

To reach the code, I gave the role a privilege other than `SELECT` (`grant insert on prisma.signatures to qa6_noread`), so the table becomes visible but cannot be read:

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✘ Verifying contract signature...
✘ [CONTRACT.SIGNATURE_READ_FAILED] Database error while reading contract signature
  why: permission denied for table signatures
→ Could not read the contract signature at prisma.signatures for space "app". Verify read permissions, connectivity, and locks, then retry.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_READ_FAILED
exit 2

$ prisma migration status        → the same error, exit 2

$ prisma db sign
▸ Connecting to database...
✔ Connecting to database...
✘ [CONTRACT.SIGNATURE_READ_FAILED] Database error while reading contract signature
  why: permission denied for table signatures
→ Could not read the contract signature at prisma.signatures for space "_prisma". Verify read permissions, connectivity, and locks, then retry.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_READ_FAILED
exit 2
```

Wording: "Database error while reading contract signature" calls a missing grant a database error, and "Verify read permissions, connectivity, and locks" is vague where the `why` is exact. Slice 3 fixed the same wording for `CONTRACT.DATABASE_POLICIES_READ_FAILED` to "Grant the role that runs this command SELECT on the table …"; this error did not get that fix. `db sign` names space `"_prisma"`, an internal name the user never sees elsewhere.

### `MIGRATION.SIGNATURE_NOT_IN_HISTORY` and `MIGRATION.SIGNATURE_MISMATCH` — as expected

`qa6_s3e`, project `s3e` with contract v4, `db update` (adds `age` and `bio`, signature `9c54bcdd…`, no migration to it).

```
$ prisma migration status
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa6_s3e

○   9c54bcd  @contract @db (db)

○   20f81b5
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops  ✓ applied
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops  ✓ applied
○   ∅

⚠ The database's contract signature 9c54bcdd1451 is not in the on-disk migration graph

⚠ [MIGRATION.SIGNATURE_NOT_IN_HISTORY] Database was updated outside the migration system (contract signature for space "app" does not match any migration)
  why: The contract signature the database carries names no contract in the on-disk migration graph.
→ Overwrite the contract signature if the database already matches the contract: prisma db sign
→ Or push the current contract to the database: prisma db update
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.SIGNATURE_NOT_IN_HISTORY
…
exit 0

$ prisma db migrate
✘ [MIGRATION.SIGNATURE_MISMATCH] The database is at a contract that is not in the migration graph
  why: The database's contract signature names 9c54bcdd14515294b73fbc91410f7582d2ca49a0e0b0cbc00218b6af0897e999, which no migration in migrations/app starts or ends at. After 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509, the last graph contract it reached, `db update` or `db init` moved it outside the migration graph.
→ The database is already at the target, but no migration ends there: author a migration from 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509 to 9c54bcdd14515294b73fbc91410f7582d2ca49a0e0b0cbc00218b6af0897e999, commit it, and deploy again.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.SIGNATURE_MISMATCH
exit 2
```

`db migrate --json` has `"meta":{"spaceId":"app","signatureHash":"9c54bcdd…","targetHash":"9c54bcdd…","change":["migrate","reconcile"],"lastGraphHash":"20f81b5c…","missingMigrations":[]}`.

Wording:

- In `migration status --json`, `result.diagnostics[0]` still carries an older shape with unfilled placeholders: `"hints":["Run '{bin} db sign' to overwrite the contract signature if the database already matches the contract","Run '{bin} db update' to push the current contract to the database"]`. A tool reading `hints` gets `{bin}` literally.
- The summary line and the warning say the same thing twice, one after the other.
- The summary "(contract signature for space "app" does not match any migration)" reads well.
- "Or push the current contract to the database: prisma db update" is offered when the database is already at the current contract, where it would do nothing.
- The error reference for `MIGRATION.SIGNATURE_MISMATCH` says that when the change policy includes `reconcile` "the next actions are the two `db update` commands". This database's policy is `migrate, reconcile`, and the one next action was the user choice to author a migration. The case "the database is already at the target" is not described.

### Docs anchors

Every code above has a heading in `docs/reference/error-reference.md`: `### CONTRACT.SIGNATURE_MISMATCH` (line 733), `### CONTRACT.SIGNATURE_MISSING` (737), `### CONTRACT.SIGNATURE_READ_FAILED` (741), `### CONTRACT.SIGNATURE_ROW_CORRUPT` (745), `### MIGRATION.SIGNATURE_MISMATCH` (2195), `### MIGRATION.SIGNATURE_NOT_IN_HISTORY` (2199). Every link printed is `…/error-reference/<CODE>`.

## Scenario 4: the application's check on first use — Pass, with wording findings

A ten-line script `wip/qa/s4/s4/app.ts` using `postgres({ contract, url })` from `@prisma/orm-postgres/runtime` and one `db.orm.public.User.select('id', 'email').all()`, run with `tsx`. Its contract is v2. Databases: `qa6_s4a` (from `db migrate`, signed at v2), `qa6_s4b` (copy, app row deleted), `qa6_s4c` (copy, moved by `db update` to v4).

```
$ DATABASE_URL=…/qa6_s4a tsx app.ts
rows: []
exit 0

$ DATABASE_URL=…/qa6_s4b tsx app.ts
{
  code: 'CONTRACT.SIGNATURE_MISSING',
  scope: 'signature-verification',
  expected: {
    storageHash: '20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509',
    profileHash: 'f4faf93e1cddab09bdeafc949a76b457e79e08c78c276f7a8a57a5997d19b622'
  },
  actual: null,
  message: 'Contract signature not found in database'
}
rows: []
exit 0

$ DATABASE_URL=…/qa6_s4b VERIFY_OFF=1 tsx app.ts       (verifyContractSignature: false)
rows: []
exit 0

$ DATABASE_URL=…/qa6_s4c tsx app.ts
{
  code: 'CONTRACT.SIGNATURE_MISMATCH',
  scope: 'signature-verification',
  expected: { storageHash: '20f81b5c…', profileHash: 'f4faf93e…' },
  actual: { storageHash: '9c54bcdd…', profileHash: 'f4faf93e…' },
  message: "The database is signed with a different contract than the runtime's"
}
rows: []
exit 0

$ DATABASE_URL=…/qa6_s4c VERIFY_OFF=1 tsx app.ts       (verifyContractSignature: false)
rows: []
exit 0
```

No warning on the signed database; one warning each on the unsigned and the differently signed database; none with `verifyContractSignature: false`. Queries run in every case.

`verifyMarker`: a scratch file passing `verifyMarker: false`, type-checked alone (`lockf … mise exec -- ./node_modules/.bin/tsc -p tsconfig.json`, the tsconfig lists only that file):

```
verify-marker.ts(7,68): error TS2353: Object literal may only specify known properties, and 'verifyMarker' does not exist in type 'PostgresBindingOptions & PostgresOptionsBase & { readonly contract: Contract; readonly collections?: NoCollectionClasses | undefined; }'.
exit 2
```

(A second error, TS2307 on `./src/prisma/contract.d`, comes from my scratch tsconfig's module resolution, not the product.) So the type checker rejects it. Run anyway with `tsx` against the unsigned `qa6_s4b`, it is ignored: the `CONTRACT.SIGNATURE_MISSING` warning still prints. A JavaScript project, or one that does not type-check, that had `verifyMarker: false` silently gets the check back on.

Wording:

- The warning is a bare object on the console, with no "warning" label, no line saying what to do (for example `prisma db migrate` or `prisma db sign`) and no docs link. A user sees `CONTRACT.SIGNATURE_MISSING` and an object.
- "The database is signed with a different contract than the runtime's": "the runtime's" contract is the application's; a user thinks of "your application's contract".

## Scenario 5: SQLite — Pass

Project `wip/qa/s4/s5`, config from `@prisma/orm-sqlite/config` with `contract: './src/prisma/contract.prisma'` and `db.connection: './qa.db'`, `node_modules` linked to `examples/prisma-8-demo-sqlite`.

```
$ prisma db init
…
✔ Applied 1 operation(s) across 1 contract space

App space
├─ Create table User
└─ signature 9dac384c095eba3973b502069d96a2d530c689919b16db78a260c5b21110855f
…
exit 0

$ prisma db verify
…
│  mode:      full (signature + schema, tolerant)
│  database:  ./qa.db

✔ Contract signature and schema match contract
…
exit 0

$ prisma db verify --signature-only
…
│  mode:      signature only
✔ Contract signature matches contract
…
⚠ Schema verification skipped because --signature-only was provided
exit 0

$ prisma db sign
…
✔ app: unchanged, already signed with 9dac384c…
✔ Database signed
…
exit 0

$ prisma migration status
│  migrations:  migrations
│  database:    ./qa.db

(no migrations)

✔ No migrations found
exit 0
```

`db verify --json` has `"signature":{"storageHash":"9dac384c…",…}`; `db sign --json` and `migration status --json` have no marker field. Then:

```
$ sqlite3 qa.db .tables
User     _prisma_ledger     _prisma_marker
```

The row in `_prisma_marker`: `app|9dac384c…|5a57a785…|||2026-11-30T15:52:00.307Z||{}|[]`.

Two error paths on SQLite: `update _prisma_marker set core_hash = 42` gave `CONTRACT.SIGNATURE_MISMATCH` "Hash mismatch" (the number is read as a hash, not a corrupt row); `delete from _prisma_marker` gave `CONTRACT.SIGNATURE_MISSING` "Database not signed". No message names the table, so no message says "marker". The SQLite advice says `prisma db sign --db <url>` for a file path.

## Scenario 6: the upgrade script — Pass, with findings

Scratch project `wip/qa/s4/s6/proj`, its own git repository (committed first, as the guide says). It has:

- `package.json` scripts `prisma db verify --marker-only` and `prisma db verify --marker-only --json | jq -r .marker.storageHash`;
- `.github/workflows/ci.yml` with `- run: pnpm prisma db verify --marker-only`, and a step that writes `db migrate --json > migrate.json` and on the next line runs `jq -r .markerHash migrate.json`;
- `src/errors.ts` matching `CONTRACT.MARKER_MISSING`, `CONTRACT.MARKER_MISMATCH` and the removed `CONTRACT.MARKER_REQUIRED`;
- `scripts/deploy.ts` reading `result.markerHash` and `space.marker.storageHash` from `db migrate --json`, then running `execFileSync('prisma', ['db', 'verify', '--marker-only', '--json'])` with each array element on its own line;
- `src/db.ts` with `postgres({ …, verifyMarker: false })`;
- `src/map.ts`, the project's own map pins: a `marker` field and variable, `let currentMarker`, and an exported function `markerHash(pin)`. It imports a type from `@prisma/orm-postgres/static`, as an application file often does;
- `README.md` with the flag in a sentence, and "Each store is shown on the map as a marker."

The guide says to run the script from the skill copy at `.agents/skills/prisma-8/upgrading/app/upgrades/<this upgrade>/scripts/…`. The pending fragment is not in a released skill, so I copied `upgrade-instructions/pending/contract-signature-names/app/` to `.agents/skills/prisma-8/upgrading/app/upgrades/contract-signature-names/` in the scratch project.

```
$ node .agents/skills/prisma-8/upgrading/app/upgrades/contract-signature-names/scripts/contract-signature-names/contract-signature-names.ts .
.github/workflows/ci.yml
README.md
package.json
scripts/deploy.ts
src/db.ts
src/errors.ts
src/map.ts
exit 0
```

What it changed (`git diff`, abridged):

```
ci.yml:        - run: pnpm prisma db verify --marker-only  →  --signature-only
README.md:     `pnpm prisma db verify --marker-only`  →  --signature-only
package.json:  "prisma db verify --marker-only"  →  --signature-only
               "… --marker-only --json | jq -r .marker.storageHash"  →  "… --signature-only --json | jq -r .signature.storageHash"
deploy.ts:     result.markerHash  →  result.signatureHash
               space.marker.storageHash  →  space.signature.storageHash
db.ts:         verifyMarker: false  →  verifyContractSignature: false
errors.ts:     'CONTRACT.MARKER_MISSING'  →  'CONTRACT.SIGNATURE_MISSING'
               'CONTRACT.MARKER_MISMATCH'  →  'CONTRACT.SIGNATURE_MISMATCH'
map.ts:        let currentMarker  →  let currentSignature   (and its use)
               export function markerHash(pin)  →  export function signatureHash(pin)
```

A second run printed nothing and changed nothing.

Left unchanged: `CONTRACT.MARKER_REQUIRED` (the guide says to remove it by hand; right), `jq -r .markerHash migrate.json` in `ci.yml`, `'--marker-only',` in `deploy.ts`, `MapPin.marker`, the `marker` variable in `map.ts`, and "as a marker" in `README.md`.

Then the guide's search for `--json` readers:

```
$ grep -rnE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build '\.marker(Hash)?\b|\[.marker(Hash)?.\]' .
.agents/skills/prisma-8/upgrading/app/upgrades/contract-signature-names/instructions.md:26: …
(six more lines from the guide and the script themselves)
.github/workflows/ci.yml:11:          jq -r .markerHash migrate.json
src/map.ts:8:let currentSignature: MapPin['marker'] | undefined;
src/map.ts:18:  return `${pin.marker.lat},${pin.marker.lng}`;
```

It finds the `ci.yml` reader, which the user then changes by hand, as the guide says.

Findings:

1. **The script renamed the project's own names.** In `src/map.ts`, which imports from an `@prisma/orm-*` package, `currentMarker` became `currentSignature` and the exported `markerHash` became `signatureHash`. Neither is Prisma's. Any other file that imports `markerHash` from `./map` and does not import from Prisma keeps the old name, so the project no longer compiles. The guide's "A word the script cannot tell is Prisma's" covers only a `.marker` in a file that runs a command with `--json`, not this. The project's plain `marker` was left alone, as the script asks.
2. **`--marker-only` on a line without `verify` is missed, and nothing in the guide finds it.** `deploy.ts` still passes `'--marker-only'` to `db verify`, so that step fails after the upgrade. The guide says the script changes the flag "on each line that also says `verify`", but its hand-change list has no search for what is left. The frontmatter's detection pattern `verify[^\n]*--marker-only` also misses it.
3. The guide's grep has no `--exclude-dir` for the skill copy, so in a project with the skill in `.agents/`, most of its hits are the guide and the script themselves.
4. "Run the script that sits beside this guide … `<this upgrade>`" is clear once released; with a pending fragment there is no such folder (expected for a pending fragment, noted only because I had to copy it).

## Scenario 7: the docs a user reads — Pass, with wording findings

Read: `docs/glossary.md` "Contract signature" (and the entries that link to it), the error-reference entries for `CONTRACT.SIGNATURE_MISMATCH`, `_MISSING`, `_READ_FAILED`, `_ROW_CORRUPT`, `MIGRATION.SIGNATURE_CAS_FAILURE`, `_LOCK_TIMEOUT`, `_MISMATCH`, `_NOT_IN_HISTORY`, `_ORIGIN_MISMATCH`, and `skills/prisma-8/references/quickstart.md` and `migrations.md`. None says "marker" for this record, apart from the glossary's "Formerly *marker*", each entry's "Renamed from `…MARKER_…`", and `_prisma_marker` as the SQLite and MySQL table's name. `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED` are no longer in the error reference. The payload names `signatureStorageHash` and `signatureProfileHash` in `MIGRATION.SIGNATURE_ORIGIN_MISMATCH` match the runners' code.

Sentences that are wrong, clumsy, or may mislead:

- `quickstart.md` line 112: "The database has been initialised (`db init`) or contract signature-signed (`db sign`)". A mechanical rename; "or signed (`db sign`)" says it.
- `migrations.md` line 14: "Examples below call out target-specific imports, contract signatures, factories, and transaction behavior where they diverge." Beside "imports" and "factories", "contract signatures" reads as function signatures.
- `migrations.md` line 155: "`MIGRATION.SIGNATURE_NOT_IN_HISTORY`, which fires later during the runner's graph walk when the signature is off the path being traversed." The error reference says it is a warning of `migration status`, and scenario 3 shows it there. Not new wording.
- Glossary: "Before running queries or migrations, Prisma 8 checks that the contract signature matches the contract the application is carrying." True, but a reader may expect a refusal; scenario 4 shows the client warns once and runs the query. The glossary lists `_prisma_marker` for "SQLite and MySQL" and does not mention MariaDB, though the next sentence lists MariaDB with them.
- Error reference, `CONTRACT.SIGNATURE_READ_FAILED`: says it covers "permissions" problems. On PostgreSQL a role with no privilege on `prisma.signatures` gets `CONTRACT.SIGNATURE_MISSING` instead (scenario 3).
- Error reference, `MIGRATION.SIGNATURE_MISMATCH`: the "already at the target" case is not described (scenario 3).
- `quickstart.md` line 40 and `migrations.md` line 48 describe where the signature is kept for PostgreSQL and MongoDB only. That matches the pages' stated scope.

## Every remaining "marker" in output

- `db verify --marker-only`: "No flag registered for --marker-only" (scenario 2). Expected.
- `_prisma_marker` as the SQLite table's name (scenario 5). Expected.
- No other output in this run says "marker".

## Not covered

- MySQL, MariaDB and MongoDB.
- `db migrate` as the role with no privilege on `prisma.signatures`, to see whether it would try to replay the migrations. I stopped at the misleading `db verify` and `migration status`.
- The example application itself; I used a ten-line script with the build's `postgres()` client.
- The extension-author upgrade fragment (`upgrade-instructions/pending/contract-signature-names/extension/`), which the script does not ask for.

# Re-run after 72f38e4720

Scenarios 1, 3, 4, 6 and 7 (the changed pages). No build was run; the coordinator said the worktree's build is current for this commit, and every changed message below appears in the output. Same cluster, started again with `pg_ctl -D wip/qa/pgdata -l wip/qa/s4/pg.log -o "-p 55433 -c unix_socket_directories=''" start`, and stopped at the end (`pg_ctl … stop` → "server stopped"; `status` → "no server running"). Fresh databases `qa7_*`; fresh project copies under `wip/qa/s4/r/`, with `node_modules` linked by absolute path. Transcripts: `wip/qa/s4/r/s1.log`, `s3.log`, `s4.log`, `s6.log`.

Result: scenarios 1, 4 and 7 pass; 3 passes for what was changed, but a role with no privilege at all on `prisma.signatures` is still told the database is not signed (now documented); 6 passes, with one type error the guide's search finds.

| Scenario | Result |
| --- | --- |
| 1 | Pass. Trees say "signed with contract <hash>"; help texts read cleanly; `hints` say `prisma` |
| 3 | Pass for the changed messages. Following the read-failure advice works. Remaining: no privilege at all still gives `CONTRACT.SIGNATURE_MISSING` |
| 4 | Pass. Scope is `contract-signature-verification`; the mismatch message is clearer |
| 6 | Pass. Own names untouched; every listed shape handled except a `Pick<…, 'readMarker'>` key, which the guide's second search lists |
| 7 | Pass. Earlier findings fixed; one clumsy sentence |

## Scenario 1 again — Pass

Project `r/s1` (v2), database `qa7_s1`.

```
$ prisma db init
…
App space
├─ Create table "User"
├─ Add unique constraint on "User" (email)
└─ signed with contract 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
…
exit 0

$ prisma db migrate
…
App space
├─ (no operations)
└─ signed with contract 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
…
exit 0

$ prisma db verify
…
✔ The database's contract signature and schema match the contract
…
exit 0

$ prisma db verify --signature-only
…
│  mode:      signature only
✔ The database's contract signature matches the contract
…
⚠ Schema verification skipped because --signature-only was provided
exit 0

$ prisma db sign
…
✔ app: unchanged, already signed with 20f81b5c…
✔ Database signed
…
exit 0

$ prisma db verify --help
…
│  Verifies the database's contract signature first, then checks that the
│  database schema matches your contract. Use `--signature-only` to check
│  only the contract signature, `--schema-only` to skip it and inspect only
│  the live schema, and `--strict` to fail if the database includes elements
│  not present in the contract.
…
│      --signature-only  Skip schema verification and only check the database's contract signature
…

$ prisma db sign --help
…
│  Verifies that your database schema satisfies the emitted contract and the
│  contract of every extension that ships one, and writes or updates the
│  contract signature of each that does. A contract signature records that
│  this database instance is aligned with a specific contract version.
…
│  signed the database but could not write every ref,
│  4 = schema verification failed for a space,
│  or its signature changed while db sign ran; its signature was not written.
│  Also 4 when a space requires invariants its contract signature does not
│  record; its signature is not written, and db migrate provides them.
…
```

`--json` of `db init`, `db migrate`, `db verify`, `db verify --signature-only`, `db sign`, `migration status`, `migration log`: same field names as the first run (`signature`, `signatureHash`, `perSpace[].signature`, mode `signature-only`), with the new summaries ("The database's contract signature and schema match the contract"). After `db update` to v4 (tree ends `└─ signed with contract 9c54bcdd…`), `migration status --json` has:

```
"hints":["Run 'prisma db sign' to overwrite the contract signature if the database already matches the contract","Run 'prisma db update' to push the current contract to the database"]
```

No `{bin}`. `grep -ci marker` over `r/s1.log`: 0.

Wording left: the `db sign --help` exit-code paragraph still breaks oddly ("…could not write every ref, / 4 = schema verification failed for a space, / or its signature changed…"). Not from this slice: the `control policy suppressed … 'external' but declared 'external'` warning.

## Scenario 3 again — Pass for the changed messages

`qa7_s3` brought up with `db migrate`, copied to `qa7_s3b` and `qa7_s3d`.

### `CONTRACT.SIGNATURE_MISMATCH`

Project `r/s3b` with v4 emitted, against `qa7_s3b` (signed at v2):

```
$ prisma db verify
…
✘ The database is signed with a different contract

✘ [CONTRACT.SIGNATURE_MISMATCH] The database is signed with a different contract
  why: The database's contract signature records contract 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509, and this contract is 9c54bcdd14515294b73fbc91410f7582d2ca49a0e0b0cbc00218b6af0897e999: the database has not been migrated to this contract, or this contract is older than the database.
→ Apply the migrations that lead to this contract: prisma db migrate
→ Or, where the database's change policy permits reconcile, update it to this contract: prisma db update
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_MISMATCH
exit 4
```

`--json` has two `run-command` next actions and `meta.expected`/`meta.actual`. Much clearer than "Hash mismatch". Following the first advice literally, where no migration leads to the contract:

```
$ prisma db migrate
✘ [MIGRATION.PATH_UNREACHABLE] Current contract has no planned migration path
  why: No migration edge connects "20f81b5c…" to the target "9c54bcdd…" in contract space "app". The on-disk migration graph does not join the two, and migrate replays existing edges — it never invents one.
→ Plan the missing edge: prisma migration plan --from 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Apply it: prisma db migrate
…
exit 2
```

So the chain leads somewhere true. Wording: "Apply the migrations that lead to this contract" assumes they exist; the next error then says to plan one. "or this contract is older than the database" is a case where neither `db migrate` nor `db update` is obviously the right step.

### `CONTRACT.SIGNATURE_READ_FAILED`

Role `qa7_ro` on `qa7_s3d`: `USAGE` on `prisma` and `public`, `SELECT` on `public."User"` and `prisma.config`, `INSERT` (not `SELECT`) on `prisma.signatures`.

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✘ Verifying contract signature...
✘ [CONTRACT.SIGNATURE_READ_FAILED] Could not read the contract signature
  why: The role that runs this command may not read the table prisma.signatures, which records the contract signatures: permission denied for table signatures
→ Grant the role that runs this command SELECT on the table prisma.signatures, or run the command as a role that has it.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_READ_FAILED
exit 2
```

`migration status` and `db sign` print the same (`db sign` no longer names `"_prisma"`). Following it literally: `grant select on prisma.signatures to qa7_ro` → `GRANT`; then `db verify` exit 0 and `migration status` exit 0.

**Still wrong for a role with no privilege at all** (`revoke all on prisma.signatures from qa7_ro`):

```
$ prisma db verify
…
✘ [CONTRACT.SIGNATURE_MISSING] Database not signed
  why: The database has no contract signature
→ Sign the database: prisma db sign --db <url>
exit 4

$ prisma migration status
…
⚠ 2 pending — run `prisma db migrate --to 20f81b5c3244`
ℹ [CONTRACT.SIGNATURE_MISSING] Database not signed
…
exit 0
```

The error reference now says so ("a role with no privilege at all on the table cannot see it, and reads as a database with no signature"), but the CLI message still says the database has no signature and advises signing and replaying migrations. A user reading the output, not the reference, is misled.

## Scenario 4 again — Pass

Same ten-line script, `r/s4`, databases `qa7_s4a` (signed), `qa7_s4b` (row deleted), `qa7_s4c` (moved to v4).

```
qa7_s4a: rows: []                         (no warning)

qa7_s4b:
{
  code: 'CONTRACT.SIGNATURE_MISSING',
  scope: 'contract-signature-verification',
  expected: { storageHash: '20f81b5c…', profileHash: 'f4faf93e…' },
  actual: null,
  message: 'Contract signature not found in database'
}
rows: []

qa7_s4c:
{
  code: 'CONTRACT.SIGNATURE_MISMATCH',
  scope: 'contract-signature-verification',
  expected: { storageHash: '20f81b5c…', … },
  actual: { storageHash: '9c54bcdd…', … },
  message: 'The database is signed with a different contract than the one this client was built with'
}
rows: []

with verifyContractSignature: false, qa7_s4b and qa7_s4c: rows: [] (no warning)
```

Wording left: the warning is still a bare object with no next step or docs link.

## Scenario 6 again — Pass, with one finding

New project `r/s6/proj`, its own git repository, type-checked with `tsc -p .` (its own `tsconfig.json`, strict, `skipLibCheck`, only `src/` and `scripts/`) against the built packages through `examples/prisma-8-demo/node_modules`. Files:

- `package.json` scripts and `.github/workflows/ci.yml` as before (`--marker-only`, `jq -r .marker.storageHash`, and `jq -r .markerHash migrate.json` on a line without `--json`);
- `src/errors.ts`: `'CONTRACT.MARKER_MISSING'`, `'MIGRATION.MARKER_MISMATCH'`;
- `src/db.ts`: `postgres({ …, verifyMarker: false })`;
- `src/map.ts`: imports `db` from `./db.ts` (which imports `@prisma/orm-postgres`) and runs an ORM query; has its own `let currentMarker` local, `const marker: Pin`, and an exported `markerHash(pin)`;
- `src/list.ts`: imports `markerHash` from `./map.ts` and calls it;
- `scripts/deploy.ts`: runs `db migrate --json`; `const { marker, markerHash } = JSON.parse(stdout).envelope.result`; `const typed: PrismaSignature = result.perSpace[0].marker`; `const chosen = ok ? marker : other`; `execFileSync('prisma', [ 'db', 'verify', '--marker-only', '--json' ])` one element per line;
- `src/logging.ts`: `entry.scope === 'marker-verification'`;
- `src/adapter.ts`: imports `SqlControlAdapter` from `@prisma/orm-family-sql/family/control-adapter`; `type Readable = Pick<SqlControlAdapter<'postgres'>, 'readMarker'>`; `class LoggingAdapter implements Readable` with `async readMarker(driver, space)` calling `this.inner.readMarker(driver, space)`;
- `README.md` with the flag and "shown on the map as a marker".

Before the script, `tsc -p .`:

```
src/adapter.ts(4,53): error TS2344: Type '"readMarker"' does not satisfy the constraint 'keyof SqlControlAdapter<"postgres">'.
src/adapter.ts(11,23): error TS2339: Property 'readMarker' does not exist on type 'SqlControlAdapter<"postgres">'.
src/db.ts(9,3): error TS2353: Object literal may only specify known properties, and 'verifyMarker' does not exist in type …
exit 2
```

The script (copied into `.agents/skills/prisma-8/upgrading/app/upgrades/contract-signature-names/`):

```
$ node .agents/skills/prisma-8/upgrading/app/upgrades/contract-signature-names/scripts/contract-signature-names/contract-signature-names.ts .
.github/workflows/ci.yml
README.md
package.json
scripts/deploy.ts
src/adapter.ts
src/db.ts
src/errors.ts
src/logging.ts
exit 0
```

What it changed:

```
ci.yml:        verify --marker-only → --signature-only           (jq -r .markerHash on the next line unchanged)
README.md:     --marker-only → --signature-only                  ("as a marker" unchanged)
package.json:  --marker-only → --signature-only; jq .marker.storageHash → .signature.storageHash
deploy.ts:     const { marker, markerHash } = … → const { signature: marker, signatureHash: markerHash } = …
               result.perSpace[0].marker → result.perSpace[0].signature
               '--marker-only', (multi-line array) → '--signature-only',
               `ok ? marker : other` unchanged (correct: `marker` is now the local alias)
adapter.ts:    async readMarker(…) → async readSignature(…); this.inner.readMarker → this.inner.readSignature
               Pick<SqlControlAdapter<'postgres'>, 'readMarker'> unchanged
db.ts:         verifyMarker: false → verifyContractSignature: false
errors.ts:     both codes renamed
logging.ts:    'marker-verification' → 'contract-signature-verification'
map.ts, list.ts: unchanged (own currentMarker, marker, markerHash kept)
```

A second run printed nothing. After the script, `tsc -p .`:

```
src/adapter.ts(4,53): error TS2344: Type '"readMarker"' does not satisfy the constraint 'keyof SqlControlAdapter<"postgres">'.
src/adapter.ts(6,14): error TS2420: Class 'LoggingAdapter' incorrectly implements interface 'Readable'.
  Property 'readMarker' is missing in type 'LoggingAdapter' but required in type 'Readable'.
exit 2
```

**Finding:** the script renames the method but not the same name written as a string key in `Pick<SqlControlAdapter<'postgres'>, 'readMarker'>`, so the class no longer satisfies the type. The guide's second search lists `src/adapter.ts:4`, so a user following the guide finds it.

The guide's two searches, as written:

```
search 1:
scripts/deploy.ts:8:const { signature: marker, signatureHash: markerHash } = JSON.parse(stdout).envelope.result;
.github/workflows/ci.yml:11:          jq -r .markerHash migrate.json

search 2:
scripts/deploy.ts:8:const { signature: marker, signatureHash: markerHash } = …
scripts/deploy.ts:14:console.log(markerHash, typed.storageHash, chosen);
.github/workflows/ci.yml:11:          jq -r .markerHash migrate.json
src/adapter.ts:4:type Readable = Pick<SqlControlAdapter<'postgres'>, 'readMarker'>;
src/list.ts:1:import { markerHash, type Pin } from './map.ts';
src/list.ts:4:  return pins.map((pin) => markerHash(pin));
src/map.ts:11:  let currentMarker: Pin | undefined;
src/map.ts:13:  currentMarker = marker;
src/map.ts:14:  return currentMarker;
src/map.ts:17:export function markerHash(pin: Pin): string {
```

Both find what is left (`ci.yml` and `adapter.ts`); the `upgrading` exclusion keeps the guide's own text out. They also list the script's own aliases and the project's own names, which the user has to judge ("change each one that is Prisma's"). No `--marker-only` is left anywhere. After changing the two lines by hand (`'readMarker'` → `'readSignature'` in the `Pick`, `.markerHash` → `.signatureHash` in `ci.yml`), `tsc -p .` exits 0.

## Scenario 7 again — Pass

- `quickstart.md` line 112 now reads "initialised (`db init`) or signed (`db sign`), so its contract signature exists". Fixed.
- `migrations.md` line 155 now says `MIGRATION.SIGNATURE_NOT_IN_HISTORY` is "a warning `migration status` gives". Fixed.
- `migrations.md` line 14 now reads "call out target-specific imports, factories, transaction behavior and where each target keeps its contract signatures, where they diverge." The function-signature reading is gone, but "where each target keeps … , where they diverge" is clumsy.
- Error reference `CONTRACT.SIGNATURE_MISMATCH`: matches the new advice (`db migrate`, or `db update` under `reconcile`; `db sign` when only profile hashes differ, which I did not produce).
- Error reference `CONTRACT.SIGNATURE_READ_FAILED`: describes the grant advice, and says a role with no privilege at all "reads as a database with no signature". True to the behaviour seen.
- Error reference `MIGRATION.SIGNATURE_MISMATCH`: now describes the "already at the target" case, matching what scenario 3 saw in the first run.

## Not covered in the re-run

- Scenarios 2 and 5 (not asked).
- `CONTRACT.SIGNATURE_MISMATCH` with only the profile hash differing.
- MySQL, MariaDB and MongoDB.

# Re-run after 83c0cabed5

Scenario 3 (the changed parts), scenario 6 on a fresh project with more shapes, and `db sign --help`. No build was run (the coordinator said the build is current). The cluster was started as before and stopped at the end ("server stopped"). Fresh databases `qa8_*`; projects under `wip/qa/s4/q/`. Transcripts: `wip/qa/s4/q/s3.log`, `s6.log`, `help.log`.

Result: all three items pass. Scenario 6 needs three hand fixes the guide leads to, and its wording has two gaps.

## Scenario 3: `CONTRACT.SIGNATURE_MISMATCH` — Pass

The message, identical in all three cases (hashes differ):

```
✘ [CONTRACT.SIGNATURE_MISMATCH] The database is signed with a different contract
  why: The database's contract signature records contract 20f81b5c…, and this contract is 9c54bcdd…: the database has not been brought to this contract, or this contract is older than the database's.
→ If migrations on disk lead from the database's contract to this one and the database's change policy permits migrate, apply them with `prisma db migrate`.
→ If the database's change policy permits reconcile, change the database to this contract with `prisma db update`.
→ If this contract is older than the one the database is signed with, deploy the application with the newer contract instead of changing the database.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_MISMATCH
exit 4
```

Following each where it applies:

- **Migrations lead to the contract.** `qa8_s3m` brought to v1 with `db migrate --to 89b425ae… --no-advance-ref`; project contract v2. `db verify` gives the message above (database 89b425ae…, contract 20f81b5c…). First choice: `prisma db migrate` → applies `20261130T1115_add_name`, exit 0; `db verify` then exit 0.
- **No migration leads to the contract.** `qa8_s3a` at v2, project contract v4. Second choice: `prisma db update` → "Add column "age"", "Add column "bio"", "└─ signed with contract 9c54bcdd…", exit 0; `db verify` then exit 0.
- **The contract is older than the database's.** `qa8_s3a` now at v4, project contract v2. Third choice: run with the newer (v4) contract → `db verify` exit 0. Taking the first choice instead, `db migrate` is refused before any change with `MIGRATION.SIGNATURE_MISMATCH` and advises `db update --to 20f81b5c… --dry-run`, then `db update --to …`.

Wording a user may stumble on: the three choices are conditions the user has to decide, and the output gives no way to tell which holds. Both hashes are opaque, so "this contract is older than the one the database is signed with" cannot be judged from the message, and "If migrations on disk lead from the database's contract to this one" needs `prisma migration status` or `migration list`, which the message does not name. In the older-contract case the second choice (`db update`) also applies by its own condition and would move the database backwards.

## Scenario 3: `CONTRACT.SIGNATURE_READ_FAILED` — Pass

Role `qa8_ins`: `USAGE` on `prisma`, `INSERT` (no `SELECT`) on `prisma.signatures`:

```
$ prisma db verify
✘ [CONTRACT.SIGNATURE_READ_FAILED] Could not read the contract signature
  why: The role that runs this command may not read the table prisma.signatures, which records the contract signatures: permission denied for table signatures
→ Grant the role that runs this command SELECT on the table prisma.signatures, or run the command as a role that has it.
exit 2
```

Role `qa8_nouse`: `SELECT` on `prisma.signatures` and `prisma.config`, no `USAGE` on `prisma`:

```
$ prisma db verify
✘ [CONTRACT.SIGNATURE_READ_FAILED] Could not read the contract signature
  why: The role that runs this command may not read the table prisma.signatures, which records the contract signatures: permission denied for schema prisma
→ Grant the role that runs this command USAGE on the schema prisma, or run the command as a role that has it.
exit 2
```

`migration status` and `db sign` give the same for each role. Each names the grant the role lacks. Following them literally: `grant select on prisma.signatures to qa8_ins` and `grant usage on schema prisma to qa8_nouse` → `GRANT`; then `db verify` exit 0 and `migration status` "✔ Up to date" exit 0 for both roles.

## `db sign --help` — Pass

```
│  Exit codes: 0 = signed. 2 = the command could not run (unresolvable
│  contract reference, no emitted contract, unreachable database), or it
│  signed the database but could not write every ref.
│  4 = schema verification failed for a space, or its contract signature
│  changed while db sign ran; that space was not signed. Also 4 when a space
│  requires invariants its contract signature does not record; it is not
│  signed, and db migrate provides them.
```

The odd breaks are gone, and "contract signature" is used on first mention.

## Scenario 6 again — Pass, with hand fixes the guide leads to

Fresh project `q/s6/proj`: every file from the last run, plus:

- `scripts/report.ts` (runs `db migrate --json`): `interface Out { marker?: …; markerHash?: string }`, `const { marker }: Out = JSON.parse(…)…`, `spaces: Array<{ spaceId: string; marker: { storageHash: string } }>`, `spaces.map(({ marker }) => marker.storageHash)`;
- `src/adapter2.ts`: `type Reading = Pick<SqlControlAdapter<'postgres'>, 'readMarker' | 'markerLocation'>`, `class FixedAdapter implements Reading` with a field `markerLocation = 'app.signatures'` and an arrow member `readMarker = async () => null`;
- `src/verify-errors.ts`: imports `errorHashMismatch` from `@prisma/orm-framework/errors/execution` and `VERIFY_CODE_HASH_MISMATCH` from `@prisma/orm-framework/components/control`;
- `src/pins.ts` (imports a type from `@prisma/orm-framework/contract/types`): the project's own `interface Mine { readMarker(): string }`, `type MineReader = Pick<Mine, 'readMarker'>`, `pinKey()` returning `{ markerHash: … }`, and `reader = { readMarker: () => 'pin' }`;
- `src/pins-user.ts` (no Prisma import): reads `pinKey(1, 2).markerHash` and calls `reader.readMarker()`.

(My first `pins.ts` imported `Contract` from `@prisma/orm-postgres/static`, which does not export it; I corrected it before running the script.) Before the script, `tsc -p .` reported the expected old-name errors in `adapter.ts`, `adapter2.ts`, `db.ts` and `verify-errors.ts`.

The script changed 12 files; a second run changed nothing. Compared with the last run, it now also renames:

- the `Pick<SqlControlAdapter<'postgres'>, 'readMarker'>` key, and `'readMarker' | 'markerLocation'` with the field and arrow member in `adapter2.ts`;
- `errorHashMismatch` → `errorSignatureMismatch`, `VERIFY_CODE_HASH_MISMATCH` → `VERIFY_CODE_SIGNATURE_MISMATCH`;
- in `report.ts`: `Out.marker?` → `signature?`, `const { marker }: Out` → `const { signature: marker }: Out`, `({ marker }) =>` → `({ signature: marker }) =>`;
- in `pins.ts`, the project's own `readMarker` (interface member, `Pick` key, object key) and `markerHash` key, as the guide's new section says it will.

It left `map.ts` and `list.ts` (own `currentMarker`, `markerHash` function), `pins-user.ts`, and the `ci.yml` `jq .markerHash` line alone.

After the script, `tsc -p .`:

```
scripts/report.ts(12,30): error TS2339: Property 'signature' does not exist on type '{ spaceId: string; marker: { storageHash: string; }; }'.
src/pins-user.ts(3,41): error TS2339: Property 'markerHash' does not exist on type '{ signatureHash: string; contract: ContractSignatureRecord | undefined; }'.
src/pins-user.ts(4,37): error TS2339: Property 'readMarker' does not exist on type 'MineReader'.
exit 2
```

Findings:

1. **`report.ts` was changed inconsistently.** The destructuring `({ marker }) =>` became `({ signature: marker }) =>`, but the element type it reads, `{ spaceId: string; marker: {…} }` on the line above, kept `marker:`. The interface `Out` got `signature?` but kept `markerHash?`. The guide says that in a file that runs a command with `--json`, "every `.marker`, `marker:` key, `'marker'` string and destructured `marker` is renamed". The type-literal key `marker:` was not. `tsc` catches the first; the stale `Out.markerHash?` would only read `undefined` at run time if used. The guide's first search lists the two destructurings but not the `marker:` type key; the second lists `Out.markerHash?`.
2. **`pins-user.ts` breaks, as the guide now warns.** "Names of your own that match Prisma's" says the own `{ markerHash: … }` and members are renamed and to "revert the rename, or rename the other file to match". The second search lists both `pins-user.ts` lines. Following it literally works.
3. **The guide's section points at "the guide's table" for which names are at risk, but the table does not list most of them.** It says "a member, key or property read whose name is in the guide's table is renamed whoever owns it: your own `{ markerHash: … }`, `pin.currentMarker` or `updateMarker() {}`". The table lists `readMarker`, `readAllMarkers`, `skipMarker`, `verifyMarker`, `VerifyMarkerOption` and the `--json` field `markerHash`, but not `currentMarker`, `updateMarker`, `markerLocation`, `errorHashMismatch` or `VERIFY_CODE_HASH_MISMATCH`. Those appear only inside the second search's pattern. The guide never says what `errorHashMismatch`, `VERIFY_CODE_HASH_MISMATCH` and `markerLocation` became; only the script's diff shows it.

Following the guide by hand: reverted `src/pins.ts` (its own names cross into `pins-user.ts`), changed `report.ts`'s element type `marker:` → `signature:` and `markerHash?` → `signatureHash?`, and `ci.yml`'s `jq -r .markerHash` → `.signatureHash`. Then `tsc -p .` exits 0.

So the instructions can be followed literally to a project that type-checks, with three hand fixes, each found by `tsc` or by the guide's searches.

## Not covered in this re-run

- `CONTRACT.SIGNATURE_MISMATCH` when only the profile hash differs (the `db sign` advice).
- A role with no privilege at all on `prisma.signatures` (not asked; last run it still read as `CONTRACT.SIGNATURE_MISSING`).
- `.tsx`/`.jsx` files and template literals, which the guide now warns about.
