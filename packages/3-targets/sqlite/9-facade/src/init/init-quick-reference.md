# Welcome to Prisma ORM!

Prisma ORM lets you query your database in simple, easy-to-read TypeScript. Define what your data looks like, and Prisma ORM gives you a fully typed client — with autocomplete for every table, column, and relation.

This project is set up for SQLite. Prisma ORM also supports other databases.

**Coding agents:** start at the `SKILL.md` of the `prisma-8` skill, which leads to the page for each task. Look for it in your skills folder, such as `.agents/skills/prisma-8/`, here or at the workspace root. If it is missing, `{{pkgRun}} skills sync` installs it, unless `prisma.config.ts` turns skills off.

{{requirements}}

## Your data contract

Your data contract is the heart of your application. It lives at [`{{schemaPath}}`]({{schemaPath}}) and describes your models. This is an example of a model; the ones in your contract can differ:

{{schemaSample}}

Every model you define in your contract can be queried from your app. Your editor will autocomplete the query methods and show you the type of each field. With the example model above, from a file in the project's root folder (with `nodenext` or `node16` in `tsconfig.json`, import `{{dbImportPath}}.js`):

```typescript
import { db } from '{{dbImportPath}}';

const user = await db.orm.User
  .where({ email: 'alice@example.com' })
  .first();

// The type of user is
// { id: {{idType}}; email: string; username: string | null; name: string | null } | null
```

`{{pkgRun}} contract emit` writes two files from your contract. They go beside it and take its name, unless `output` in `prisma.config.ts` names another folder:

- **The `.json` file** — this tells your application what models exist, just like `package-lock.json` tells your package manager what dependencies your project has
- **The `.d.ts` file** — this powers autocomplete and type checking in your editor

Commit both files to git, and run the command again when you change your contract. If you use Vite and your contract is a Prisma schema, `prismaVitePlugin` from `{{pkg}}/vite-plugin-contract-emit` can run it for you while the dev server is running.

## Configuration

[`prisma.config.ts`](prisma.config.ts) tells the CLI where your contract is. A command that needs a database uses the connection set there, or the one you pass with `--db`.

Set `DATABASE_URL` in the environment or in a `.env` file. Files that import `dotenv/config` read the `.env` file. For SQLite it is the path of the database file, relative to the folder you run commands and your app from:

```env
DATABASE_URL="{{databasePath}}"
```

## Quick reference

### Commands

```bash
{{pkgRun}} contract emit       # Update the files generated from your contract
{{pkgRun}} db init             # Create the database file and your contract's tables
{{pkgRun}} migration status    # Show migration status
```

### Files

| File | Purpose |
|---|---|
| [`{{schemaPath}}`]({{schemaPath}}) | Your data contract — define your models here |
| [`prisma.config.ts`](prisma.config.ts) | CLI configuration |
| [`{{schemaDir}}/db.ts`]({{schemaDir}}/db.ts) | Database client |

### Workflow

1. Edit [`{{schemaPath}}`]({{schemaPath}}) to add or change models.
2. Run `{{pkgRun}} contract emit` to regenerate the contract.
3. Bring your database to the new contract. For a local database, run `{{pkgRun}} db update`. A database that changes through migrations needs a migration: see `{{pkgRun}} migration plan --help`.
4. Query your models — your IDE will autocomplete everything.
