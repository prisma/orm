# Welcome to Prisma ORM!

Prisma ORM lets you query your database in simple, easy-to-read TypeScript. Define what your data looks like, and Prisma ORM gives you a fully typed client — with autocomplete for every collection, field, and relation.

This project is set up for MongoDB. Prisma ORM also supports other databases.

**Coding agents:** start at the `SKILL.md` of the `prisma-8` skill, which leads to the page for each task. It is in this project's skills folder, such as `.agents/skills/prisma-8/`; if it is missing, `{{pkgRun}} init` installs it.

{{requirements}}

## Your data contract

Your data contract is the heart of your application. It lives at [`{{schemaPath}}`]({{schemaPath}}) and describes your models. This is an example of a model; the ones in your contract can differ:

{{schemaSample}}

Every model you define in your contract can be queried from your app. Your editor will autocomplete the query methods and show you the type of each field. With the example model above, from a file in the project's root folder:

```typescript
import { db } from '{{dbImportPath}}';

const user = await db.orm.users
  .where({ email: 'alice@example.com' })
  .first();

// The type of user is
// { id: string; email: string; username: string | null; name: string | null } | null
```

`db` connects to MongoDB lazily on the first query, so there is no manual `connect(...)` step in your application code. Call `await db.close()` if you need to release the underlying connection (typically only in tests or short-lived scripts). After `close()` the client is single-shot — any further query, `connect()`, or `runtime()` call rejects with `"Mongo client is closed"`. Construct a new `mongo({...})` if you need to use it again.

`{{pkgRun}} contract emit` writes two files from your contract. They go beside it, unless `output` in `prisma.config.ts` names another folder:

- **`contract.json`** — this tells your application what models exist, just like `package-lock.json` tells your package manager what dependencies your project has
- **`contract.d.ts`** — this powers autocomplete and type checking in your editor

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
{{pkgRun}} contract emit       # Update contract.json and contract.d.ts
{{pkgRun}} db init             # Create your contract's collections in a new database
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

## Transactions and change streams (Mongo)

Multi-document transactions and change streams require MongoDB to run as a **replica set** — even single-node setups for development. A standalone `mongod` will reject `withTransaction()` at runtime. For local development you have a few options:

- **Docker Compose:** start `mongo` with `--replSet rs0` and run `rs.initiate()` once.
- **`mongodb-memory-server`:** use `MongoMemoryReplSet` instead of `MongoMemoryServer` in tests.
- **MongoDB Atlas:** every Atlas cluster is already a replica set.

The transaction API (`db.transaction(...)`) is on the roadmap and tracked under [TML-2313](https://linear.app/prisma-company/issue/TML-2313/mongo-dev-replica-set-story-is-missing-transactions-change-streams). Prisma ORM's Mongo facade does not expose it yet — until that ticket lands, drive transactions yourself with a raw `MongoClient` using the escape hatch in the next section.

## Escape hatches

The ORM covers the common cases. For the rest, two escape hatches are designed in:

- **Typed raw aggregations — `db.query`.** The facade exposes `db.query`, a typed builder for aggregation pipelines that runs through the same runtime + middleware + codec stack as `db.orm`. Reach for it when the ORM can't express a `$lookup`/`$facet`/`$graphLookup`/window-function pipeline.
- **Direct `mongodb` driver control — `mongoClient` binding.** Construct your own `MongoClient` and pass it to `mongo({ contract, mongoClient, dbName })`. Your code keeps the `MongoClient` reference and uses it directly (transactions, change streams, sessions, anything Prisma ORM doesn't surface yet); the same `db` object continues to give you the typed ORM.

`db.runtime()` is **not** the escape hatch — it returns the internal executor (`MongoRuntime`), not a `mongodb` `MongoClient` or `Db`. Use `db.query` for raw aggregations and the `mongoClient` binding for direct driver control.

## Monorepo notes (pnpm workspaces)

When `pnpm-workspace.yaml` sets `catalogMode` to `prefer` or `strict` and its catalog lists `prisma` or `{{pkg}}`, pnpm installs the version from the catalog, which can differ from the one `init` asks for. To use another version, change the catalog entry and run `pnpm install`.
