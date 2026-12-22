---
changes:
  - id: missing-tables-runner-failure
    summary: |
      `@prisma/orm-family-sql/family/control` no longer exports `prismaTablesMissingSummary` and `prismaTablesMissingWhy`, and `@prisma/orm-family-mongo/family` and `@prisma/orm-family-mongo/family/control` no longer export `prismaCollectionsMissingSummary` and `prismaCollectionsMissingWhy`. A migration runner builds its `MIGRATION.PRISMA_TABLES_MISSING` failure with `prismaTablesMissingFailure` or `prismaCollectionsMissingFailure` from the same entry point, which return the failure with the same code, message, `why` and `meta`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"
      matches:
        - '\bprisma(?:Tables|Collections)Missing(?:Summary|Why)\b'
---

## `missing-tables-runner-failure`

For every file matched by `detection`:

- **A migration runner that builds its failure from the helpers.** Replace the failure built from `prismaTablesMissingSummary` and `prismaTablesMissingWhy` with `prismaTablesMissingFailure`, and remove the old imports. The builder returns the failure itself, not a `Result`, so a runner that returns a `Result` wraps it in `notOk`, as before:

  ```ts
  // before
  return notOk(
    migrationRunnerFailure('MIGRATION.PRISMA_TABLES_MISSING', prismaTablesMissingSummary(missing), {
      why: prismaTablesMissingWhy(locations),
      meta: { signatureLocation },
    }),
  );
  // after
  return notOk(prismaTablesMissingFailure({ missing, locations, signatureLocation }));
  ```

  On MongoDB, use `prismaCollectionsMissingFailure` with the same three options. The option types are exported as `PrismaTablesMissing` and `PrismaCollectionsMissing` from the same entry points.

- **`locations`.** `@prisma/orm-target-sqlite/target/contract-free` and `@prisma/orm-target-mysql/target/contract-free` export `PRISMA_TABLES_LOCATIONS` for their tables. `@prisma/orm-target-postgres` publishes neither `PRISMA_TABLES_LOCATIONS` nor `prismaTableLocation`: code outside it passes its own value of the type `PrismaTablesLocations`, exported from `@prisma/orm-family-sql/family/control`, and names each missing table with its schema, such as `prisma.signatures`, as the PostgreSQL target's messages do:

  ```ts
  const locations: PrismaTablesLocations = {
    location: 'the schema `prisma`',
    releaseCandidateLocation: 'the schema `prisma_contract`',
  };
  ```

- **Code that used the helpers only for their text,** for example to print or compare it, has no replacement function. Build the failure with the builder and read its `message` (the summary) and `why`. A refusal raised by Prisma carries the same text in its error.
