# Manual QA run, 2026-12-01: a role without the grant is told so

Branch `pg-signatures-grant` at `bc0547763b`. The change: on PostgreSQL, Prisma checks that its own tables exist through `pg_catalog` instead of `information_schema`, so a role that may not read `prisma.signatures` or `prisma.ledger` is told which grant it lacks, where it used to be told the database was unsigned or had no applied migrations.

Result: all four scenarios pass. In every case the advice was right, and following it literally fixed the command. One wording finding: the `prisma.ledger` error's summary says "Could not read the contract signature".

| Scenario | Result |
| --- | --- |
| 1. No privilege on any of Prisma's tables, `db verify` | Pass. `CONTRACT.SIGNATURE_READ_FAILED` naming `SELECT on the table prisma.signatures`; granting it makes `db verify` pass |
| 2. `SELECT` on `prisma.signatures` only, `migration status` and `migration log` | Pass, with a wording finding. Both name `prisma.ledger` and the grant; granting it makes both work |
| 3. No `USAGE` on schema `prisma`, `db verify` | Pass. Advice names `USAGE on the schema prisma`; after that grant, the next run names `SELECT` on `prisma.signatures`; after that, it passes |
| 4. The owner | Pass. Signed and fresh databases behave as before |

## Setup

- **Build:** the adapter's `dist` predated the ledger commit, so `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm build`, once. Exit 0, 103 of 103 tasks, 66 from cache (log `wip/qa/grant/build.log`). The new ledger wording was then in `dist`.
- **CLI:** `./node_modules/.bin/prisma` through `mise exec --`, in `wip/qa/grant/proj`, a copy of slice 4's `wip/qa/s4/r/s3` (contract v2, migrations `20261130T1115_initial` and `20261130T1115_add_name`, `node_modules` linked to `examples/prisma-8-demo/node_modules`). The helper is `wip/qa/grant/lib.sh`; the transcript is `wip/qa/grant/run.log`.
- **Database server:** the cluster at `wip/qa/pgdata` (Homebrew PostgreSQL 17), started with `pg_ctl -D wip/qa/pgdata -l wip/qa/grant/pg.log -o "-p 55433 -c unix_socket_directories=''" start`. It refused to start without `LC_ALL` set ("postmaster became multithreaded during startup"), so I started it with `LC_ALL=en_US.UTF-8`.
- **Database:** `qa9_a`, brought up as `postgres` with `prisma db migrate` (2 migrations, signed at `20f81b5c…`). Login roles `qa9_none`, `qa9_sig` and `qa9_nouse`, each with a password, `CONNECT` on `qa9_a`, `USAGE` on `public` and `SELECT` on `public."User"`. The cluster's `pg_hba.conf` is `trust`, so the password was sent but not checked.
- **Clean-up:** dropped `qa9_a`, `qa9_owner`, `qa9_e` and the three roles, then `pg_ctl … stop` ("server stopped"; `status` then says "no server running"). The 35 earlier `qa*` databases and roles are untouched.

## Scenario 1: no privilege on any of Prisma's tables — Pass

Role `qa9_none`: `USAGE` on `prisma`, no privilege on any table in it.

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

$ prisma db verify --json
{"kind":"result","envelope":{"ok":false,"commandId":"db.verify","error":{"code":"CONTRACT.SIGNATURE_READ_FAILED","severity":"error","summary":"Could not read the contract signature","why":"The role that runs this command may not read the table prisma.signatures, which records the contract signatures: permission denied for table signatures","nextActions":[{"kind":"user-choice","label":"Grant the role that runs this command SELECT on the table prisma.signatures, or run the command as a role that has it."}],"meta":{"space":"app"},"docsUrl":"…/CONTRACT.SIGNATURE_READ_FAILED"},"diagnostics":[],"nextActions":[…same…]},…}
exit 2
```

Slice 4's run got `CONTRACT.SIGNATURE_MISSING` "Database not signed" here. Following the advice: `grant select on prisma.signatures to qa9_none` → `GRANT`, then:

```
$ prisma db verify
…
✔ The database's contract signature and schema match the contract
exit 0
```

The advice was right and enough for `db verify`. The same role then ran `migration status`: before the grant it got the `prisma.signatures` error; after it, the `prisma.ledger` error of scenario 2. So a role with nothing needs two rounds, one grant each, to get `migration status` working. Each message is correct; neither says the other table will be needed.

A limited role on an empty database (`qa9_e`, no `prisma` schema) still gets `CONTRACT.SIGNATURE_MISSING` from `db verify` and "No migrations have been applied to this database." from `migration log`, as it should.

## Scenario 2: `SELECT` on `prisma.signatures` only — Pass, with a wording finding

Role `qa9_sig`: `USAGE` on `prisma`, `SELECT` on `prisma.signatures`.

```
$ prisma migration status
✘ [CONTRACT.SIGNATURE_READ_FAILED] Could not read the contract signature
  why: The role that runs this command may not read the table prisma.ledger, which records the migrations applied to the database: permission denied for table ledger
→ Grant the role that runs this command SELECT on the table prisma.ledger, or run the command as a role that has it.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_READ_FAILED
exit 2

$ prisma migration log
(the same four lines)
exit 2
```

`--json` of each carries the same code, `why` and one `user-choice` next action. `meta.space` is `"app"` for `migration status` and `"*"` for `migration log`.

Following the advice: `grant select on prisma.ledger to qa9_sig` → `GRANT`, then:

```
$ prisma migration status
…
○   20f81b5  @contract @db (db)
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops  ✓ applied
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops  ✓ applied
○   ∅

✔ Up to date
exit 0

$ prisma migration log
…
Applied at                  Migration               Change             Ops
2026-12-01 12:01:28 +11:00  20261130T1115_add_name  89b425a → 20f81b5  1 ops
2026-12-01 12:01:28 +11:00  20261130T1115_initial   ∅ → 89b425a        3 ops
exit 0
```

The advice was right and enough.

Wording a user may stumble on:

- **The summary says "Could not read the contract signature" when the table that could not be read is `prisma.ledger`.** The `why` and the advice below it are exact, but a user who reads only the headline, or a tool reading `summary`, is told the signature was the problem, and the signature read had just succeeded. The error reference says so ("The summary still says …"), which documents it but does not help the user at the terminal. "Could not read Prisma's records in the database" or a summary per table would fit both.
- `meta.space` is `"*"` for `migration log`, a value the user never sees elsewhere.

## Scenario 3: no `USAGE` on schema `prisma` — Pass

Role `qa9_nouse`: no privilege on schema `prisma` at all.

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying contract signature...
✘ Verifying contract signature...
✘ [CONTRACT.SIGNATURE_READ_FAILED] Could not read the contract signature
  why: The role that runs this command may not read the table prisma.signatures, which records the contract signatures: permission denied for schema prisma
→ Grant the role that runs this command USAGE on the schema prisma, or run the command as a role that has it.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_READ_FAILED
exit 2
```

`--json` is the same, with the `USAGE` next action. Following it: `grant usage on schema prisma to qa9_nouse` → `GRANT`, then:

```
$ prisma db verify
…
✘ [CONTRACT.SIGNATURE_READ_FAILED] Could not read the contract signature
  why: The role that runs this command may not read the table prisma.signatures, which records the contract signatures: permission denied for table signatures
→ Grant the role that runs this command SELECT on the table prisma.signatures, or run the command as a role that has it.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.SIGNATURE_READ_FAILED
exit 2
```

Then `grant select on prisma.signatures to qa9_nouse` → `GRANT`, and `db verify` exits 0.

The advice was right each time, but not enough on its own: PostgreSQL reports only the schema refusal, so the user learns about the table grant on the next run. The code would name both grants only when it cannot tell which the server refused. A user fixing a role by hand will likely grant both after the second run; a user scripting it from the first message will loop once.

## Scenario 4: the owner — Pass

As `postgres` on `qa9_a`: `db verify` (exit 0, "The database's contract signature and schema match the contract"), `db verify --signature-only` (exit 0), `migration status` (both "✓ applied", "Up to date"), `migration log` (two rows), `db sign` ("unchanged"), as before.

As `postgres` on a fresh empty database `qa9_owner`: `db verify` gives `CONTRACT.SIGNATURE_MISSING` "Database not signed" (exit 4); `migration status` shows both migrations pending with the `CONTRACT.SIGNATURE_MISSING` notice (exit 0); `migration log` says "No migrations have been applied to this database." (exit 0); `db migrate` applies both and `db verify` then passes. So the catalogue check still reads an absent table as absent.

## Not covered

- `db migrate`, `db sign` and `db update` as the limited roles.
- The application's own check on first use (`verifyContractSignature`) as a limited role.
- A role whose `SELECT` on `prisma.ledger` is missing but on `prisma.signatures` is present, running `db migrate` (it reads the ledger too).
- Other targets; the change is PostgreSQL only.
