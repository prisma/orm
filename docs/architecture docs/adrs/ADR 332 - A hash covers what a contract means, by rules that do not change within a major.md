---
type: ADR
title: "A hash covers what a contract means, by rules that do not change within a major"
description: "Each hash covers one section of the contract: the storage hash `storage`, the profile hash `requiredCapabilities`, the execution hash `execution`. Target, family and format version are in none. The rules for computing them don't change within a major version, also for families and targets built elsewhere. A mistake in them waits for the next major version."
x-belongs-to: "/design/subjects/data-contract.md"
x-concerns:
  - "/design/subjects/migrations.md"
  - "/oss/versioning.md"
---

# ADR 332 — A hash covers what a contract means, by rules that do not change within a major

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-11-24
**Domain:** Contract & Schema, Migration System
**Supersedes:** the lists of hash inputs in [ADR 004](ADR%20004%20-%20Storage%20Hash%20vs%20Profile%20Hash.md) ("What contributes to storageHash" and "What contributes to profileHash")

## At a glance

A contract's storage hash identifies the database it describes. Storage hashes appear in five kinds of place, in the project and in the database:

```text
prisma/contract.json                                     "storageHash": "6a0532b8…"
migrations/app/20261124T0900_add_phone/migration.json    "from": "09807bbe…", "to": "6a0532b8…"
migrations/snapshots/6a0532b8…/contract.json             a copy of the contract, saved under its hash
migrations/app/refs/production.json                      "hash": "6a0532b8…"
the database's contract signature                                    storage hash 6a0532b8…
```

Migrations are chained by it: one starts at the hash where the previous one ends. The database's **signature**, a record Prisma keeps in the database, says which contract the database matches. If a release of Prisma computed a different hash for the same contract, every one of those places would stop agreeing at once, and the user could repair that only by hand.

So the hash is computed from a small, fixed input. The storage hash is the SHA-256 of this, with its keys sorted:

```json
{
  "storage": { "...": "the contract's storage section, in its family's normal form" }
}
```

and the rules that compute it do not change from `8.0.0` to the last `8.x` release. With [the compatibility policy](../../oss/versioning.md#what-stays-compatible), which keeps what a release writes for a source the same within a major, a team that upgrades within Prisma 8 and changes nothing else gets the same hashes, its database still matches, and none of its files changes.

## Decision

**1. Each hash covers one section of the contract, and nothing else.**

| Hash | Covers | Tells Prisma |
| --- | --- | --- |
| Storage hash | `storage`, in its family's normal form | Which contract a database matches; where each migration starts and ends; the name of each saved copy |
| Profile hash | the sorted list of capability keys in `requiredCapabilities` | Which features the contract requires of the database and the connection, such as `RETURNING` |
| Execution hash | `execution` | Which defaults the client applies when it writes rows, such as an `id` it generates |

The input keeps the section's key (`{ "storage": … }`, not the section alone), so the three hashes of an empty section differ from each other. A **family** is a kind of database Prisma supports (SQL or MongoDB), and a **target** is one database in it (such as PostgreSQL). Neither is in a hash, so the same `storage` gives the same storage hash under any target of its family. The family's **normal form** of `storage` leaves out the fields the family defines as defaults and orders the lists whose order means nothing; [ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md) gives the full computation. Nothing else in the file enters a hash, not even its `formatVersion` ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).

**2. Within a major version, the rules that compute the hashes do not change.** Given the same `storage`, `requiredCapabilities` and `execution`, every release of the major computes the same three hashes. The rules include the framework's steps and each family's normal form, and they bind families and targets built outside this repository too.

What is frozen is the step from a contract to its hashes, not what a release writes for a contract source. A release that writes different `storage` for a source, for example to fix how it reads a Prisma schema, gives that contract a new storage hash; [the compatibility policy](../../oss/versioning.md#what-stays-compatible), not this record, says when a release may do that.

A later format version within the major may change how a stored file is laid out, but not what its sections hold once converted to the newest layout. Prisma checks a stored contract by converting it and then hashing it, so a layout change that altered the sections would change its hash.

**3. What the `requiredCapabilities` section lists belongs to [ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md).** This record says only that the profile hash covers it, as the list sorted and without duplicates, so two lists that name the same keys in another order have the same hash.

## Why

**Why freeze the rules.** The listing above is the reason. A changed rule changes the hash of every existing contract, so the user's next `contract emit` would write a hash that no migration ends at, no saved copy is named by and no contract signature records. Prisma would report every database as not matching, and would find no migration path from any database to its contract.

**Why each hash covers only its own section.** A hash that also covered other parts of the file would change whenever they did. If the storage hash covered the file's format version, the first change to the file format would change every storage hash; if it covered `meta`, adding a field there would. A hash that covers exactly what it identifies changes only when that does.

**Why the target and the family are not in a hash.** Prisma only ever compares a hash with another hash from the same project, or from an extension the project declares: the contract with the database's signature, a migration's `from` and `to`, the name of a saved copy, a ref. An extension's head ref and migrations are hashed in the extension's own project and compared with that extension's signature row in the application's database, but Prisma checks that the extension is for the project's target before it compares them. A project has one target, set in its config and written in `contract.json`, so the target in a hash would change no comparison Prisma makes. Its one effect would be to make every storage hash unreachable when a project moves to another target that writes the same `storage`, such as from MySQL to MariaDB, which share the `mysql/` type names: the signature would stop matching and no migration would end at the new hash. Without it, such a project keeps its storage hashes, and with them its migrations, snapshots and refs. Its profile hash changes when the capabilities differ, as they do from MySQL to MariaDB, so each database is signed again with `prisma db sign`, as for any change to the capability list (Consequences). Two contracts whose `storage` is the same describe the same database shape; anything a target means that `storage` does not show would be a defect in `storage`. A contract used with the wrong target is refused by checks that compare the targets themselves:

- the commands that load the contract spaces (`db sign`, `db init`, `db update`, `db migrate`, `db verify`, `migration plan`, `migration status` and the others) refuse an application contract for another target than the config's with `CONTRACT.TARGET_MISMATCH`, and so does the signature check of `db verify`;
- the same commands refuse an extension, or an extension's contract, for another target with `MIGRATION.CONTRACT_SPACE_VIOLATION`;
- a migration file run on its own under a config for another target throws `MIGRATION.TARGET_MISMATCH`;
- the runtime throws `RUNTIME.CONTRACT_TARGET_MISMATCH`.

A saved copy of a contract is named by its storage hash, so it identifies only its `storage`; [ADR 240](ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md) says how the store keeps an extension's head copy in step with the installed extension. The family follows from the target, so it adds nothing either.

## How the freeze is held

- **The rules.** Each family keeps saved contracts and their expected hashes, written as literals, in `hash-rules.fixed-answers.test.ts`. Every release must compute those hashes. Changing an expected hash there is changing the rules.
- **What a release writes.** CI emits the repository's fixtures and examples again and compares them with the committed files (`pnpm fixtures:check`). A change to what a release writes for an unchanged source shows in the pull request's diff: if the hashes moved and the sections did not, the rules changed; if the sections moved, the compatibility policy decides.
- **Families and targets built outside this repository** run the same test with a function Prisma publishes. They emit a few contracts that use every default their normal form leaves out and every list it orders, write down the hashes, and check them in their own test suite:

  ```ts
  import { normalizeSqlStorage } from '@prisma/orm-family-sql/contract/normal-form';
  import { assertContractHashes } from '@prisma/orm-framework/contract/hashing';

  assertContractHashes({
    contracts: [
      {
        name: 'a table with every kind of index',
        contract: savedContract, // a parsed contract.json the target emitted
        storageHash: '1f5b83bc…', // 64 lowercase hexadecimal digits
        profileHash: 'acce1918…',
        executionHash: '5fef4d20…',
      },
    ],
    normalizeStorage: normalizeSqlStorage, // a SQL target passes its family's normal form
  });
  ```

  It throws `CONTRACT.HASH_MISMATCH`, naming each contract and hash that differs.

## Consequences

- **An upgrade within a major changes no hash,** so it needs no change to a user's files or databases.
- **A contract's hashes change when its author changes the contract.** A new column gives a new storage hash and arrives with a migration, which writes the new hashes into the contract signature when it is applied. A change to the capabilities a contract lists gives a new profile hash and no migration, so the author signs each database again with `prisma db sign`, which checks the database and writes the signature, or runs `prisma db update` where the database allows it.
- **Some fixes wait for the next major,** because each would change hashes already recorded: a mistake in the hashing rules, even one that gives two different contracts the same hash; and a family starting to leave out a field that existing contracts write. A field added for a new feature, which no existing contract holds, may have its default left out from the start.
- **Two targets may write the same `storage` only if each accepts the migrations the other plans.** A project that moves between them keeps its migrations, and `db migrate` applies them to the new target: after a move from MySQL to MariaDB, a new MariaDB database is built by SQL the MySQL planner wrote. That holds in this repository because MariaDB uses MySQL's planner. A target built outside this repository that writes another target's `storage` takes on the same rule, as it does the rule that `storage` shows everything the target means.
- **The execution hash is recorded only in files,** never in a database, and nothing compares it apart from the fixed-hash test. It is frozen with the others so that an upgrade leaves no file holding a value a new emit would not write.
- **Moving a project from one set of hash rules to another is outside the migration system,** which never changes a recorded hash. When it happens, at a major version, the upgrade instructions do it: a script rewrites the hashes in the project's files, and each database is signed again. `prisma db sign --force` exists for this. A database whose change policy allows only migrations refuses `db sign` ([ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)); `--force` overrides that one refusal, still checks that the database matches the contract, changes no schema and keeps the database's policies. No error or advice offers it, unless the user gave the flag in the command that is repeated. Upgrade instructions do, and so does the skill for a changed list of capabilities, because each database then has to be signed again (above). `db migrate` does that only when it applies a migration, so a database that allows only migrations has no other way as long as none is pending.
- **After such a move, a database's ledger keeps the old migration hashes.** The ledger is the database's record of each migration applied to it, by the migration's own hash, and a migration's hash covers the storage hashes it starts and ends at. `prisma migration status` matches the ledger against the files, so it no longer shows the earlier migrations as applied. Nothing else decides anything from the ledger: `prisma db migrate` works from the signature, so it applies nothing again and refuses nothing.

## Alternatives considered

- **Compute each hash from the whole contract with every other section emptied, and with the format version included.** Rejected: renaming the format version field, or adding any top-level section, would change every hash, although neither changes what the contract means.
- **Have the framework leave out every `false`, empty array and empty object, with a list of paths where they are kept.** Rejected: the framework cannot know which of those values are defaults. Where the list is incomplete, two different contracts share a hash and the written contract loses what its author wrote ([ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md)).
- **Include the family and the target in each hash.** Rejected: no comparison Prisma makes is between hashes of two targets, so they would tell no two contracts apart that Prisma needs to tell apart, and moving a project to another target with the same `storage` would leave every hash it has recorded unreachable. The explicit target checks catch a contract used with the wrong target.
- **Hash the file as written, by the rules of its format version.** Rejected: the hash would change as soon as a later format version laid out `storage` differently.
- **Record which version of the rules produced a hash, and support several.** Rejected: a project would hold hashes computed two ways, and every comparison would have to compute the hash again by the older rules, which every later release would have to keep.
- **Let the rules change in a minor release, with a command that rewrites hashes.** Rejected: every user would run it in every project and sign every database again, for an upgrade that changed nothing they wrote.
- **Have `prisma db migrate` write the contract signature when only the profile hash differs.** Rejected: a deploy that applies nothing would then change what a production database's signature records. Signing is the step that records a new profile hash when nothing is applied, and it stays a step someone chooses to run.
