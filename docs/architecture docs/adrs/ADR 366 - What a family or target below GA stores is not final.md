---
type: ADR
title: "What a family or target below GA stores is not final"
description: "What only a family or target below GA writes into a stored file becomes final when it is GA. For a file written before that, a release may change the format without a new version, if an earlier release refuses the changed file or reads it with the same meaning, and a later one reads earlier files with the same meaning, except to correct a defect. Advice may be to correct a migration that a database has applied, where a new one cannot help."
x-belongs-to: "/oss/versioning.md"
x-presents: [POS-94643, POS-82869, POS-64936, POS-21359]
x-concerns:
  - "/design/subjects/data-contract.md"
  - "/design/subjects/migrations.md"
---

# ADR 366 — What a family or target below GA stores is not final

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Versions and support](../../oss/versioning.md). <!-- recall -->

**Status:** Accepted

## Decision

From `8.0.0`, the format of the files Prisma stores in a repository is final: any change to it is a new format version ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).[^POS-29825] That holds for what the framework writes, and for what a family or target writes that is [Generally Available (GA)](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md). What only a family or target below GA writes becomes final when that family or target is GA.[^POS-94643] For a file written before that:

[^POS-29825]: **POS-29825.** Any change to the format of a stored file must be a new format version. *Applies to:* contract, snapshot, migration and ref files that a release from 8.0.0 on writes, except what only a family or target below GA writes.
[^POS-94643]: **POS-94643.** The format of what a family or target below GA writes becomes final when that family or target is GA. *Applies to:* what only that family or target writes into a contract, snapshot, migration or ref file.

1. **A release may change the format without a new format version,** if an earlier release refuses the changed file or reads it with the same meaning, and a later release reads an earlier file with the same meaning.[^POS-82869] [^POS-64936] The only exception to both conditions is the correction of a defect, which is a reading that contradicts our documentation or the database.[^POS-20609]
2. **Our advice may be to correct a migration that a database has applied,** which gives it a new hash, where a new migration cannot help.[^POS-21359] The advice says what that costs.[^POS-34985]

[^POS-82869]: **POS-82869.** A release may change the format of a stored file without a new format version only if an earlier release refuses the changed file or reads it with the same meaning. *Applies to:* what only a family or target below GA writes into a contract, snapshot, migration or ref file, in a file written before that family or target is GA, except to correct a defect.
[^POS-64936]: **POS-64936.** A later release must read an earlier file with the same meaning. *Applies to:* what only a family or target below GA writes into a contract, snapshot, migration or ref file, in a file written before that family or target is GA, except to correct a defect.
[^POS-20609]: **POS-20609.** A release may read or write a stored text with another meaning only to correct a defect, which is a reading that contradicts our documentation or the database. *Applies to:* what only a family or target below GA writes into a contract, snapshot, migration or ref file, in a file written before that family or target is GA.
[^POS-21359]: **POS-21359.** Our advice may be to correct a migration that a database has applied, which gives it a new hash, only where a new migration cannot help. *Applies to:* a migration for a family or target that was below GA when the migration was written.
[^POS-34985]: **POS-34985.** Advice to correct a migration that a database has applied must say what that costs. *Applies to:* a migration for a family or target that was below GA when the migration was written.

What counts is the level when the file was written. A release in which the family or target is GA still reads the older files, and still gives the advice about them.[^POS-92870] For a file written at GA, neither rule holds, and ADR 331 applies unchanged: what a command advises when it refuses a file never gives an applied migration a new hash.[^POS-37443]

[^POS-92870]: **POS-92870.** A release in which a family or target is GA must still read the files written before that, and give the advice about them. *Applies to:* what only a family or target below GA writes into a contract, snapshot, migration or ref file, in a file written before that family or target is GA.
[^POS-37443]: **POS-37443.** What a command advises when it refuses a stored file never leads to a new hash for a migration that a database has applied. *Applies to:* a migration for a family and target that were both GA when the migration was written.

For example, a MongoDB operation that holds a date has the field `"valueFormat": "extendedJson"`, and its `migration.json` stays at format version 1. `8.0.1` does not know that field, so it refuses the operation.

This record is about what a file holds, not about how a hash is computed from it. The rules of [ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md) hold below GA, too.[^POS-52865] So does the rule of [ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md) that a shipped migration of Prisma's own tables stays as it is.[^POS-30680]

[^POS-52865]: **POS-52865.** The rules that compute the hashes of a contract hold below GA, too. *Applies to:* every family and target, whatever its maturity level.
[^POS-30680]: **POS-30680.** A shipped migration of Prisma's own tables stays as it is, also below GA. *Applies to:* the contract space that each target has for the tables of Prisma itself.

## Why

The [compatibility policy](../../oss/versioning.md#what-stays-compatible) covers only what is GA. An application pins what is below GA to one minor release, so its files are seldom read by two releases.

A mistake in a stored format can also be in a migration that one database has applied and another has not. Say a release stored a regular expression as `{}`, and staging has applied that migration but production has not. The usual correction, a new migration, comes too late for production, because the wrong one runs first there.

## Consequences

- A release that reads format version 1 may refuse a file in version 1. `8.0.1` does not say to upgrade then, so the upgrade instructions have to say it.[^POS-12001] They also have to say what a correction of a defect changes.[^POS-49878]
- `migration status` no longer shows a corrected migration as applied on a database that applied the old one. The correction does not make the migration run again there, as long as it keeps the `invariantId`, because `db migrate` goes by contracts and invariants and not by the hash. If it runs again for another reason, such as a rollback, the corrected one runs.
- Running an unchanged `migration.ts` again can write another hash. So a damaged file of an applied migration is restored from version control.[^POS-19583] An error that offers to run `migration.ts` for every database does not know this case.
- No condition for reopening this decision is recorded.

[^POS-12001]: **POS-12001.** If an earlier release refuses a changed file without saying to upgrade, the upgrade instructions must say it. *Applies to:* what only a family or target below GA writes into a contract, snapshot, migration or ref file, in a file written before that family or target is GA, when its format changes without a new format version.
[^POS-49878]: **POS-49878.** The upgrade instructions must say what the correction of a defect changes. *Applies to:* what only a family or target below GA writes into a contract, snapshot, migration or ref file, in a file written before that family or target is GA, when a release reads or writes a stored text with another meaning.
[^POS-19583]: **POS-19583.** A damaged file of a migration that a database has applied is restored from version control, and not written again by running migration.ts. *Applies to:* a migration for a family or target that was below GA when the migration was written.

## Alternatives considered

- **Raise the format version for every change.** The framework's migration writer would have to ask the family which version an operation needs. That is a new framework interface, for a period that ends at GA.
- **Correct an applied migration only with a new one.** It leaves the wrong migration in place for every database that has not applied it, where it can change or delete the wrong documents.
