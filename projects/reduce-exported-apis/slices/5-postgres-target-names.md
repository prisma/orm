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
