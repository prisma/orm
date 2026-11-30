# Slice 3: the platform packages publish only the paths in the audit, and nothing published is named "internal"

One pull request. The project's purpose and rules are in [../spec.md](../spec.md); the decision for each path is in [../audit.md](../audit.md). It starts from `main` after slice 2 (prisma/orm#31256), because both edit the facades' forward list.

## Why

The facades now pass on only what an application uses. The platform packages that extension authors build on still publish paths nothing outside their own package imports: 46 across the framework, the SQL family, the PostgreSQL target and the toolchain. Each one would be promised until Prisma 9.

Some published names also contain the word "internal". To a user, "internal" says "not for you", but the API check would hold each of those names to the GA promise like any other. A published name must say what it is.

## What changes

1. **The audit's "remove" rows stop being published.** These are the 2 framework paths, 10 SQL family paths, 23 PostgreSQL target paths and 11 toolchain paths that the audit marks "remove". Each goes from its package's `exports` and from the `@internal/*` package's `exports` that the build reads. Docs that name a removed path change to a kept one.
2. **`utils/internal-error` becomes `utils/invariant-error`**. Its names change too: `InternalError` becomes `InvariantError`, `isInternalError` becomes `isInvariantError`, and the marker `isPrismaInternalError` becomes `isPrismaInvariantError`. The errors decision record already calls this case "an invariant break", and `invariant()` throws it. Every import in the repository changes, and so do the errors decision record and `docs/Error Handling.md`. The CLI's words to the user ("internal error, please report") are text, not a name, and stay.
3. **The other names with "internal" get names that say what they are.**
   - `PreparedStatementInternals`, exported from the SQL family's runtime root.
   - `MongoParamRefMutatorInternal`, exported from the MongoDB family's runtime.
   - `SupabaseInternalDb`, the type of the client for Supabase's own schemas.
   - `SqlParamRefMutatorInternal` is exported only from `relational-core/middleware`, which item 1 removes. If nothing else publishes it, it needs no new name.
4. **The SQL family's prepared-statement members get one level.** `SqlRuntimeBase` and `ConnectionProvider` are GA. Their members are keyed by symbols exported as `ea_preparedStatementQuery`, `ea_preparedStatementExecute` and `ea_transactionStart`, and typed with `Ea_TransactionStartTarget`. The API check judges a member at its class's level, so a change to those symbols breaks the GA promise even though their names say Early Access. Decide which of these is true, from what a target built outside this repository needs in order to subclass `SqlRuntimeBase`:
   - the symbols are part of what a subclass must use, and their names lose the prefix;
   - or the members are not part of the GA class, and the class's type stops promising them.
   Record the reason in this file.
5. **`@internal/extension-author-tools` is deleted.** Its one tool checks that every `@internal/*` peer dependency of an extension is pinned to an exact version. No extension lists `@internal/*` peers any more, and from 8.0 version ranges replace exact versions, so the package manager reports a mismatch when the extension is installed. Every reference to the tool goes too, including the skills and docs that tell extension authors to run it.
6. **Records for the API check.** Each removed path gets one `path` record in its package's `api-breaks.json`. Each renamed name gets one record per test it fails. Every reason says what the import changes to.
7. **Upgrade instructions and a script** for extension authors and applications, under `upgrade-instructions/pending/`. The script rewrites each import of a removed or renamed path or name. It also takes in what slice 2's scripts write: those scripts send 31 imports to paths this slice removes or renames, such as `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` and 22 paths of `@prisma/orm-target-postgres`. The scripts run in order, slice 2's first. This slice's test runs slice 2's script output through this slice's script and checks that every import it ends with is published.
8. **The plan's status line** and the audit, updated in the same pull request.

## To settle while building

- **Where each removed path's users go.** The audit says nothing outside its own package imports most of them, and only docs name the rest. If a removed module holds a name an extension needs, that is a finding: the path stays, with its reason, or the name moves to a kept path of the same package.
- **The marker field.** `isInvariantError` recognises the error by a field, so that two copies of the library recognise each other's errors. A copy from rc.25 sets the old field. Decide whether the predicate also accepts the old field until 8.0. Releases before 8.0 make no promise, so the default is no.
- **Stopgaps marked "Prisma 8.0 removes"** stay until 8.0, as in slices 1 and 2.

## Done when

- Each of the four GA platform packages publishes exactly the audit's "keep" rows, and `audit/build-audit.mjs` agrees.
- No published import path or exported name contains "internal". A check that fails when one does runs in CI.
- `@internal/extension-author-tools` and every reference to it are gone.
- The API check passes, with each break recorded.
- The upgrade script's test passes on slice 2's output.
- A drive code review of the final commit is clean.
