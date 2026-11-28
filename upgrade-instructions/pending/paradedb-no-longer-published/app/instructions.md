---
changes:
  - id: remove-paradedb-extension
    summary: |
      `@prisma/orm-extension-paradedb` is no longer published, and its last version cannot be used beside this release. An application that lists it removes it: the dependency from `package.json`, the pack from `extensions` in `prisma.config.ts`, the pack from the contract, the runtime descriptor from the client's `extensions`, the pack's migrations folder `migrations/paradedb/`, and the `paradedb` row of Prisma's `marker` table in each database. Until the folder and the row are gone, the database commands refuse to run.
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
4. `remove-paradedb-extension`, steps 5 to 7: re-emit, then the migrations folder and the marker row, before any `prisma db` command runs against the database.
5. Then check the plan, as `remove-bm25-indexes` says, before applying it.

## `remove-paradedb-extension`

The pack is a contract space: a contract and migrations of its own, which the application composed through `extensions`. `prisma contract emit` copied its migrations to `migrations/paradedb/`, and each database the application manages has a row in Prisma's `marker` table whose `space` is `paradedb`. No command removes a contract space, so these steps do it by hand.

1. In `package.json`, remove `@prisma/orm-extension-paradedb`, then run the project's install command.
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
6. Delete the folder `migrations/paradedb/`. Leave `migrations/snapshots/` as it is. While the folder exists, `prisma migration plan`, `prisma db migrate`, `prisma db init`, `prisma db update` and the other commands that read the migrations stop with `MIGRATION.CONTRACT_SPACE_LAYOUT_VIOLATION`, because no extension in `extensions` declares that folder.
7. In each database the application manages (development, staging, production), delete the `marker` row of the `paradedb` space. While the row exists, `prisma db init` and `prisma db update` refuse to apply with `MIGRATION.CONTRACT_SPACE_VIOLATION`, and `prisma db verify` reports the same error.

   Prisma keeps its tables in the schema `_prisma`. A database that no command of this release has changed yet still has them in `prisma_contract`, where the release candidates kept them; the first command of this release that changes the database renames that schema to `_prisma`. Find out which schema has the table:

   ```sql
   SELECT to_regclass('_prisma.marker') AS current_location, to_regclass('prisma_contract.marker') AS release_candidate_location;
   ```

   Delete the row in the one that is not null:

   ```sql
   DELETE FROM "_prisma"."marker" WHERE space = 'paradedb';
   -- or, when only release_candidate_location is not null
   DELETE FROM "prisma_contract"."marker" WHERE space = 'paradedb';
   ```

   The statement changes only Prisma's record of the pack: no table, index or extension. The database tells you how many rows it deleted: 1 when the pack had been applied to that database, 0 when it never was. Ask the user before you run it against a shared or production database, and tell them it is needed in every database the application manages.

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

The contract no longer declares these indexes, so the next `prisma db update`, and the next migration `prisma migration plan` writes, drop them with `DROP INDEX`. Prisma 8 has no way to keep a BM25 index that the contract does not declare. ParadeDB's search operators need these indexes, so raw SQL that searches with them stops working once they are dropped.

Before you apply anything, list the BM25 indexes of each database and show them to the user:

```sql
SELECT schemaname, tablename, indexname FROM pg_indexes WHERE indexdef ILIKE '%USING bm25%';
```

Then read the plan (`prisma db update --dry-run`, or the migration `prisma migration plan` wrote) and check that it drops those indexes and nothing else you did not expect. Ask the user whether the application still needs BM25 search. If it does, stop before applying: the application cannot move to this release without giving up the indexes that Prisma manages, and the user decides how to keep the search.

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

The rest of `remove-paradedb-extension` still applies: the pack was composed in `prisma.config.ts`, so its `migrations/paradedb/` folder and its `marker` row are there too.
