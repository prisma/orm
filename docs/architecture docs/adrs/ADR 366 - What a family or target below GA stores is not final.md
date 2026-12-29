# ADR 366 — What a family or target below GA stores is not final

**Status:** Accepted

## Decision

From `8.0.0`, the format of the files Prisma stores in a repository is final: any change to it is a new format version ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)). That holds for what the framework writes, and for what a family or target writes that is [Generally Available (GA)](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md). It does not hold for what only a family or target below GA writes. That part becomes final when the family or target is GA. Until then:

1. **A release may change it without a new format version.** An earlier release has to refuse the changed file, or read it with the same meaning. A later release has to read an earlier file with the same meaning. Only the correction of a defect may change a meaning, which is a reading that contradicts what our documentation or the database says.
2. **Our advice may be to correct a migration that a database has applied,** which gives it a new hash, where a new migration cannot help. The advice says what that costs.

For what is GA, neither is allowed.

For example, a MongoDB operation that holds a date has the field `"valueFormat": "extendedJson"`, and its `migration.json` stays at format version 1. `8.0.1` does not know that field, so it refuses the operation.

## Why

The [compatibility policy](../../oss/versioning.md#what-stays-compatible) covers only what is GA. An application pins what is below GA to one minor release, so its files are seldom read by two releases.

A mistake in a stored format can also be in a migration that one database has applied and another has not. Say a release stored a regular expression as `{}`, and staging has applied that migration but production has not. The usual correction, a new migration, comes too late for production, because the wrong one runs first there.

## Consequences

- A release that reads format version 1 may refuse a file in version 1, and its message does not say to upgrade. The upgrade instructions have to say it, and what a correction of a defect changes.
- `migration status` no longer shows a corrected migration as applied on a database that applied the old one. Nothing runs again there, as long as the correction keeps the migration's `invariantId`: `db migrate` goes by the contract and the invariants that the database records.
- Running an unchanged `migration.ts` again can write another hash. So a damaged file of an applied migration is restored from version control, even where an error offers to run `migration.ts`.
- No condition for reopening this decision is recorded.

## Alternatives considered

- **Raise the format version for every change.** The framework's migration writer would have to ask the family which version an operation needs. That is a new framework interface, for a period that ends at GA.
- **Correct an applied migration only with a new one, as for GA.** It leaves the wrong migration in place for every database that has not applied it, where it can change or delete the wrong documents.
