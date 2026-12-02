# #31165 docs(orm-postgres,orm-family-sql): document public entry points for SQL errors, pool factory, AST builders, target descriptor and migration reader

Author: Inf1mum. Base: `main`. Opened 2026-11-21, last push 2026-11-25 (a merge of `main`). No reply from the team yet. Merge state: conflicting.

## What it changes

Docs only. It adds five subpaths to the `@prisma/orm-postgres` and `@prisma/orm-family-sql` README entry-point tables and to the `prisma-8` skill: `@prisma/orm-family-sql/errors`, `@prisma/orm-postgres/relational-core/{expression,ast,types}`, `/driver/runtime` (`createPgPool`, `createPgClient`), `/target/runtime` and `/migration-tools/io`.

## Evidence

- **Issue.** #31063 by christophpollak (a user, not the author), open, labelled by our bot as a feature request under consideration. They want documented import paths so a release candidate cannot break them.
- **What documenting means.** `docs/oss/versioning.md` ("What stays compatible") promises that documented behaviour and import paths do not break within 8.x once GA. Documenting these subpaths is therefore a decision to support them as public API, not only a doc fix. The facade exports about 200 subpaths (`packages/9-public/@prisma/orm-postgres/package.json`); ADR 242 says each published package has a stated audience, so which subpaths are for applications is a product call.
- **Per path.**
  - `@prisma/orm-family-sql/errors`: already used as the user-facing import in ADR 337's own example. Aligned.
  - `relational-core/ast` and friends: the AST classes are internal building blocks; users write raw plans with `db.raw.sql` or the builder (ADR 247). Committing to their stability is a large promise.
  - `driver/runtime`, `target/runtime`, `migration-tools/io`: extension-author and tooling surfaces. ADR 242 says the facade does not republish the target's driver or the migration tooling, because only extension packs and migration harnesses use them. The facade's `package.json` exports `./driver/runtime` and `./migration-tools/io` anyway, so the ADR and the export map disagree; that gap is worth a look on its own.
- **Mechanics.** DCO passes. CodeRabbit skipped. Conflicts with `main` in skill files. A doc change that teaches something needs two fresh-reader reviews under `doc-changes-get-two-independent-reviews.mdc`.
- **Safety.** Markdown only. The sweep's `process.env['DATABASE_URL']` hits are in code samples.

## Verdict: Blocked on us

The intent needs a decision: which of these five subpaths do we promise to keep stable for applications?

## Recommendation for Will

Accept the errors entry point. Decline the AST classes for applications (point to `db.raw.sql` and the builder). Treat the driver, target-descriptor and migration-reader paths as extension-author surface: document them in the extension authoring guide, or not at all, rather than in the application README.

## Draft reply (after the call)

Thank you for the careful work, and for checking every export against the source. Writing a path into the README is a promise to keep it stable after 8.0, so we went through them one by one. The errors entry point (`@prisma/orm-family-sql/errors`) is public and we are glad to document it. The AST classes are internal building blocks we want to keep free to change; for raw statements, `db.raw.sql` and the query builder are the supported surface. The driver, target-descriptor and migration-reader paths are for extension authors, so they belong in the extension authoring docs rather than the application README. Could you trim the PR to the errors entry point (plus the extension-author material, if you would like to move it there) and merge `main`?
