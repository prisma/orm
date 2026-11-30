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

## Decided while building (2026-11-30)

- **The `SqlRuntimeBase` members keyed by `ea_preparedStatementQuery`, `ea_preparedStatementExecute` and `ea_transactionStart` are Early Access, and the class's GA promise does not cover them.** A target that subclasses `SqlRuntimeBase` uses none of them: the PostgreSQL and MySQL facades' runtime classes inherit the members and never name the symbols. The one user is the Supabase extension, below GA, whose role-bound client runs statements on its own sessions and forwards prepared statements to them. Promoting the names would freeze that seam on the evidence of one caller below GA. The members keep their names, which already say Early Access, and `docs/Public API Compatibility.md` now says that a member keyed by a symbol with a level, and a GA type such as `ConnectionProvider` whose signature names an Early Access type, follow the existing rule for a member with a level: a change to the Early Access part is recorded as `allowed`. The protected members Supabase also uses, `beginTransactionOn`, `connectionActivitySource`, `connectionRoute` and `startActivityOnRoute`, have no level in their names and are promised at GA today; slice 5 decides them with the other names.
- **A removed path stays importable inside its own package, and its names stay on the package's own path.** Most removed modules are imported by another package of the same published package: the CLI imports seven `migration-tools` paths, the PostgreSQL adapter imports seven `target` paths, the SQL builder and ORM client import `relational-core/functions`, and tests across the repository import them too. So the `@internal/*` packages keep exporting them, and `shells.ts` lists, for each package that loses a path, the subpaths it publishes, as it already did for the CLI. In that list `'.'` names the root export, or for a package with none the aggregate path, which the build still makes from every subpath. So `@prisma/orm-target-postgres/target`, `@prisma/orm-family-sql/contract` and `@prisma/orm-toolchain/migration-tools` still export the names of their removed paths, and the upgrade script sends most imports there. Which of those names stay is slice 5's question. The shell build now fails when a declaration or another package refers to a module its package bundles but does not publish.
- **`cli-telemetry/sender` stays.** The `prisma orm` commands start the telemetry sender as a separate process by resolving `@internal/cli-telemetry/sender` at run time, which in the published package is `@prisma/orm-toolchain/cli-telemetry/sender`. The census could not see this, because the import is inside the toolchain. It exports no names.
- **`adapter/capabilities` goes, and so does its advice.** The capabilities change (prisma/orm#31218) named it the new home of `postgresAdapterCapabilities`, which is now an empty object that Prisma 8.0 removes from `adapter/adapter`. No release published the path, and an empty object needs no home until Prisma 9, so its pending upgrade guide now says to remove the import.
- **`contract/normal-form` stays.** The census marked it "remove", because Composer's clone still imports the facades' `family-contract/canonicalization-hooks`. Slice 2 moves Composer to `@prisma/orm-family-sql/contract/normal-form` (TML-3992), so the audit keeps it.
- **`contract/internal/format-version` becomes `contract/stored-format`.** The audit kept it as wiring between our packages, but its name contains "internal". No release published it, so it needs no record. It is renamed rather than merged into `contract/format-version`, which would add names to a framework path.
- **The new names:** `LoweredPreparedStatement` (the lowered SQL, plan, bind slots and codecs a prepared statement carries), `SqlRuntimeParamRefMutator` and `MongoRuntimeParamRefMutator` (the mutator as the runtime sees it, with `currentParams()` or `currentDraft()`), and `SupabaseSchemasDb` (the client for Supabase's own schemas). `SqlParamRefMutatorInternal` needed a name after all: the `relational-core` root exports it too.
- **The marker field has no fallback.** `isInvariantError` accepts only `isPrismaInvariantError`. Releases before 8.0 make no promise, and two copies of the library in one application is already a mistake the peer dependencies report.
- **Names with no published home.** `Tokenizer`, `Token` and `TokenKind`, `sqlEmission`, the `contract-psl` attribute and diagnostic helpers, `BuiltinFunctions`, `FunctionsContext` and `SubqueryMarker`, the control client fixture and `InitOutputSchema` are no longer exported anywhere. Nothing outside their packages imported them, and the upgrade guide says what to do instead. `BuiltinFunctions` and `FunctionsContext` appear in the signatures of the published `Functions` type; an extension that needs to name them is a finding for slice 5.
- **The upgrade script runs for applications and extensions alike.** Slice 2's application script also sends some imports to platform packages, so both guides carry the same script. It renames a name only in a file that imports it from a Prisma package, so a file with its own `InternalError` is left alone. The Supabase extension's own declaration of `SupabaseSchemasDb` is not consumer code, so the script does not reproduce that rename.
