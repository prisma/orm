---
changes:
  - id: remove-paradedb-extension
    summary: |
      `@prisma/orm-extension-paradedb` is no longer published, and its last version cannot be used beside this release. An application that lists it removes it: the dependency from `package.json`, the pack from `extensions` in `prisma.config.ts`, the pack from the contract, the runtime descriptor from the client's `extensions`, the pack's migrations folder `migrations/paradedb/`, the pack's import in the migration snapshots, and the marker row of the `paradedb` space in each database. Until the folder and the row are gone, the database commands refuse to run.
    detection:
      glob: "**/*.{json,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-extension-paradedb'
  - id: remove-bm25-indexes
    summary: |
      No package registers the `bm25` index type any more, so a contract with a `bm25` index does not emit. Remove every such index, in a TypeScript contract (`type: 'bm25'`) or a PSL contract (`@@index(..., type: "bm25")`). The next plan drops these indexes from the database; check with the user before applying it.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - 'type:\s*[''"]bm25[''"]'
  - id: remove-paradedb-query-functions
    summary: |
      The ParadeDB search functions (`paradeDbMatch`, `paradeDbScore`, `paradeDbProximity` and the others) no longer exist on the query builder or the ORM client. Rewrite each query that uses one as raw SQL, or remove it.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\bparadeDb(?:Match|MatchAny|MatchAll|Term|Phrase|Score|Fuzzy|Boost|Const|Slop|Proximity)\b'
  - id: prisma7-pg-search-in-app-contract
    summary: |
      An application that reads a Prisma 7 schema whose datasource lists `pg_search` in `extensions` now gets `pg_search` as an ordinary extension in its own contract, in `public` or in the schema the entry's `schema:` argument names. Make that schema the one the database has `pg_search` in.
    detection:
      glob: "**/*.prisma"
      matches:
        - 'extensions\s*=\s*\[[^\]]*\bpg_search\b'
---

# `@prisma/orm-extension-paradedb` is no longer published

The ParadeDB extension pack added the `bm25` index type and search functions for ParadeDB's `pg_search`. It is no longer published, and no other package replaces it. Do not look for a newer version of it: none exists.

Its last published version is an `8.0.0-rc.N` release candidate. That version names `@prisma/orm-target-postgres` as a peer dependency at exactly its own version, and lists `@prisma/orm-framework`, `@prisma/orm-toolchain` and `@prisma/orm-family-sql` as ordinary dependencies at that version. Beside this release, a package manager refuses the peer or warns about it, and installs a second copy of each of the other three beside the application's own. Two copies of the framework break the application at run time, so the pack has to go.

## Order of the steps

1. `remove-paradedb-extension`, steps 1 to 4: the code.
2. `remove-bm25-indexes` and `remove-paradedb-query-functions`.
3. `prisma7-pg-search-in-app-contract`, only for an application that reads a Prisma 7 schema.
4. `remove-paradedb-extension`, steps 5 to 7: re-emit, then the migrations folder and the snapshots.
5. Check the plan with the user, as `remove-bm25-indexes` says.
6. `remove-paradedb-extension`, step 8: the marker row, in each database, at the time that step gives. A database you migrate yourself gets the plan applied after its row is gone.

## `remove-paradedb-extension`

The pack is a contract space: a contract and migrations of its own, which the application composed through `extensions`. `prisma contract emit` copied its migrations to `migrations/paradedb/`, and each database the pack was applied to has a marker row for the `paradedb` space, in the table where Prisma keeps its markers. No command removes a contract space, so these steps do it by hand.

1. If `package.json` still lists `@prisma/orm-extension-paradedb`, remove it, then run the project's install command. The application upgrade skill removes it before the step's install, so it is usually gone already.
2. In `prisma.config.ts`, remove the import of `@prisma/orm-extension-paradedb/control` and remove the pack from `extensions`.
3. In a TypeScript contract, remove the import of `@prisma/orm-extension-paradedb/pack` and remove `paradedb` from `extensions`. A PSL contract does not name the pack.
4. Where the application creates its client, remove the import of `@prisma/orm-extension-paradedb/runtime` and remove the descriptor from the client's `extensions`:

   ```typescript
   // before
   import paradedb from '@prisma/orm-extension-paradedb/runtime';
   export const db = postgres({ contract, extensions: [paradedb] });

   // after
   export const db = postgres({ contract });
   ```

5. Run `prisma contract emit`. It fails while the contract still has a `bm25` index, so do `remove-bm25-indexes` first.
6. Delete the folder `migrations/paradedb/`. Keep `migrations/snapshots/`: it is the history of the application's own migrations, and step 7 changes only an import in it. While the folder exists, `prisma migration plan`, `prisma db migrate`, `prisma db init`, `prisma db update` and the other commands that read the migrations stop with `MIGRATION.CONTRACT_SPACE_LAYOUT_VIOLATION`, because no extension in `extensions` declares that folder.
7. Each `migrations/snapshots/<hash>/contract.d.ts` that names `@prisma/orm-extension-paradedb` is a frozen copy of the contract's types, which no command re-emits, and each `migration.ts` imports one. Once the package is uninstalled, a type check that includes `migrations/` reports a missing module there. In each such file, by hand, remove the import of `@prisma/orm-extension-paradedb/operation-types` and the member it adds to `QueryOperationTypes`, and change nothing else in the file:

   ```typescript
   // before
   import type { QueryOperationTypes as ParadeDbQueryOperationTypes } from '@prisma/orm-extension-paradedb/operation-types';
   export type QueryOperationTypes = PgTargetQueryOps<CodecTypes> &
     ParadeDbQueryOperationTypes<CodecTypes>;

   // after
   export type QueryOperationTypes = PgTargetQueryOps<CodecTypes>;
   ```

   The store keys a snapshot by the storage hash in its `contract.json`, so the edit changes no hash and no migration.

8. Delete the marker row of the `paradedb` space in each database the application manages (development, staging, production). While the row exists, `prisma db init` and `prisma db update` refuse to apply with `MIGRATION.CONTRACT_SPACE_VIOLATION`, and `prisma db verify` reports the same error. `prisma db migrate` does not refuse: it plans only the spaces in `extensions`.

   Do not write the table's name from memory: where Prisma keeps its markers depends on the release and the target. Take it from the CLI:

   1. Run `prisma db verify` against the database. If it lists no `[orphanMarker] paradedb` violation, the database has no row for the pack, because the pack was never applied there; skip this step for that database.
   2. If it lists one, run `prisma db update` against the same database. With that row present, it refuses before it changes anything, and its error names the table: `` The database has `<table>` rows for spaces ("paradedb") ``. Run it only after `prisma db verify` listed the violation: without the row, `prisma db update` applies its plan.
   3. Delete the row from the table the error named:

      ```sql
      DELETE FROM <table> WHERE space = 'paradedb';
      ```

   4. Run `prisma db verify` again and check that the `orphanMarker` violation is gone.

   The statement changes only Prisma's record of the pack: no table, index or extension. Ask the user before you run any of these commands against a shared or production database, and tell them the step is needed in every database the application manages.

   When to delete it depends on how the database is migrated:

   - A database you migrate yourself, such as a development database: delete the row once steps 1 to 7 are done, before you run `prisma db update` or `prisma db init` against it.
   - A database that a deploy pipeline migrates with `prisma db migrate`: delete the row only once no running copy of the old application, and no pipeline run of an old commit, can run `prisma db migrate` against it. The old code still lists the pack in `extensions`. Its `prisma db migrate` finds no marker for the pack, plans the pack's migrations from the start again, runs them (they only create `pg_search` and the schema it goes in, and the runner passes over each operation whose result is already there) and writes the row back. So delete the row after the upgraded code is deployed. The upgraded code's `prisma db migrate` runs with the row still there; if the pipeline also runs `prisma db verify` or `prisma db update`, those fail until the row is deleted, so delete it between the last run of the old code and the first of those commands. If the deploy is rolled back to the old code, the row comes back, and you delete it again after rolling forward. Tell the user this rather than deleting the row yourself.

   Leave the `ledger` rows of the `paradedb` space. They are the history of the migrations applied, no command refuses them, and `prisma migration log` still lists them.

### What stays in the database

The `pg_search` extension stays installed. Nothing drops it: a plan drops an extension only when the contract it plans from declared it, and the application's contract never declared it, because the pack's contract did. To keep it under Prisma's control, so that `prisma db verify` checks it and a new database gets it, declare it in the application's contract, in the unbound namespace as the pack did: `namespace unbound { extension pg_search {} }` in PSL, or `extension('pg_search', { namespace: unbound })` in `entities` in a TypeScript contract, importing `extension` and `unbound` from `@prisma/orm-postgres/contract-builder`. Then re-emit.

The BM25 indexes stay in the database until a plan drops them. See `remove-bm25-indexes`.

## `remove-bm25-indexes`

Search the whole contract source for `bm25`, not only the files that name the pack: a PSL contract never names it.

- In a TypeScript contract, remove each index with `type: 'bm25'`:

  ```typescript
  constraints.index([cols.id, cols.description], {
    type: 'bm25',
    options: { key_field: 'id' },
    name: 'item_bm25_idx',
  }),
  ```

- In a PSL contract, remove each `@@index` with `type: "bm25"`:

  ```prisma
  @@index([id, description], type: "bm25", options: { key_field: "id" })
  ```

No package registers the `bm25` index type, so a contract that keeps one does not emit.

### Before applying the next plan

The contract no longer declares these indexes, so the next `prisma db update`, and the next migration `prisma migration plan` writes, drop them with `DROP INDEX`. ParadeDB's search operators need these indexes, so raw SQL that searches with them stops working once they are dropped.

Before you apply anything, list the BM25 indexes of each database and show them to the user:

```sql
SELECT schemaname, tablename, indexname FROM pg_indexes WHERE indexdef ILIKE '%USING bm25%';
```

Then read the plan (`prisma db update --dry-run`, or the migration `prisma migration plan` wrote) and check that it drops those indexes and nothing else you did not expect. Ask the user whether the application still needs BM25 search. If it does not, apply the plan. If it does, there is one way to keep the indexes: set the control policy of each indexed table to `external`, so that Prisma never changes that table.

```prisma
model Item {
  id          Int    @id
  description String
  @@control(external)
}
```

In a TypeScript contract, pass `control: 'external'` in the model's `.sql({ ... })`, beside `table`. Then re-emit and read the plan again: it no longer drops the index. The cost is the whole table, not only the index: Prisma never creates, alters or drops anything on it again, so a later column or index on it is added by hand, and `prisma db verify` checks only the columns the contract declares on it. `@@control(tolerated)` keeps the index as well; it differs from `external` in that Prisma creates the table when it is missing. The user decides whether the search is worth that. This was checked from the planner's code only, not against a database: the planner gives a `DROP INDEX` the policy of the index's table and emits nothing for an `external` table.

## `remove-paradedb-query-functions`

Queries called ParadeDB's search through functions the pack added: `paradeDbMatch`, `paradeDbMatchAny`, `paradeDbMatchAll`, `paradeDbTerm`, `paradeDbPhrase`, `paradeDbScore`, `paradeDbFuzzy`, `paradeDbBoost`, `paradeDbConst`, `paradeDbSlop` and `paradeDbProximity`, with `.within(...)` on a proximity term. They appear as `fns.paradeDbMatch(...)` in the SQL builder and as `item.description.paradeDbMatch(...)` in the ORM client. Files that use them do not name the package. After the re-emit they no longer type-check, so the project's type check lists the rest.

Rewrite each such query as raw SQL with ParadeDB's own operators, through the client's raw lane (`db.raw.sql`), or remove it. For example:

```typescript
// before
db.sql.public.item
  .select('id', 'description')
  .where((f, fns) => fns.paradeDbMatch(f.description, query))
  .build();

// after
db.raw.sql`SELECT id, description FROM item WHERE description @@@ ${query}`
  .returnsRow({ id: 'pg/int4@1', description: 'pg/text@1' })
  .build();
```

Raw SQL that uses ParadeDB's operators needs the `pg_search` extension and, for most of them, a BM25 index. Ask the user before rewriting, because whether to keep BM25 search is their decision (see `remove-bm25-indexes`).

## `prisma7-pg-search-in-app-contract`

Before this release, an application that read a Prisma 7 schema whose datasource listed `pg_search` in `extensions` had to compose the ParadeDB pack, and the pack's contract declared the extension. Now the Prisma 7 reader treats `pg_search` like any other extension: it becomes an `extension` entry in the application's own contract, in `public`, or in the schema the entry's `schema:` argument names. So for this application the extension is declared after all, and nothing drops it.

The schema matters. Find where the database has the extension:

```sql
SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_search';
```

If it is not `public`, name that schema in the Prisma 7 schema's entry, `extensions = [pg_search(schema: "extensions")]`, so that a plan does not move the extension to `public` or fail on it. Then re-emit.

The rest of `remove-paradedb-extension` still applies: the pack was composed in `prisma.config.ts`, so its `migrations/paradedb/` folder, its import in the migration snapshots and its marker row are there too.
