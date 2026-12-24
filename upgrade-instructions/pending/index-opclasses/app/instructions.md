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

This applies only if you removed `ops:` from an index, or a whole `@@index` line, because an 8.0 release refused it. Without `ops:`, the schema describes the index with the default operator class, so a new database gets another index than yours. No command reports it.

1. **Put it back** in the Prisma 7 schema, as your version control has it. If the class was written with its schema or with parameters, `contract emit` still refuses it, and its message gives the edit.
2. **If Prisma 7 has migrated since,** it may have replaced the index. Run its next migration first, so that the database has the class again.
3. **Run `prisma contract emit`.** Every tool that reads the emitted contract must be on the new release, because an earlier one refuses it.
4. **Bring the databases to the contract:**
   - Without migrations of Prisma 8, run `prisma db sign`, and `prisma db sign --db <url> --no-advance-ref` for each other database.
   - If the baseline is your only migration and no database was built from it, delete its folder, sign as above, and run `prisma migration plan --name baseline` again.
   - Otherwise `prisma migration plan` fails with `MIGRATION.PLANNING_FAILED`. Run `prisma migration new --name operator-classes`, and drop and create the index in it. This builds the index again on every database, and blocks writes to the table meanwhile. A migration without operations is not enough, because a new database would get the wrong class.

     ```typescript
     override get operations() {
       return [
         this.dropIndex({ schema: 'public', table: 'Doc', index: 'Doc_tags_idx' }),
         this.createIndex({
           schema: 'public',
           table: 'Doc',
           index: 'Doc_tags_idx',
           columns: ['tags'],
           opclasses: { tags: 'jsonb_path_ops' },
           extras: { type: 'gin' },
         }),
       ];
     }
     ```

     Run the file with `node`, then `prisma db migrate`.
