---
changes:
  - id: prisma7-operator-classes
    summary: |
      On PostgreSQL, `prisma7Schema(...)` reads the operator class of an index (`ops:`). Earlier 8.0 releases refused it and advised removing it. If you removed `ops:` or a whole `@@index` line for that reason, put it back.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma7Schema\s*\('
---

## `prisma7-operator-classes`

This applies only if you removed `ops:` from an index, or a whole `@@index` line, because an 8.0 release refused it. The schema then describes no index, or one with the default operator class, and no command reports the difference.

1. **Put it back** in the Prisma 7 schema, as your version control has it, unless the class is the default: `SELECT indexdef FROM pg_indexes WHERE indexname = '<name>'` shows a class only when it is not. A default `ops:` changes nothing, so leave it out. For a B-tree or hash index, wait until Prisma 7 no longer migrates, because it would plan to create that index again every time. If the class was written with its schema or with parameters, `contract emit` still refuses it, and its message gives the edit.
2. **If Prisma 7 has migrated since,** it may have replaced the index. Run its next migration first, so that the database has the class again.
3. **Run `prisma contract emit`.** Every tool that reads the emitted contract must be on the new release, because an earlier one refuses it.
4. **Bring the databases to the contract:**
   - Without migrations of Prisma 8, run `prisma db sign`, and `prisma db sign --db <url> --no-advance-ref` for each other database.
   - With migrations, if you put back a whole `@@index` line, run `prisma migration plan --name operator-classes` and `prisma db migrate`. A database that still has the index keeps it.
   - With migrations, if you put back only `ops:`, `prisma migration plan` fails with `MIGRATION.PLANNING_FAILED`. These steps rebuild nothing:
     1. In the migration that creates the index, usually the baseline, give `createIndex` the class, and run the file with `node`. This is safe for a deployed migration: it still ends at the same contract, which accepts any class, and no database runs it twice. New databases now get the right index.

        ```typescript
        this.createIndex({
          schema: 'public',
          table: 'Post',
          index: 'Post_title_idx',
          columns: ['title'],
          opclasses: { title: 'gin_trgm_ops' }, // add this line
          extras: { type: 'gin' },
        }),
        ```
     2. Run `prisma migration new --name operator-classes`, and run its `migration.ts` with `node`, without adding operations.
     3. Run `prisma db migrate` on each database. One that was built from the unedited migration has the wrong class: the command fails with `MIGRATION.SCHEMA_VERIFY_FAILED` and changes nothing. Drop and create the index there by hand, and run it again.
