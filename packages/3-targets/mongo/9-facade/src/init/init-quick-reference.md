# Welcome to Prisma ORM!

Prisma ORM lets you query your database in simple, easy-to-read TypeScript. Define what your data looks like, and Prisma ORM gives you a fully typed client — with autocomplete for every collection, field, and relation.

This project is set up for MongoDB. Prisma ORM also supports other databases.

**Coding agents:** start at the `SKILL.md` of the `prisma-8` skill, which leads to the page for each task. Look for it in your skills folder, such as `.agents/skills/prisma-8/`, here or at the workspace root. If it is missing, `{{pkgRun}} skills sync` installs it, unless `prisma.config.ts` turns skills off.

{{requirements}}

## Your data contract

Your data contract is the heart of your application. It lives at [`{{schemaPath}}`]({{schemaPath}}) and describes your models. This is an example of a model; the ones in your contract can differ:

{{schemaSample}}

Every model you define in your contract can be queried from your app. Your editor will autocomplete the query methods and show you the type of each field. With the example model above, from a file in the project's root folder (with `nodenext` or `node16` in `tsconfig.json`, import `{{dbImportPath}}.js`):

```typescript
import { db } from '{{dbImportPath}}';

const user = await db.orm.users
  .where({ email: 'alice@example.com' })
  .first();

// The type of user is
// { id: string; email: string; username: string | null; name: string | null } | null
```

`db` connects to MongoDB lazily on the first query, so there is no manual `connect(...)` step in your application code. Call `await db.close()` if you need to release the underlying connection (typically only in tests or short-lived scripts). After `close()` the client is single-shot — any further query, `connect()`, or `runtime()` call rejects with `"Mongo client is closed"`. Construct a new `mongo({...})` if you need to use it again.

`{{pkgRun}} contract emit` writes two files from your contract. They go beside it and take its name, unless `output` in `prisma.config.ts` names another folder:

- **The `.json` file** — this tells your application what models exist, just like `package-lock.json` tells your package manager what dependencies your project has
- **The `.d.ts` file** — this powers autocomplete and type checking in your editor

Commit both files to git, and run the command again when you change your contract. If you use Vite, `prismaVitePlugin` from `{{pkg}}/vite-plugin-contract-emit` can run it for you while the dev server is running.

## Configuration

[`prisma.config.ts`](prisma.config.ts) tells the CLI where your contract is. A command that needs a database uses the connection set there, or the one you pass with `--db`.

Set `DATABASE_URL` in the environment or in a `.env` file. Files that import `dotenv/config` read the `.env` file. The value looks like this:

```env
DATABASE_URL="mongodb://localhost:27017/mydb"
```

## Quick reference

### Commands

```bash
{{pkgRun}} contract emit       # Update the files generated from your contract
{{pkgRun}} db init             # Create your contract's collections in a new database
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

## Escape hatches

The ORM covers the common cases. For the rest, two escape hatches are designed in:

- **Typed aggregations — `db.mql`.** `db.mql.from('<collection>')` is a typed builder for aggregation pipelines. It takes the collection's name in the database, not the model's. Run what it builds with `db.query(plan)`, which goes through the same runtime + middleware + codec stack as `db.orm`. Reach for it when the ORM can't express a `$lookup`/`$facet`/`$graphLookup`/window-function pipeline.
- **Direct `mongodb` driver control — `mongoClient` binding.** Construct your own `MongoClient` and pass it to `mongo({ contract, mongoClient, dbName })`. Your code keeps the `MongoClient` reference and uses it directly, for anything the ORM doesn't cover; the same `db` object continues to give you the typed ORM.

`db.runtime()` is **not** the escape hatch — it returns the internal executor (`MongoRuntime`), not a `mongodb` `MongoClient` or `Db`. Use `db.mql` for aggregations and the `mongoClient` binding for direct driver control.
