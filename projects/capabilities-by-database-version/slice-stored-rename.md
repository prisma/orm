# Slice: the stored field is `requiredCapabilities`, and each key names its provider

Agreed in discussion with the operator on 2026-11-27, and the handling of old contracts on 2026-11-28; both are our current best judgment, open to challenge with evidence. Needed before `8.0`, because it changes what `contract.json` contains. This brief is our best effort: the purpose is fixed, the mechanism is open. Check it against the code and the docs as you go. If the code shows a simpler or more correct way, do that and say why; if you believe part of it is wrong, stop and report with your evidence rather than build it.

## Purpose

Two problems remain after prisma/orm#31218:

1. **The stored field has the wrong name.** `contract.json` stores what a contract requires as `capabilities`, which reads as what the contract can do. The authoring input is already `requiredCapabilities`.
2. **Signing cannot tell a database capability it does not know from a connection capability.** Today's prefixes say whose vocabulary a key belongs to (`sql.` is shared by the SQL targets, `postgres.` is PostgreSQL's), not who provides it. So signing checks only the keys its table of versions names, and a key from a newer release, or a typo, is signed unchecked and left for the client.

After this slice, each key is prefixed by its expected provider: `db.` for the database, `conn.` for the connection. Signing refuses any `db.` key its table does not know, and the client checks only `conn.` keys against its connection.

## What changes

### The stored contract

```json
"requiredCapabilities": {
  "db": { "returning": true, "lateral": true, "distinctOn": true },
  "conn": { "interactiveTransactions": true }
}
```

- The top-level field `capabilities` becomes `requiredCapabilities`, in `contract.json`, in `contract.d.ts`, in the contract's TypeScript type (`ContractBase` in `packages/1-framework/0-foundation/contract`), in canonicalization and in hashing. It keeps its shape: flags grouped by namespace. The framework treats the namespaces as data and must not learn the words `db` or `conn`.
- Every key moves to `db.` or `conn.`. On PostgreSQL every key in the target's table becomes `db.<flag>` (`sql.returning` becomes `db.returning`, `postgres.distinctOn` becomes `db.distinctOn`), and `sql.interactiveTransactions` becomes `conn.interactiveTransactions`. MySQL, MariaDB and SQLite share the `sql.` keys and change in the same pull request: their adapter's fixed list moves to the same two prefixes, with `interactiveTransactions` under `conn`. MongoDB declares none.
- Where today's code reads the `sql` namespace for a fact that is the database's (the three keys that choose how includes load, `returning`, the lock options, and so on), it reads `db`. Where it reads `sql.interactiveTransactions`, it reads `conn.interactiveTransactions`.
- Component descriptors keep the name `capabilities`: a provider *provides* capabilities. Only their keys change.
- What the author writes changes with the keys: `postgres15` to `postgres18` and `postgresDriver` list `db.` and `conn.` keys. Messages print the new keys.

### Signing and the client

- Signing checks every `db.` key. A `db.` key the target's table does not name is refused, as "unrecognized database capabilities" that no known version provides. Wording follows the two message forms in [ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) and the terms in [terminology-review.md](terminology-review.md): a contract *requires*, a database version or connection *provides*. Decide where it is rendered by following how `databaseCapabilitiesNotProvided` returns findings as data; if a new kind of finding needs framework vocabulary, stop and report.
- The client checks only `conn.` keys against what its driver and adapter provide, at type level and when it is created. A key in neither namespace is refused where the contract is written (the existing check that each entry is a capability key gets stricter: `db.<flag>` or `conn.<flag>`).
- `databaseCapabilities` on the SQL runtime target descriptor existed only so the client could tell the database's keys from the rest. If the prefix makes it unnecessary, remove it; if something else still needs it, keep it and say what.

### Contracts written before the rename

Decided in discussion on 2026-11-28: a reader does not convert a contract written before the rename. The release candidate user rewrites their files once, with the one-time upgrade script that the hash change (prisma/orm#31203) already makes them run. Converting on read was rejected for two reasons. It would put a second migration of the stored format into the readers, beside the script. And re-prefixing the keys needs each target's knowledge of which capability is the database's, which the framework's format reader must not have.

What follows:

- **The upgrade script.** Extend the pending script on #31203, `upgrade-instructions/pending/contract-hash-inputs/{app,extension}/scripts/contract-hash-inputs/contract-hash-inputs.ts` (two identical copies), and its `instructions.md`. Do not add a second script. For every `contract.json` and every migration snapshot (`migrations/**/contract.json`), it renames `capabilities` to `requiredCapabilities` and re-prefixes the keys: `sql.interactiveTransactions` becomes `conn.interactiveTransactions`, and every other `sql.` and `postgres.` key becomes `db.`. On PostgreSQL it drops the nine retired keys. It then computes the profile hash from the renamed list, as it already does. The instructions keep the order the hash change set: run the script, then `prisma contract emit`. The script rewrites the emitted contract too, so either order works. A snapshot cannot be emitted again, so the script is the only thing that fixes one.
- **A file that was not rewritten is refused clearly.** Format 1's readers already refuse a top-level key they do not define (the SQL validator in `packages/2-sql-family/1-core/contract/src/validators.ts`). A contract with `capabilities` and no `requiredCapabilities` gets a message that says it was written by an earlier release, in a format this release no longer reads, and links the error reference entry for `CONTRACT.VALIDATION_FAILED`, which says how to run the upgrade script. No command runs the script, and the guide that holds it is named only when the release is cut, so the message links the stable entry instead. It does not get a bare "unknown field". Put the check in the family's validator, not the framework.
- **The stopgap for an old `contract.json` goes now.** Retired keys and `transaction()` for a contract that lists one existed so that a release candidate's `contract.json` kept working. Such a file is now refused before the client sees it, so they protect nothing. Remove `retiredCapabilities`, everything that reads it, and the refusal of a retired key in a written list. Keep the script's list of retired keys, because the script needs it. Remove each removed piece from the plan's list for `8.0`.
- **`test/e2e/framework/test/release-candidate-project.test.ts` changes its promise.** The fixtures stay byte for byte as the tag wrote them. The test proves the following. The project's source still emits, with the default-list warning and the new keys. The emitted contract creates a client that runs a query and `transaction()`. The old `contract.json` is refused with the message above. The upgrade script, run on the fixtures' copy, rewrites the old `contract.json` and a snapshot into files the reader accepts. The old `contract.d.ts` no longer needs to type-check, because the user emits it again.
- **The source-side stopgap stays until `8.0`.** A contract source that does not list `requiredCapabilities` gets the default list and the warning, now with the new keys.

## As built

The first build refused an unknown `db.` key when the contract was read, and left signing to skip it. That split one rule into two mechanisms and used wording the operator had rejected, so it was removed: signing refuses it, as this brief says, with a finding of its own in the framework's list of findings.

The operator agreed on 2026-11-29 to three framework changes beyond the field rename: the new finding for capabilities no known version provides; extensions removed from the capability merges of emit and the control stack; and extension descriptor and pack types that cannot declare capabilities. The last goes slightly beyond what the design needs, and is kept because it makes the rule that extensions declare no capabilities a compile error instead of a convention. Review then found that the CLI's sentence for a refused database (`databaseRefusedWhy`, in the framework's CLI) said the commands are refused "until the database provides" the capabilities, which is false for a capability no version provides; its wording was corrected, with no change to behaviour. A later review asked for the sentence to name the refusal and the spaces it is for, so the CLI's helper now returns the names of the spaces that refuse the database (`spacesRefusingDatabase`, replacing `databaseRefusedInRun`), and `databaseRefusedWhy` names the `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` refusal and those spaces.

## Order with other work

- After prisma/orm#31203 (contract hash rules) and prisma/orm#31200 (format versions of stored files): both change `packages/1-framework/0-foundation/contract` hashing, canonicalization or the contract's schema. Agreed with their session (alexvanhalen-55) on 2026-11-28: #31200, then #31203, then this, all before the next release candidate, so release candidate users rewrite their files and sign their databases once. The branch is built on #31203's branch (`ga-compat-hashes`, which contains #31200) merged with `main`, and moves onto `main` when #31203 merges. Do not edit what #31203 changes except where the rename requires it.
- The exports work (gilderoy-93) moves the PostgreSQL runtime class and `validatePostgresContract` and touches the `api.txt` and `api-breaks.json` of `orm-postgres`, `orm-target-postgres`, `orm-family-sql` and `orm-extension-supabase`. Merge after it where you can; recompute break-record fingerprints for any export this slice renames.

## Docs and records

Updated in place, by the orchestrator unless the brief to an implementer says otherwise: ADR 335 (the stored field, the prefixes, signing of unknown `db.` keys, and its Consequences bullet that announced this), ADR 004 if it names the field, `docs/reference/capabilities.md` (every key, the namespace section, "A capability key is immutable once published" gets the note that the prefixes changed before `8.0`), the glossary entry "Capability", the Data Contract and Adapters & Targets subsystem docs, the error reference, the upgrade instructions and upgrade skill, and [psl-syntax-design.md](psl-syntax-design.md). ADR 332 (on #31203) no longer says when capability lists may change; it points to ADR 335 for that rule. #31203 also changes the profile-hash link in ADR 335's Consequences bullet "A supported version's list does not change within a major version" from ADR 004 to ADR 332, so edit that bullet on top of #31203's version. ADR 335 must also say that the fixed list each MySQL, MariaDB and SQLite adapter declares (its `descriptor-meta.ts`) does not change within a major version either: emit writes that list into the contract, so a change in a minor release would change the profile hash of every such contract on its next emit and stop every database's contract signature from matching. No record says this since ADR 332 left capability lists to ADR 335. Add it to the "Other targets" bullet, and pin each adapter's list with a test as the PostgreSQL lists are.

## Rules for the work

- Tests first. Read `CLAUDE.md` and `.agents/rules/`. No `any`, no bare `as`, no comments where code can say it, no hard-wrapped markdown.
- The framework change is a rename of a field the framework already defines, which the operator decided. Nothing else under `packages/1-framework` changes without asking first.
- **This machine is shared by many agent sessions in two accounts, and it crashed on 2026-11-26 when several ran heavy commands at once.** Every build, install, typecheck, lint, `api:*` command and test runs as `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. Never run a whole test suite or a whole-repository check, and never run one in a loop: run the test files you touch, plus typecheck and lint of the packages you touch. `pnpm build`, `pnpm fixtures:emit` and `pnpm api:update` are each allowed once at the end, under the lock. Save long output under `wip/`, never `/tmp`.
- Stay inside this worktree. Do not push. Commit in small steps with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`, staging files by name.
