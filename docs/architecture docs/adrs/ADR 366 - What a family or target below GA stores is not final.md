# ADR 366 — What a family or target below GA stores is not final

**Status:** Accepted

## Decision

From `8.0.0`, the format of the files Prisma stores in a repository is final: any change to it is a new format version ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)). That holds for what the framework writes, and for what a family or target writes that is [Generally Available (GA)](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md). What only a family or target below GA writes becomes final when that family or target is GA. For a file written before that:

1. **A release may change the format without a new format version,** if an earlier release refuses the changed file or reads it with the same meaning, and a later release reads an earlier file with the same meaning. A meaning may change only to correct a defect: a reading that contradicts our documentation or the database.
2. **Our advice may be to correct a migration that a database has applied,** which gives it a new hash, where a new migration cannot help. The advice says what that costs.

What counts is the level when the file was written. A release in which the family or target is GA still reads the older files, and still gives the advice about them. For a file written at GA, neither rule holds.

For example, a MongoDB operation that holds a date has the field `"valueFormat": "extendedJson"`, and its `migration.json` stays at format version 1. `8.0.1` does not know that field, so it refuses the operation.

This record is about what a file holds, not about how a hash is computed from it. The rules of [ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md) hold below GA, too. So does the rule of [ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md) that a shipped migration of Prisma's own tables stays as it is.

## Why

The [compatibility policy](../../oss/versioning.md#what-stays-compatible) covers only what is GA. An application pins what is below GA to one minor release, so its files are seldom read by two releases.

A mistake in a stored format can also be in a migration that one database has applied and another has not. Say a release stored a regular expression as `{}`, and staging has applied that migration but production has not. The usual correction, a new migration, comes too late for production, because the wrong one runs first there.

## Consequences

- A release that reads format version 1 may refuse a file in version 1. `8.0.1` does not say to upgrade then, so the upgrade instructions have to say it. They also have to say what a correction of a defect changes.
- `migration status` no longer shows a corrected migration as applied on a database that applied the old one. Nothing runs again there, as long as the correction keeps the migration's `invariantId` and no rollback takes the database back to before the migration.
- Running an unchanged `migration.ts` again can write another hash. So a damaged file of an applied migration is restored from version control. An error that offers to run `migration.ts` for every database does not know this case.
- No condition for reopening this decision is recorded.

## Alternatives considered

- **Raise the format version for every change.** The framework's migration writer would have to ask the family which version an operation needs. That is a new framework interface, for a period that ends at GA.
- **Correct an applied migration only with a new one, as for GA.** It leaves the wrong migration in place for every database that has not applied it, where it can change or delete the wrong documents.
