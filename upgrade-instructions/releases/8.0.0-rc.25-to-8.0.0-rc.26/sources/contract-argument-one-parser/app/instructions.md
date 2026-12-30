---
changes:
  - id: contract-argument-one-parser
    summary: |
      Every command that takes a contract argument now reads it with one parser. A path to a migration directory works wherever its name does, and `migration new --from` takes what `migration plan --from` takes. Some error codes change for scripts that match on them. On `migration new --from`, a hash prefix needs six characters or more, an empty string is `MIGRATION.REF_INVALID_FORMAT`, an unknown name, prefix or path is `MIGRATION.REF_NOT_FOUND` where it was `MIGRATION.HASH_NOT_IN_GRAPH`, a prefix that matches several contracts is `MIGRATION.REF_AMBIGUOUS`, and `@empty` is accepted. `@db` and `@contract` given to `migration ref set`, `migration plan --from` or `--to`, or `migration new --from` are refused first with `MIGRATION.REF_WRONG_GRAMMAR`. `migration plan --from empty` or `--from <first migration>^` now plans from an empty database. A `--from <ref>` whose contract no migration records and whose snapshot is missing is `MIGRATION.HASH_NOT_IN_GRAPH` where it was `MIGRATION.SNAPSHOT_MISSING`.
    detection:
      glob: "**/{*.json,*.sh,*.bash,*.zsh,*.yml,*.yaml,*.toml,*.md,*.mdx,*.ts,*.mts,*.cts,*.js,*.mjs,*.cjs,Dockerfile*,Makefile,justfile}"
      matches:
        - '\bmigration[ \t]+new\b[^\n]*--from\b'
        - '\bmigration[ \t]+(?:ref[ \t]+set|plan)\b[^\n]*@(?:db|contract)\b'
        - 'MIGRATION\.(?:HASH_NOT_IN_GRAPH|SNAPSHOT_MISSING|REF_SET_EMPTY_SENTINEL)\b'
  - id: control-api-ref-resolution-takes-migration-dir
    summary: |
      `resolveContractRef`, `resolveContractRefToSnapshot`, `resolveFromForPlan` and `resolveToForPlan`, from `@prisma/orm-toolchain/cli/control-api`, take one more required field in their options or context, `migrationDirResolution: { cwd, spaceMigrationsDir }`: the folder a path argument is resolved against, and the migrations folder of the space, such as `<project>/migrations/app`. A call without it no longer compiles.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:resolveContractRef|resolveContractRefToSnapshot|resolveFromForPlan|resolveToForPlan)\s*\('
---

# One parser reads a contract argument on every command

## `contract-argument-one-parser`

Many commands take a contract as an argument: a hash, a hash prefix, a ref name, a migration directory name, `<dir>^` for the contract a migration starts from, or a reserved word, `@empty`, `@db` or `@contract`. Each command used to read the argument with code of its own. They now share one parser. Two things that failed now work:

- A path to a migration directory, such as `migrations/app/20261130T1230_init`, works wherever the directory's name does. It is resolved against the folder the command runs in, and must name a folder directly inside the space's migrations folder.
- `migration new --from` takes everything `migration plan --from` takes, `@empty` included.

Search the project's scripts, CI files and docs for `migration new --from`, for `@db` or `@contract` passed to `migration ref set`, `migration plan --from` or `--to`, and for code that matches on the error codes below. Change each as this table says:

| Command and argument | Before | Now |
| --- | --- | --- |
| `migration new --from` with a hash prefix shorter than six characters | Accepted | `MIGRATION.REF_NOT_FOUND`. Write six characters or more |
| `migration new --from ""` in a project with migrations | Matched every migration | `MIGRATION.REF_INVALID_FORMAT` |
| `migration new --from` with an unknown name, prefix or path | `MIGRATION.HASH_NOT_IN_GRAPH` | `MIGRATION.REF_NOT_FOUND`. A full hash no migration records stays `MIGRATION.HASH_NOT_IN_GRAPH` |
| `migration new --from` with a prefix that matches several contracts | Looked only at contracts a migration ends at | `MIGRATION.REF_AMBIGUOUS`, counting contracts a migration only starts from too |
| `migration new --from @empty`, `empty` or `<first migration>^` | `MIGRATION.HASH_NOT_IN_GRAPH` | Accepted: the migration starts from an empty database |
| `migration ref set`, `migration plan --from` or `--to`, `migration new --from` with `@db` | `MIGRATION.HASH_NOT_IN_GRAPH` | `MIGRATION.REF_WRONG_GRAMMAR` |
| The same four with `@contract` | `MIGRATION.REF_NOT_FOUND` (`MIGRATION.HASH_NOT_IN_GRAPH` on `migration new`) | `MIGRATION.REF_WRONG_GRAMMAR` |
| `migration plan --from empty` or `--from <first migration>^` | `CLI.UNEXPECTED` or `MIGRATION.HASH_NOT_IN_GRAPH`, or `MIGRATION.SNAPSHOT_MISSING` with no migrations | Plans from an empty database |
| `migration plan --from <ref>`, when no migration records the ref's contract and its snapshot is missing | `MIGRATION.SNAPSHOT_MISSING` | `MIGRATION.HASH_NOT_IN_GRAPH` |

`migration ref set <name>` with `@empty`, `empty` or `<first migration>^` is still refused with `MIGRATION.REF_SET_EMPTY_SENTINEL`, with new text. `@db` is not accepted by `migration ref set`, because that command does not connect to a database: name the contract the database is at by its hash, ref or migration directory instead.

Where a script matched on an old code to detect one of these cases, match on the new code. Where it worked around the old rules, for example by passing a migration's directory name where it had a path, it may now pass the path.

## `control-api-ref-resolution-takes-migration-dir`

A program that resolves contract arguments through the control API passes the folder a path argument is resolved against, and the space's migrations folder:

```ts
import { join } from 'node:path';
import { resolveContractRef } from '@prisma/orm-toolchain/cli/control-api';

// before
resolveContractRef(input, { ...context });
// after
resolveContractRef(input, {
  ...context,
  migrationDirResolution: { cwd: process.cwd(), spaceMigrationsDir: join(projectDir, 'migrations/app') },
});
```

The same field goes in the options of `resolveContractRefToSnapshot`, `resolveFromForPlan` and `resolveToForPlan`.
