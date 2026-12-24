# Welcome to Prisma ORM!

Prisma ORM lets you query your database in simple, easy-to-read TypeScript. Define what your data looks like, and Prisma ORM gives you a fully typed client — with autocomplete for every table, column, and relation.

This project is set up for SQLite. Prisma ORM also supports other databases.

**Coding agents:** start at the `SKILL.md` of the `prisma-8` skill, which leads to the page for each task. It is in this project's skills folder, such as `.agents/skills/prisma-8/`; if it is missing, `{{pkgRun}} init` installs it.

{{requirements}}

## Your data contract

Your data contract is the heart of your application. It lives at [`{{schemaPath}}`]({{schemaPath}}) and describes your models. This is an example of a model; the ones in your contract can differ:

{{schemaSample}}

Every model you define in your contract can be queried from your app. Your editor will autocomplete the query methods and show you the type of each field. With the example model above, from a file in the project's root folder:

```typescript
import { db } from '{{dbImportPath}}';

const user = await db.orm.User
  .where({ email: 'alice@example.com' })
  .first();

// The type of user is
// { id: {{idType}}; email: string; username: string | null; name: string | null } | null
```

`{{pkgRun}} contract emit` writes two files from your contract. They go beside it, unless `output` in `prisma.config.ts` names another folder:

- **`contract.json`** — this tells your application what models exist, just like `package-lock.json` tells your package manager what dependencies your project has
- **`contract.d.ts`** — this powers autocomplete and type checking in your editor

Commit both files to git, and run the command again when you change your contract. If you use Vite, `prismaVitePlugin` from `{{pkg}}/vite-plugin-contract-emit` can run it for you while the dev server is running.

## Configuration

[`prisma.config.ts`](prisma.config.ts) tells the CLI where your contract is. A command that needs a database uses the connection set there, or the one you pass with `--db`.

Set `DATABASE_URL` in the environment or in a `.env` file. Files that import `dotenv/config` read the `.env` file. For SQLite it is the path of the database file, relative to the folder you run commands and your app from:

```env
DATABASE_URL="{{databasePath}}"
```

## Quick reference

### Commands

```bash
{{pkgRun}} contract emit       # Update contract.json and contract.d.ts
{{pkgRun}} db init             # Create the database file and your contract's tables
{{pkgRun}} migration status    # Show migration status
```

### Files

| File | Purpose |
|---|---|
| [`{{schemaPath}}`]({{schemaPath}}) | Your data contract — define your models here |
| [`prisma.config.ts`](prisma.config.ts) | CLI configuration |
| [`{{schemaDir}}/db.ts`]({{schemaDir}}/db.ts) | Database client — `import { db } from '{{dbImportPath}}'` |
| `contract.json` | Compiled contract (generated) |
| `contract.d.ts` | Contract types (generated) |

### Workflow

1. Edit [`{{schemaPath}}`]({{schemaPath}}) to add or change models.
2. Run `{{pkgRun}} contract emit` to regenerate the contract.
3. Bring your database up to date: `{{pkgRun}} db update` for one whose migration history you don't need, such as a local one, or `{{pkgRun}} migration plan` and then `{{pkgRun}} db migrate` for one that changes through migrations.
4. Query your models — your IDE will autocomplete everything.

## Monorepo notes (pnpm workspaces)

When `pnpm-workspace.yaml` sets `catalogMode` to `prefer` or `strict` and its catalog lists `prisma` or `{{pkg}}`, pnpm installs the version from the catalog, which can differ from the one `init` asks for. To use another version, change the catalog entry and run `pnpm install`.
