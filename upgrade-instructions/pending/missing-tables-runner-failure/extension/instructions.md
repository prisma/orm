---
changes:
  - id: missing-tables-runner-failure
    summary: |
      `@prisma/orm-family-sql/family/control` no longer exports `prismaTablesMissingSummary` and `prismaTablesMissingWhy`, and `@prisma/orm-family-mongo/family/control` no longer exports `prismaCollectionsMissingSummary` and `prismaCollectionsMissingWhy`. A migration runner builds its `MIGRATION.PRISMA_TABLES_MISSING` failure with `prismaTablesMissingFailure` or `prismaCollectionsMissingFailure` from the same entry point.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"
      matches:
        - '\bprisma(?:Tables|Collections)Missing(?:Summary|Why)\b'
---

## `missing-tables-runner-failure`

For every file matched by `detection`, replace a runner failure built from the message helpers with the family's failure builder, and remove the old imports:

```ts
// before
return runnerFailure('MIGRATION.PRISMA_TABLES_MISSING', prismaTablesMissingSummary(missing), {
  why: prismaTablesMissingWhy(locations),
  meta: { signatureLocation },
});
// after
return notOk(prismaTablesMissingFailure({ missing, locations, signatureLocation }));
```

On MongoDB, use `prismaCollectionsMissingFailure` with the same three options. The failure has the same code, message, `why` and `meta` as before.
