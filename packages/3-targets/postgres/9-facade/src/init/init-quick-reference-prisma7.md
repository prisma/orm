# Welcome to Prisma ORM 8!

Prisma ORM lets you query your database in simple, easy-to-read TypeScript. This project keeps its Prisma 7 schema and migrations, and Prisma 8 reads that schema as its contract source, so both run side by side while you move your code over.

**Coding agents:** Prisma 7 and Prisma 8 run side by side here. Prisma 7 owns the schema and the migrations: change the database only as [The transition loop](#the-transition-loop) says, never with `db update` or `db migrate`. For Prisma 8 queries, use the `prisma-8` skill; its check for Prisma 7 projects is about projects without Prisma 8. Look for the skill in your skills folder, such as `.agents/skills/prisma-8/`, here or at the workspace root. If it is missing, `{{pkgRun}} skills sync` installs it.

{{requirements}}

## Your contract source

Your contract source is your Prisma 7 schema at [`{{schemaPath}}`]({{schemaPath}}). Prisma 7 keeps owning it: edit it as before and migrate with `{{prisma7Run}} migrate dev`. `{{pkgRun}} contract emit` compiles it into two files for Prisma 8. They go under `{{outputDir}}/`, unless `output` in `prisma.config.ts` names another folder:

- **`contract.json`** — this tells your application what models exist, just like `package-lock.json` tells your package manager what dependencies your project has
- **`contract.d.ts`** — this powers autocomplete and type checking in your editor

Commit both files to git. When the schema changes, run the command again.

Every model in your schema can be queried from your app through the Prisma 8 client. For example, with a `User` model that has an `email` field, from a file in the project's root folder (with `nodenext` or `node16` in `tsconfig.json`, import `{{dbImportPath}}.js`):

```typescript
import { db } from '{{dbImportPath}}';

const user = await db.orm.public.User
  .where({ email: 'alice@example.com' })
  .first();
```

## Configuration

[`prisma.config.ts`](prisma.config.ts) tells the Prisma 8 CLI where your contract source is. A command that needs a database uses the connection set there, or the one you pass with `--db`.{{prisma7ConfigSentence}}

Set `DATABASE_URL` in the environment or in a `.env` file. Files that import `dotenv/config` read the `.env` file. The value looks like this:

```env
DATABASE_URL="postgresql://user:password@localhost:5432/mydb"
```

## The transition loop

1. Run `{{pkgRun}} db sign` once so Prisma 8 knows the database matches the contract.
2. Move your routes to the Prisma 8 client in [`{{outputDir}}/db.ts`]({{outputDir}}/db.ts) one at a time.
3. After each `{{prisma7Run}} migrate dev`, run `{{pkgRun}} contract emit` and then `{{pkgRun}} db sign`.

## Quick reference

### Commands

```bash
{{pkgRun}} contract emit       # Update contract.json and contract.d.ts from the schema
{{pkgRun}} db sign             # Record that the database matches the contract
{{prisma7Run}} migrate dev     # Migrate with Prisma 7, as before
```

### Files

| File | Purpose |
|---|---|
| [`{{schemaPath}}`]({{schemaPath}}) | Your Prisma 7 schema — the contract source |
| [`prisma.config.ts`](prisma.config.ts) | Prisma 8 CLI configuration |{{prisma7ConfigRow}}
| [`{{outputDir}}/db.ts`]({{outputDir}}/db.ts) | Database client |
| `contract.json` | Compiled contract (generated) |
| `contract.d.ts` | Contract types (generated) |
