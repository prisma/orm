# GA compatibility: plan

The plan for stream 7 of the Prisma 8 GA plan (`planning/plan.md` on the branch `planning/prisma-8-ga`), which lists the same projects. The policy is in [spec.md](spec.md) and [maturity-levels.md](maturity-levels.md).

## Goal

From `8.0.0`, an application built on Prisma 8 upgrades to any later `8.x` release with no changes to its code, its generated files or its database.

Release 8.0 is published as `8.0.1`, because a version such as `8.0.0-ea.0` would sort below the release candidates already on npm. Where this plan says `8.0.0`, it means that release.

Upgrading becomes routine, so users stay on the latest release and we maintain one release line for each major. It is always clear to a user what they can rely on. A project belongs in this stream when it removes a reason for a user to hesitate before upgrading.

## How the policy comes into force

Each project brings three things together, in the same pull requests: the code changed to conform to its part of the policy, the checks that enforce it, and the documentation of it, including any decision record. Nothing that describes a part of the policy is merged to `main` before the code conforms. What is on `main` is therefore what is in force.

A part is in force from the first release after its project merges. Until `8.0.0` that means we follow it by default and the checks enforce it, and we can still break it by a deliberate decision, with upgrade instructions. At `8.0.0` it becomes the promise to users.

Some parts can only start at `8.0.0`. Nothing can be promised about exports until they are reduced, which project 3 does, and no package is GA before then.

### Drafts to start the documentation from

Drafts exist for most of the documentation: decision records for the policy and for the maturity levels, and corrections to the docs, rules and skills that contradict them. They come from the pull request prisma/orm#31194, which was closed without merging because it documented the whole policy ahead of the code. A project starts its documentation from these drafts and takes only its own part.

- **Where they are:** the branch `docs/compatibility-policy-records`, at commit `126f6d2d40`.
- **If the branch is ever deleted:** the drafts stay on GitHub as `refs/pull/31194/head`, at commit `6b840b95f6`. Fetch them with `git fetch bot refs/pull/31194/head`.
- **Which project takes what:** [documentation-drafts.md](documentation-drafts.md) in this folder. It is a copy of the list the drafts' author wrote, kept here so that it does not depend on that branch.
- **To read a draft:** `git fetch bot docs/compatibility-policy-records`, then `git show FETCH_HEAD:<path>`.

## How to read this plan

Each project is sized for one to four pull requests. Its design is written when it starts.

New work joins a project only when it serves that project's purpose. Work that serves the goal and fits no project becomes a new project.

Projects 2 to 7, 12 and 13 are Must for GA, 9 is Aim, and 8, 10 and 11 are Later. Project 12 became Must on 2026-11-27: release 8.0 is where the promise and the maturity levels take effect, so what they mean has to be published when it ships. Will confirmed this on 2026-11-24; it is updated as we go. Project 4 comes before project 3. There is no project 1: it was to document the whole policy on `main` ahead of the code, and each project now documents its own part.

"Task N" is the number a piece of work had before 2026-11-24. The reports under [research/](research/) use those numbers. The facts about the code were read on 2026-11-23 and are rechecked when a project starts.

## Status

As of 2026-12-18. `8.0.0-rc.29` is published under `next`; `latest` still names rc.28. Same system as the GA plan (`planning/plan.md` on branch `planning/prisma-8-ga`, stream 7), which has the detail; everything due at or before 8.0 is in its `rollout-8.0.md`.

**Waits for next ORM release:** Yes when the next step cannot start until a published ORM release contains merged work.

**Progress:** ✅ done · 🟡 code done, waiting on review · 🔄 in progress · ⏳ not started · ❓ needs a decision from Will. The count is pull requests or slices done of those planned.

| # | Progress | Project | GA | Session | Status | Next | Waits for next ORM release |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2 | ✅ 4/4 | Stored files and records | Must | none (alexvanhalen-55, archived) | Closed out in prisma/orm#31277; gaps filed as TML-4000 to TML-4012. Shipped in `8.0.0-rc.26`; rc.27 and rc.28 fixed what two real upgrades from rc.25 found | Rollout item 0.1 passed 2026-12-04 (rc.25 to rc.28, PostgreSQL and MongoDB); its message problems are TML-4037. Left for the rollout: items 2 and 3 | No |
| 3 | ✅ 5/5 | Reduce exports | Must | buckbeak-90 (open items); dirac-64 finished | Everything due before 8.0 merged. The four GA platform packages publish only names used outside them (prisma/orm#31361, #31426, #31431, #31435); only facades re-export other packages' names, enforced by `pnpm lint:deps` (#31439); `Scalars` and `Shape` come only from the framework and the facades (#31448, after prisma/web#9140). Closed out in prisma/orm#31452. Follow-ups filed: TML-4077 to TML-4083; TML-4077, the docs fix, merged in prisma/web#9152 | `8.0.0-rc.29` (2026-12-17, under `next`) carries all of it. The spec's opening example passes on the published `8.0.0-rc.29` with `prisma` 8.0.0-rc.45 (2026-12-18, pocahontas-55): removed paths fail at type check and at run time, and no published path or name of the five GA platform packages contains "internal". TML-3992 and TML-3993 are done (prisma/composer#528, prisma/pdp-control-plane#6581) | No |
| 4 | ✅ 2/2 | API check in CI | Must | none | Both checks are required on `main` | Follow-ups after GA, below | No |
| 5 | ✅ 8/8 | Additions that break | Must | none | Done and closed out (prisma/orm#31436). Shipped in `8.0.0-rc.29`; the spec's opening example passes on it with `prisma` 8.0.0-rc.45 (2026-12-18, pocahontas-55): an exhaustive switch over an error-code union does not compile, `db.fragment` works, and an extension aggregate named like a later builder method is accepted | None | No |
| 6 | ✅ 8/8 | Versions, levels, dependencies | Must | none (keithrichards-58, handed over) | Everything before the release merged. `8.0.0-rc.26` and later contain prisma/orm#31204 | The clean-up right after 8.0. create-prisma lists the platform packages since prisma/create-prisma#150 merged on 2026-12-03 (TML-3956) | No |
| 7 | ✅ | Prisma's own tables | Must | none (godot-67 finished) | Done and closed out 2026-12-17 (prisma/orm#31457; follow-ups TML-4084, TML-4086 and TML-4087 fixed in prisma/orm#31464). Shipped in `8.0.0-rc.29`; the opening example passes on it, on PostgreSQL and MySQL, for new databases and databases set up by rc.28. The duplicate ledger row stays, with the reasons in ADR 339. The extension pack install schema moved to GA plan stream 6, row 18 | Three rollout items have no owner: 4 (squash the release candidates' migrations, TML-4085) and 15 (emit the space's contract again after the last hash change), both done just before the cut; and 24 (Supabase's guide), which needs a Supabase project to test against | No |
| 8 | ⏳ | Promised behaviour in reference docs shipped in each package | Later | none | Not started; placed after GA | Choose which packages ship reference docs, and what counts as promised | No |
| 9 | ✅ | Each pull request classifies its behaviour changes for the release notes | Aim | morse-47 (session classify-changes) | Merged 2026-12-17 in prisma/orm#31460. The pull request template has a "Kind of change" section (no change, new feature, bug fix, change to undocumented detail, security fix, dropped support for a version its maker ended, breaking change) and a box for rejecting input an earlier release accepted. A CI check fails a pull request without a kind; pull requests opened before 2026-12-18 are exempt. `create-pr`, `contrib-pr` and `publish-npm-version` write the section; `draft-release-notes` groups by it. Rejecting contract, config or command input an earlier release accepted counts as a bug fix, security fix or dropped support, otherwise breaking, which is stricter than the spec's section 5.3 (open question 10) | An admin makes "Kind of change stated" a required check once older open pull requests are edited or closed; then remove the exemption in `.github/workflows/scripts/kind-of-change.mjs` | No |
| 10 | ⏳ | A deterministic upgrade tool, not a guide | Later | none | Not started; notes from prisma/orm#31263 on the error advice it should replace | Design the tool, starting from the two existing upgrade scripts | No |
| 11 | ⏳ | Supported Node.js, TypeScript and database versions follow each maker's lifetime, tested in CI | Later | none | Not started; no notes yet | List each maker's support lifetime for Node.js, TypeScript and each database | No |
| 12 | 🔄 | Published policy | Must | lovelace-53 (CLI section, after row 13's current work) | Policy live, with Composer's section (prisma/composer#517, prisma/web#9127). Deno support is dropped everywhere; it reaches users with the next ORM, create-prisma and CLI releases. The CLI section is left (TML-4025). CI for MongoDB's minimum version and Bun (TML-4018) is not planned. khan-87 merges prisma/web#8969 on release day | The policy page's CLI section | Yes |
| 13 | 🔄 | The `prisma` tool's interface | Must | lovelace-53 (from anastasia-63), in prisma/prisma-cli; ramone-79 finished the ORM's commands (prisma/orm#31456, merged) | A second copy of our packages stops ORM and Composer commands with `CLI.SECOND_PACKAGE_COPY` (prisma/prisma-cli#417, in `prisma` since before `8.0.0-rc.43`). `--json` prints one result envelope with a published schema: in `@prisma/cli-engine` 0.11.0 and the CLI's own commands (prisma/prisma-cli#449, #455, #456), in Composer (prisma/composer#519) and in the ORM (prisma/orm#31440). prisma/orm#31446 (merged 2026-12-16) gives the ORM commands' results one shape and schemas | The policy page's "Prisma CLI" section (TML-4025), and the rest of every command's flags, exit codes and output | Yes |
| 14 | ⏳ | Config, CLI and query builder input warn before a later release rejects it, as schema files already do | Aim | none | Not started; split out of project 9 on 2026-12-17 | Decide whether it is needed at GA, then design it | No |
| 15 | ⏳ | A change made for a database below GA (MySQL, MariaDB, SQLite) does not change PostgreSQL's behaviour: such changes stay out of the shared SQL family and framework packages, or tests show they do not affect a GA target | Aim | none | Not started; split out of project 9 on 2026-12-17 | Decide whether it is needed at GA, then design it | No |

### Left before GA

The projects above are done, but some owe items on the 8.0 rollout checklist (`planning/rollout-8.0.md` on branch `planning/prisma-8-ga`), which has each item's full text and check. 8.0 launches in two steps: a GA release candidate on `latest` (the soft launch), then the same code as `8.0.1` (promotion to GA).

| Checklist item | What | From project | Owner | When |
| --- | --- | --- | --- | --- |
| 2 | Delete the readers of format version 0 | 2 | none | Before the GA release candidate |
| 3 | Save samples of every file and database record 8.0 writes | 2 | none | Before the GA release candidate, after the last hash change |
| 4 | Squash the release candidates' migrations of Prisma's own tables (TML-4085) | 7 | none | Before the GA release candidate, after the last hash change |
| 15 | Emit Prisma's own contract space again after the last hash change | 7 | none | Before the GA release candidate, after the last hash change |
| 24 | Supabase's Prisma guide works with Prisma 8 | 7 | none; needs a Supabase project from Will | Before the GA release candidate |
| 11 | The `prisma/config` and engine promises (TML-3986) | 3 | prisma-cli maintainers; nobody tracking | Before the GA release candidate |
| 14 | `SqlRuntimeBase`'s prepared-statement members: mark Early Access or promote | 3 | none | Before the GA release candidate |
| 25 | The "marker" to "signature" renames reached Composer and the CLI | lead | buckbeak-90 | Before the GA release candidate |
| 19 | No `prisma` process runs a second copy of our packages: decision record and policy page | 13 | lovelace-53 | Before the GA release candidate |
| 21, 26 | Extension badges and the docs that say 8 is released | 12 | buckbeak-90 to arrange | Soft launch |
| S1, 32 | GA release candidate on `latest`; dry run of the `8.0.1` publish | lead | buckbeak-90 to arrange | Soft launch |
| 27, G1 | `prisma` as plain `8.0.x`; policy says the promise is in effect | 12, 13 | buckbeak-90 to arrange | Promotion to GA |

Outside this stream: the capabilities rename (GA plan, stream 6 row 10, iommi-43): prisma/orm#31263 and its documentation clean-up #31269 merged; the next design, capabilities listed in a block of the Prisma schema, is a draft (prisma/orm#31447).

## Projects that GA requires

### 2. Make later releases read the files and database records of earlier releases

**Purpose.** After an upgrade, what Prisma wrote into a user's repository and database works as it is. The user regenerates nothing and runs no repair command. An application never stops serving queries because of those records.

**What it achieves.**

- Every stored file records the version of its format, and every reader checks it before interpreting the file. A reader that meets a version it does not know says so, and a command that would change the database or the user's files from such a record stops and changes nothing.
- The same stored content produces the same hash in every release of the major.
- The check that compares a running application's contract with the database's marker only warns.
- Samples of everything `8.0.0` writes are saved, and every later release is tested against them.

**How, where we know.**

- Add a format version to `migration.json` and to ref files, and decide how `ops.json` is covered. A reader reports an unknown version as such, before it validates the shape. Rename the contract's `schemaVersion` field to a name without "schema", and give existing files a path to the new name. Decide which unknown fields an earlier release may ignore: today a contract reader and the `migration.json` reader reject any unknown field (task 10).
- Remove the contract's format version from the inputs of the storage hash, and provide the move for existing projects and databases, since every storage hash changes. Save a fixed set of contracts with their hashes and test that the current code reproduces them (task 11).
- Turn each failure to read or decode the marker into a warning. Today such a failure fails the query (task 13). prisma/orm#30537, open since October, changes the same code.
- When the formats are fixed at `8.0.0`, save one sample of each stored file and each database record, and a set of migrations with their snapshots. Test on every release that the current code reads the samples and applies the migrations, for PostgreSQL and MongoDB (task 12).

**Where it stands (2026-11-30).** Done: prisma/orm#31198, #31200, #31203 and the close-out #31277. Left for the rollout: the upgrade check from `8.0.0-rc.25` on the next release candidate (item 0.1), deleting the readers of format version 0 (item 2) and saving the samples of what 8.0 writes (item 3).

**Decided when it started.** The design is in [designs/2-stored-files-and-records.md](designs/2-stored-files-and-records.md). Since then: the SQL profile hash covers the contract's capability list, because signing is the one check that a database provides them.

### 3. Minimize the exported TS APIs of GA packages and guarantee them until the next major version

**Purpose.** Everything a user can import from a GA package keeps working until Prisma 9. So before `8.0.0` we export only what we mean to keep.

**What it achieves.**

- Each published package exports only what we intend to support for the whole major. This holds for the facades and for the platform packages.
- No published import path and no exported name contains "internal".
- An application depends on its facade, its extension packages and the `prisma` tool, and on nothing else from us.
- Our own products use only what any user can: the Supabase extension, Composer, the `prisma` tool and the control plane.

**How, where we know.**

- Remove every export we do not intend to cover. The 21 published packages have 1,036 export paths; `@prisma/orm-postgres` has 164, including general helpers such as `./utils/array-equal` (task 3).
- Rename every published import path that contains `internal`: 15 paths in 7 packages, such as the facade's `./internal/options`. Each export in them gets a proper entrypoint, a name that carries its level, or is removed. Exported names such as `InternalError` are renamed too (task 8).
- Give the Supabase extension supported names for what it builds on, and delete the facade's four `internal` paths (task 7). Supabase's client is a variant of the facade's client: it assembles the same parts with a role bound first, and its application already installs `@prisma/orm-postgres`. Every part it takes is code `postgres()` itself runs, so nothing new is added to any bundle.
  - **Stays in the facade, exported from `@prisma/orm-postgres/runtime` with the Early Access prefix:** the connection handling (`ea_resolveOptionalPostgresBinding`, `ea_connectWithBinding`, the type `ea_PostgresBindingRules`), `ea_buildPostgresQueryMembers` and its options type, and the option checks (`ea_validateTransactionOptions`, `ea_validateCursorOptions`, `ea_toDriverCursorOptions`). `ea_buildPostgresStaticContext` and its return type are exported from `@prisma/orm-postgres/static`, where the code lives, so they stay usable without `pg`. No new import path: a separate one would keep no code out of a bundle, and a level is never written in a path.
  - **Stays in the facade too, found while building (2026-11-28):** the runtime class Supabase subclasses, as `Ea_PostgresRuntimeImpl` from `runtime`, and the contract check, as `ea_validatePostgresContract` from `static`. Moving them to `@prisma/orm-target-postgres`, as first planned, would break that package's rule of not importing the SQL runtime, which keeps the control plane from loading execution code: the class extends `SqlRuntimeBase` from it. The contract check shares its validation cache with `contractFromJson`, so it stays beside it. Supabase imports `IsolationLevel` and `role` from the target directly, where they are already defined.
  - **Why the prefix:** these functions are the seams inside `postgres()`, cut out so Supabase could reuse them. Exporting them at GA would freeze the client's internal structure until Prisma 9. They are promoted when a second caller shows which hold up.
  - **The types that describe the client** (`PostgresQueryMembers`, `PostgresTransactionContext`, `PostgresTransactionOptions`, `PostgresBinding`, `PostgresOptionsBase`, `isPgClient`) stay exported from `runtime` at GA.
  - **Supabase names `@prisma/orm-postgres` as a peer.** This is the one stated exception to two recorded positions: that extension authors build only against platform packages, and that an extension does not name a facade as its peer. Supabase is tied to this facade by its purpose. The decision record on the published packages and the design for project 6 each gain a sentence saying so.
  - **Supabase also imports the SQL family's `internal/prepared-query` path.** The family package gives that a proper name, at Early Access as well.
- Applications import `definePrismaConfig` from the `prisma` package's `prisma/config` entrypoint, and no longer list `@prisma/cli-engine` (prisma/orm#31253, merged 2026-11-29). This replaces the first plan, importing it from `@prisma/cli-engine`: a project that listed the engine could drift from the version its `prisma` needs, and `init` wrote a caret on it. `prisma/config` had been rejected because `prisma` is built from the ORM's toolchain, so this repository's examples and templates depend on a package built from it; we accepted that. Having each facade export it again stays rejected: the config file also holds Composer's settings, so a project without the ORM would need another source. Two promises remain before 8.0 (rollout item 11, TML-3986): `prisma/config` is a stable entrypoint kept until Prisma 9, and `@prisma/cli-engine` gets a stable major, because `@prisma/orm-toolchain` names it as a peer (task 18).
- Remove the package `@internal/extension-author-tools`. Its one tool, `prisma-8-check-pins`, was written for extension authors but is never published, nothing runs it, it checks `@internal/*` names no extension lists any more, and it checks exact versions, which ranges replace from release 8.0 (project 6). With ranges, the package manager reports a mismatch at install, so no replacement is needed now; if a check for extension authors is wanted later, it belongs in the `prisma` tool, which they already have. This follows from the purpose above: everything an extension author is told to use is published and covered, or it does not exist.
- Keep or replace each entrypoint that Composer, the `prisma` tool and the control plane import, and change their imports. What each imports is in [analysis.md](analysis.md) (task 22).

**Where it stands.** See row 3. Follow-ups recorded in step 6 of `projects/reduce-exported-apis/plan.md`: whether the MariaDB facade keeps re-exporting MySQL's `contract-builder` names (before MariaDB or MySQL is GA); a config that names its own family, target, adapter and driver still imports the generic `defineConfig` from the toolchain (needs interface design); and a build check that no published package's type declarations name an `@internal` package (after 8.0).

**To decide when it starts.** Nothing. The names that depend on the capabilities project (whether the facade's exports carry a database version) are settled there: they do not. This project may prove to be two once its pull requests are counted.

### 4. Catch breaking changes and accidental new exports in CI, by comparing each package's API with the last release

**Purpose.** We find out before a release, not from a user, that a change breaks code written against an earlier release. We also find out when something became importable that we did not mean to support, because an API we expose by accident is one we are then bound to keep.

**What it achieves.**

- A check in CI compares each package's exported API with the last release. It fails on a removal or an incompatible change to anything GA.
- It reports every added API, and an addition is merged only when the reviewer approves it as intended.

**How, where we know.**

- The approaches other projects use are in [research/public-api-compatibility.md](research/public-api-compatibility.md). The check needs its own design document (task 5).
- A comparison of exported declarations does not see a change to a query's result type, which is computed from the user's input. Type tests written against the published packages cover that.
- The check treats a new required member on an interface that users implement as a break, through the test of each exported function that accepts the interface. No list of which interfaces users implement is kept: the decision record on the API checks rejected one, because it goes out of date without anyone noticing.

**Decided when it started.** The checks compare each package's types and the example apps with the last published release, and fail on any break not recorded in the package's `api-breaks.json`. They fail now, during the release candidates. A name starting `ea_`, `preview_` or `rc_` may break, unless a promotion left it as another name for a GA API.

**Decided on 2026-11-28.** TML-3977, which makes the check compare each package with its own last release, is not needed for GA. We release all packages in sync today. If that policy changes, it changes after GA, and the check changes with it.

**Found on 2026-11-29, can follow GA.**

- "API compatibility" is not a required check on `main`, so the merge queue let two pull requests through that each passed alone and broke the check together: prisma/orm#31244 changed `MongoRuntimeOptions`, which made the `createMongoRuntime` record from #31192 stale. #31252 renewed the record. Done 2026-11-29: "API compatibility" and "API changes named" are now required checks on `main`.
- Nothing refuses two `api-breaks.json` records for the same export and test. `main` already has such pairs, such as `./runtime` `PostgresRuntimeImpl` in `@prisma/orm-postgres`, where an older record that matches nothing sits next to the one in use. That makes merges like the one above harder to read. A check that reports a record matching no current export as removable, or refuses a duplicate, would catch it. Found by niamh-86.

### 5. Prevent new error codes, built-in names and builder methods from breaking user code

**Purpose.** A release may add features at any time, and an addition must not affect an application that does not use it. In three places today an addition would break existing code. Two of the fixes change published types, so they cannot wait until after `8.0.0`.

**What it achieves.**

- Every exported set that a user's code may handle case by case is declared open or closed. An open set's type has a catch-all member, so the compiler makes the user write a default branch from the start.
- A user's name never puts a built-in name on the ORM client out of reach.
- An extension's name is never taken away by a method we add later.

**How, where we know (all task 19).**

- List the exported sets, such as `SqlMigrationRunnerErrorCode`, `EmitFailureCode` and the `kind` values of query-tree nodes. Declare each open or closed and add the catch-all member to the open ones.
- Give each built-in name on the ORM client a way to be reached when a user's name hides it. Today a user namespace named `fragment` hides `db.orm.fragment`.
- Stop refusing an extension's aggregate operation whose name matches a collection builder method (`ORM.AGGREGATE_OPERATION_RESERVED`). Today, adding a builder method would make a working extension throw.
- Add a check that fails when an error code disappears.
- Show that the API check catches a new required member on an interface users implement, by planting one on a real interface. (Changed on 2026-11-28 from recording a list of those interfaces, which the decision record on the API checks rejected.)

**Agreed so far.** A set that may grow gets a catch-all member such as `(string & {})`, so a user's exhaustiveness check cannot compile and a new case falls to their default branch. A set marked closed changes only in a major version.

**Decided on 2026-11-29 (niamh-86 with Will).** The client keeps names we choose and names a user or an extension chose on separate objects: the query-fragment builder moves from `db.orm.fragment` to `db.fragment`, so a user's `fragment` cannot hide it. Where an extension's name and ours share a space, the name already written wins: an extension's aggregate operation named like a collection method added after 8.0 is installed and wins, and `orm()` refuses only the names a collection has in 8.0. Nothing moves under `using`. In PSL the user's own name wins and ours has a qualified spelling, as section 5.1 of the spec says; the two agree. The record is decision record 342.

**Where it stands.** Done; see row 5.

**Update 2026-12-04.** prisma/orm#31320 merged: query operations are keyed by name and column type, and `orm()` refuses a clash only where decision record 342 says it should. Its review raised three points. First, only the target's names are protected: pgvector and postgis count as third-party extensions, so a later release of one could add a name a third-party extension already uses on another codec, and `fns.<name>(value)` would then throw at query time. The recommendation is a fixed 8.0 name list for each of our extensions; this is open with Will, and is the same question as the one on #31259 above. Second, `targetOperationNames` in the SQL family lists PostgreSQL's names, so extensions on MySQL and SQLite cannot use them; each target could declare its own. Third, `OperationCodecTraits` and `AggregateCodecTraits` are the same type under two names, and could be merged before 8.0.

### 6. Show whether something is GA in a package's version and an API's name, and release each package at its own level

**Purpose.** A user can tell from their own `package.json` and code which parts of Prisma 8 the promise covers. Each database reaches GA on its own date: PostgreSQL can be GA while MySQL is a preview.

**What it achieves.**

- The four levels, Early Access, Preview, Release Candidate and GA, are defined in full and published in the Prisma 8 docs, in place of the five undefined labels used there before.
- Each of the 21 packages has a level, written in its version. An API below GA inside a GA package has its level at the start of its name.
- The release process publishes each package at its own version and tag, and can cut `8.0.0` and a later major.
- The command-line tool and the library in one project come from one install of our packages: `prisma` stops when it finds a second one (decided 2026-11-30, built in project 13). This replaces the decision of 2026-11-28 that the tool runs the project's own copy of the toolchain.

**How, where we know.**

- Turn the working definitions in [maturity-levels.md](maturity-levels.md) into exact requirements for a package to enter each level, and settle every point in its section 6: version numbers while packages are at different levels, what happens to the name `preview_foo` when the API reaches GA, and how a level is written where the name is not a TypeScript identifier. State how the levels relate to the support categories in prisma/orm#25843 (task 1).
- Change the release scripts and workflow. Today they give every package one version, publish everything under `latest`, and cannot produce `8.0.0` without a hand edit. Decide the version ranges between our own packages from `8.0.0`, which are exact pins today, and change the publish step to write them. State the 12 months of fixes for the previous major in `SECURITY.md`, `docs/oss/versioning.md` and the docs (task 16).
- Take along five small corrections that are true of the code today and listed in that handover file: remove a stability scheme for capabilities that was never built from the Ecosystem subsystem doc and `docs/reference/capabilities.md`, note that the per-component version matrix in the decision record on versioning was never built, and three wording fixes in `docs/oss/versioning.md`, the decision record index and `AGENTS.md`.
- Dropped on 2026-11-27: a "How to upgrade" section in each release's notes, with steps a person can follow. After GA an upgrade within Prisma 8 needs no changes for anything that is GA, so per-release upgrade instructions matter only during the release candidates, and no more work goes into them.
- Update the upgrade skills before GA. Today they describe moving from one release candidate to the next. From `8.0.0` an upgrade within the major needs no change, so skills that still describe release-candidate upgrades would tell users the opposite of the promise.
- Dropped on 2026-11-27: delivering a corrected upgrade guide to users another way (TML-3942). `prisma skills sync` is the only thing that moves skill files into a project, and nothing else fetches or copies them. What remains of that work is a docs change: the upgrade instructions write a caret only at the newest release, because a caret at an earlier step lets the install jump past it.
- Decided on 2026-11-27: anything on `main` can be released at any time, so a fix ships in the next release. There is no fix release of one package alone and there are no release branches.
- Its public docs on prisma.io are not this project's work. What they must say, with the merged source for each statement, is in [handovers/public-docs-from-project-6.md](handovers/public-docs-from-project-6.md): the maturity levels go to project 12, and what an application installs goes to stream 5 of the GA plan.
- Write the procedure for releasing `8.0.0`, with the list of docs to rewrite on that day. A draft is in prisma/orm#31194, which was not merged.
- Dropped on 2026-11-28: a check in the `prisma` tool that compares the toolchain it carries with the project's ORM packages (task 17). Once project 13 has made the tool run the project's own copy of the toolchain inside a project, which the peer ranges of prisma/orm#31204 hold to the library's release, there is nothing to compare; outside a project there is nothing to compare with. Today the tool does not do this: `prisma` depends on `@prisma/orm-toolchain` and `@prisma/orm-framework` at one exact release and imports the toolchain directly, so a project on another release gets a second copy, and a mismatch fails with an error that names no versions. Project 13 must build the change before 8.0, or the mismatch ships at GA. Changed on 2026-11-30: project 13 builds a comparison of install locations instead, so a comparison returns, though not of minor versions; see project 13.
- The API compatibility job must find each package's last release at that package's own version: from release 8.0 the GA packages are `8.0.1` and the Early Access ones `8.0.1-ea.0`, and the job today looks for every package at the root version, so it would fail on every pull request (TML-3987, which GA waits for). Comparing each package with its own last release, and letting a package below GA break, is TML-3977 and can follow GA.
- Make create-prisma list the platform packages in the apps it generates, in its first release on an ORM version that contains prisma/orm#31204. That pull request makes the database packages name the platform packages (framework, family, target, toolchain) as peers, and `prisma orm init` writes them and every required peer they declare, such as `temporal-polyfill`, into the app's `package.json`. Since prisma/orm#31253 the engine is the one peer an application does not list. create-prisma writes that file itself and does not run `init`, so its Yarn apps would get none of them, and npm, pnpm and Bun apps would fail the same way where installing peers is turned off. Generated apps list the same packages at the database package's version, for every package manager, for example by copying the database package's `peerDependencies` and adding the toolchain's required peers. The code is `writePrismaDependenciesEffect` in create-prisma's `src/tasks/install.ts`, and `src/constants/dependencies.ts`. create-prisma 0.14.10 lists only `@prisma/cli-engine`, for Yarn apps. Its CI builds one Yarn MongoDB app and no Yarn PostgreSQL app; add one.

**Where it stands (2026-11-30).** Everything the project can do before the release is merged: prisma/orm#31204, #31212, #31222, #31236, #31240 and #31251, and prisma/prisma-cli#405. Left: create-prisma lists the platform packages (TML-3956), once a published release contains #31204, and the clean-up right after 8.0.

**Decided when it started.** The design is in [designs/6-maturity-versions-and-dependencies.md](designs/6-maturity-versions-and-dependencies.md), and the versioning page the project ships, `docs/oss/versioning.md`, is the authority for the points [maturity-levels.md](maturity-levels.md) listed as open.

### 7. Bring Prisma's own database tables up to date in each release, so no upgrade fails on them

**Purpose.** An upgrade never fails because the tables Prisma keeps for itself in a user's database were created by an earlier release.

**What it achieves.** The requirement in section 6.4 of the spec: the ordinary migration system brings Prisma's own tables up to date, through the commands the user already runs. The user never edits or drops them by hand.

**How.** The agreed design is in [designs/7-prismas-own-tables.md](designs/7-prismas-own-tables.md): each target has a contract space for its own tables, which the framework adds, reads from the installed package and applies before every other space. The marker splits into contract signatures (`prisma.signatures`, per space) and configuration (`prisma.config`, per database), beside `prisma.ledger`. `8.0.0` writes the marker row for that space, which is why this project is needed for GA. On PostgreSQL today the tables are created only if absent and never changed afterwards, and a real database has already failed this way; see [analysis.md](analysis.md) (task 4).

- **A last slice:** decide whether PostgreSQL's contract table, which keeps one copy of each contract for Prisma Studio's Migrations view, becomes a first-class feature: a framework interface every target provides, and a setting that controls whether contracts are stored. Until then it stays an undocumented PostgreSQL feature (section 10 of the design).

**Where it stands (2026-11-30).** Done: prisma/orm#31234, carrying #31242. PostgreSQL's schema is named `prisma`, not `_prisma` as first designed, so every database uses one spelling and tables users read carry no private mark. Left for the rollout: squash the release candidates' migrations of these tables at 8.0 (item 4), publish the Studio release that reads the new names (item 5), read policies through a channel of their own (item 16), and check Supabase's Prisma guide (item 24).

**To decide when it starts.** Nothing. The design is settled.

### 12. Publish one versioning and compatibility policy for Prisma's open-source products, and a page for each product that applies it

**Purpose.** A user can read the promise itself, and the ORM, the `prisma` command-line tool and Composer make the same promise in the same words.

**Why a general policy.** Project 13 brings every command of the `prisma` tool under the policy, Composer's included, and its work runs in the prisma-cli repository and in Composer's command-line package as well as here. Those repositories need a policy written for any product, not one written for the ORM. Other Prisma products can adopt it later without changing it.

**What it achieves.**

- One general policy, published on prisma.io from prisma/web. It names no product. It says what each part of a version number means; defines the four maturity levels (Early Access, Preview, Release Candidate, Generally Available) and how a user sees each one (a version suffix on a package, the level in an API's name, the level in a command's help text); says what is promised for each kind of thing a product exposes (code APIs, data it stores, commands and their machine-readable output, configuration); how a change is classified and announced; and how long the previous major receives fixes.
- A short page for each product: the ORM, the `prisma` tool and Composer. It lists what the product exposes (its packages, its commands, what it stores) and any exception to the general policy.
- Each repository's own versioning document links to the general policy, and its checks and release scripts apply it.

**Changed while building (2026-11-30).** One shared page replaces the general policy and the page per product: https://www.prisma.io/docs/versioning-and-support (prisma/web#8959 and #8962). Prisma ORM follows it in full, and it says what holds today for the `prisma` tool and Composer. `docs/oss/versioning.md` links to it (prisma/orm#31267). Left: the tool's section, written when project 13's check merges; a docs pull request in prisma/orm that links the READMEs to the page and brings the decision record on version support in line with it; and the extension badges in prisma/web on the day 8.0 is published (rollout item 21). The points below are the plan as first written.

**How, where we know.**

- Split [spec.md](spec.md) into the general policy and the ORM's page. Section 13 of the spec says which part goes where.
- Publish it as soon as it is written, not after the other projects. It sets the requirements for each maturity level, and project 6 is setting every ORM package to its real level now, so what we publish matches what we ship. Where something does not yet match, we say so and say that it is being worked on.
- Start from [handovers/public-docs-from-project-6.md](handovers/public-docs-from-project-6.md), part B. It lists what the page must cover and the section of `docs/oss/versioning.md` on `main` that is the source for each point.
- Prior art to verify before citing: Google Cloud's single page of launch stages, which every product refers to, and the Kubernetes deprecation policy, which covers its API, its command-line flags and its feature flags with rules for each maturity level.

### 13. Keep scripts and agents that drive the `prisma` command-line tool working, by designing every command's flags, exit codes and machine-readable output before `8.0.0` and checking them in CI

**Purpose.** A script or an agent that calls a command and reads its result keeps working across every `8.x` release, and can tell what each field of the output means.

**Why it is a project of its own.** The policy promises three surfaces: the TypeScript API, what Prisma stores, and the command-line tool. Projects 3 and 4 decide and check the first, and project 2 the second. No project did either for the third. Its intent is different from theirs, it needs its own design, and its work is spread over every command. It covers the whole `prisma` tool, the commands of every product in it, Composer's included. `prisma` takes the ORM's major and minor version (project 6), and a user who sees `prisma` 8.4 reads that number as one promise for every command in it. The config file is not here: its options are TypeScript types, which projects 3 and 4 cover.

**What it achieves.**

- What a script may depend on is written down: each command's name, flags, exit codes and every output a program reads. That is all output not written for a person: the `--json` documents, the data lines a command prints to stdout, the Markdown output, which agents read, and any file a command writes for a program to read, such as a report.
- Each of those outputs follows one set of principles, and the ones that do not are corrected before `8.0.0`, because a format cannot change after it.
- A check in CI fails when any of these changes incompatibly, as project 4's does for exports.

**How, where we know.**

- Survey every command: its flags, its exit codes and each machine-readable output it has. The `--json` output is the largest part. Today nobody has designed it: each command's document is whatever was chosen when the command was written. The data lines already have a rule in the CLI Style Guide (tab-separated fields, new fields only appended). The Markdown output is produced by `@prisma/cli-engine`, which renders every command, and has no written rule yet. So part of this project's work is in the engine, and the survey decides what in that output a reader can depend on.
- Settle the principles in a decision record, for every machine-readable format: what a document reports (the result, or the input given back), stable names, one meaning for each field, how an error is shaped, what a reader must ignore so that an added field does not break it, how a format is versioned, and which maturity level it has. The "JSON semantics" section of the CLI Style Guide is the starting point.
- Each command's help and usage text states its maturity level when it is below GA. A command that is GA carries the full promise, including any file it writes. No other form is added to mark a level: no `alpha` or `beta` command groups, no change to the command's name.
- Bring each command into line, and add the check.
- Publish a schema for every machine-readable format, as `prisma orm init` already does with `@prisma/orm-toolchain/cli/init-output`, so that a program reading it can test against the real format. This includes `@prisma/composer-cli`'s `deploy --report` file. Whether it ships a schema or a sample report today is not checked.
- In create-prisma, test the deploy report parser (`src/tasks/composer/deploy-report.ts`) against the report the pinned `@prisma/composer-cli` writes, using that schema or by running the pinned version. Today its tests in `tests/telemetry.test.ts` use hand-written reports, so they pass whatever the pinned tool writes. That is how the move from format `1` to `2` went unnoticed. This is the consumer's own check and stays even after the tool's own check exists.
- The work and the checks run in three repositories: this one (the ORM's commands), prisma-cli (the `prisma` tool and `@prisma/cli-engine`), and Composer's command-line package (`@prisma/composer-cli`). The design is done in this stream. `@prisma/composer-cli`'s own version number becomes internal: users rely on the version of `prisma`.

**The example that raised it.** `prisma orm init --json`, whose schema is in `packages/1-framework/3-tooling/cli/src/commands/init/output.ts` and is published as `@prisma/orm-toolchain/cli/init-output`. Its `package` field is one string, the database package, although `init` installs many packages, which it reports separately under `packagesInstalled`. Its `target` field held `'postgres'` or `'mongodb'` until prisma/orm#31093; since then it holds a short name for a database in Prisma's list and a package name for any other, so a reader cannot tell which kind of value it has. Nothing documented reads either field.

**A second example.** create-prisma runs `prisma deploy --report <file>` and, on a failed deploy, reads `failure.code` from the file for telemetry. The file carries a format version, now `2`. create-prisma's parser accepted only `1`, so when the format moved to `2` the code was dropped with no error and no failing test. It was found by reading the code and fixed in create-prisma 0.14.10. Nothing yet would catch the next change.

**Already decided.** The input flag `--target` keeps its name. Project 6 changes no JSON format.

**GA waits for it.** `8.0.0` is not released until this work is complete. No output ships uncorrected under a lower maturity level.

**Survey.** Every command of the three repositories is surveyed in [research/2026-11-25-prisma-cli-surface-survey.md](research/2026-11-25-prisma-cli-surface-survey.md): 91 commands, their outputs, and 21 issues for the design to settle.

**A problem it must answer: updating `prisma` can lock a user out of their own project.** `prisma` keeps its own version numbers and carries a copy of `@prisma/orm-toolchain`. When it runs an ORM command it stops if that copy and the project's ORM packages are on different minors (project 6). So a user who updates `prisma` gets a toolchain newer than their application's packages and a tool that refuses to run, and they may not be able to move the ORM packages at once: an application on a database below GA stays on its release until its dependency lines are edited by hand. Manual QA in project 6 hit this with a SQLite application. Decided on 2026-11-28: inside a project the tool runs the project's own copy of the toolchain, which the application already lists, and uses its own copy only outside a project, for example for `orm init`. The commands that read and write a project's files then come from the same release as its library, so there is nothing to compare and no lock-out. Rejected: a stated way to install the `prisma` version that carries a given ORM release, because it leaves the user to fix by hand a mismatch the tool created, and ties every update of `prisma` to a move of the ORM. To check first: how `prisma` loads the `orm` command family today, in prisma/prisma-cli. To design: how `prisma` decides it is inside a project, and what it does when the project's toolchain is missing or too old for this `prisma` to load. This replaces project 6's planned check of the toolchain the tool carries. GA waits for this.

**Changed on 2026-11-30.** Design changed 2026-11-30, agreed with Will and recorded in `.drive/projects/project-toolchain/spec.md` on prisma/prisma-cli branch `claude/project-toolchain`: no package of ours runs as two copies in one process. Before an ORM or Composer command runs, `prisma` resolves `@prisma/orm-toolchain` and `@prisma/orm-framework` (and `@prisma/composer` for Composer commands) from the project and from its own location. If they are different installs it stops before loading anything, naming the package, both versions and both locations; with nothing in the project, it uses its own copies. This replaces the decision of 2026-11-28 that the tool runs the project's own copy of the toolchain. That needed two copies of the engine to work together, and stand-in commands for ones an older toolchain lacks. The reason for one copy: what a command writes is read later by the application's own runtime, and a newer toolchain could write what an older runtime does not understand. The cost: a user who updates `prisma` past their project's ORM release runs the project's own `prisma`, or updates the project. So the lock-out described above is accepted, with an error that says what to do, and project 6's dropped comparison returns as a comparison of install locations, not of minor versions. Also rejected: recognising framework values by shape so they work across copies, which does not answer the reason for one copy; and a guard on any second copy being loaded, which once crashed Composer services that load a second copy on purpose. The check runs only for ORM and Composer commands.

**To decide when it starts.** The design discussion for the commands' flags, exit codes and output has not been held. One question for it: project 6 puts a level in a flag's name (`--preview-foo`), while a command states its level only in its help text. Whether flags should follow commands, for one form across the tool.

## Projects that can follow GA

### 8. Define promised behaviour in reference documentation shipped inside each package

**Purpose.** A user can look up exactly which behaviour we promise not to change. The reference documentation is the specification: where it is silent, behaviour is unspecified.

**What it achieves.** A reference exists for every export of a GA or Preview package and for every CLI command, config option, error code and file format. It is generated from the code or stored beside it, and ships inside each package as Markdown, so it matches the installed version.

**How, where we know.** Name the reference for each kind of thing, write what is missing, generated where possible, and add a check for each kind that fails when something has no entry, as exists today for error codes. Rewrite the agent skill to refer to the reference where it restates behaviour today (task 14).

### 9. Classify every change to behaviour in its pull request, and list it by class in the release notes

**Purpose.** A user reads, in the release notes, every change in behaviour and why it was allowed. A change made for a package below GA never affects an application that does not use that package.

**What it achieves.** The author of a change states its class and the reviewer checks it. The four classes are in section 5.2 of the spec: a fix to wrong behaviour, a change to specified behaviour, a change to unspecified detail, and a security fix. Every release lists each change to behaviour with its class.

**How, where we know.**

- The pull request template and the review skills ask for the class, and a check rejects a pull request without one. The release notes group changes by class, always list a new rejection of input, and mark security fixes. `SECURITY.md` states that every security fix gets a published notice. Config, CLI and builder input gain a way to warn before a later release rejects, as schema files have today (task 15).
- Release notes carry no "How to upgrade" section: project 6 dropped it on 2026-11-27. Where one of the policy's exceptions requires a user to act, the release notes say what to do in the entry for that change.
- MySQL, MariaDB and SQLite share the SQL family package and the framework with PostgreSQL. Either changes for a package below GA stay out of shared packages, or tests show they do not affect a GA target (task 21).

### 10. Make the changes an upgrade needs with a deterministic tool, not a guide

**Purpose.** When an upgrade needs a change to a user's project, a tool makes it, with the same result on every run. A guide applied by an agent does not count.

**What it achieves.** The requirement in section 10 of the spec, within a major and for the move to a new major, including carrying migrations forward. Where the correct edit depends on what the user meant, the tool finds every affected place, changes none, and reports what must be decided.

**How, where we know.** The project defines what the tool is, how a change that needs one gets its part of the tool, and how the tool replaces today's per-release upgrade guides (task 9).

**Also in this project.** Probably retire the system of upgrade scripts under `upgrade-instructions/` with its coverage check. It exists for releases that may break, and from `8.0.0` a release within the major may not. Updating the upgrade skills is not here: it must happen before GA, and is in project 6.

**Advice that should name the tool.** From prisma/orm#31263, the SQL and MongoDB contract readers refuse a contract or migration snapshot that still stores `capabilities` (`CONTRACT.VALIDATION_FAILED`), with only "This contract was written by an earlier release of Prisma." The message names no fix, because the `contract-hash-inputs` script is an upgrade-instruction folder an agent applies through the prisma-8 skill, not a command a user can run, and its name changes at release. The CLI gives this refusal no next action at all: its link to the app upgrade instructions (`APP_UPGRADE_GUIDES_URL` in `next-actions.ts`) appears for other errors about a file an earlier release wrote, but not this one. So today the user sees only that sentence, and this project should add the advice. Once the tool exists, this refusal and the CLI's advice for any file an earlier release wrote (`next-actions.ts`, `snapshot-declarations.ts`) should name its command. The scripts `contract-hash-inputs` and `stored-files-format-version` are deterministic and safe to run twice, so they could be its first steps.

### 11. Follow each maker's lifetime for supported versions of Node.js, TypeScript and databases, and test them in CI

**Purpose.** A user knows which versions of Node.js, TypeScript, each database and each driver we support, and until when. We do not drop a version by our own choice within a major.

**What it achieves.** For each thing Prisma runs on, the docs state which event ends our support for a version. CI tests every supported version. A declared minimum cannot rise within the major unnoticed.

**How, where we know.**

- State the event for Node.js, Bun, Deno, TypeScript, PostgreSQL, MongoDB, the other databases and each driver, and publish it on the supported-versions page (task 6), and revise the decision record on version support, which says "We raise floors freely". That revision is being done ahead of this project, in project 12's docs pull request (dylan-26, 2026-11-30).
- CI runs against each supported version of Node.js, each database and each driver, and against the newest and the next TypeScript release. Each package declares its Node.js minimum, and a check fails when a declared minimum rises (task 20). prisma/orm#30669, open since October, declares one Node.js range on every package.

## Moved out of this stream

Finishing the rename of "extension pack" to "extension" (task 2) is terminology clean-up and not part of the compatibility promise. It is row 15 of stream 6 in the GA plan. On 2026-11-23 the old term appeared in 74 files under `docs/`, 136 under `packages/`, 9 under `examples/`, 5 rules, 2 skills, and 29 Prisma 8 pages in prisma/web. It is done when a search for "extension pack" finds nothing outside release notes and other historical records.
