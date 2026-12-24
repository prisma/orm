# @internal/cli

> **For the CLI command, install [`@prisma/cli`](https://www.npmjs.com/package/@prisma/cli) (`@next` dist-tag).**
> The unified `prisma` binary mounts this package's `orm` command family;
> the standalone npm package is no longer published. Inside this
> workspace, examples and apps run `prisma` from `@repo/prisma-bin`
> (`test/prisma-bin`), which loads this package from the built
> `@prisma/orm-toolchain` so the CLI and the project share one framework copy.
> This package's own `dist/bin.mjs` runs the CLI from source, for its tests.
>
> This package (`@internal/cli`) is both the CLI's implementation and the
> documented programmatic-API import target. Authors of build integrations,
> extension packs, and advanced config wiring import from
> `@internal/cli/config-types`, `@internal/cli/control-api`,
> `@internal/cli/commands/*`, and `@internal/config-loader`. These
> subpaths are less stable than the facade packages
> (`@internal/postgres/config`, `@internal/mongo/config`); prefer those
> for application-level config.
>
> This README is architecture and internal documentation for contributors.
> Command examples below use the workspace-local `prisma` bin; end users
> run the same commands through the published `@prisma/cli` binary.

Command-line interface for Prisma 8 contract emission and management.

## Overview

The CLI provides commands for emitting canonical `contract.json` and `contract.d.ts` files from the contract source that `prisma.config.ts` names. Generated files include metadata and warning headers to indicate they're generated artifacts and should not be edited manually.

## Purpose

Provide a command-line interface that:
- Loads the contract through the contract source in `prisma.config.ts`, which reads and evaluates the contract file itself
- Invokes the emitter to produce canonical artifacts
- Handles all file I/O operations (CLI handles I/O; emitter returns strings)

## Responsibilities

- **CLI Command Interface**: Contribute the `orm` command family to the `@prisma/cli-engine` shell; the engine parses arguments, prints help, and settles results
- **File I/O**: Read TS contracts, write emitted artifacts (`contract.json`, `contract.d.ts`)
- **Extension Pack Descriptor Assembly**: Collect adapter and extension descriptors for emission
- **Config Management**: Load and validate `prisma.config.ts` files using Arktype validation
- **Workspace-local bin**: Build emits `dist/bin.mjs`, the engine entry this package's tests spawn. Examples and apps run `@repo/prisma-bin` instead, which calls `runOrmBin` from `@prisma/orm-toolchain/cli` (the published toolchain ships no bin; the unified `prisma` CLI mounts the family instead)

### Wiring validation

The CLI performs **wiring validation** at the composition boundary: it ensures the emitted contract artifacts are compatible with the descriptors wired in `prisma.config.ts`.

This prevents runtime mismatches (for example: a contract that declares extension packs, but a config that doesn’t provide the matching descriptors).

Commands that enforce wiring validation:
- **`db verify`**
- **`db sign`**
- **`db init`**
- **`db update`**

If you hit a wiring validation error: add the required descriptors to `config.extensions` (matched by descriptor `id`) and re-run the command.

**Note**: Control plane domain actions (database verification, contract emission) are implemented in `@internal/emitter` and `@internal/framework-components/control`. The CLI uses the control plane domain actions programmatically but does not define control plane types itself.

## Command Descriptions

Each engine command declares a `brief` (one-liner used in command trees and headers) and a `description` (multiline text shown in help output). Both live on the command definitions under `src/orm/`; the engine renders them.

## Piped Output

The output format depends only on flags. Without `--json`, a command writes its human output to stderr and its data lines to stdout, so a pipe or `$(…)` receives only the data lines. Each command defines them in its presentation's `stdout`.

Data lines are a stable interface, like `--json`:

- Fields are tab-separated and come in the order in the table below.
- A field whose JSON value is absent is an empty field.
- A backslash, tab, newline or carriage return inside a value is written as `\\`, `\t`, `\n` or `\r`.
- Paths are relative to the working directory.
- New fields are only appended at the end of a line. Changing, removing or reordering a field is a breaking change.

Two commands print a document instead of data lines: `contract print` prints the PSL and `migration graph --dot` prints the DOT text, each as-is, without escaping.

| Command | Data lines |
|---|---|
| `migration list` | `space`, `name`, `from`, `to`, `operations` per migration |
| `migration status` | `space`, `name`, `from`, `to`, `operations`, `status` per migration; `status` is `applied`, `pending`, or empty when the JSON result leaves it out |
| `migration log` | `applied at`, `space`, `name`, `from`, `to`, `operations` per applied migration |
| `migration graph` | `space`, `name`, `from`, `to` per migration; with `--dot`, the DOT text |
| `migration show` | `key<TAB>value` lines, then `operation<TAB>id<TAB>class<TAB>label` per operation |
| `migration check` | `space`, `code`, `where` (the path the failure is about) per failure |
| `migration new`, `migration plan` | the directories written, each once, the baseline first |
| `migration ref list` | `name`, `hash`, `invariants` (comma-separated) per ref |
| `migration ref set` | the contract hash the ref now points at |
| `migration ref invariant add`, `delete` | the invariants the ref requires afterwards, one per line |
| `migration ref policy show`, `set`, `delete` | `setting<TAB>value` per setting the ref declares afterwards (`change`, `dataProtection.dataLoss`, `dataProtection.accessWidening`), `change` comma-separated; a setting not declared is left out |
| `db migrate` | `space`, `name`, `from`, `to`, `operations` per applied migration |
| `db migrate --dry-run` | `space`, `name`, `from`, `to` per migration that will run; there is no operation count before the run |
| `db sign` | `space`, `status`, `storage hash` per space; `status` is the JSON `outcome` (`created`, `updated` or `unchanged`). A run that leaves a space unsigned fails and prints no data lines |
| `orm init` | the paths of the files written |
| `contract emit` | the paths of `contract.json` and `contract.d.ts`, then each path it wrote under `migrations/` for an extension pack |
| `contract print` | the PSL, when not written with `--output` |
| `contract infer` | the path of the PSL file written |
| `contract format` | the paths of the files formatted |

The other commands print no data lines and declare why with `noDataLines(reason)`; their exit code is the result and `--json` carries the document:

- `db init` and `db update` apply a plan, not migrations, so the `db migrate` fields do not fit them.
- `db schema` prints a tree whose shape depends on the database family.
- `db verify`'s result is its exit code.
- `migration ref delete`'s result is its exit code.

`test/orm/command-stdout.test.ts` fails when a command returns an empty `stdout` without `noDataLines`.

## JSON output

Under `--json` every command prints one envelope on stdout, as `@prisma/cli-engine` defines it: `formatVersion`, `ok`, `commandId`, `exitCode`, then `result` when `ok` is `true` or `error` (one diagnostic) when it is `false`, and always `diagnostics` and `nextActions`. Each command's `result` follows the rules of the CLI's ADR 0008 (`What a script may depend on`): it is an object of data, with no `ok`, sentence, timing or `null`, one name per concept as the CLI's output names list them, and findings in `diagnostics`. A command that checks something reports its finding in `outcome` (`db verify`, `migration check`, and each space of `db sign`).

Each result has a JSON Schema, written from its arktype type in `src/orm/output/` by `pnpm --filter @internal/cli schemas:write` into `output-schemas/`, and published as `@prisma/orm-toolchain/cli/<command>-output.schema.json`, such as `cli/db-verify-output.schema.json`. Each command declares that path as its `outputSchema`. `test/orm/output-schemas.test.ts` fails when a file differs from its type or a command has none, and each command's tests check its real result against its type with no undeclared field allowed. A command's exit codes from 4 to 99 are declared only in its definition's `exitCodes`; no module exports them.

## Commands

### `prisma orm init`

Sets a project up for Prisma ORM 8: writes `prisma.config.ts`, a starter schema (PSL or TypeScript), `src/prisma/db.ts`, `prisma-8.md`, and `.env.example`; merges `tsconfig.json`, `.gitignore`, `.gitattributes`, and `package.json`, and, under pnpm 11 and later, `pnpm-workspace.yaml`; installs the facade, its required peers (the `@prisma/orm-*` packages it names as peer dependencies, directly or through another such package, and the other required peers those name), the driver packages it names, `dotenv`, and `prisma`, with our packages and `prisma` at the release running `init`; then runs `prisma contract emit`. It does not support Yarn Plug'n'Play, because it finds installed packages in `node_modules` folders; with Yarn, set `nodeLinker: node-modules` in `.yarnrc.yml`. Interactively it asks for the target, the authoring style, and the schema path; `--target` and `--authoring` make it scriptable.

**Where the files come from.** The facade writes them. It exports an *init contribution* as the default export of its `init` entrypoint (`@prisma/orm-postgres/init`, `@prisma/orm-mongo/init`, `@prisma/orm-sqlite/init`, `@prisma/orm-mysql/init`): the starter contract for each authoring mode, `db.ts`, the `.env.example` body, the quick reference, an optional README, the driver packages to install, the minimum server version, the `--probe-db` probe, for a package that reads Prisma 7 schemas, the Prisma 7 quick reference, and, optionally, the config's `contract:` entry (`contractEntry`). That entry is a TypeScript expression node (`ContractEntryNode`), built as a migration's operation calls are, on `TsExpression` from the framework's `ts-render` package: `renderTypeScript()` and `importRequirements()` give the text of the entry and the imports it needs, which the CLI merges into the config's import block with `renderImports`, and `contractValue(configModule)` builds the value that text computes from the exports of the `configModule` init has loaded, which the Prisma 7 path passes to that module's `defineConfig` to check the schema before writing. A package still says it takes a Prisma 7 schema by exporting `prisma7Schema` from its `configModule`. A package that gives none gets the CLI's own node of the same type: the contract path, or a call of `prisma7Schema` from its `configModule` with the schema path. The Prisma 7 check calls `contractValue` on whichever node the entry is. An entry whose text spans several lines is indented to its place in the config. The type is `InitContribution` from `@prisma/orm-toolchain/cli/init-contribution` (`@internal/cli/init-contribution` in this repository). The CLI that loads the entrypoint can be a different installed copy of the framework, and two copies do not recognise each other's classes, so the CLI recognises the node by its methods and never by `instanceof`. The CLI keeps what is the same for every target: which files exist and where, `prisma.config.ts` around the contribution's `configModule` (for a starter contract and for a Prisma 7 schema), `tsconfig.json`, the git files, the `package.json` scripts, the questions and the output. It names no target except in [`src/commands/init/target-packages.ts`](src/commands/init/target-packages.ts), the list of facades Prisma vouches for, and in `src/orm/release-versions.json`, the version of each of our published packages that `set-version` records at each release. Each entry holds names and the facts `init` needs before anything is installed: the short name and aliases `--target` takes, the package and its name in this repository, the label the picker shows, the provider an earlier Prisma's schema names and the last Prisma version that wrote it, and the drivers it requires as peers, which go into the facade's own install and into the printed Prisma 6 setup. A test checks that each entry agrees with its package's contribution.

**Naming the target.** `--target` is looked up in the list by short name, alias or package name. A value that is not in the list is taken as a package name when it is a valid npm package name (checked with `validate-npm-package-name`), such as `--target @prisma/orm-sqlite`; any other value is refused with `CLI.INIT_INVALID_FLAG_VALUE` before anything changes. Before installing an unlisted package, init reads its keywords and refuses with `CLI.INIT_TARGET_PACKAGE_NOT_VERIFIED` unless they include `prisma-orm-extension`. That is what stops `--target sqlite` installing the unrelated package of that name. Init checks the copy it is about to load: the registry's `latest` manifest (`npm_config_registry`, else the public registry, with no credentials) when it will install the package, and the installed `package.json` when the project already declares the package and has it on disk, or under `--skip-install`. Init reads no other package-manager configuration and uses no proxy settings, so a package on a registry that needs credentials, on a scope's own registry, or behind a proxy cannot be read. When the registry has no such package or cannot be read, init says to install the package first. The picker lists the known packages and an entry for typing another package name, which then resolves as `--target` does. A listed package is not checked; after the check, a listed and an unlisted package run the same code. Only the list knows a package's drivers before it is installed, so an unlisted package's first install is the package and `dotenv`, leaving out what the project already declares; the package manager handles its required peers its own way, and the contribution's `peerPackages` go into the later install. The `--json` result reports `targetPackage`: `name`, the facade's package name, and for a listed package `shortName`. When an unlisted package is not installed under `--skip-install` or has no `init` entrypoint, the error says the value was not a short name and was taken as a package name. Only listed packages take part in the Prisma 6 and Prisma 7 paths: `--from-prisma7-schema` with an unlisted `--target` is refused before anything is installed with `CLI.INIT_PRISMA7_SOURCE_UNAVAILABLE` (`reason: unlisted`), and without that flag an unlisted `--target` in a project with a Prisma 7 schema sets up a fresh project and leaves the schema alone. It warns that it did so, except when `--authoring` or `--schema-path` is passed: those ask for a starter, so init does not look for a Prisma 7 schema at all.

**The order of a run.** Init resolves the facade (from `--target`, the picker, or a Prisma 7 schema's provider), checks the keyword of a package that is not in the list, installs it with `dotenv` and, for a listed package, the drivers it requires as peers, which the list names with their version ranges (a facade the project already has, and init leaves in place, gives the ranges itself), then works out and installs its required peers, and loads `<package>/init` as the project resolves it (Node resolves it from the project folder, in a short child process), checking the default export's shape. Every check that needs only the flags, such as `--schema-path` against `--authoring`, runs before the install. Then it asks the remaining questions (the authoring mode, offered as the package lists them, the schema path, and consent to replace files), writes the files, installs the CLI and the rest, emits, and probes the server when asked. Before the install, init asks only for the target, when `--target` is not given, and, when it finds a Prisma 7 schema, whether to keep it; every question that depends on the contribution comes after.

**pnpm build scripts.** pnpm 11 and later fail an install that reaches a package with a build script (a script a package runs when it is installed) that the project has neither allowed nor skipped. The `prisma` package brings esbuild, which has one and works without it. So under those versions init sets `allowBuilds.esbuild` to `false` before its first install, or, under `--skip-install`, after the scaffold, for the user's own install. [ADR 352](../../../../docs/architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md) says why init may do this and other commands may not.

- *Which file.* The `pnpm-workspace.yaml` of the workspace the project is a member of, or else the project's own, created if missing. pnpm ignores a workspace above that does not list the project, so init asks `pnpm root --workspace-root`.
- *Which pnpm.* Init asks `pnpm --version`, and writes nothing below 11. By default those versions only warn about build scripts, and pnpm 9 and 10.0 refuse every command beside a `pnpm-workspace.yaml` with no `packages`.
- *What it keeps.* The project's own decision: a `true` or `false` for `esbuild`, or pnpm's check turned off in this file with `strictDepBuilds: false` or `dangerouslyAllowAllBuilds: true`. Any other value for `esbuild`, such as the placeholder pnpm writes, is replaced. Init changes only the text of that one entry, so every other line stays as it is.
- *When it cannot decide.* Init leaves the file alone and warns with `CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED`, naming the line to add if the install stops on esbuild. That happens when pnpm gives no version (init then does not read the file), when `allowBuilds` decides only for some versions of esbuild, and when init cannot add the line without changing another value, such as one that shares `allowBuilds` through a YAML anchor or alias.
- *What it reports.* The file is in `filesWritten`, with the note `CLI.INIT_PNPM_BUILD_SCRIPT_SKIPPED`, which an error later in the run carries too, a cancelled prompt included. A run stopped by a signal (`CLI.ABORTED`) can lose it. A file init cannot parse stops the run with `CLI.INIT_INVALID_PNPM_WORKSPACE` before anything is installed or written.

**Required peers.** A facade requires other packages as peer dependencies. Yarn installs no peer dependencies, so init finds them and installs each one itself. The application then loads under any package manager.

*Which packages.* After installing the facade, and before loading its `init` entrypoint, init reads the facade's installed `package.json`:

1. It takes every `@prisma/orm-*` package in `peerDependencies`, does the same for each of those, and repeats until it finds no new one. The list can include another facade: MariaDB's requires MySQL's.
2. It also takes every other peer dependency those files list, unless `peerDependenciesMeta` marks it optional. Examples are `temporal-polyfill`, `pg` and `@types/pg`. It does not go on to read those packages' own peer dependencies.

These are the facade's required peers. Under a package manager that installs no peers, some of these `package.json` files are not on disk until init has installed the packages itself. Init reads those files once that install has finished.

*What it installs.* Init installs each required peer that the project does not list, as an ordinary dependency. That includes type-only packages such as `@types/pg`, because the `package.json` that requires them does not say where they belong. It then installs the facade again, at the version that was resolved. There are two exceptions. `@prisma/cli-engine` is not installed: `prisma` depends on it at the exact version the CLI runs on, and `@prisma/orm-toolchain` names it as an exact peer. npm, pnpm and Bun install or hoist a copy the toolchain can load, and so does Yarn's `node_modules` layout with its default hoisting (not with `nmHoistingLimits: dependencies`, which keeps the engine inside `node_modules/prisma`); under Yarn Plug'n'Play the toolchain cannot reach it. A line the project already has is left as it is, and init warns that it can be removed. And a driver that the facade's init contribution also names is installed once, not twice.

*How it writes the lines.*

1. Init installs the packages through the package manager's `add`, which also tells it the versions installed. The package manager may write those lines with its own range prefix: npm adds a caret to an exact version, and pnpm writes a pre-release version exactly where it is given a tilde.
2. Init writes the Prisma lines it wants into `package.json` itself.
3. If that changed the file, init runs the package manager's plain install once (`npm install`, `pnpm install --no-frozen-lockfile`, `yarn install`, with `--no-immutable` on Yarn 2 and later, or `bun install`), which installs `package.json` as written. That install may update the lockfile, so it works in CI too, where pnpm and Yarn otherwise refuse a lockfile that no longer matches `package.json`.

When it writes `package.json`, init:

- keeps the file's indentation, line endings, final newline and mode, and a `package.json` that is a symlink stays one;
- changes a package's line in every dependency field that lists it, but never its `peerDependencies` range;
- writes a temporary file beside it and renames that over it, so a failed write leaves the file whole;
- does not keep other layout: an array written on one line is spread over several, as a package manager's own `add` does.

If the plain install fails, init stops with `CLI.INIT_INSTALL_FAILED`, and:

- when `package.json` still holds every line init wrote, in every field that lists it, the error says so and lists the lines in `meta.linesWritten`; the install command it gives finishes the job;
- when a line has changed since, for example because a `postinstall` script rewrote it, or the file cannot be read, the error makes no such claim and has no `linesWritten`; check `package.json` before installing again.

*Which version or range it writes.* This depends on how the installed facade lists its `@prisma/orm-*` peers.

- **The facade lists them at exact versions,** as every development build does. Every `@prisma/orm-*` line init writes gets that same version, exactly. A peer the project already lists keeps its own line, such as a caret the package manager wrote for an earlier version, when it counts as listing the peer (see the table below).
- **The facade lists them with ranges,** as every release does, **and init adds the facade itself.** Every line is written the same way, so an update moves them together.
  - *A GA facade,* such as `8.1.2`: a caret on every line. The facade gets `^8.1.0`, and so does a peer that the facade lists at `~8.1.0`. The caret is wider than what the facade lists, and that is safe because the facade's own line moves with it.
  - *A facade below GA,* such as `8.1.0-ea.1`: a tilde on every line. The facade gets `~8.1.0-ea.1`, and each peer gets the range the facade lists, such as `~8.1.0` or `~8.1.0-ea.0`.

  [Versions and support](../../../../docs/oss/versioning.md#what-an-application-writes) explains why.
- **The facade lists them with ranges, and the project already lists the facade.** Init leaves the facade's line as it is, and writes each peer at the range the installed facade lists. That way it never installs a platform package the facade does not accept.
- **The versions init asks for.** The lines above are what init writes. What it asks the package manager to install is the release running it, not whatever the registry's `latest` names, because `prisma` runs ORM commands only beside the ORM it carries:
  - *A facade of ours* is installed at the version it was released at with the running toolchain. That is not always the toolchain's own version: a facade below GA has its own, such as `8.0.1-ea.0` beside a toolchain at `8.0.1`. Each release records the version of every package it publishes, and init reads it there. A facade from anyone else is installed without a version.
  - *Each `@prisma/orm-*` required peer* is installed at the version recorded for it when the range the facade lists admits that version, and then gets the line described above. Otherwise, for a facade built for another release, it is installed at that line and the package manager picks the version.
  - *`prisma`* is installed at the version of the `prisma` running init, such as `prisma@8.0.2`. `prisma`'s patch number counts its own releases, so this can differ from the toolchain's version. This repository's own stand-in for `prisma`, which is not published, reports the toolchain's version as its own, so under it init asks for an unrelated `prisma` release.
- **`prisma`'s line.** Init writes `prisma`'s line on the installed version.
  - *Its range* is the kind of range of the `@prisma/orm-toolchain` and `@prisma/orm-framework` lines, the two packages `prisma` pins, as init writes them or the project already lists them: an exact version, a tilde or a caret. An update then moves `prisma` with them. `prisma`'s major and minor are the ORM's, so a tilde reaches the matching release as a caret does.
  - *When the two lines do not decide it,* because they differ in kind, or either is missing or a `catalog:` or `workspace:` line, init leaves the line the package manager wrote and warns with what to write.
  - *In an application that uses Prisma Composer,* which `package.json` shows by listing `@prisma/composer` or another package whose name starts with `@prisma/composer-`, init writes every Prisma line exactly instead, at the installed versions: the facade, each `@prisma/orm-*` line the facade needs or the project lists (extensions such as `@prisma/orm-extension-pgvector` included), the Composer lines, and `prisma`. A line init reported as left at another version stays as it is. Init warns about a listed Prisma package whose installed version it cannot read, and when the installed `prisma` depends on another Composer version than the one `package.json` lists.
  - The `--json` document reports the lines in `package.json` once init has written them.

`pnpm update` leaves a line for a package below GA exact on disk, such as `8.1.0-ea.0` in place of `~8.1.0-ea.0`, and the same for `prisma` at a pre-release version. Such an exact line never moves, so to take a fix to that package, such as `8.1.0-ea.1`, the user changes the line. Running init again writes its own lines afresh: for example `prisma` gets a tilde again when the toolchain and framework lines have tildes.

*When the project already lists a required peer.* Init never changes a line the project already has. It decides whether the line counts as listing the peer:

| The project's line | It counts as listed |
| --- | --- |
| For a peer that is not an `@prisma/orm-*` package | Always, unless the peer is required at one exact version. In that case the rows below for an `@prisma/orm-*` package apply to it too. |
| For an `@prisma/orm-*` package: exactly the line init would write | Always. |
| For an `@prisma/orm-*` package: an exact version | When the line init would write accepts that version. The installed copy does not matter, because the next clean install follows the line. |
| Anything else: another range, such as the caret a package manager wrote for an earlier version, a dist-tag, or a `workspace:`, `catalog:`, `link:`, `file:` or alias line | When the line init would write accepts the installed copy. An exact line needs the same version. A tilde needs the same major and minor. A caret needs the same major, from that minor on. It also counts when nothing is installed yet, because there is no copy to compare, and the install will follow the line. |

When a line does not count as listed, init leaves it as it is and warns.

*When versions disagree.* Each of our packages lists the other packages of ours it needs as peer dependencies. A facade and the platform packages list each other at a range within one release, and an extension accepts later releases too. A development build lists each at one exact version. So a set of versions that does not fit together is reported at install. When the packages that disagree are ones the application lists itself, npm refuses the install, and pnpm, Yarn and Bun install and print a peer dependency warning. A successful install does not prove that the versions match, so read the peer warnings it prints.

A facade that lists no `@prisma/orm-*` peer gets only the facade install itself, whatever other peers it lists.

*What init reports.* In the `--json` document, `packagesInstalled.requiredPeers` says for each package whether init installed it, found it already listed, left it at another version, or, under `--skip-install`, left it for the application to install. `--skip-install` prints the same list in its install instruction.

- `--skip-install`: init installs nothing, so the facade and its required peers must already be installed. Init checks three things in this order, and stops at the first that fails, before it changes anything. Run init again after fixing it.
  1. **The facade is installed.** If not, init stops with `CLI.INIT_TARGET_PACKAGE_NOT_INSTALLED`. For a facade with a short name the error gives the install command. For a package with no short name it says to run init again without `--skip-install`, because init then checks the package's keyword before it installs it.
  2. **Every required peer can be found.** A peer counts as found when it can be loaded from the project, or from the facade's own folder, which is where pnpm puts the peers it installs by itself. If one cannot be found, init stops with `CLI.INIT_REQUIRED_PEERS_NOT_INSTALLED`. For a missing peer that the project already lists, for example on a `catalog:` or `workspace:` line, the error says to run the package manager's install command, which leaves the line as it is. The add command it gives contains only the missing peers that the project does not list.
  3. **Every required peer is at a version that is accepted.** This is checked for the `@prisma/orm-*` peers, and for any other peer that is required at one exact version. Where an exact version is required, any other version fails. Where a range is required, a version from another release fails. Init then stops with `CLI.INIT_REQUIRED_PEERS_AT_ANOTHER_VERSION`, which gives the version found and the version required, and says how to put the required one in place.

  Every install command that init prints puts a package spec in double quotes when it contains a character a shell would interpret, such as a caret, or a range with a space in it.
- The install of the facade fails: init stops with no scaffold file written (only `pnpm-workspace.yaml`, under pnpm 11 and later) and fails at exit 2 with `CLI.INIT_INSTALL_FAILED`. The package manager may already have changed `package.json` and the lockfile; check them before running init again.
- The package does not export `./init`, its init module cannot be loaded (a missing file, or a module that throws while loading), or its default export is not an init contribution: `CLI.INIT_CONTRIBUTION_UNAVAILABLE`, naming the module and the cause, with the package installed and no scaffold file written. The fix is to write `prisma.config.ts` by hand; when a required peer of the package is not installed, the fix says so first and names the command that adds it.
- A refusal after the install writes no scaffold file, but the install may have changed the dependency files. When it added declarations, the error names them (the facade, its required peers, and `dotenv` and drivers the project did not already declare), gives the command that removes them, and names any declared range it rewrote. A failed install of the required peers, after the facade was installed, is reported the same way. When it added nothing, as with `--skip-install`, there is no removal instruction.
- `--authoring` names a mode the package does not offer: `CLI.INIT_AUTHORING_UNSUPPORTED`, naming the modes it offers. A package that offers one mode gets it without the question.
- `--probe-db` and the package has no probe, the probe connected but could not read the server's version, or the probe gave a malformed answer: a warning that names the package and says which; with `--strict-probe` it is `CLI.INIT_PROBE_FAILED`.

**Canonical command:**
```bash
prisma orm init [--target postgres|mongodb|<package>] [--authoring psl|typescript] [--schema-path <path>] [--from-prisma7-schema <path>] [--confirm <dir>] [--skip-install] [--write-env] [--probe-db] [--json]
```

**On a Prisma 7 project.** Init behaves like `git init`: it sets up what Prisma 8 needs to operate in the project and stops. It never connects to the database beyond the opt-in `--probe-db` version check, never writes to it, and never edits Prisma 7's schema or migrations. The Prisma 7 path is entered only through `--from-prisma7-schema <path>` or a yes to the question init asks when it finds a Prisma 7 config (`prisma.config.*` without the `$prismaConfig` marker) or a `.prisma` file with a `datasource` block where an earlier Prisma CLI looks for its schema (the path the `prisma.schema` field of `package.json` names, else `prisma/schema.prisma`, `schema.prisma` or the `prisma/schema` folder):

```
? prisma/schema.prisma is a Prisma 7 schema. Use it as the Prisma 8 contract source? (y/n)
? Prisma 7 is installed as `prisma`. Keep it as @prisma/prisma7 (binary prisma7) and move `prisma` to Prisma 8, and rename prisma.config.ts to prisma7.config.ts? Type <dir> to confirm.
```

A no, `--yes`, or a session that cannot ask runs init as today.

The target comes from the schema's `datasource` provider: `postgresql` or `mongodb`. `--target` may only agree with it, or name the database when the provider is not a string literal. With `--from-prisma7-schema`, a mismatch fails with `CLI.INIT_PRISMA7_TARGET_MISMATCH`, and a provider with no target with `CLI.INIT_PRISMA7_PROVIDER_UNSUPPORTED`, before anything is asked or installed. Without the flag, init does not ask its Prisma 7 question when the target cannot be resolved this way, and runs as a fresh init.

Before any consent question or file change, init checks that Prisma 8 can read the schema. With the facade installed and its contribution loaded, it loads the contribution's `configModule` from the project and runs the contribution's contract entry for the schema in memory, by default `prisma7Schema(<schema path>)`. The CLI carries no target code, so the installed package is the only one that can answer. A `prisma7Schema` export is the only sign that a package takes a Prisma 7 schema; init then writes the config itself, around `configModule`, and the contribution must give `prisma7QuickReference`, or init stops with `CLI.INIT_CONTRIBUTION_UNAVAILABLE` before writing anything. Outcomes:

- The source reads the schema: init continues.
- The source refuses the schema, for example a `view` block: `CLI.INIT_PRISMA7_SCHEMA_REFUSED` with the source's diagnostics. The project is unchanged apart from the two packages, and the error gives the command that removes them.
- The package has no `prisma7Schema`: after a yes to the question, init warns before its next question and runs as a fresh init for that target; the warning says when that replaces the Prisma 7 `prisma.config.ts` (after asking) and the Prisma 7 CLI. With `--from-prisma7-schema` it stops with `CLI.INIT_PRISMA7_SOURCE_UNAVAILABLE`.

The second question is the consent token; `--confirm <dir>` answers it non-interactively. Under it init:

- renames the Prisma 7 config to `prisma7.config.<same extension>` and points its `prisma/config` import at `@prisma/prisma7/config`; a config that does not import `prisma/config` is renamed with its imports unchanged, and init warns that any other import of the Prisma 7 config helper must be pointed at `@prisma/prisma7/config` by hand;
- rewrites every `package.json` script that invokes `prisma` to invoke `prisma7` (scripts init adds keep `prisma`);
- installs `@prisma/prisma7@7` as a development dependency alongside `prisma`, whose line is written as for any other init, and `@prisma/client@7` when the project declares a client below the 7 line.

It then writes `prisma.config.ts` with the package's contract entry for the schema (`prisma7Schema("<schema path>")` when the contribution gives no `contractEntry`; PostgreSQL adds `{ requiredCapabilities: [...postgres18, ...postgresDriver] }`, for its newest version) and `output: "src/prisma"`, `src/prisma/db.ts`, and a `prisma-8.md` that describes the transition loop; no starter schema is written and `prisma/` stays byte-identical. The next steps are the transition routine: set `DATABASE_URL`, `prisma db sign`, move routes one at a time, and re-run `prisma contract emit` then `prisma db sign` after each `prisma7 migrate dev`.

**On a Prisma 6 MongoDB project.** A schema whose `datasource` says `provider = "mongodb"` is a Prisma 6 schema, since Prisma 7 has no MongoDB support. The list of known facades records which providers only Prisma 6 wrote, and the driver packages the printed setup installs, with their ranges, since nothing is installed on this path. When init finds one where it looks for a Prisma 7 schema, or at the path `--from-prisma7-schema` names, it stops with `CLI.INIT_PRISMA6_SCHEMA_FOUND` before asking, installing, or writing anything, and never suggests the Prisma 7 path. Its next actions are the side-by-side setup the Mongo package documents: the Prisma 6 CLI moves to an npm alias with a `prisma6` script and its own `prisma6.config.ts` (both CLIs are published as `prisma`, and the Prisma 6 CLI reads `prisma.config.ts`), Prisma 8 is installed, and `prisma.config.ts` reads the schema through `prisma6Schema`. Init does not make these edits itself. The printed install command names the facade and its required peers: init reads them from the project's installed manifests and, for a package the project has not installed, from the registry (the `<package>/<version>` manifest, and for the facade the version released with the running toolchain), one level of peers at once, under one time limit for all the reads. The command names the facade and each `@prisma/orm-*` package at the version released with the running toolchain when the ranges admit it, also when the facade's manifest cannot be read. When a manifest cannot be read, the command names what init could read, and init warns that the packages the unread one names as peers must be added too. With `--target` and `--authoring`, init sets up a starter in the same project and warns that this breaks the Prisma 6 CLI: the `prisma.config.ts` it writes makes every Prisma 6 command fail until Prisma 6 gets its own config file, and its install step replaces the Prisma 6 CLI with the Prisma 8 CLI.

**Design constraints on the Prisma 7 path:**

- There is no separate upgrade command. Init already installs, scaffolds, and emits. A command that automated the whole upgrade guide could not find its inputs reliably in arbitrary projects (computed config values, multi-file schemas, monorepos, CI files that call `prisma migrate`), and the Prisma 7 contract source removes the need for a schema converter.
- From a Prisma 7 config init reads only `schema`. The new config connects with `process.env['DATABASE_URL']!`: copying the Prisma 7 `datasource.url` expression would need a TypeScript rewrite of user code, and matching its resolved value back to an environment variable assumes the URL came from one.
- Init's files go under `src/prisma/`, where a fresh init puts them, so an upgraded project is shaped like a new one. `prisma/` belongs to Prisma 7.
- The Prisma 7-specific edits (renaming the config, changing its import, rewriting scripts that call `prisma`, moving the Prisma 7 packages) all happen under one consent; the file merges a fresh init makes happen as usual. Renaming the config alone would leave scripts calling a `prisma` binary that is now Prisma 8, and `@prisma/client` moves with the Prisma 7 CLI because Prisma 7 requires both at the same version.
- `package.json#type` and `tsconfig.json` are handled as on a fresh init (an existing project that declares `dependencies` keeps its module type); see [TypeScript module settings for Prisma 8 projects](../../../../docs/reference/typescript-module-settings.md).
- There is no cutover step. The next steps list only what the user runs right after init.

**Exit codes:**
- `0`: set up (and, unless skipped, installed and emitted)
- `2`: precondition — an invalid flag, a package in no list whose `prisma-orm-extension` keyword init could not confirm (`CLI.INIT_TARGET_PACKAGE_NOT_VERIFIED`), a facade that is not installed under `--skip-install`, has no init contribution, or does not offer the authoring mode (`CLI.INIT_TARGET_PACKAGE_NOT_INSTALLED`, `CLI.INIT_CONTRIBUTION_UNAVAILABLE`, `CLI.INIT_AUTHORING_UNSUPPORTED`), a required peer of the facade that cannot be found, or is installed at another version, under `--skip-install` (`CLI.INIT_REQUIRED_PEERS_NOT_INSTALLED`, `CLI.INIT_REQUIRED_PEERS_AT_ANOTHER_VERSION`), a refusal on the Prisma 7 path (`CLI.INIT_FLAG_CONFLICT`, `CLI.INIT_PRISMA7_SCHEMA_INVALID`, `CLI.INIT_PRISMA7_CONFIG_COLLISION`, `CLI.INIT_PRISMA7_CONFIG_UNREADABLE`, `CLI.INIT_PRISMA7_TARGET_MISMATCH`, `CLI.INIT_PRISMA7_PROVIDER_UNSUPPORTED`, `CLI.INIT_PRISMA7_SCHEMA_REFUSED`, `CLI.INIT_PRISMA7_SOURCE_UNAVAILABLE`), a consent not granted, or a write that failed. A refusal writes no scaffold file, but one that comes after the first install leaves what init had already changed: the facade and its required peers are installed, and under pnpm 11 and later `pnpm-workspace.yaml` has its setting. A write that fails leaves the files written before it, which `meta.filesWritten` lists
- `3`: an interactive prompt was cancelled
A failed dependency install or contract emit fails the run at exit `2`, with `CLI.INIT_INSTALL_FAILED` or `CLI.INIT_EMIT_FAILED` as its error; the error's `meta.filesWritten` lists what init had already written. When the first install, of the facade, fails, that is at most `pnpm-workspace.yaml`.

**`--json`:** the result names the database package, every file written, deleted, or renamed, and every package installed; the next steps are the envelope's `nextActions`, and each warning is a `warn` diagnostic with a code of its own, such as `CLI.INIT_ENV_FILE_KEPT` or `CLI.INIT_PNPM_CATALOG_OVERRIDE`, listed in the error reference, so a script can tell them apart. On the Prisma 7 path `authoring` is `prisma7`, `schemaPath` is the Prisma 7 schema, and `prisma7` records the adoption; on a normal run `filesRenamed` is `[]` and `prisma7` is left out. The schema is `@prisma/orm-toolchain/cli/orm-init-output.schema.json`.

```json
{
  "targetPackage": { "name": "@prisma/orm-postgres", "shortName": "postgres" },
  "authoring": "prisma7",
  "schemaPath": "prisma/schema.prisma",
  "filesWritten": ["prisma.config.ts", "src/prisma/db.ts", "prisma-8.md", ".env.example", "tsconfig.json", ".gitignore", ".gitattributes", "package.json"],
  "filesDeleted": [],
  "filesRenamed": [{ "from": "prisma.config.ts", "to": "prisma7.config.ts" }],
  "packagesInstalled": {
    "status": "skipped",
    "deps": [],
    "devDeps": [],
    "requiredPeers": [
      { "name": "@prisma/orm-family-sql", "version": "^8.0.1", "outcome": "to-install" },
      { "name": "@prisma/orm-framework", "version": "^8.0.1", "outcome": "to-install" },
      { "name": "@prisma/orm-target-postgres", "version": "^8.0.1", "outcome": "to-install" },
      { "name": "@prisma/orm-toolchain", "version": "^8.0.1", "outcome": "already-listed" },
      { "name": "@types/pg", "version": "^8.20.0", "outcome": "to-install" },
      { "name": "pg", "version": "^8.22.0", "outcome": "already-listed" },
      { "name": "temporal-polyfill", "version": "^1.0.8", "outcome": "to-install" }
    ]
  },
  "contractEmitted": false,
  "prisma7": {
    "schemaPath": "prisma/schema.prisma",
    "configRenamedTo": "prisma7.config.ts",
    "scriptsRewritten": ["generate", "migrate", "studio"],
    "packagesMoved": ["@prisma/prisma7@7"]
  }
}
```

### `prisma contract emit` (canonical)

Emit `contract.json` and `contract.d.ts` from `config.contract`.

Without `--output-path`, it first writes each composed extension pack's pinned files under `migrations/<space-id>/`: the pack's contract snapshot, `refs/head.json`, and each migration the pack ships that is not yet on disk. Files that already hold the pack are left alone. The output lists each path it wrote, labelled with the pack's space, and the JSON document carries them as `pinnedFiles`. The head ref is rewritten to the installed pack's head, so a pack installed at an older version moves the head back, and the output shows that rewrite.

**Canonical command:**
```bash
prisma contract emit [--config <path>] [--json] [-v] [-q] [--color/--no-color]
```

**Config File Requirements:**

The `contract emit` command does not require a `driver` in the config since it doesn't connect to a database:

```typescript
import { defineConfig } from '@internal/cli/config-types';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgres from '@internal/target-postgres/control';
import sql from '@internal/family-sql/control';
import { contract } from './prisma/contract';

export default defineConfig({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  extensions: [],
  contract: {
    ...typescriptContract(contract, 'src/prisma/contract.json'),
    typesModule: '@internal/postgres/contract-types',
  },
  migrations: { module: '@internal/postgres/migration' },
});
```

Options:
- `--config <path>`: Optional. Path to `prisma.config.ts` (defaults to `./prisma.config.ts` if present)
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)
- `-vv, --trace`: Trace output (deep internals, stack traces)
- `--color/--no-color`: Force/disable color output

Examples:
```bash
# Use config defaults
prisma contract emit

# JSON output
prisma contract emit --json

# Verbose output
prisma contract emit -v
```

### `prisma db verify`

Verify that a database instance matches the emitted contract by checking the contract signature first and, by default, the live schema second.

The schema check does not compare the expression or the `where` condition of an index not declared with `map:`. The hash at the end of its name covers them, so a change in the contract, other than to the amount of whitespace, gives a new name and a rebuild. A change made by hand to the expression or the `where` condition in the database is not detected. The index's type, options and uniqueness are still compared, and so are the columns of an index over a field list.

**Command:**
```bash
prisma db verify [--db <url>] [--config <path>] [--signature-only | --schema-only] [--strict] [--json] [-v] [-q] [--color/--no-color]
```

Options:
- `--db <url>`: Database connection string (optional; defaults to `config.db.connection` if set)
- `--config <path>`: Optional. Path to `prisma.config.ts` (defaults to `./prisma.config.ts` if present)
- `--signature-only`: Skip schema verification and only check the database's contract signature
- `--schema-only`: Skip signature verification and only check whether the live schema satisfies the contract
- `--strict`: When schema verification runs, schema elements not present in the contract are considered an error
- `--signature-only` cannot be combined with `--schema-only` or `--strict` (exit code 2, `PN-CLI-4012`). `--schema-only --strict` is valid.
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)
- `-vv, --trace`: Trace output (deep internals, stack traces)
- `--color/--no-color`: Force/disable color output

Examples:
```bash
# Use config defaults
prisma db verify

# Specify database URL
prisma db verify --db postgresql://user:pass@localhost/db

# Contract signature-only verification when callers accept the trade-off
prisma db verify --db postgresql://user:pass@localhost/db --signature-only

# Schema-only verification without relying on contract signature state
prisma db verify --db postgresql://user:pass@localhost/db --schema-only

# Strict schema verification (extras fail)
prisma db verify --db postgresql://user:pass@localhost/db --strict

# JSON output
prisma db verify --json

# Verbose output
prisma db verify -v
```

**Config File Requirements:**

The `db verify` command requires a `driver` in the config to connect to the database:

```typescript
import { defineConfig } from '@internal/cli/config-types';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import postgres from '@internal/target-postgres/control';
import sql from '@internal/family-sql/control';
import { contract } from './prisma/contract';

export default defineConfig({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
  contract: {
    ...typescriptContract(contract, 'src/prisma/contract.json'),
    typesModule: '@internal/postgres/contract-types',
  },
  migrations: { module: '@internal/postgres/migration' },
  db: {
    connection: process.env.DATABASE_URL, // Optional: can also use --db flag
  },
});
```

**Verification Process:**

1. **Load Contract**: Reads the emitted `contract.json` from `config.contract.output`
2. **Connect to Database**: Uses `config.driver.create(url)` to create a driver
3. **Create Family Instance**: Creates a `ControlStack` via `createControlStack()` and passes it to `config.family.create(stack)` to create a family instance
4. **Verify Contract signature**: Calls `familyInstance.verify()` which:
   - Reads the contract signature from the database
   - Compares signature presence: Returns `PN-RUN-3001` if signature is missing
   - Compares target compatibility: Returns `PN-RUN-3003` if contract target doesn't match config target
   - Compares storage hash: Returns `PN-RUN-3002` if `storageHash` doesn't match
   - Compares profile hash: Returns `PN-RUN-3002` if `profileHash` doesn't match (when present)
   - Checks codec coverage (optional): Compares contract column types against supported codec types and reports missing codecs
5. **Verify Schema (default)**: Unless `--signature-only` is provided, calls `familyInstance.schemaVerify()` to catch schema mismatches such as missing tables or columns after manual DDL. By default this runs in tolerant mode; `--strict` treats schema elements not present in the contract as an error.
6. **Schema-only mode**: `--schema-only` skips signature verification entirely and runs only `schemaVerify()`. This is useful for brownfield adoption and corrupt-signature diagnosis.

**Output Format (TTY):**

Success:
```text
✔ The database's contract signature and schema match the contract
  verification: signature + schema
  storageHash: abc123...
  profileHash: def456...
```

Signature-only success:
```text
✔ The database's contract signature matches the contract
  verification: signature only (--signature-only)
  storageHash: abc123...
  profileHash: def456...

⚠ Schema verification skipped because --signature-only was provided
```

Signature failure:
```text
✖ Signature missing (PN-RUN-3001)
  Why: Contract signature not found in database
  Fix: Run `prisma db sign --db <url>` to create signature
```

Schema drift failure:
`db verify` prints the schema verification tree and exits with code 4.

**Output Format (JSON):**

```json
{
  "mode": "full",
  "outcome": "match",
  "contract": { "storageHash": "abc123...", "profileHash": "def456..." },
  "target": { "familyId": "sql", "id": "postgres" },
  "signature": { "storageHash": "abc123...", "profileHash": "def456..." },
  "schemaVerification": "performed",
  "strict": false,
  "spaces": [{ "spaceId": "app", "issues": [], "warnings": [] }],
  "unclaimed": []
}
```

Every mode and outcome has this one shape. `outcome` is `match`, `signature-mismatch` (the signature is missing, names another contract or target, or a space's signature drifted) or `schema-drift` (the live schema does not satisfy a contract); the last two exit `4`, with the findings as diagnostics. Under `--signature-only`, or when the signature check fails first, `schemaVerification` is `skipped` and `strict`, `spaces` and `unclaimed` are left out. Under `--schema-only`, `signature` is left out. The schema is `@prisma/orm-toolchain/cli/db-verify-output.schema.json`.

**Error Codes:**

- `PN-CLI-4010`: Missing driver in config — provide a driver descriptor
- `PN-RUN-3001`: Signature missing - Contract signature not found in database
- `PN-RUN-3002`: The database is signed with a different contract
- `PN-RUN-3003`: Target mismatch - Contract target does not match config target
- Exit code 1 with schema verification payload: Schema does not match the contract (default mode or `--schema-only`)

**Family Requirements:**

The family must provide a `create()` method in the family descriptor that accepts a `ControlStack` and returns a `ControlFamilyInstance` with a `verify()` method:

```typescript
interface ControlFamilyDescriptor<TFamilyId, TFamilyInstance> {
  create<TTargetId extends string>(
    stack: ControlStack<TFamilyId, TTargetId>,
  ): TFamilyInstance;
}

interface ControlStack<TFamilyId, TTargetId> {
  readonly target: ControlTargetDescriptor<TFamilyId, TTargetId>;
  readonly adapter: ControlAdapterDescriptor<TFamilyId, TTargetId>;
  readonly driver: ControlDriverDescriptor<TFamilyId, TTargetId> | undefined;
  readonly extensions: readonly ControlExtensionDescriptor<TFamilyId, TTargetId>[];
}

interface ControlFamilyInstance {
  verify(options: {
    driver: ControlDriverInstance;
    contract: Contract;
    expectedTargetId: string;
    contractPath: string;
    configPath?: string;
  }): Promise<VerifyDatabaseResult>;
}
```

Use `createControlStack()` from `@internal/framework-components/control` to create the stack with sensible defaults (`driver` defaults to `undefined`, `extensions` defaults to `[]`).

The SQL family provides this via `@internal/family-sql/control`. The `verify()` method handles signature checks, full `db verify` follows it with `schemaVerify()`, `--signature-only` skips that schema step, and `--schema-only` runs `schemaVerify()` without signature checks.

### `prisma db schema`

Inspect the live database schema and display it as a human-readable tree or machine-consumable JSON. This command is read-only and never writes files.

On PostgreSQL, SQLite, MySQL and MariaDB it leaves out `_prisma_migrations`, the table Prisma 7 records its applied migrations in. On PostgreSQL it also leaves out a table or native enum type that an extension owns, such as PostGIS's `spatial_ref_sys`.

**Command:**
```bash
prisma db schema [--db <url>] [--config <path>] [--json] [-v] [-q] [--color/--no-color]
```

Options:
- `--db <url>`: Database connection string (optional; defaults to `config.db.connection` if set)
- `--config <path>`: Optional. Path to `prisma.config.ts` (defaults to `./prisma.config.ts` if present)
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)
- `-vv, --trace`: Trace output (deep internals, stack traces)
- `--color/--no-color`: Force/disable color output

Examples:
```bash
# Use config defaults
prisma db schema

# Specify database URL
prisma db schema --db postgresql://user:pass@localhost/db

# JSON output
prisma db schema --json

# Verbose output
prisma db schema -v
```

### `prisma contract print`

Load the contract from the source the config names and print the Prisma 8 PSL that reads back as the same contract, or write it to a file with `--output`. The source can be a Prisma 7 schema (`prisma7Schema(...)`), a TypeScript contract, or a PSL contract. The common use is cutover: a project on `prisma7Schema(...)` is ready to stop reading the Prisma 7 file and author in Prisma 8 PSL instead.

**Command:**
```bash
prisma contract print [--config <path>] [--output <path>] [--json] [-v] [-q] [--color/--no-color]
```

Options:
- `--config <path>`: Optional. Path to `prisma.config.ts` (defaults to `./prisma.config.ts` if present)
- `--output <path>`: Write the PSL to this file instead of printing it
- `--json`: Output a JSON result envelope (includes the PSL as `psl.text`, or `psl.path` with `--output`, the source files it read as `sourcePaths`, and `sourceSettings`)
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)
- `-vv, --trace`: Trace output (deep internals, stack traces)
- `--color/--no-color`: Force/disable color output

The command needs no database connection: it reads the source files, not the server. Without `--output`, it prints the PSL and writes no file. In a terminal the PSL is shown on screen. A pipe receives the JSON result, as with every command, unless you pass `--format human`, which sends the PSL alone to standard output:

```bash
prisma contract print --format human > printed.prisma
```

With `--output`, an existing file at that path is overwritten with a warning.

The printed PSL opens with two comment lines: the `// use prisma-8` marker, and a line naming the source files it was printed from:

```prisma
// use prisma-8
// Printed from prisma/schema.prisma by `prisma contract print`.
```

The printed PSL reads back as the identical contract. Where PSL has no form for part of the contract, the command refuses, names that part, and prints and writes nothing. It exits `2` in these cases:
- `CONTRACT.PRINT_UNSUPPORTED`: part of the contract cannot be written as PSL that reads back the same. The full list of cases is under that code in `docs/reference/error-reference.md`. A column type an extension contributes, such as pgvector's `Vector`, prints only when that extension is in the config.
- `CONTRACT.SOURCE_LOAD_FAILED`, or the source's own code for a structured error it throws (such as `CONTRACT.DEFAULT_INVALID` from a TypeScript builder): the source cannot produce a contract, reported exactly as `contract emit` reports it.
- The loaded contract fails the structure check `contract emit` applies, as a hand-written TypeScript contract can. The command runs the same check before it prints, so it reports the same error as `contract emit`.
- `CONTRACT.PRINT_OUTPUT_IS_SOURCE`: the `--output` path is a source file the config reads, sits inside a directory of source files, or names a new file that a glob input of the source would match once written. Pick another path.
- `CONTRACT.PRINT_OUTPUT_IS_PROJECT_FILE`: the `--output` path is the `prisma.config.ts` in the directory of the config that defines the `orm` section, or one of the files `contract emit` writes (`contract.json` and `contract.d.ts`, or whatever `contract.output` names). Pick another path.

These checks compare the files the paths name, not the text of the paths: a path through a symbolic link, or one that differs only in case on a volume that ignores case (the macOS default), counts as the same file.

A PSL file cannot carry the contract's default control policy. When the contract has one, the command prints a warning, names it in the JSON result (`sourceSettings.defaultControlPolicy`) and in the next step, and the config must set it on the new PSL source. Without it, the emitted contract has no default control policy, and everything that sets no control policy of its own is treated as managed. The facade `defineConfig` has no option for it, so build the PSL source with `prismaContract`, which comes from `@prisma/orm-family-sql`, and `postgresCreateNamespace`, which comes from `@prisma/orm-target-postgres` (add those packages to the project's dependencies). For Postgres, with the PSL written to `prisma/contract.prisma`:

```typescript
// prisma.config.ts
import { definePrismaConfig } from 'prisma/config';
import { prismaContract } from '@prisma/orm-family-sql/contract-psl/provider';
import { capabilityMixins, defineConfig as ormConfig } from '@prisma/orm-postgres/config';
import { PG_INT_CODEC_ID, PG_TEXT_CODEC_ID } from '@prisma/orm-postgres/target/codec-ids';
import postgresPack from '@prisma/orm-postgres/target';
import { postgresCreateNamespace } from '@prisma/orm-target-postgres/target/types';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prismaContract('./prisma/contract.prisma', {
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
      enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
      capabilityMixins,
      defaultControlPolicy: 'external',
    }),
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

To switch to the written file:

1. Point `contract` in `prisma.config.ts` at it: `contract: './prisma/contract.prisma'`.
2. If the contract entry lists `requiredCapabilities`, delete that line. The printed file lists the contract's required capabilities in a `capabilities` block, every key written out, and a list in both places is refused.
3. Run `prisma contract emit`.

For a project leaving a Prisma 7 schema, these steps start the cutover. The rest takes migration ownership of the database Prisma 7 built:

4. Run `prisma migration plan --name baseline`.
5. Run `prisma db sign`.
6. Run `prisma migration ref set db <timestamp>_baseline`.

`contract print` ends with steps 1 to 3, adapted to the project. Notes on the paths in them:

- Without an explicit `output`, the facade names the emitted files after the contract path it is given. Switching from `./prisma/schema.prisma` to `./prisma/contract.prisma` moves `schema.json` and `schema.d.ts` to `contract.json` and `contract.d.ts`, and leaves the old files on disk. When the printed file would move them, the steps name both pairs of files.
- The steps write every path relative to the directory of `prisma.config.ts`, because the config resolves its paths against that directory, not against the directory the command ran in.

### `prisma contract infer`

Inspect the live database schema and write an inferred PSL contract to disk. Use this for brownfield adoption when you want a starting `contract.prisma` before running `contract emit` and `db sign`.

On Postgres it writes no model for `_prisma_migrations`, the table Prisma 7 records its applied migrations in, and no model or enum for a table or native enum type that an extension owns, such as PostGIS's `spatial_ref_sys`.

The written schema lists the capabilities it requires in a `capabilities` block, in the form `orm init` writes: the list your target package supplies for the database's version and the package's driver list, such as `+postgres17` and `+postgresDriver` for a PostgreSQL 17 server. A server newer than the newest supported version gets the newest version's list. So `contract emit` needs no list added, and `db sign` accepts the database the schema was read from. The block is written only when the config's Prisma schema source supplies these lists, as the target package's `defineConfig` does. When the config lists the capabilities beside the contract path, the schema has no block, since `contract emit` refuses a contract that lists them in both places.

**Command:**
```bash
prisma contract infer [--db <url>] [--config <path>] [--output <path>] [--json] [-v] [-q] [--color/--no-color]
```

Options:
- `--db <url>`: Database connection string (optional; defaults to `config.db.connection` if set)
- `--config <path>`: Optional. Path to `prisma.config.ts` (defaults to `./prisma.config.ts` if present)
- `--output <path>`: Write the inferred PSL contract to the specified path
- `--json`: Output a JSON result envelope (includes `psl.path`)
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)
- `-vv, --trace`: Trace output (deep internals, stack traces)
- `--color/--no-color`: Force/disable color output

Examples:
```bash
# Infer contract.prisma next to the configured contract.json output
prisma contract infer

# Specify database URL
prisma contract infer --db postgresql://user:pass@localhost/db

# Override the output path
prisma contract infer --output ./prisma/contract.prisma

# JSON output
prisma contract infer --json
```

By default, `contract infer` writes to:
1. `--output <path>`, if provided
2. `contract.prisma` next to `config.contract.output`
3. `contract.prisma` in the current working directory

When a file is at the output path, before or after it reads the database, `contract infer`:

- replaces it without asking if it is the starter contract `orm init` wrote, unchanged: it compares the file with the starter of each installed target package's init contribution;
- otherwise, such as for a contract you edited, asks you to type its path before replacing it, including when the starter is edited, or a file is saved there, while the database is read;
- fails with `CLI.CONSENT_REQUIRED` in a run that cannot ask, such as one in CI or an agent, unless you pass the path as `--confirm <path>`, for example `prisma contract infer --confirm src/prisma/contract.prisma`.

`--yes` does not consent to replacing it.

**Config File Requirements:**

Both `db schema` and `contract infer` require a `driver` in the config to connect to the database:

```typescript
import { defineConfig } from '@internal/cli/config-types';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import postgres from '@internal/target-postgres/control';
import sql from '@internal/family-sql/control';

export default defineConfig({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
  db: {
    connection: process.env.DATABASE_URL, // Optional: can also use --db flag
  },
});
```

**Introspection Process:**

1. **Connect to Database**: Uses `config.driver.create(url)` to create a driver
2. **Create Family Instance**: Creates a `ControlStack` via `createControlStack()` and passes it to `config.family.create(stack)` to create a family instance
3. **Introspect**: Calls `familyInstance.introspect()` which:
   - Queries the database catalog to discover schema structure
   - Returns a family-specific schema IR (e.g., `SqlSchemaIR` for SQL family)
4. **Transform to Schema View**: Calls `familyInstance.toSchemaView()` to project the schema IR into a `CoreSchemaView` for display
5. **Format Output**: Formats the schema view as a human-readable tree or JSON envelope

**Output Format (TTY):**

Human-readable schema tree:
```
sql schema (tables: 2)
├─ table user
│  ├─ id: int4 (not null)
│  ├─ email: text (not null)
│  └─ unique user_email_key
├─ table post
│  ├─ id: int4 (not null)
│  ├─ title: text (not null)
│  └─ userId: int4 (not null)
├─ extension plpgsql
└─ extension vector
```

**Output Format (JSON):**

```json
{
  "target": { "familyId": "sql", "id": "postgres" },
  "schema": {
    "root": {
      "kind": "root",
      "id": "sql-schema",
      "label": "sql schema (tables: 2)",
      "children": [
        {
          "kind": "entity",
          "id": "table-user",
          "label": "table user",
          "children": [
            {
              "kind": "field",
              "id": "column-user-id",
              "label": "id: int4 (not null)",
              "meta": {
                "typeText": "int4",
                "nullable": false
              }
            }
          ]
        }
      ]
    }
  },
}
```

**Error Codes:**
- `PN-CLI-4010`: Missing driver in config — provide a driver descriptor
- `PN-CLI-4005`: Missing database connection — provide `--db <url>` or set `db.connection` in config

**Family Requirements:**

The family must provide:
1. A `create()` method in the family descriptor that returns a `ControlFamilyInstance` with an `introspect()` method
2. An optional `toSchemaView()` method on the `ControlFamilyInstance` to project family-specific schema IR into `CoreSchemaView`

```typescript
interface ControlFamilyInstance {
  introspect(options: {
    driver: ControlDriverInstance;
    contract?: Contract;
    schema?: string;
  }): Promise<FamilySchemaIR>;

  toSchemaView?(schema: FamilySchemaIR): CoreSchemaView;
}
```

The SQL family provides this via `@internal/family-sql/control`. The `introspect()` method queries the database catalog and returns `SqlSchemaIR`, and `toSchemaView()` projects it into a `CoreSchemaView` for display.

**Note:** The introspection output displays native database types (e.g., `int4`, `text`, `timestamptz`) rather than mapped codec IDs (e.g., `pg/int4@1`). This reflects the actual database state, which may be enriched with type mappings later.

### `prisma db sign`

Verify that the database satisfies the contract of every contract space (the application's and each extension's that ships one), then write or update the signature (contract signature) of each space that does. A signature records that this database is aligned with a specific contract version; `migrate` and the runtime compare it with the contract they are given.

**Command:**
```bash
prisma db sign [<contract> | --contract <contract>] [--db <url>] [--advance-ref <name> | --no-advance-ref] [--force] [--config <path>] [--json] [-v] [-q] [--color/--no-color]
```

Options:
- `<contract>` / `--contract <contract>`: Optional. The application contract to sign with: a hash, hash prefix, ref name, migration directory name or path, or `<dir>^`. Defaults to the emitted `contract.json`
- `--db <url>`: Database connection string (optional; defaults to `config.db.connection` if set)
- `--advance-ref <name>`: Advance the named ref of every signed space instead of `db`
- `--no-advance-ref`: Sign without writing any ref or snapshot
- `--force`: Sign even if the database's change policy permits only migrations. It overrides only that refusal (`MIGRATION.CHANGE_POLICY_FORBIDS`), for every space: each space's schema is still verified before its signature is written, and the policies the signature records stay as they are
- `--config <path>`: Optional. Path to `prisma.config.ts` (defaults to `./prisma.config.ts` if present)
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)
- `-vv, --trace`: Trace output (deep internals, stack traces)
- `--color/--no-color`: Force/disable color output

Examples:
```bash
prisma db sign
prisma db sign --db $DATABASE_URL
prisma db sign production --db $DATABASE_URL
prisma db sign --db $DATABASE_URL --advance-ref production
prisma db sign --db $DATABASE_URL --no-advance-ref
```

The command needs a `driver` in the config, as `db verify` does.

**Signing Process:**

1. **Load the contract spaces**: the application contract (emitted, or the one the contract reference names) and the contract space of every extension in `config.extensions`, as `migrate` loads them.
2. **Read the signatures**: the signature of every space is read before the schema is.
3. **Verify each space**: each space's contract is checked against the live schema without strict mode.
4. **Sign**: the family's `signSpaces` writes the signature of every space that verified, but only while the signature still holds what step 2 read. On PostgreSQL and SQLite it first takes the lock `migrate` takes (one transaction-scoped advisory lock for the signature table on PostgreSQL, `BEGIN IMMEDIATE` on SQLite), and all signatures are written in one transaction, so a failed write leaves every signature as it was. On MongoDB, which has no lock or transaction for this, each space's signature is written on its own with a compare-and-swap, so a failed write leaves the spaces signed before it signed. A signature that already holds the contract's hashes is left unchanged.
5. **Advance refs**: each signed or unchanged space's `db` ref (or the `--advance-ref` name) is advanced to its contract hash, and the contract is written into that space's snapshot store. `--no-advance-ref` skips this step. A ref or snapshot that cannot be written does not undo the signatures: the command still writes every other ref, then fails with `MIGRATION.SIGN_REFS_NOT_WRITTEN`, which says the database was signed, names each ref it could not write and why, and gives the `db sign` command to run again once the cause is fixed. It still names every space it did not sign and carries each one's finding.

A space that fails verification is not signed. The other spaces are still signed, and the run fails at exit 2 with `MIGRATION.SIGN_SPACES_NOT_SIGNED`, whose `meta.spaces` says how every space ended and whose diagnostics report each unsigned space's differences. A space whose signature another process, such as `migrate`, changed after step 2 is not signed either: its signature is left as that process wrote it, the other spaces are still signed, and the run fails the same way. Running `db sign` again once the other process has finished signs it. A space whose signature lacks invariants its head ref requires is not signed; when its schema also fails verification, both are reported.

**Output Format (TTY):**

```
contract  output/contract.json
database  postgresql://localhost/app
✔ app: signed 6b4636f8… (was 93be6c20…)
✔ pgvector: unchanged, already signed with 0b8e2c5a…
✔ Database signed
✔ Advanced ref "db" → 6b4636f8… (was 93be6c20…)
✔ Advanced ref "db" of space "pgvector" → 0b8e2c5a…
```

**Output Format (JSON):**

```json
{
  "spaces": [
    {
      "spaceId": "app",
      "outcome": "updated",
      "contract": { "storageHash": "6b4636f8…", "profileHash": "c1d2…" },
      "previous": { "storageHash": "93be6c20…", "profileHash": "c1d2…" }
    },
    {
      "spaceId": "pgvector",
      "outcome": "unchanged",
      "contract": { "storageHash": "0b8e2c5a…", "profileHash": "c1d2…" }
    }
  ],
  "advancedRefs": [
    { "spaceId": "app", "name": "db", "hash": "6b4636f8…" },
    { "spaceId": "pgvector", "name": "db", "hash": "0b8e2c5a…" }
  ]
}
```

Each space has `spaceId`, `outcome` and `contract`. `outcome` is `created` (the space had no signature), `updated` (with `previous`, the hashes the signature held) or `unchanged` (the signature already held the contract's hashes). When a space is left unsigned the run fails with `MIGRATION.SIGN_SPACES_NOT_SIGNED`: its summary names the unsigned and the signed spaces, for example `Database schema does not satisfy contract for space "app"; signed "pgvector"`, and its `meta.spaces` lists every space with these fields, plus `failed`, `conflict` or `missing-invariants` as `outcome`, `issues` for a space whose schema failed, `missingInvariants` for a space whose head ref requires invariants its signature does not record (run `db migrate`), and `reason`, `expected` and `found` for a space in conflict. Each unsigned space also produces one diagnostic with `spaceId` in its meta, under the verification result's code: `CONTRACT.SCHEMA_VERIFICATION_FAILED` for a SQL schema that does not match, or `CONTRACT.VERIFY_FAILED` when the result carries no dotted code. A space refused because the database does not provide what its contract requires, whether or not its schema also differs, makes the summary say, for example, `The database does not provide what the contract requires for space "app"; signed nothing`, and produces one `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` diagnostic whose summary is the refusal's text and which has no next actions. While any space is refused, no space in the run gets advice that would change the database, because `db update`, `db init` and `db migrate` refuse it: another space's drift has no next actions and its `why` says so, and a space whose signature lacks invariants gets no `db migrate`. A space in conflict produces one `MIGRATION.CONCURRENT_CHANGE` diagnostic with the runner's fields in its meta: `reason: 'storageHash'`, `space`, `expectedStorageHash` and `foundStorageHash` (each `null` when there was no signature) and `destinationStorageHash`.

**Exit codes:**
- `0`: every space signed or already signed
- `2`: the command could not run (unresolvable contract reference, no emitted contract, unreachable database, missing driver or connection), it signed the database but could not write every ref (`MIGRATION.SIGN_REFS_NOT_WRITTEN`), or it left a space unsigned (`MIGRATION.SIGN_SPACES_NOT_SIGNED`): schema verification failed for it, its signature lacks invariants its head ref requires, or its signature changed while `db sign` ran

**Relationship to Other Commands:**
- **`db verify`**: checks that the signature exists and matches the contract, then runs schema verification by default. `db sign` writes the signature that `db verify` checks.
- **`migrate`**: refuses with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` when the signature names a hash the migration history does not contain, for example after an upgrade that changed every contract's storage hash. `db sign` brings the signature back in step when the database already satisfies the contract.

**Idempotency:**
Running `db sign` again changes nothing: every signature already holds its contract's hashes and each ref already points at it. It is safe to run in CI and deployment pipelines.

**Family Requirements:**
The family instance implements `schemaVerify()` and `signSpaces()`:

```typescript
interface ControlFamilyInstance {
  schemaVerify(options: {
    driver: ControlDriverInstance;
    contract: Contract;
    strict: boolean;
    contractPath: string;
    configPath?: string;
  }): Promise<VerifyDatabaseSchemaResult>;

  signSpaces(options: {
    driver: ControlDriverInstance;
    spaces: readonly {
      space: string;
      contract: Contract;
      expected: { storageHash: string; profileHash: string } | null;
    }[];
    expectedDatabasePolicies?: DatabasePolicies;
  }): Promise<readonly SpaceSignOutcome[]>;
}
```

`signSpaces` writes the signature of each space it is given with its contract's hashes, if the signature still holds `expected`, and returns one `SpaceSignOutcome` per space: `{ status, space, contract }`, where `status` is `created`, `updated` (with `previous`, the hashes the signature held) or `unchanged`, or `{ status: 'conflict', reason: 'storageHash', space, contract, expected, found }` for a space whose signature no longer holds `expected` when it is read or when it is written. Given `expectedDatabasePolicies`, the policies the command checked, it compares them with the application space's signature before it writes any signature; when they no longer hold it signs nothing further and returns `{ status: 'conflict', reason: 'databasePolicies', space, checked, comparison }` for the application space, and `db sign` then fails with `MIGRATION.CONCURRENT_CHANGE`, naming each setting that moved. It does not verify; the command verifies every space first, and gives the spaces in the order `migrate` applies them, extension spaces first. The SQL family implements it through `SqlControlAdapter.withTransaction` and `SqlControlAdapter.lockSignature`, which takes the one lock the migration runner holds while it reads and writes signatures, whatever the space. The Mongo family writes each signature on its own. When `signSpaces` returns an outcome this CLI does not know, from a family of a later release, `db sign` fails with `CLI.UNEXPECTED` and advances no ref; the spaces it reported signed keep their written signatures, which the error names, and running `db sign` again once every Prisma package is of the same release leaves those signatures unchanged and advances the refs.

### `prisma db init`

Initialize a database schema from the contract. This command plans and applies **additive-only** operations (create missing tables/columns/constraints/indexes) until the database satisfies the contract, then writes the contract signature.

**Command:**
```bash
prisma db init [--db <url>] [--advance-ref <name> | --no-advance-ref] [--config <path>] [--dry-run] [--json] [-v] [-q] [--color/--no-color]
```

Options:
- `--db <url>`: Database connection string (optional; defaults to `config.db.connection` if set)
- `--advance-ref <name>`: After a successful run, advance the named ref instead of `db`, whether or not `--db` is given and in CI too
- `--no-advance-ref`: Advance no ref and write no snapshot. Combining it with `--advance-ref` is refused with `CLI.ADVANCE_REF_ARG_CONFLICT`
- `--config <path>`: Optional. Path to `prisma.config.ts` (defaults to `./prisma.config.ts` if present)
- `--dry-run`: Only show the migration plan, do not apply it
- `--json [format]`: Output as JSON (`object` only; `ndjson` is not supported for this command)
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)
- `-vv, --trace`: Trace output (deep internals, stack traces)
- `--color/--no-color`: Force/disable color output

Examples:
```bash
# Initialize database with config defaults
prisma db init

# Preview migration plan without applying
prisma db init --dry-run

# Specify database URL
prisma db init --db postgresql://user:pass@localhost/db

# JSON output
prisma db init --json
```

**Ref advancement:** after a successful run, `db init` advances a ref to the contract the database is at, so the next `migration plan` starts there. `db update` and `db migrate` follow the same rule.

| Situation | Ref advanced |
| --- | --- |
| Connection from `config.db.connection` (no `--db`), CI not detected | `db` |
| Connection from the config, CI detected | None; the run reports `MIGRATION.REF_NOT_ADVANCED_IN_CI` |
| `--db <url>` | None |
| `--advance-ref <name>` | `<name>`, also with `--db` and in CI |
| `--no-advance-ref` | None, and no notice |

- Unless the `CI` environment variable is `false`, which turns detection off whatever else is set, the CLI detects CI when `CI` is set or when a variable that CI services set is present, such as `BUILD_NUMBER`, `BUILD_ID` or `GITHUB_ACTIONS`.
- `MIGRATION.REF_NOT_ADVANCED_IN_CI` appears only when CI is the only reason no ref moves. It is one line: `Ref db not advanced because CI was detected. Silence this notice with --no-advance-ref.` A pipeline silences it with `--no-advance-ref`. On a development machine, see the error reference entry the code links to: unset the variable or set `CI=false`, or run the command again with `--advance-ref db`.
- A ref that cannot be written is the warning `MIGRATION.REF_NOT_WRITTEN`, and the command still exits 0. Its next action is the command the warning prints: `migration ref set <name> <hash>` when a migration on disk ends at the contract the database is at and its snapshot is stored; otherwise the run's command with `--advance-ref <name>` and without its statements (`--rename`, `--delete`, `--allow`), which applies nothing if the contract has not changed since and writes the ref; or, when the snapshot store could not be read, repairing that entry first.
- Without a ref the run also stores no snapshot of the contract it applied, which a later `db update` with statements such as `--rename` reads.
- `--dry-run` reports the ref an apply would advance as `advancedRef`, with `mode: 'plan'`, and writes nothing. When CI is the only reason no ref would move, it reports the same line, worded for a preview (`Ref db would not be advanced because CI was detected. …`).

**Config File Requirements:**

The `db init` command requires a `driver` in the config to connect to the database:

```typescript
import { defineConfig } from '@internal/cli/config-types';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import postgres from '@internal/target-postgres/control';
import sql from '@internal/family-sql/control';
import { contract } from './prisma/contract';

export default defineConfig({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
  contract: {
    ...typescriptContract(contract, 'src/prisma/contract.json'),
    typesModule: '@internal/postgres/contract-types',
  },
  migrations: { module: '@internal/postgres/migration' },
  db: {
    connection: process.env.DATABASE_URL, // Optional: can also use --db flag
  },
});
```

**Initialization Process:**

1. **Load Contract**: Reads the emitted `contract.json` from `config.contract.output`
2. **Connect to Database**: Uses `config.driver.create(url)` to create a driver
3. **Create Family Instance**: Creates a `ControlStack` via `createControlStack()` and passes it to `config.family.create(stack)` to create a family instance
4. **Introspect Schema**: Calls `familyInstance.introspect()` to get the current database schema IR
5. **Validate wiring**: Ensures the contract is compatible with the CLI config:
   - `contract.targetFamily` matches `config.family.familyId`
   - `contract.target` matches `config.target.targetId`
   - `contract.extensions` (if present) are provided by `config.extensions` (matched by descriptor `id`)
6. **Create Planner/Runner**: Uses `config.target.migrations.createPlanner()` and `config.target.migrations.createRunner()`
7. **Plan Migration**: Calls `planner.plan()` with the contract, schema IR, additive-only policy, and `frameworkComponents` (the active target/adapter/extension descriptors)
   - On conflict: Returns a structured failure with conflict list
   - On success: Returns a migration plan with operations
8. **Apply Migration** (if not `--dry-run`):
   - Calls `runner.execute()` to apply the plan
   - After execution, verifies schema matches contract
   - Writes contract signature (and records a ledger entry via the target runner)

**Output Format (TTY - Plan Mode):**

```
prisma db init ➜ Bootstrap a database to match the current contract
  config:          prisma.config.ts
  contract:        src/prisma/contract.json
  mode:            plan (dry run)

✔ Planned 4 operation(s)
│
├─ Create table user [additive]
├─ Add unique constraint user_email_key on user [additive]
├─ Create index user_email_idx on user [additive]
└─ Add foreign key post_userId_fkey on post [additive]

Destination hash: abc123...

This is a dry run. No changes were applied.
Run without --dry-run to apply changes.
```

**Output Format (TTY - Apply Mode):**

```
prisma db init ➜ Bootstrap a database to match the current contract
  config:          prisma.config.ts
  contract:        src/prisma/contract.json

Applying migration plan and verifying schema...
  → Create table user...
  → Add unique constraint user_email_key on user...
  → Create index user_email_idx on user...
  → Add foreign key post_userId_fkey on post...
✔ Applied 4 operation(s)
  Signature written: abc123...
```

**Output Format (JSON):**

```json
{
  "mode": "apply",
  "target": { "familyId": "sql", "id": "postgres" },
  "to": "abc123...",
  "operations": [
    {
      "id": "table.user",
      "label": "Create table user",
      "operationClass": "additive"
    }
  ],
  "execution": {
    "operationsPlanned": 4,
    "operationsExecuted": 4
  },
  "signature": {
    "storageHash": "abc123..."
  }
}
```

**Error Codes:**
- `PN-CLI-4004`: Contract file not found
- `PN-CLI-4005`: Missing database URL
- `PN-CLI-4008`: Unsupported JSON format (`--json ndjson` is rejected for `db init`)
- `PN-CLI-4010`: Missing driver in config
- `PN-CLI-4020`: Migration planning failed (conflicts)
- `PN-CLI-4021`: Target does not support migrations
- `PN-RUN-3000`: Runtime error (includes signature mismatch failures)

**Behavior Notes:**

- If the database already has a signature that matches the destination contract, `db init` succeeds as a noop (0 operations planned/executed).
- If the database's signature names a different contract, `db init` does not refuse it. It plans from the live schema, adds what the contract needs and the database lacks, and replaces the signature with one for the new contract; `--dry-run` shows those operations. It applies only additive operations, so a difference that needs something changed or removed fails planning, and the advice points to `db update` or a migration.
- `db init` needs `reconcile` in the database's change policy, as `db update` and `db sign` do. On a database whose change policy permits only migrations it fails with `MIGRATION.CHANGE_POLICY_FORBIDS` before it plans anything, in `--dry-run` mode too. A database that records no policies takes the defaults, which permit it.

### `prisma db update`

Update your database schema to match the currently emitted contract.

`db update` differs from `db init`:

- Works on any database, whether or not it has been initialized with `db init` (creates the signature table if missing)
- Allows `additive`, `widening`, and `destructive` operation classes where supported by planner/runner
- Disables per-operation runner execution checks by default (precheck/postcheck/idempotency)
- In `--dry-run` mode for SQL targets, prints a DDL preview derived from planned operations
- Before an apply, asks what each operation that would lose data means and whether each that would change access may run (see **Questions before an apply** below)
- Reports each warning the planner raises as a `warn` diagnostic under its own code, the `kind` the target wrote, such as `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`, with its data in `meta`, as `migration plan` does, on a successful run and on a failed one. `db init` does the same
- Says when the runner skipped operations whose postcheck already held: `Applied 1 of 2 operation(s) across 1 contract space; the other 1 had nothing to do, since their postchecks already held`. `db init` does the same

**Command:**
```bash
prisma db update [--db <url>] [--to <contract>] [--advance-ref <name> | --no-advance-ref] [--config <path>] [--dry-run] [--rename <old:new>]... [--delete <subject>]... [--convert <Variant>]... [--allow <subject>]... [--interactive|--no-interactive] [--json] [-v] [-q] [--color/--no-color]
```

**Ref advancement:** as for `db init` (see its table):

- `db update` advances the `db` ref when the connection comes from `config.db.connection` and the CLI does not detect CI.
- It reports `MIGRATION.REF_NOT_ADVANCED_IN_CI` when CI detection alone stops it.
- It advances the ref `--advance-ref <name>` names in every case, and none with `--no-advance-ref`.
- It reports a ref it cannot write as the warning `MIGRATION.REF_NOT_WRITTEN`, exiting 0.

**Rename statements (`--rename <old>:<new>`, repeatable):** tell `db update` that a model or field was renamed, so it renames the table or column, or on MongoDB the collection or the field in every document, instead of dropping and creating it. The statements work exactly as they do for `migration plan` (see below), and produce the same operations.

Where the origin of the statements comes from:

- The origin contract they resolve against is the contract the database's contract signature names, read from the local snapshot store (`migrations/snapshots/<hash>/`). The snapshot is read on every run, so the planner sees the prior contract whenever one is stored; a missing or unreadable snapshot fails only a run with `--rename`. Either way the plan applies from whatever state the database is in, as `db update` always has.
- `db update` keeps a snapshot of the contract it applies whenever it advances a ref: the `db` ref by default, or with `--db <url>` or in CI only the ref you name with `--advance-ref <name>`. So to use renames against a database you update with `--db <url>` or in CI, give that earlier run `--advance-ref <name>`.
- Without a readable snapshot, a run with statements fails with `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`, naming the hash and the directory it looked in, and gives the steps that store the missing snapshot: emit the contract the database is at, run `db update --advance-ref <name> --dry-run` against it and check that it plans no operations, then run it without `--dry-run`, which changes nothing in the database and stores the snapshot, then emit the new contract and run the rename. A database with no signature has nothing to rename, and fails the same way.
- Running the same statements a second time fails with `MIGRATION.STATEMENT_UNRESOLVED`, because the database is now at a contract that no longer has the old names.

The statements the plan applied are listed under `Statements applied` after the operations (dry run and apply), and as `appliedStatements` in `--json` output, each with its `statement` and `operationIndexes`, the positions in `operations` of the operations it accounts for.

**Questions before an apply:** an apply asks one question per model, field or storage name whose data an operation would lose (dropping a table or a column, or a type change that can change values), and one per operation that would change who can read or write a model's data (disabling row-level security or dropping a policy, for example). It asks before it applies anything. Subjects are named through the origin contract read from the snapshot store, as `migration plan` names them; without a readable snapshot each subject is its storage name, which can only be deleted or allowed, and the question says the origin contract is unknown. Recorded migrations of extension spaces are asked about in the same way, for the data they would lose and for the access changes their target recognises in them. Each question is answered with a statement:

- `--delete <subject>` lets the update lose that data, for example `--delete Legacy` or `--delete User.nickname`. A namespace the contract no longer declares is asked about one model at a time, and `--delete billing` answers all of them; the update then drops the tables and the schema. A table in that schema that no contract declares is asked about by its storage name, `--delete billing.audit_log`, which `--delete billing` does not answer. A field of a model the update renames is named through the model's new name. On Postgres and SQLite, a stored value an enum loses is asked about as the enum value, once however many columns hold it: `--delete Status.ARCHIVED` sets it to NULL in optional columns and takes it out of lists; while rows of a required column hold it, the apply fails with `MIGRATION.PRECHECK_FAILED`, changes nothing, and its next actions say how to keep that data. On Postgres and SQLite, a field a value object loses is asked about once however many columns hold the value object, and `--delete GeoPoint.lng` removes its key from every object, in a column, in a list or nested in another value object; an enum value inside a value object is asked about with the enum value, and `--delete Status.DRAFT` sets it to JSON `null` in an optional member and takes it out of a list. A variant the contract removes, or whose discriminator value changes, is asked about as the model, and `--delete Bug` deletes its rows, then drops its own table or the columns only it used. On MongoDB, a field removed from a model is asked about, and `--delete` removes it from every document that holds it; without a snapshot of the origin contract it is named `<collection>.<field>`, for example `--delete profiles.nickname`. MongoDB asks the same way about a field a value object or embedded model loses, a stored value an enum loses, and a variant the contract removes or whose discriminator value changes, where `--delete Bug` deletes its documents.
- `--rename <subject>:<new name>` keeps the data of a model or field under a new name instead. A field's new name keeps its model: `--rename User.nickname:User.handle`, which the question writes as `User.nickname:User.<new name>`, or with the new name when the destination model has exactly one field the origin does not and no rename names. An enum value's new name keeps its enum: `--rename Status.ARCHIVED:Status.RETIRED` replaces the old stored value with the new member's in every row and list that holds it, and inside every value object that holds it. A value object field's new name keeps its value object: `--rename GeoPoint.lat:GeoPoint.latitude` renames the key in every object. A variant renamed with a new discriminator value, `--rename Bug:Defect`, rewrites the value in its rows.
- `--convert Bug` keeps the rows of a variant whose discriminator value changed by rewriting the value, and the question offers it before `--delete Bug`. It needs no file to fill, so `db update` runs it, unlike `--convert` of a field.
- `--allow <subject>` lets the update change who can read or write that model's data, for example `--allow User`. Each such operation is its own question, and the question says whether the operation widens access or changes it either way. On Postgres, dropping a policy and disabling row-level security on one model take two `--allow User` flags: disabling row-level security widens access, and dropping a policy changes it, since a permissive policy grants access.

Answering the questions:

- Where nobody can answer (the run is not interactive, or `--yes` is set), the command fails with `CLI.CONSENT_REQUIRED` and lists every unanswered question with the flags that answer it.
- In a terminal it asks each question in turn; a typed rename is planned again, and when the plan still loses the subject's data the command fails with `MIGRATION.STATEMENT_DID_NOT_RESOLVE_LOSS`.
- A `--delete` or `--allow` that answers no question fails with `CLI.CONSENT_UNUSED` before anything is applied. `--confirm` no longer consents to anything here.

On a dry run:

- A dry run asks nothing: it lists the questions an apply would ask under `An apply asks about`, each with the flag that answers it, and as `dataLoss` and `accessChanges` in `--json` output, each entry's `text` being the subject as `--delete` or `--allow` takes it, and each `dataLoss` entry's `loss` saying whether the operation drops its subject (`drop`) or changes its type (`typeChange`); an operation of a recorded migration, such as an extension space's, has no `loss`, since nothing says which it does.
- A dry run checks its `--delete` and `--allow` values against those subjects and refuses one that matches none with `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`, so the exact command an apply will run can be previewed first.
- A question the dry run's flags answer is marked `(answered)` (`answered: true` in JSON), and the apply it suggests repeats the statement flags it was given, `--to`, `--advance-ref`, `--no-advance-ref` and `--permit-policy-change`, and `--db <url>` as a placeholder when the dry run named its database (the URL is never printed).
- The answers are listed under `Statements applied` after the renames, for example `delete field "User.nickname" (1 operation)`, and as `appliedStatements` entries whose `statement.kind` is `delete` or `allow`.

Programmatic callers of `dbUpdate` pass `answerQuestions`, which answers every question in order or throws to refuse. It is called at least once per apply, with an empty list when nothing is in question, even under `acceptDataLoss: true`; return `[]` then. `delete` and `allow` statements in `statements` answer their questions without asking (an `allow` answers one operation, so two operations on one model take two `allow` statements, as on the command line), and one that answers no question fails with `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`, in plan mode as in apply mode, before anything is applied. `acceptDataLoss: true` answers every data-loss question, and `acceptAccessChanges: true` every access question.

**The database's data protection policy decides whether a question is asked at all.** Under the default, `with-consent`, the questions are asked as above. Under `data-loss-forbidden` or `access-widening-forbidden` the update fails with `MIGRATION.DATA_PROTECTION_FORBIDS` before it applies anything, in a dry run too, and no `--delete`, `--allow` or typed answer permits the change; a `--rename` still applies, because a rename loses nothing. Under `data-loss-permitted` or `access-widening-permitted` nothing is asked about that setting: a loss nobody answered is a delete, and a `--rename` still applies. A `--delete` or `--allow` that names a subject the policy already answered is accepted; one that names nothing in the plan still fails with `CLI.CONSENT_UNUSED`. A dry run does not list those questions under `An apply asks about`; in `--json` output it marks their entries `answered: true` and names the settings in `permitted`, and the apply command it prints carries no flag for them. An apply that deleted or changed access without asking says the policy permitted it, and its `--json` output names the settings in `permitted` too. Each setting is separate: a database that permits data loss and asks about access still asks about access. With `--to <ref> --permit-policy-change` the update is checked against the ref's settings.

**Convert and backfill:** `--convert` of a field and `--backfill` ask for a migration file with a slot to fill, so `db update` refuses them with `MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE` before it plans anything, and prints the `migration plan` command with the run's statements. When the database already exists and a migration on disk ends at the contract its signature names, the command starts with `--from <that hash>`; the command opens only an existing database to read the signature, and never creates one. Without `--backfill`, a new required field gets a temporary value in the existing rows (`''`, `0`, …), and an optional field made required is tightened directly. A field of a value object that becomes required gets the empty value of its JSON type (`""`, `0`, `false`) in every object, or `[]` for a list, when its data type takes that value; a field that holds a value object or an enum value, whose codec has no JSON type, or whose data type refuses the empty value, as a `DateTime` refuses `""`, is refused, naming `migration plan --backfill`. The output names each temporary value: `db update --dry-run` prints, for example, `Field "User.name" would get the temporary value '' where existing data has none. To choose the value, plan a migration with prisma migration plan --backfill User.name instead.`, and an applied `db update` prints `Field "User.name" got the temporary value '' where existing data has none. …` with the same advice. That `migration plan` command starts with `--from` under the same condition as the refusal's. The JSON output lists each as `temporaryValues` (`{ field, value }`), empty when there are none.

The commands `db update`, `db migrate` and `migration plan` print repeat the `--config` the run was given (a few that never connect, such as some `contract emit` advice, do not yet), and a command that takes `--db` carries `--db <url>` when the run was given `--db`, so it acts on the same database, or when the config's `db.connection` has no value (for example, its environment variable is not set), so it cannot run without one; the URL stays a placeholder because it can hold credentials.

**When rows have no value:** a field made required while rows hold NULL, or a new required field that can be added to an empty table only (unique, part of a key, or from a value set), fails the apply, which changes nothing. The error counts the rows, for example `3 rows of "Item" hold NULL in "note", so it cannot become required.`, and says how to fix them: set a value in those rows, keep the field optional, or plan the change with `migration plan --backfill Item.note`, which names every field of the plan that needs a value. The printed command starts with `--from <hash>` only when a migration on disk ends at the contract the database's signature names; otherwise it has no `--from` and starts from the `db` ref. A `--delete` that answers a type change whose cast fails is reported the same way, with `migration plan --convert <field>`.

**Error codes (additional to shared CLI/runtime codes):**
- The runner's own `MIGRATION.*` code when it rejects the apply, such as `MIGRATION.PRECHECK_FAILED` or `MIGRATION.SCHEMA_VERIFY_FAILED`, with its `meta`
- `CLI.CONSENT_REQUIRED`, `CLI.CONSENT_UNUSED`: a question nobody answered, or a `--delete` or `--allow` that answered no question
- `MIGRATION.STATEMENT_DID_NOT_RESOLVE_LOSS`: a rename typed at the prompt did not stop the loss it answered
- `MIGRATION.STATEMENT_INVALID`, `MIGRATION.STATEMENT_UNRESOLVED`, `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`: a `--rename` statement is malformed, does not resolve in the contracts, or has no origin contract to resolve against

**Config File (`prisma.config.ts`):**

The CLI uses a config file to specify the target family, target, adapter, extensions, and contract.

**Config Discovery:**
- `--config <path>`: Explicit path (relative or absolute)
- Default: `./prisma.config.ts` in current working directory
- No upward search (stays in CWD)

**Note:** The CLI uses `c12` for config loading, but constrains it to the current working directory (no upward search) to match the style guide's discovery precedence.

```typescript
import { defineConfig } from '@internal/cli/config-types';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgres from '@internal/target-postgres/control';
import sql from '@internal/family-sql/control';
import { contract } from './prisma/contract';

export default defineConfig({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  extensions: [],
  contract: {
    ...typescriptContract(contract, 'src/prisma/contract.json'),
    typesModule: '@internal/postgres/contract-types',
  },
  migrations: { module: '@internal/postgres/migration' },
});
```

Prefer helper utilities for authoring mode selection:
- `typescriptContract(contract, outputPath?)` from `@internal/sql-contract-ts/config-types` for TS-authored contracts
- `prismaContract(schemaPath, { output?, target? })` from `@internal/sql-contract-psl/provider` for PSL-authored providers
- Provider failures are returned as structured diagnostics for CLI rendering

The `contract.output` field specifies the path to `contract.json`. This is the canonical location where other CLI commands can find the contract JSON artifact. Defaults to `'src/prisma/contract.json'` if not specified.

`contract.d.ts` is always colocated with `contract.json` and derived from `contract.output` (`contract.json` → `contract.d.ts`).

**Output:**
- `contract.json`: Includes `_generated` metadata field indicating it's a generated artifact (excluded from canonicalization/hashing)
- `contract.d.ts`: Includes warning header comments indicating it's a generated file

### `prisma migration plan`

Plan a migration from contract changes. Compares a starting contract against a destination contract and produces a new migration package with the required operations. No database connection is needed — fully offline.

```bash
prisma migration plan [--config <path>] [--name <slug>] [--from <contract>] [--to <contract>] [--rename <old:new>]... [--delete <subject>]... [--convert <Model.field|Variant>]... [--backfill <Model.field|ValueObject.field>]... [--interactive|--no-interactive] [--json] [-v] [-q] [--color/--no-color]
```

**Options:**
- `--config <path>`: Path to `prisma.config.ts`
- `--name <slug>`: Name slug for the migration directory (default: `migration`)
- `--from <contract>`: Starting contract reference (hash, prefix, ref name, migration directory name or path, `<dir>^`, or `@empty`). `@empty` names the empty-database origin deliberately. Defaults to the `db` ref; when the ref is absent, greenfield only on an empty graph — over existing migrations the command refuses (`MIGRATION.PLAN_ORIGIN_UNKNOWN`) unless `--from` names the origin: a contract a migration records, a ref that names one, or `@empty` to plan from an empty database on purpose.
- `--to <contract>`: Destination contract reference (hash, prefix, ref name, migration directory name or path, or `<dir>^`). Defaults to the emitted `contract.json`. Use `--to <migration-dir>^` to plan a rollback toward a predecessor state.
- `--rename <old>:<new>`: Rename a namespace, a model or variant, a field, an enum value or a value object field instead of dropping and creating it, or move a model to another namespace. Repeat the flag for several statements; namespace renames apply first, the others in the order given. See **Rename statements** below.
- `--delete <subject>`: Let the plan lose the data of a model, a field, an enum value, a value object field, the rows of a variant, or a storage name the refusal lists, or of every model and field of a namespace the contract removed. Repeat the flag for several. See **Data loss** below.
- `--convert <Model.field>`: Answer a type change that would lose values by writing a slot in `migration.ts` for your own conversion. `--convert <Variant>` keeps the rows of a variant whose discriminator value changed by rewriting the value. Repeat the flag for several. See **Data loss** below.
- `--backfill <Model.field>`: Write a slot in `migration.ts` that fills the existing rows of a field that became required, instead of a temporary value. `--backfill <ValueObject.field>` does the same for a field of a value object, in every object a column holds. Repeat the flag for several. See **Required fields** below.
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)

**What it does:**
1. Loads config and resolves the destination contract: `--to <contract>` if provided, otherwise `contract.json`
2. Reads existing migrations from `config.migrations.dir` (default: `migrations/`)
3. Determines the starting point: `--from <contract>` if provided, otherwise the `db` ref. When the ref is absent, greenfield only on an empty graph; over existing migrations the command refuses (`MIGRATION.PLAN_ORIGIN_UNKNOWN`) unless `--from` names the origin: a contract a migration records, a ref that names one, or `@empty` to plan from an empty database on purpose
4. Diffs the starting contract against the destination using the target's migration planner
5. Scaffolds a new migration package: `migration.ts` (containing `placeholder(...)` lambdas for any data transforms), `migration.json` (with a content-addressed `migrationHash` over the planned ops, or over `[]` when the planner could not lower any calls because of placeholders), and `ops.json` (the planned ops, or `[]` in the placeholder-blocked case). The bookend contracts are written write-if-absent into the shared snapshot store at `migrations/snapshots/<hex>/contract.{json,d.ts}`. The package is **always** fully attested — there is no draft state on disk.
6. Reports each warning the planner raised as a `warn` diagnostic under its own code, such as `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, as `db update` and `db init` do, and an origin caveat, a default origin that forks the graph, as `MIGRATION.PLAN_ORIGIN_FORKS`
7. If the plan has unfilled `placeholder(...)` slots, the command succeeds (a warning, not a failure) and asks the developer to fill in the slots before re-emitting. `placeholderPaths` lists the written directories whose `migration.ts` has slots, and the next step names only those files, so an auto-baseline written beside the migration is not named. The output still lists the operations that resolved, and any `Statements applied`, so a rename and the drops beside it show; JSON `operations` lists the same operations, so the `operationIndexes` of `appliedStatements` point into it. A `--convert` or `--backfill` statement of a model field is listed with the slot it wrote, as `convert field "User.age" (conversion slot written in migration.ts)` or `backfill field "User.name" (backfill slots written in migration.ts)`, and empty `operationIndexes`, always: its operations are not attributed to it. A `--backfill` of a value object field lists its fills, which are pending until the slot is filled. The on-disk `ops.json` is `[]` and `migrationHash` is the hash of `(metadata, [])`, so applying the migration as-written will not advance the storage hash to the intended destination — the runner's destination-hash post-check surfaces this as a state mismatch. After filling in the placeholders, run `node <package dir>/migration.ts` to re-emit `ops.json` and the corresponding `migrationHash`. `PN-MIG-2001` is raised only at self-emit time when a slot is still unfilled.

**Outputs:**
- `migrations/<dir>/migration.ts` — editable migration source (with `placeholder(...)` slots when the planner inserted them)
- `migrations/<dir>/migration.json` — fully attested metadata (`migrationHash: string`, never null)
- `migrations/<dir>/ops.json` — planned operations (empty list `[]` if placeholders blocked the planner)
- `migrations/snapshots/<hex>/contract.{json,d.ts}` — bookend contracts, written write-if-absent, keyed by each contract's storage hash (one entry for `from` when applicable, one for `to`)

**Rename statements:** each `--rename` names the old and the new name in contract vocabulary, never a table or a column. Each side is one of `namespace`, `Model`, `namespace.Model`, `Model.field`, `namespace.Model.field`, `Enum.value`, `namespace.Enum.value`, `ValueObject.field` or `namespace.ValueObject.field`, and both sides name the same kind of thing: a namespace, a model, a field of the same model, a value of the same enum, or a field of the same value object. Names match exactly, including case. A name without a namespace resolves when exactly one namespace declares the model. A field's model is named as the destination contract names it, so a model rename followed by a field rename on it is `--rename Profile:User --rename User.name:User.fullName`. The old name must exist in the starting contract and not in the destination; the new name must exist in the destination and not in the starting contract. Statements resolve before anything is written; a statement that is malformed fails with `MIGRATION.STATEMENT_INVALID`, and one that does not resolve fails with `MIGRATION.STATEMENT_UNRESOLVED`, naming what it searched and what it found. Each error's next step is the statement to type instead: the accepted forms, the statement written the right way round, the statements a model-and-field mix may have meant, or the order that works. A statement that has already been applied (the origin already has the new name and not the old one) says to leave it out. Statements cannot swap two names in one plan, and the error gives the three plans that do, through a temporary name. A plan from an empty database (`--from @empty`, or greenfield) has no models to rename, so every statement is unresolved. A statement whose namespace changes, such as `--rename public.Invoice:billing.Invoice`, moves the table to the new schema on Postgres, creating the schema first when the database lacks it; a move into the unbound namespace is refused. One name on each side of a namespace of the origin contract, `--rename billing:finance`, renames the namespace on Postgres; a statement that reads both as a namespace and as a model rename is refused, and `public` and a schema another contract space declares are not renamed. Namespace renames run before the other statements, whatever order they are given in. When a name is both a namespace and a model, name the model with its namespace, or give both statements. An enum value is named through its enum by its member name, `--rename Status.ARCHIVED:Status.RETIRED`, never by its stored value; on Postgres and SQLite the plan replaces the old stored value with the new member's in every column the enum types in a table whose control policy is `managed`, with `this.replaceStoredValue(...)` calls in `migration.ts`, between the drop of the old check and the creation of the new one on Postgres. A member renamed with its stored value kept plans nothing, and its statement is listed with no operations. A rename into a stored value another member of the origin enum holds is refused, since it would merge the data of the two members. Without a snapshot of the contract the database is at, no enum value is known to have changed: nothing is asked about it, `--delete Status.ARCHIVED` answers nothing and is refused as unused, and on Postgres the apply fails at the new check while data holds the old value. On MongoDB the plan replaces the value in every field and every key of a value object or embedded model the enum types, with `replaceStoredValue({ collection, field, path, from, to })` calls; renames that trade stored values or form a chain are refused there, and the error says to make the change as two changes to the contract, each applied before the next, since MongoDB applies operations one at a time and a re-run after a later operation stops would replace the values twice. A field of a value object is named through its own value object, `--rename GeoPoint.lat:GeoPoint.latitude`, never through a path from a model; on Postgres and SQLite the plan renames the key in every column that holds the value object, in a list or nested in another value object, with `this.renameStoredKey({ table, column, path, to })` calls, whose `path` is a JSONPath such as `'$[*].lat'`. A variant is a model, and `--rename Bug:Defect` of a variant whose discriminator value changed also rewrites the value in its rows with `this.replaceStoredValue(...)`. On MongoDB the plan renames the key wherever the documents hold the value object, through nesting, lists and embedded models, with `renameStoredKey({ collection, field, path, to })` calls, and `--rename Address.street:Address.line1` of an embedded model's field does the same; a `--rename Bug:Defect` of a variant whose discriminator value changed rewrites the value with `replaceStoredValue(...)`. Renaming value objects is not supported in this release. The planner renames the table or column, and the constraints and indexes named after it, ahead of the rest of the plan. On Postgres, a check, a row-level-security policy, or an expression or partial index whose SQL names a renamed column is dropped and created again, and adding a check back reads every row of the table under an exclusive lock, so on a large table such a rename takes time; `migration.ts` contains the same `...this.renameTable(...)` and `...this.renameColumn(...)` calls you could have written by hand. On MongoDB a field is named by its name in the contract, as on SQL (`id @map("_id")` is `User.id`), and a rename that keeps the stored name plans nothing. A model rename renames the collection, which keeps its documents, indexes and validator (`renameCollection`); a field rename renames the field in every document that holds it (`renameField`), and only in that variant's documents for a variant's field; `migration.ts` calls these factories. The statements are listed under `Statements applied` after the operations, each with its number of operations, and as `appliedStatements` in `--json` output, each with its `statement`, `description` and `operationIndexes`, the positions in `operations` of the operations it accounts for. A coordinate in a contract with no namespaces has no `namespaceId` in the JSON. A statement whose storage does not change, such as a model whose table name is kept with `@@map`, is listed with no operations. The reverse needs no statement: a model, field or enum member that keeps its name in both contracts is the same object, so on Postgres and SQLite, when only its `@@map`, `@map` or stored value changes, the plan renames the table or column, with the constraints and indexes named after it, or replaces the stored value, and asks nothing. These renames are in the operation list, not under `Statements applied`, and `--rename User:User` fails with `MIGRATION.STATEMENT_INVALID`. A table or column is renamed only when everything stored in it moves and its control policy is `managed` in both contracts; a variant that gains or loses a table of its own is planned as before, with its questions. A rename the plan cannot order fails planning with `MIGRATION.PLANNING_FAILED` and names no statement: two models or fields that swap tables or columns, a chain where one moves to a name another frees, a model that takes the table of a removed one, a rename statement that moves something into the old name, enum members that swap stored values, and, under `db update`, a database that has both the old and the new table. The message gives two plans through a name nothing uses, each planned and applied before the next; for a model or field that takes the storage of a removed one, the first plan removes that one, which the message names. One swap is not refused by `migration plan`: when two tables or columns of the same shape swap names, nothing else changes and no statement is given, the storage does not change, so `migration plan` reports no change and writes nothing, and the rows are then read as the other model's. `db update` refuses that swap. Make it through a name nothing uses in the same way. MySQL plans no renames, and MongoDB does not yet pair objects this way, so on those targets a changed stored name is still asked about. When the storage did not change at all and no statement needs an operation, no migration package is written and the output says so; when the storage changed but the planner planned nothing, the migration is written with no operations, statements or not, and the output names the storage entities that changed. In `--json` output, `changedStorageEntities` lists the storage entities that differ between the origin and the destination for every written migration, with operations or without; a migration written with no operations has an empty `operations` and `noOp: false`. `noOp: true` means no migration was written, because the storage hash did not change, and then `changedStorageEntities` is empty. A statement the planner cannot carry out, for example on a table whose control policy is not `managed`, fails planning with `MIGRATION.PLANNING_FAILED`, and the refused statement is carried in the error's conflicts.

**Data loss:** a plan that would lose data is written only once you say what each such operation means. The command asks one question per model, field or storage name whose data an operation would lose (dropping a table or a column, or a type change that can change values), before it writes anything, including the baseline package of an auto-baseline. Each question is answered with a statement:

- `--delete <subject>` lets the plan lose that data, for example `--delete Legacy` for a model or `--delete User.nickname` for a field. Data that no model of the starting contract stores is named by its storage name, as the question gives it, and can only be deleted. A field of a model the plan renames is named through the model's new name, as a field rename is written: after `--rename Profile:User`, a dropped `nickname` field is answered with `--delete User.nickname` or `--rename User.nickname:User.handle`. A `--delete` that answers a type change keeps the field, and the database's own cast converts its values, which may cut or round them: on Postgres a longer text is cut to a shorter `VarChar`, and a number rounded to fewer digits. It is listed as `accept lossy type change of field "User.age"`. A value the cast cannot convert fails the apply, which then changes nothing. The advice of `db migrate` says the migration's `migration.ts` changes the field with the database's cast, which met a value it cannot cast, and to replace that cast with your own conversion of the values there. When the database has no cast between the two types, it says instead that the file changes the field with a cast the database does not have, and to replace it with your own conversion there. It also offers to change the value the failure names so the cast accepts it and re-run, and names `--convert User.age` to plan it again. On SQLite, the table rebuild checks after its copy that every value took the new column's type, since SQLite keeps a value it cannot convert in its old storage class.
- `--rename <subject>:<new name>` keeps the data of a model or field under a new name; a field's new name keeps its model (`--rename User.nickname:User.handle`). A rename on the command line is planned from the start, so the drop it replaces is never asked about. The question offers it only for a model or field the destination no longer has, so a field whose type changes is answered with `--delete` or `--convert`, and for a field whose model the destination names differently only after a `--rename` of the model, which the question then says to pass. On MongoDB, a field removed from a model is asked about too, and `--delete` removes it from every document that holds it (`unsetField`); a field a value object or embedded model loses is asked about once, and `--delete Address.street` writes `removeStoredKey(...)` calls; a stored value an enum loses is asked about as the enum value, and `--delete Status.ARCHIVED` writes `removeStoredValue(...)` calls, which unset it in optional fields and take it out of lists, and while documents hold it in a required field `db migrate` fails with `MIGRATION.PRECHECK_FAILED`, counts them and gives the edit that keeps them. On Postgres and SQLite, a stored value an enum loses is asked about as the enum value, `--rename` first: `--delete Status.ARCHIVED` writes `this.removeStoredValue(...)` calls, which set it to NULL in optional columns and take it out of lists. While rows of a required column hold it, `db migrate` fails with `MIGRATION.PRECHECK_FAILED`, changes nothing, and its next actions say how to keep that data: plan the migration again with a rename to a new member, or replace the removal with the `this.replaceStoredValue(...)` call they give in its `migration.ts`. A member that keeps its name but stores a new value needs no statement: the plan replaces the value with `this.replaceStoredValue(...)` calls and asks nothing. Members that move stored values in a cycle, such as two that swap values, are refused, and so is a member that takes the value of another member the enum keeps or removes; each message gives two plans to make the change, each planned and applied before the next. On MongoDB, a member that keeps its name but stores a new value can only be deleted; the question names the edits that keep its data in the `migration.ts`. Under `db update`, which cannot keep that data in one run, the question and the first next actions say to plan the change with `migration plan --from <hash>` and the run's statements, or to change it in two runs: first rename the member to a temporary member with a stored value the enum does not use, then rename it back with its final stored value. It offers the two runs for any MongoDB member that keeps its name with a new stored value, also where no edit keeps a swap or chain in one migration; the next actions list them once. When a member takes the stored value of another member the enum keeps, or gives its own to one, as in a swap or a chain, the question then leaves out the planner's own two-migration advice, which is the route for `migration plan`. A boolean enum has no stored value left to pass through, so for its members the question gives no two runs and keeps the planner's advice. On MongoDB, a member that takes the stored value of a member the enum no longer has is asked about with advice to name what that member became, such as `--rename Status.ARCHIVED:Status.RETIRED`; the next question then says how to keep the data of both. Renames that shift stored values along (3 to 4 while 4 to 5) are planned with the last value first; renames that move them in a cycle are refused, and the message gives two plans through a value no member stores. A `--delete` of the value a `--rename` of the same run renames is refused with `MIGRATION.STATEMENT_INVALID` before anything is planned.
- `--convert Bug` keeps the rows of a variant whose discriminator value changed: the plan rewrites the value with `this.replaceStoredValue({ table, column, from, to, codecRef })`. Without it, the question about the model `Bug` offers `--convert Bug` first and `--delete Bug` second, and `--delete Bug` deletes the rows that hold the old value with `this.deleteRows(...)`. A variant the contract removes is one question about the model too: `--delete Bug` deletes its rows, then drops its own table or the columns only it used. On SQLite a deleted row that another table references fails the apply at `PRAGMA foreign_key_check`. On MongoDB `--convert Bug` writes `replaceStoredValue(...)` on the discriminator field and `--delete Bug` writes `deleteDocuments({ collection, filter })`; a plan where one variant takes a discriminator value another frees is refused there, and the error says to make the change as two changes to the contract, each applied before the next.
- A field a value object loses is asked about once, however many columns hold it: `--delete GeoPoint.lng` writes `this.removeStoredKey(...)` calls, and the question offers `--rename GeoPoint.lng:GeoPoint.<new name>` first. An enum value inside a value object is asked about with the enum value, and rewritten at every path.
- `--convert <Model.field>` answers a type change with a conversion you write: the plan has a slot for it, `using: placeholder('User.age:convert')` in Postgres `alterColumnType`, or the column's copy expression in a SQLite table rebuild. Fill it, for example `using: '"age"::integer'`, run `node <package dir>/migration.ts`, and apply with `db migrate`. The field is named by its new name, after any `--rename`. The converted change is classed `data`. On MongoDB it is a data transform whose check and filter select the documents to convert, with the update as `placeholder('User.age:update')`, which you replace with an update document or an aggregation pipeline; `--backfill User.plan` writes the same shape for the documents where the field is missing or `null`. On MongoDB, `--delete User.age` casts the values with `$convert`, a cast that keeps every value is planned with nothing asked, a new required field gets a temporary value with `fillField`, except a variant's discriminator, which no temporary value can name: a discriminator renamed without `--rename` is refused, offering the rename, and a model's first discriminator is left to the validator change's document check, which names `--backfill` while documents lack it, and every validator change checks the documents first (`checkDocuments: true`).

Where nobody can answer (the run is not interactive, or `--yes` is set), the command fails with `CLI.CONSENT_REQUIRED` and lists every unanswered question with the flags that answer it. In a terminal it asks each question in turn: type `delete` to let the data go, or `rename <subject>:<new name>`; a rejected answer is asked again. A typed rename is planned again with the other renames, and when the plan still loses the subject's data the command fails with `MIGRATION.STATEMENT_DID_NOT_RESOLVE_LOSS`. A `--delete` that answers no question fails with `CLI.CONSENT_UNUSED` before anything is written. `--confirm` no longer consents to anything here. The deletes are listed under `Statements applied` after the renames, for example `delete model "Legacy" (1 operation)`, and in `--json` output each `appliedStatements` entry carries its `verb`, `rename` or `delete`; a delete's `statement` is `{ kind: 'delete', subject }`. The `⚠` contract signature stays on each destructive operation.

**Required fields:** a new required field gets a temporary value in the existing rows (`''`, `0`, …), and an optional field made required is tightened with `SET NOT NULL` (on SQLite, a tightening rebuild); nothing is asked. The output says which field takes which value, for example `Field "User.name" gets the temporary value '' where existing data has none. To choose the value, plan again with --backfill User.name.`, and the JSON output lists each as `temporaryValues` (`{ field, value }`). `--backfill <Model.field>` writes a step to fill instead: a data transform with `placeholder(...)` slots, before the column becomes required. A new unique, primary-key or foreign-key field, or one whose values come from a value set, gets no temporary value and can be added to an empty table only. `migration plan` cannot see rows, so such a migration, or a tightening on rows that hold NULL, fails when `db migrate` applies it: the error counts the rows, and says to set the values and re-run, or to copy any code written in the failed `migration.ts`, delete its directory, and plan it again from its origin with the statements it was planned with and the printed `--backfill` flags. Each piece of advice that plans a migration says to fill in the `migration.ts` it writes and run it with the `node` command `migration plan` prints before `db migrate`.

**Required value object fields:** when a field of a value object becomes required, new or once optional, the existing objects lack it or hold JSON `null`, and `migration plan` refuses the plan, naming `--backfill GeoPoint.country`. When the value object also lost a field, the new field may be that one renamed, so the refusal offers `--rename GeoPoint.lat:GeoPoint.country` first, then `--backfill GeoPoint.country`, and says that `--delete GeoPoint.lat` still needs `--backfill GeoPoint.country`. `db update` asks about the lost field instead, offering `--rename GeoPoint.lat:GeoPoint.country` and `--delete GeoPoint.lat`, and the question says that after `--delete` the new field gets a temporary value. With it, `migration.ts` has one `fillStoredKey` per column and path that holds the value object, nested or in lists, each with `value: placeholder('GeoPoint.country:value')` and `field: 'GeoPoint.country'`: write one JSON value there, run `node migration.ts`, then `db migrate`. A value the field does not take, such as `12` for a `String`, an enum value outside its enum, or an object that lacks a required field, fails `node migration.ts` with `CONTRACT.ARGUMENT_INVALID`, naming the field and its type. `db migrate` refuses a migration whose `migration.ts` still has `placeholder(...)` calls. On Postgres the fills run after the old shape check is dropped and before the new one is added. On MongoDB a required field new inside a value object or an embedded model gets a temporary value instead, with `fillStoredKey` at every place the documents hold the type, as a new top-level field does, and `--backfill Address.zip` writes the same calls with `value: placeholder('Address.zip:value')`, an aggregation expression.

**Branching with `--from` and `--to`:** Use `--from` to create a migration edge from a specific contract hash instead of the default starting point. Use `--to` to plan toward any resolved contract — including a rollback via `<migration-dir>^` — instead of the emitted contract. This enables branched migration graphs and arbitrary-target (including reverse) edges without editing contract source.

### `prisma migration show`

Display a migration package's operations, DDL preview, and metadata. Accepts a directory path, a hash prefix (git-style matching against `migrationHash`), or defaults to the latest migration.

```bash
prisma migration show [target] [--config <path>] [--json] [-v] [-q] [--color/--no-color]
```

**Options:**
- `[target]`: Migration directory path or `migrationHash` prefix (defaults to latest)
- `--config <path>`: Path to `prisma.config.ts`
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output

**What it does:**
1. If `target` is a path (contains `/` or `\`), reads that directory directly
2. If `target` is a hash prefix, scans all attested migrations and matches against `migrationHash`
3. If no target, defaults to the latest migration
4. Displays operations with operation class badges, destructive warnings, and DDL preview

**Destructive warnings:** When a migration contains destructive operations (e.g., `DROP TABLE`, `ALTER COLUMN TYPE`), the output includes a prominent `⚠` warning about potential data loss.

### `prisma migration status`

Shows which migrations are pending between the contract the database is signed with and the target contract. It reads the database's contract signature and needs a connection; without one it refuses with `CONFIG.DB_CONNECTION_REQUIRED`, and `prisma migration graph` shows the graph alone. It has no `--from`: a status is about a database, and it starts where that database is.

```bash
prisma migration status [--db <url>] [--to <contract>] [--space <id>] [--legend] [--ascii] [--config <path>] [--json] [-v] [-q] [--color/--no-color]
```

**Options:**
- `--db <url>`: Database connection string
- `--to <contract>`: Target contract reference (hash, prefix, ref name, migration directory name or path, `<dir>^`, `@contract`, `@db`, or `@empty`). Defaults to the emitted contract.
- `--space <id>`: Narrow output to a single contract space
- `--legend`: Print a key for the tree glyphs and lane colors
- `--ascii`: Use ASCII glyphs
- `--config <path>`: Path to `prisma.config.ts`
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output

`--to @db` resolves to the database's contract signature. `--to` applies to the app space. Every space starts from its own signature, and each extension space goes to its own head.

**What it does:**
1. Reads migration packages from disk and reconstructs each space's migration graph
2. Resolves the target (the emitted contract, or `--to`)
3. Reads each space's signature and ledger from the database, and starts the path at the contract the signature names. Marks each migration on the path `db migrate` would take as pending, and each other migration in the ledger as applied. A pending migration the ledger also records is marked `pending, runs again`
4. Draws each space's graph with `@db`, `@contract` and ref labels, and summarises what is pending
5. Warns `MIGRATION.SIGNATURE_NOT_IN_GRAPH` when a signature is not in its space's history (a graph node, or the head of a space with no migrations), and reports the `info` diagnostic `CONTRACT.SIGNATURE_MISSING` when the database has no signature and the application space has migrations left that start from the empty contract: `db migrate` would apply them from the first one, so a database that is not empty is adopted first with `db sign <contract>`

### `prisma db migrate`

Apply planned migrations to the database. Executes previously planned migrations (created by `migration plan`). Compares the database's contract signature against the migration graph to determine which migrations are pending, then executes them sequentially. Each migration runs in its own transaction. Does not plan new migrations — run `migration plan` first.

```bash
prisma db migrate [--db <url>] [--to <contract>] [--advance-ref <name> | --no-advance-ref] [--dry-run] [--config <path>] [--json] [-v] [-q] [--color/--no-color]
```

**Options:**
- `--db <url>`: Database connection string (optional; defaults to `config.db.connection`)
- `--to <contract>`: Target contract reference (hash, prefix, ref name, migration directory name or path, `<dir>^`, `@contract`, `@db`, or `@empty`). When omitted, applies toward the emitted `contract.json`; `--to @contract` does the same. When `--to` resolves to another on-disk graph node, verification and apply use the snapshot store entry for that node's hash — so a planned rollback or other arbitrary-target edge applies without editing contract source. A ref name is a `--to` form; refs live in `migrations/<space>/refs/<name>.json`.
- `--advance-ref <name>`: After a successful apply, advance the named ref instead of `db`, whether or not `--db` is given and in CI too
- `--no-advance-ref`: Apply without advancing any ref or writing any snapshot. Combining it with `--advance-ref` is refused with `CLI.ADVANCE_REF_ARG_CONFLICT`
- `--dry-run`: Preview the migration route without applying anything. It reads the database and starts where it is, as the run would, and refuses what the run refuses before it runs any operation; an operation's precheck or postcheck that finds the data not as it expects, an error the database returns, or a server that lacks a capability the contract requires can still stop the run; it writes nothing and takes none of the locks the run takes, so a role that may only read Prisma's own tables (on PostgreSQL, the schema `prisma`) can run it. A CI job that holds such a credential to production should not run on pull requests from forks. On a database whose Prisma tables a Prisma 8 release candidate left where it kept them, the run moves them first, and the dry run refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` until a command on the new release that changes the database, such as the deploy, has moved them. It takes no `--from`, because the run it previews has none. The `--json` result has `mode: 'plan'` and reports what an apply would do: `migrations`, `perSpace` (each space's operations), `pathDecision` and `advancedRef` (the ref it would advance). It has no `signature` and no `operationsExecuted`, since nothing ran
- `--config <path>`: Path to `prisma.config.ts`
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)
- `-v, --verbose`: Verbose output (debug info, timings)

**What it does:**
1. Reads migration packages from `config.migrations.dir`. Every package is attested — there is no on-disk draft state. The loader (`readMigrationPackage` in `@internal/migration-tools/io`) rehashes `(metadata, ops)` for each `MigrationPackage` it returns and confirms the result matches the stored `migrationHash`. If a package has been hand-edited or partially written since emit, the load fails with `MIGRATION.HASH_MISMATCH` pointing at the offending directory and asks the developer to re-run `node <package dir>/migration.ts` (or restore from version control).
2. Reconstructs the migration graph from all loaded packages
3. Determines the destination hash and apply contract: from `--to`, or from `contract.json` when `--to` is omitted or `@contract`
4. Connects to the database and reads the current signed contract hash
5. Finds the shortest path from the signed contract hash to the destination using graph pathfinding
6. Executes each pending migration in order using the target's `MigrationRunner`
7. Each migration runs in its own transaction with prechecks, postchecks, and idempotency checks enabled
8. After each migration, the runner runs the migration's post-checks and verifies the resulting state matches the target contract's storage hash, then updates the signature/ledger
9. Advances the `db` ref to the new signature when the connection comes from `config.db.connection` (no `--db`) and the CLI does not detect CI, so the next `migration plan` starts from the contract the database is at. Unless the `CI` environment variable is `false`, which turns detection off whatever else is set, the CLI detects CI when `CI` is set or when a variable that CI services set is present, such as `BUILD_NUMBER`, `BUILD_ID` or `GITHUB_ACTIONS`; it then reports `MIGRATION.REF_NOT_ADVANCED_IN_CI`, a notice that a pipeline silences with `--no-advance-ref`. A ref cannot name the empty contract: a run that brings the database there leaves `db` unchanged and, when a `db` ref exists, warns with `MIGRATION.REF_NOT_ADVANCED_TO_EMPTY`, and with `--advance-ref` it is refused before applying (`MIGRATION.REF_TARGET_EMPTY`). A ref that cannot be written is the warning `MIGRATION.REF_NOT_WRITTEN` and the command still exits 0; its next action is the command that writes it

**Rollback workflow:** When no on-disk edge reaches the target (for example `db migrate --to <migration-dir>^`), the command refuses with `MIGRATION.PATH_UNREACHABLE` and suggests planning the missing edge with `migration plan --from <current> --to <target> --name <slug>`, then re-running `db migrate --to <target>`. No contract-source edit is required. When the target is the emitted contract, the suggested commands have no `--to`: both target the emitted contract by default, and `migration plan --to` resolves only a contract that a migration or a ref names.

**Config requirements:** Requires `driver` and `db.connection` (or `--db`). `migrations.dir` is optional and defaults to `migrations/`.

**Resume semantics:** If a migration fails, previously applied migrations are preserved. Re-running `db migrate` resumes from the last successful migration.

### Emitting `ops.json` and computing `migrationHash`

There is no dedicated CLI command for emitting a migration — migrations
self-emit. After scaffolding (via `migration plan` or `migration new`),
run `migration.ts` directly with Node to produce `ops.json` and attest
`migration.json`:

```bash
node <package dir>/migration.ts
```

`<package dir>` is the directory `migration plan` or `migration new` printed, under the config's `migrations.dir`. The command works from any directory. Without `--config`, the file uses the config whose migrations directory holds it: the nearest `prisma.config.ts` above it, else the one in the working directory; if neither does, it fails with `CLI.MIGRATION_CONFIG_NOT_FOUND`. If you ran the CLI with `--config`, pass the same `--config <path>` to the file; the commands `migration plan` and `migration new` print already include it.

The scaffolded `migration.ts` calls `MigrationCLI.run(import.meta.url, ...)` from `@internal/cli/migration-cli` when invoked as the entrypoint. (Postgres and SQLite scaffolds re-export `MigrationCLI` through `@internal/postgres/migration` or `@internal/sqlite/migration` so a `migration.ts` only needs the single facade import; Mongo scaffolds still pull from `@internal/cli/migration-cli` directly.) The CLI entrypoint loads `prisma.config.ts`, assembles a `ControlStack`, instantiates the migration with that stack (so `dataTransform` and other adapter-aware helpers can materialize a real adapter), and serializes operations to `ops.json` while writing the content-addressed `migrationHash` into `migration.json`. If `migration.ts` contains unfilled `placeholder()` slots, the script exits with `MIGRATION.UNFILLED_PLACEHOLDER` and reports the slot to fill in. If the migration starts and ends at the same contract and its data operation has no `invariantId`, the script exits with `MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT` and writes nothing, because no deploy could ever run it; when the run only reproduces what is on disk, it warns instead. For such a migration with an `invariantId`, it says that a deploy runs it only where its ref requires the id, and prints the `migration ref invariant add` to run.

`MigrationCLI.run` accepts an optional third argument `{ argv?, stdout?, stderr? }` for in-process testability (default: `process.argv` / `process.stdout` / `process.stderr`) and returns the exit code as a `Promise<number>`. The flag surface is `--help` / `--dry-run` / `--config <path>`, parsed by [`clipanion`](https://github.com/arcanis/clipanion). The main multi-command surface (`contract emit`, `db verify`, etc.) runs on `@prisma/cli-engine`; the per-migration `MigrationCLI.run` entrypoint uses clipanion to keep authored migration files lightweight and in-process testable.

### `prisma migration ref`

Manage named refs, one file per ref at `migrations/<space>/refs/<name>.json`. Refs map logical environment names (e.g., `staging`, `production`) to contract hashes, enabling multi-environment migration workflows where different environments track different points in the migration graph.

```bash
prisma migration ref set <name> <contract>          # Set a ref to a contract (hash, ref, dir, ...)
prisma migration ref list                           # List all refs (use `migration ref list` and filter for one ref)
prisma migration ref delete <name>                  # Delete a ref
prisma migration ref invariant add <ref> <id>...    # Require data changes: each id an invariantId a migration provides
prisma migration ref invariant delete <ref> <id>... # Stop requiring them
prisma migration ref policy show <ref>              # Print the policies a ref declares
prisma migration ref policy set <ref> --change migrate --data-loss forbidden
                                                    # Declare settings; --change repeats and replaces the list
prisma migration ref policy delete <ref> <setting>  # Remove settings, so the ref declares nothing about them
```

`migration ref set` takes `<contract>` as a hash, hash prefix, ref name, migration directory name or path, or `<dir>^` for that migration's source contract. It refuses `@contract` and `@db` with `MIGRATION.REF_WRONG_GRAMMAR`, and the empty contract (`@empty`, `empty`, or `<dir>^` of a migration that starts from it) with `MIGRATION.REF_SET_EMPTY_SENTINEL`. Given another ref, it promotes: the ref takes that ref's contract and the invariants of both refs, keeps its own policies, and names the invariants it added (`addedInvariants` in `--json`). Given any other form, it keeps the ref's invariants. Given a migration that starts and ends at the same contract, it warns with `MIGRATION.DATA_CHANGE_NOT_RUN` when the ref requires no invariant the migration provides, because a deploy to the ref then does not run it, and prints the `migration ref invariant add` that changes that.

The `migration ref invariant` commands rewrite only the ref file, keep its hash and policies, and never connect to a database. `add` refuses an id no migration provides with `MIGRATION.UNKNOWN_INVARIANT`: run the `migration.ts` whose operation, usually a `dataTransform`, has that `invariantId` with `node` first, when no database has applied that migration; for one a database has applied, since running it changes its hash, provide the id in a new migration from the ref's contract to itself: while the emitted contract is the ref's contract, run `migration new --from <ref> --name <name>`, add the operation to the `migration.ts` it writes, run that file with `node`, then run `add` again. A deploy to the ref ends at the ref's contract, so a migration from there to another contract is not on its route. `add` with an id the ref already requires, or `delete` with one it does not, changes nothing. Every ref writer writes the invariants sorted. A refused deploy is not a reason to delete an id.

The `migration ref policy` commands rewrite only the ref file and never connect to a database. `set` and `delete` label each change `tightens`, `loosens` or `unchanged`. A refused deploy or plan is not a reason to change a ref's policies.

**Options (all subcommands):**
- `--config <path>`: Path to `prisma.config.ts`
- `--json`: Output as JSON object
- `-q, --quiet`: Quiet mode (errors only)

**Ref naming rules:** Lowercase alphanumeric with hyphens or forward slashes (e.g., `staging`, `prod/us-east`). No `.` or `..` segments.

**Ref values:** Must be valid contract hashes (64 lowercase hex chars, or the `empty` sentinel).

**Atomic writes:** each ref file is written atomically via temp file + rename to prevent corruption from concurrent writes.

## Architecture

```mermaid
flowchart TD
    CLI[CLI Entry Point]
    CMD_EMIT[Emit Command]
    CMD_DB[DB Commands]
    CMD_MIG[Migration Commands]
    EXEC_EMIT[executeContractEmit]
    PUBLISH[publishContractArtifactPair]
    EMIT[Emitter]
    CTRL[Control Client]
    MIG_TOOLS["@internal/migration-tools"]
    FS[File System]
    VITE["@internal/vite-plugin-contract-emit"]

    CLI --> CMD_EMIT
    CLI --> CMD_DB
    CLI --> CMD_MIG
    CMD_EMIT --> EXEC_EMIT
    VITE --> EXEC_EMIT
    EXEC_EMIT --> EMIT
    EXEC_EMIT --> PUBLISH
    PUBLISH --> FS
    CMD_DB --> CTRL
    CMD_MIG --> CTRL
    CMD_MIG --> MIG_TOOLS
    MIG_TOOLS --> FS
    CTRL --> FS
```

## Canonical Contract Emit Path

> **For agents/contributors**: `executeContractEmit` is the SINGLE publication path
> for `contract.json` + `contract.d.ts`. The CLI command (`prisma contract
> emit`) and the Vite plugin (`@internal/vite-plugin-contract-emit`) both
> call into it. Do NOT re-implement the load → emit → publish dance in a new
> caller; if you need additional behavior, extend `ContractEmitOptions` /
> `ContractEmitResult` and update `executeContractEmit` itself.

How it composes:

- The whole flow (load config → resolve source → emit bytes → publish) is
  serialized per output JSON path via `queueEmitByOutput`
  (`src/utils/emit-queue.ts`). Concurrent calls for the same output line up
  FIFO; concurrent calls for distinct outputs run in parallel. Last submission
  wins on disk.
- Within a single emit, `publishContractArtifactPair`
  (`src/utils/publish-contract-artifact-pair.ts`) stages temp files, renames
  `contract.d.ts` before `contract.json`, and attempts to restore the previous
  pair if either rename fails — so type-only consumers never observe a
  mismatched pair.
- Long-lived hosts (Vite dev server, watch CLIs) must call `disposeEmitQueue`
  on shutdown to drop the per-output queue state, otherwise the module-global
  queue map leaks one entry per unique output path.
- `loadContractSource(config, { signal })` runs only the resolve-source step: it builds the control stack, runs `contract.source.load`, and returns `{ contract, warnings }` or the source's `{ summary, diagnostics, warnings }` without writing anything. `warnings` holds each warning the source reported, on either side. `prisma orm init` uses it to check a Prisma 7 schema before it changes the project. `executeContractEmit`, `contract print` and `ControlClient.emit` load the source through the same step, so each reports a bad source with the same error. The step returns the source's warnings on both sides of its result; each caller reports them itself, and on a failure the CLI lists them as `warn` findings after the error's own.

The `validateContractDeps` warning is returned in `ContractEmitResult.validationWarning`
rather than written to stderr by the operation — callers (CLI, Vite plugin) decide
how to render it (`ui.warn`, plugin logger, etc.).

A contract source can report warnings while it still produces a contract, through the optional `reportWarning` on its `ContractSourceContext` (each a `ContractSourceDiagnostic` with `severity: 'warning'`). `executeContractEmit` collects them into `ContractEmitResult.sourceWarnings`, and `prisma contract emit` prints each as `warning <file>:<line>:<column> <code> <message>`; the language server shows them with warning severity.

## Config Validation and Normalization

The `defineConfig()` function validates and normalizes configs using Arktype:

- **Validation**: Validates config structure using Arktype schemas
- **Normalization**: Applies default values (e.g., `contract.output` defaults to `'src/prisma/contract.json'`)
- **Error Messages**: Provides clear, actionable error messages on validation failure

See `.cursor/rules/config-validation-and-normalization.mdc` for detailed patterns.

### `db.ledgerContracts`

`db.ledgerContracts` in `prisma.config.ts` says whether the commands that change the database store the contracts behind the migration ledger: each migration's destination contract, which turns the ledger's from and to hashes into schemas. They are kept in their own table, the contract store (on PostgreSQL `prisma.contract`, which Prisma Studio and the Console read), keyed by storage hash, so a contract that many ledger entries reach is stored once. The loader accepts only a boolean, and each facade's `defineConfig` passes it through.

```ts
db: {
  connection: process.env['DATABASE_URL']!,
  ledgerContracts: false,
},
```

- Unset: contracts are stored where the target has a contract store. Of Prisma's targets, only PostgreSQL has one.
- `false`: no contract is stored.
- `true`: every contract is stored. On a target without a contract store, `db init` and `db update`, their dry runs, `db migrate` and `db migrate --show` refuse with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` before they read or change the database. A migration whose snapshot is missing, or present but malformed (not JSON, the JSON `null`, or content that does not match its hash), makes the run refuse with `MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE` before it applies any of the project's migrations. A snapshot the command cannot read from disk, for example because of a permission error, stops the migration loading, so the command fails whatever the setting.

The commands pass the setting to the control client as the option `ledgerContracts`, and the client applies it (see [Available Operations](#available-operations)). `db sign` stores no contract and ignores it. See [ADR 344](../../../../docs/architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md).

## Components

### CLI Entry Point (`src/orm/cli.ts` + `src/bin.ts`)
- `createOrmCli()` mounts the `orm` command family, groups, and command tree on `createCli()` from `@prisma/cli-engine`; the engine parses arguments, prints help, and settles result envelopes
- `src/bin.ts` is the thin process entry: it adapts the host process into the engine's `Runtime` (`runtimeFromProcess`) and exits with the settled code
- Exit codes, help output, `--json`, and shared flags (`--config`, `-q`, `-v`, `--color`) are engine policy, not implemented here
- The unified `prisma-cli` bin mounts the same family from `@prisma/orm-toolchain/cli`
- The CLI sets no global `Temporal` and has no dependency on a polyfill. The Postgres target's control entry sets a fallback `Temporal` for the target's own code when it is loaded, which happens when the CLI loads `prisma.config.ts`

### Contract Emit Command (`src/orm/contract/emit.ts`)
- Engine command definition; the handler returns a settled envelope and the engine renders it
- **Error Handling**: Structured errors (`CliStructuredError` from `@prisma/cli-engine/protocol`) carry `why`/`fix`/`nextActions`; the engine maps them to exit codes and output
- Loads the user's config module (`prisma.config.ts`)
- Resolves contract from provider:
  - Calls `config.contract.source.load(context)` — `context.resolvedInputs` carries the absolute paths the CLI loader resolved from `source.inputs` — and expects `Result<Contract, ContractSourceDiagnostics>`
  - Source-specific parsing/loading stays inside providers
  - Provider diagnostics are surfaced as actionable CLI failures
  - Throws error if `config.contract` is missing
- Uses artifact path from `config.contract.output` (already normalized by `defineConfig()` with defaults applied)
- Creates family instance via `config.family.create()` (assembles operation registry, type imports, extension IDs)
- Calls `familyInstance.emitContract()` with raw contract (instance handles stripping mappings and validation internally)
- Outputs human-readable or JSON format based on flags

### Programmatic API (`api/emit-contract.ts`)
- **`emitContract(options)`**: Programmatic API for emitting contracts
  - Accepts resolved contract, output paths, and assembly data
  - Caller is responsible for loading the contract and resolving paths
  - Returns result with hashes, file paths, and timings
  - Used by CLI command internally

### Error Handling (`utils/cli-errors.ts`, `src/orm/normalize-error.ts`)
- **Structured Errors**: Call sites raise `CliStructuredError` (from `@prisma/cli-engine/protocol`) with full context (why, fix, nextActions, docsUrl)
- **Settlement**: Handlers return settled envelopes; the engine renders them and maps them to exit codes (0 success, 1 runtime, 2 usage/config)
- **Normalization**: `normalizeError` adapts legacy library errors into the engine envelope shape
- **Fail Fast**: Non-structured errors propagate to the engine, which reports them as internal errors

### Pack Assembly
- **Family instances** now handle pack assembly internally. The CLI creates a family instance via `config.family.create()` and reads assembly data (operation registry, type imports, extension IDs) from the instance.
- **Removed**: `pack-assembly.ts` has been removed. Pack assembly is now handled by family instances. For SQL family, tests can import pack-based helpers directly from `packages/2-sql-family/3-tooling/family/src/core/assembly.ts` using relative paths.
- Assembly logic is family-specific and owned by each family's instance implementation (e.g., `createSqlFamilyInstance` in `@internal/family-sql`).

### Output Formatting (`utils/formatters/`)
- **Command Output Formatters**: Format human-readable output for commands (emit, verify, etc.)
  - Paths are shown as relative paths from current working directory (using `relative(process.cwd(), path)`)
  - Success indicators use consistent checkmark (✔) throughout
- **Error Output Formatters**: Format error output for human-readable and JSON display
- **Help and headers**: Help output, styled headers, and command trees are rendered by `@prisma/cli-engine`; the remaining formatters here build presentation models (migration graph/list/log geometry) that commands emit as data

### Family Descriptor (provided by family /cli entrypoint)
- The SQL family (and other families) provide:
  - `create(options)` - Creates a family instance that implements domain actions
  - `hook` - Target family hook for contract emission
- Family instances provide:
  - `deserializeContract(contractJson)` - Validates and normalizes contract, returns `Contract` without mappings
  - `emitContract(options)` - Emits contract (handles stripping mappings and validation internally)
  - `verify(options)` - Verifies contract signature against contract
  - `schemaVerify(options)` - Verifies database schema against contract
  - `introspect(options)` - Introspects database schema

### Descriptor Declarative Fields
- Families expose component descriptors (target, adapter, driver, extensions) as plain TypeScript objects. Each descriptor includes **declarative fields**: metadata that describes what the component *provides* (independent of its runtime implementation), and that the CLI can safely copy into emitted artifacts.
  - Common declarative keys:
    - **`version`**: Component version included in emitted metadata (useful for debugging and reproducibility).
    - **`capabilities`**: On a runtime driver or runtime adapter descriptor only, the keys of the capabilities the component provides, such as `['conn.interactiveTransactions']` on the PostgreSQL runtime driver. Every adapter's list is empty. The client checks the contract's `conn.` keys against them. Emit adds nothing to the contract's `requiredCapabilities`: the author lists every capability the contract requires, from the lists its database package exports for each database version and for the driver. Control descriptors and extensions declare no capabilities. See `docs/reference/capabilities.md`.
    - **`types`**: Type import specs and type IDs contributed by the component. Common examples:
      - `types.codecTypes.import`: Where to import codec type mappings for `contract.d.ts`.
      - `types.queryOperationTypes.import`: Where to import flat query-builder operation type signatures for `contract.d.ts` (adapters/extensions).
    - **`operations`**: Operation signatures the component contributes (extensions), used for type generation and (optionally) validation/lowering.
    - **Component-specific metadata**:
      - Extensions may also include control-plane-only metadata like `contractSpace` (used by verify, planning, and migration flows and not required at runtime).

Unlike the older **manifest-based IR** approach (separate JSON manifests + a parsing/validation step to build an IR), descriptors are imported directly from packages (e.g., `@internal/*/control`). This removes a file-format boundary and keeps the data and its types co-located.
- Benefits: fewer moving parts (no JSON parsing), easier refactors (TypeScript catches drift), and clearer ownership (the package exports the canonical descriptor object).
- Trade-offs: descriptors must be available as build-time imports (less dynamic discovery vs scanning arbitrary manifest files).

**Illustrative example (descriptor object):**

```typescript
import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';

const exampleExtension: SqlControlExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'example',
  version: '1.0.0',
  familyId: 'sql',
  targetId: 'postgres',
  types: {
    queryOperationTypes: {
      import: {
        package: '@internal/extension-example/operation-types',
        named: 'QueryOperationTypes',
        alias: 'ExampleQueryOperationTypes',
      },
    },
  },
  operations: [],
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

export default exampleExtension;
```

**How CLI consumers import/use it:**
- Config imports descriptors directly and passes them to `defineConfig()` (see “Config File Requirements” under `prisma contract emit` above; also see “Entrypoints” below for the `@internal/*/control` subpaths):

```typescript
import { defineConfig } from '@internal/cli/config-types';
import exampleExtension from '@internal/extension-example/control';

export default defineConfig({
  // family/target/adapter/driver omitted for brevity
  extensions: [exampleExtension],
});
```

## Design Decisions

1. **CLI Framework**: Commands are `@prisma/cli-engine` definitions; the engine owns parsing, help, and settlement. (The commander shell was deleted in the S5 cutover.)
2. **File I/O**: CLI handles all I/O; emitter returns strings (no file operations in emitter).
3. **Generated File Metadata**: Adds `_generated` metadata field to `contract.json` to indicate it's a generated artifact. This field is excluded from canonicalization/hashing to ensure determinism. The `contract.d.ts` file includes warning header comments generated by the emitter hook.

## Testing

The CLI package includes unit tests, integration tests, and e2e tests:

- **Unit tests**: Test individual functions and utilities in isolation
- **Integration tests**: Test component interactions (e.g., config loading, pack assembly)
- **E2E tests**: Test complete command execution with real config files

### E2E Test Patterns

E2E tests use a shared fixture app pattern to ensure proper module resolution:

- **Shared fixture app**: `test/cli-e2e-test-app/` contains a static `package.json` with dependencies
- **Fixture organization**: Fixtures are organized by command in subdirectories (e.g., `fixtures/emit/`, `fixtures/db-verify/`)
- **Ephemeral test directories**: Each test creates an isolated directory with files copied from fixtures
- **No package.json in test directories**: Test directories inherit workspace dependencies from the parent `package.json` at the root
- **Helper function**: `setupTestDirectoryFromFixtures()` handles directory setup and returns a cleanup function
- **Cleanup responsibility**: Each test must clean up its own directory (use `afterEach` hooks or `finally` blocks)
- **Internal facades**: `test/fixture-app/package.json` aliases `@prisma/orm-postgres` and `@prisma/orm-mongo` to `@internal/postgres` and `@internal/mongo`, so a fixture config and the CLI under test load one framework copy

**Example:**
```typescript
import { setupTestDirectoryFromFixtures } from './utils/test-helpers';

const fixtureSubdir = 'emit';

it('test description', async () => {
  const testSetup = setupTestDirectoryFromFixtures(
    fixtureSubdir,
    'prisma.config.emit.ts',
  );
  const cleanupDir = testSetup.cleanup;

  try {
    // ... test code ...
  } finally {
    cleanupDir(); // Each test cleans up its own directory
  }
});
```

See `.cursor/rules/cli-e2e-test-patterns.mdc` for detailed patterns and examples.

Run tests:
```bash
pnpm test                    # Run all tests
pnpm test:unit              # Run unit tests only
pnpm test:integration       # Run integration tests only
pnpm test:e2e               # Run e2e tests only
```

## Programmatic Control API

The CLI package provides a programmatic control client for running control-plane operations without using the command line. This is useful for:

- Integration with build tools and CI pipelines
- Custom orchestration workflows
- Test automation
- Programmatic database management

### Basic Usage

```typescript
import { createControlClient } from '@internal/cli/control-api';
import sql from '@internal/family-sql/control';
import postgres from '@internal/target-postgres/control';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';

// Create a control client with framework component descriptors
const client = createControlClient({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
});

try {
  // Connect to database
  await client.connect(databaseUrl);

  // Run operations
  const verifyResult = await client.verify({ contract });
  // Where the commands an error's advice prints are run from, and the --config and --db they repeat.
  const invocation = { cwd: process.cwd(), configPath: undefined, dbGiven: false };
  const initResult = await client.dbInit({ contract, mode: 'apply', migrationsDir: 'migrations', invocation });
  const updateResult = await client.dbUpdate({
    contract,
    mode: 'apply',
    migrationsDir: 'migrations',
    invocation,
    // Asked before an apply about each operation that would lose data or change access.
    // Answer each question in order, as `{ verb, text }`, or throw to refuse.
    answerQuestions: async (questions) => {
      if (questions.length > 0) throw new Error('db update would lose data or change access');
      return [];
    },
  });
  const introspectResult = await client.introspect();
} finally {
  // Clean up
  await client.close();
}
```

### Available Operations

| Method | Description |
|--------|-------------|
| `connect(url)` | Establishes database connection |
| `close()` | Closes connection (idempotent) |
| `bringPrismaContractSpaceUpToDate(options?)` | Applies the Prisma contract space, the contract space for what Prisma itself stores in the database that the target's control descriptor carries, as every command that changes a database does first, and throws when that fails. `dbInit` and `dbUpdate` in apply mode, `dbSign` and `migrate` do it themselves and return a failed migration of it, or a row nothing explains, as their own failure; a fault in the installed package itself, such as a migration whose hash does not match, is thrown, as an internal error is by every method. They call their `onPrismaContractSpaceApplied` option when they applied it; the commands print one line then. Does nothing on a target that carries no such space, or that has no migrations capability to apply one. With `{ ledgerContracts: true }` on a target without a contract store, throws `MIGRATION.CONTRACT_STORE_UNSUPPORTED` before it reads the database |
| `readSignature()` | Reads contract signature from database (null if none) |
| `verify(options)` | Verifies contract signature matches contract |
| `schemaVerify(options)` | Verifies database schema satisfies contract |
| `dbSign(options)` | Verifies every contract space and writes the signature of each space that verified, as `db sign` does |
| `dbInit(options)` | Initializes database schema from contract. Takes `ledgerContracts` (see below) |
| `dbUpdate(options)` | Updates database schema to match contract. Takes `ledgerContracts` |
| `migrate(options)` | Advances the database to the target contract via the migration graph. Takes `ledgerContracts` |
| `readContract(storageHash)` | Reads the contract the database's contract store holds under a storage hash: `{ kind: 'found', contractJson }`, `{ kind: 'missing' }` when none is stored under it, or `{ kind: 'unsupported' }` when the target has no contract store. This release stores every contract as a contract document with its `formatVersion`; one stored by an earlier release may lack `formatVersion`, so accept a document without one |
| `introspect(options)` | Introspects database schema |

`ledgerContracts`, an option of `dbInit`, `dbUpdate`, `migrate` and `bringPrismaContractSpaceUpToDate`, is the [`db.ledgerContracts`](#dbledgercontracts) setting: unset stores contracts where the target can, and `false` stores none. `true` makes the method refuse with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` where the target cannot store contracts, before it reads or changes the database: `dbInit`, `dbUpdate` and `migrate` return it as their failure, and `bringPrismaContractSpaceUpToDate` throws it.

### Result Types

Operations return structured result types:

- `readSignature()` → `ContractSignatureRecord | null`
- `verify()` → `VerifyDatabaseResult`
- `schemaVerify()` → `VerifyDatabaseSchemaResult`
- `dbSign()` → `ExecuteDbSignResult`, a `Result` whose success lists one `DbSignSpaceOutcome` per contract space
- `dbInit()` → `Result<DbInitSuccess, CliStructuredError>` (uses Result pattern)
- `dbUpdate()` → `Result<DbUpdateSuccess, CliStructuredError>` (uses Result pattern)
- `migrate()` → `Result<MigrateSuccess, CliStructuredError>` (uses Result pattern). A success has `diagnostics` when the run found something to report, such as a data-only migration it did not run: the entries `db migrate --json` prints, each with a `severity` of `warn` or `info`, and with `{bin}` where the CLI writes its own name
- `introspect()` → Schema IR (family-specific)

### Error Handling

- **Connection errors**: Thrown as exceptions from `connect()`
- **Not connected errors**: Thrown if operations called before `connect()`
- **Driver not configured**: Thrown if driver is not provided in options
- **Operation failures**: Returned as structured results (not thrown)

### Key Differences from CLI

| Aspect | CLI | Control API |
|--------|-----|-------------|
| Config | Reads `prisma.config.ts` | Accepts descriptors directly |
| File I/O | Reads contract.json from disk | Accepts contract directly |
| Output | Formats for console | Returns structured data |
| Exit codes | Uses `process.exit()` | Returns results/throws |

## Entrypoints

The CLI package exports several subpaths for different use cases:

- **`@internal/cli`** (main export): Exports `ormCommandFamily`, `ormConfigSection`, and `runOrmBin`, which runs the CLI as the process's `prisma` command; `src/bin.ts` and the workspace bin in `test/prisma-bin` call it
- **`@internal/cli/config-types`**: Exports `defineConfig` and config types
- **`@internal/cli/control-api`**: Exports `createControlClient` and control API types
- **`@internal/cli/init-contribution`**: Exports, as types only, `InitContribution` and the inputs its members take: what a facade's `init` entrypoint default-exports for `prisma orm init`. Published as `@prisma/orm-toolchain/cli/init-contribution`
- **`@internal/cli/commands/db-init`**: Exports `createDbInitCommand`
- **`@internal/cli/commands/db-update`**: Exports `createDbUpdateCommand`
- **`@internal/cli/commands/db-schema`**: Exports `createDbSchemaCommand`
- **`@internal/cli/commands/db-sign`**: Exports `createDbSignCommand`
- **`@internal/cli/commands/db-verify`**: Exports `createDbVerifyCommand`
- **`@internal/cli/commands/contract-emit`**: Exports `createContractEmitCommand`
- **`@internal/cli/commands/contract-infer`**: Exports `createContractInferCommand`
- **`@internal/cli/commands/migration-plan`**: Exports `createMigrationPlanCommand`
- **`@internal/cli/commands/migration-show`**: Exports `createMigrationShowCommand`
- **`@internal/cli/commands/migration-status`**: Exports `createMigrationStatusCommand`
- **`@internal/cli/commands/migrate`**: Exports `createMigrateCommand`
- **`@internal/config-loader`**: Exports `loadConfig` (config + section-tagged diagnostics), `loadConfigForSections`, and `requireConfigSections`
- **`@internal/cli/control-api/testing`**: Exports `createFixtureControlClient`, a fixture-backed `ControlClient` double for host and product tests (no database or driver needed; tests inside this repository import it, and it is not published). It keeps the real client's connection lifecycle: the operations the real client runs against a driver reject with `DRIVER.NOT_CONNECTED` until `connect()` is awaited, so a test that forgets to connect fails the same way production would.
- **`@internal/cli/test`**: Exports helpers for this repository's tests; it is not published. Among them, `loadContractFromTs` bundles a TypeScript contract file with esbuild, a dev dependency, and checks its imports and its export. No command uses it.

## Package Location

This package is part of the **framework domain**, **tooling layer**, **migration plane**:
- **Domain**: framework (target-agnostic)
- **Layer**: tooling
- **Plane**: migration
- **Path**: `packages/1-framework/3-tooling/cli`

## See Also

- [`@internal/emitter`](../emitter/README.md) - Contract emission engine
- Project Brief — CLI Support for Extension Packs: `docs/briefs/complete/20-CLI-Support-for-Extension-Packs.md`
