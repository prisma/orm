---
changes:
  - id: dry-run-and-status-take-no-from
    summary: |
      `prisma db migrate --dry-run` and `prisma migration status` no longer take `--from`. Both read the database they are given and start where it is, as `db migrate` itself does. A command that passes `--from` to either fails with `CLI.COMMAND_MOVED`, naming the command to run instead.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs,md}"
      matches: "(migration status|db migrate)[^\\n;&|`]*--from\\b"
  - id: status-origin-given-unknown-removed
    summary: |
      In `prisma migration status --json`, `spaces[].origin` is never `given` or `unknown`, and `spaces[].state` is always present.
---

# Previews read the database

## `dry-run-and-status-take-no-from`

A dry run answers "what will `db migrate` do on this database?", and `db migrate` always starts where the database is. With `--from`, the preview started from a contract the database might not be at, and with none of the data changes the database has had, so it could refuse a deploy that would succeed.

For each `db migrate --dry-run` or `migration status` that passes `--from`:

1. Remove `--from` and its value.
2. Make sure the command reaches the database you want to preview, with `--db <url>` or the config's `db.connection`. To preview a deploy, use a connection to that environment's database; a role that may read Prisma's own tables (on PostgreSQL, the schema `prisma`) and nothing else is enough, since the dry run writes nothing, takes none of the locks the run takes, and reads no application data. Run such a job only where the pull request's code is trusted, not on pull requests from forks, since code in the pull request can use the credential.
3. Keep `--to`. To preview the deploy of a ref, run `prisma db migrate --dry-run --to <ref> --db <url>`.

A preview without any database has no replacement: nothing offline knows which contract a database is at or which data changes it has had. In a pull request check that cannot reach production, leave the preview out; the deploy itself refuses before it applies any migration, for every reason the dry run gives except a database a Prisma 8 release candidate left behind. Replace a step that checked which migrations a new database would run (`migration status --from @empty`) with a look at `prisma migration graph`.

## `status-origin-given-unknown-removed`

Code that reads `migration status --json` and handles `origin: "given"` or `origin: "unknown"`, or a missing `state`, can drop those branches.
