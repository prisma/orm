# Slice 5c: the PostgreSQL target publishes only the names someone outside it uses

One pull request, the third of four. The framework's pull request (prisma/orm#31361) set the method, and [5-framework-names.md](5-framework-names.md) holds it. The SQL family's pull request (prisma/orm#31426) applied it and settled more cases, recorded in [5-sql-family-names.md](5-sql-family-names.md). This slice applies the same method to `@prisma/orm-target-postgres` and does not repeat it. Where the target raises a case neither file settles, decide it the way they would and record it below.

## What is different here

- **Stored migration files import from the target.** Files that `migration new` and `migration plan` wrote into applications import names such as `MigrationCLI` from `target/migration`. Those files live in users' repositories, so a name they import passes test 1 even when today's generator no longer writes it. Check the generator's templates in every release since the path was published, not only the current one.
- **The extensions build on the target.** pgvector, PostGIS, `postgres-contrib` and Supabase import target names; each such name passes test 3. Supabase is below GA, but it is still a published package of ours, so its imports count.
- **`target/prisma7-binding`** exists for the Prisma 7 CLI. Check prisma-cli's clone for its imports before judging it (test 4).
- **The facade forwards target paths.** `@prisma/orm-postgres` re-exports many target paths, so each name the target stops publishing also leaves the facade. The facade gets break records as in the SQL family slice.
- **Narrow entry points.** The facade's `init` entry point loads target code (`target/server-version` and the rendering modules), and `cli.init-facade-imports.e2e.test.ts`, which runs only in the merge queue, checks what it loads. Code that `init` loads must not import from the target's fallback subpath. Run that test locally after `pnpm build`.
- **The branch starts from the SQL family branch,** whose pull request is in the merge queue. Merge main once it lands, and take the census baseline from that main commit; rerun the census if main moved after the first run.

## What the pull request carries

As for the SQL family: `audit-names/target-postgres.md` from the census, overrides in `name-dispositions.mjs`, records in `api-breaks.json` for the target and the PostgreSQL facade, a pending upgrade guide for extension authors (and for application authors if a facade path an application uses loses a name), shipped guides corrected where they name a removed name, `api.txt` regenerated, `shells.ts` entries for new unpublished subpaths, the plan's status line, and this file's "Decided while building" section.

## Done when

- Every published name of `@prisma/orm-target-postgres` passes one of the five tests or carries a level prefix, and the generated table says which, with evidence.
- No shipped upgrade guide names a name this slice removes without saying what to do instead.
- The API check passes, with each break recorded.
- CI is green, including the merge queue's integration tests, and a drive code review of the final commit is clean.

## Decided while building

- **The census reads main at 7d974720e5.** That is the main commit the SQL family branch last merged, and this branch merged that branch. When the SQL family's pull request lands and this branch merges a later main, the baseline in `name-census.mjs` moves to that commit and the census runs again.
- **The column helpers of `adapter/column-types` are kept as a set.** The census finds three of them used, by the docs and the demo. The facade forwards this path to applications, which declare a column of each PostgreSQL type they use with it. Keeping three of 31 would leave an application able to write some PostgreSQL columns and not others, so the other 28 stay under test 2 as members of the set.
- **The data types of `target/data-types` are kept as a set, with the parameter schemas of the parameterized ones.** Extensions import `pgInt4`, `pgText` and `pgJsonb` to declare casts, and an extension declaring a cast from any other PostgreSQL type names that type the same way, so the other 23 types stay under test 3. The codec authoring guide tells the author of a codec for a parameterized type to join the type's parameter schema with its own keys, so `pgBitLengthParams`, `pgCharacterLengthParams`, `pgEnumParams`, `pgNumericParams` and `pgPrecisionParams` stay with them. The stored-text helpers, `postgresTextDataTypes`, `isPgOid`, `qualifiedEnumName` and `moneyTextOfCents` are not kept: only the target uses them.
- **`postgresCodec` stays.** The census finds only tests outside the target using it. But the error a PostgreSQL stack raises for a codec descriptor that is not a PostgreSQL descriptor tells the author to "adapt a generic descriptor with postgresCodec()". Removing it would leave that advice pointing at nothing, so it stays on `target/codec-descriptor` under test 2, and `PostgresCodecOptions` stays under test 5.
- **Names only the adapter or the driver use go to subpaths named for their modules where the name is free.** `codec-registry`, `registry`, `list-decoder`, `date-time-now-generators`, `transaction-isolation`, `server-version-number` and `schema-node-kinds` are each one module. The fallback, `target-wiring`, holds only names from `sql-utils` and `rls/canonicalize`, whose own subpath names are published. `siblingSubpathOfName` records the named ones.
- **Code the facade's init entry loads does not import `target-wiring`.** Only the adapter's control adapter and SQL renderer import it, and the init entry loads neither. `cli.init-facade-imports.e2e.test.ts` passes.
- **The watch items hold.** `target/migration` removes nothing, so every stored migration's imports still resolve. The extensions keep what they import under test 3, Supabase's `PostgresDatabaseSchemaNode` included. prisma-cli imports no target path; `prisma7PostgresBinding` stays under test 3 because the facade imports it. The control plane keeps three codec ids under test 4.
- **`PostgresControlAdapter` is no longer published.** Only the adapter package uses it; a control adapter comes from the default export of `adapter/control`, typed `SqlControlAdapter<'postgres'>`. With it, `AnyAlterTableAction` and `PostgresVersion` are no longer reachable as published value sets, so their entries leave `value-sets.json`.
- **The facade loses names on two forwarded paths.** `@prisma/orm-postgres/target/codec-ids` loses seven codec ids and `target/runtime` four names, so the pending guide has an application part as well. Three of the codec ids and `PostgresFullTextMethods` stay published elsewhere, and the facade's records say where.
- **Shipped guides.** Eight extension guides gain a note where a step tells the author to use a removed name, saying what to do instead. Steps that show the target's own code as an example, such as the rc.11 to rc.12 step that shows how a target builds its authoring entries, are left as they are. The maintainer codec authoring guide imports `createPostgresAdapter` from the adapter's `test` subpath.
- **The driver's entry in `shells.ts` lists its subpaths.** The shells test now covers `@prisma/orm-target-postgres`, and an entry without a list would publish any subpath the driver adds.
