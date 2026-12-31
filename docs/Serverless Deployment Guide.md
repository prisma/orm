---
type: Guide
title: "Serverless Deployment Guide"
description: "How to run Prisma 8 where code runs per request, such as Cloudflare Workers with Hyperdrive, AWS Lambda and Vercel: one serverless client per isolate, one connection per request, streaming with a cursor, migrations from Node.js, and the known limits, such as cursors that hang behind Hyperdrive."
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
---

# Serverless Deployment Guide

> **This page isn't binding.** It belongs to [Runtime and middleware](design/subjects/runtime-and-middleware.md), where you find what has been decided. <!-- recall -->

How to deploy Prisma 8 to per-request runtimes — Cloudflare Workers + Hyperdrive as the primary worked path, with pointers for AWS Lambda (Node), Vercel Edge / Vercel Serverless, and Bun edge.

This guide covers the serverless client from `@prisma/orm-postgres/serverless` and the connections it opens. If you are deploying to a long-lived Node process (a server, a container, a non-edge Vercel function with bundling that keeps the process warm), use the `postgres()` client from `@prisma/orm-postgres/runtime` — the long-lived shape is unchanged and not in scope here.

## Two factories, one driver

`@prisma/orm-postgres` exports two factories, `postgres()` and `postgresServerless()`, that compose the same execution stack and differ only in lifecycle:

| Surface                                           | `db = postgres()` — `/runtime`        | `postgres = postgresServerless()` — `/serverless`                   |
| ------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------- |
| Lifecycle                                         | Long-lived process                    | Serverless client: the whole isolate; connection: one request       |
| `sql`, `raw`, `enums`, `nativeEnums`, `fragment`  | on `db`                               | on `postgres` and on each connection `db` (the same objects)        |
| `context`, `contract`, `stack`                    | on `db`                               | on `postgres` and on each connection `db` (the same objects)        |
| `orm`, `runtime()`, `transaction()`, `prepare()`  | on `db`, bound to one lazy pool       | on the connection `db` from `postgres.connect({ url })` only        |
| Cursor default                                    | off; `cursor: { batchSize }` streams  | off; `cursor: { batchSize }` streams                                |
| Disposal                                          | `db.close()` at process shutdown      | `await using db = await postgres.connect(...)` closes per request   |

The static members are the same on both sides. They are a pure function of the contract, so they are safe to build once per isolate. Everything bound to a database connection differs in where it lives: `postgres()` keeps it on the client, and `postgresServerless()` puts it on a connection returned by `connect({ url })`. A connection has the members of a `postgres()` client except `connect`. A function meant to take either types its parameter as `PostgresServerlessConnection<Contract>`, which a client also satisfies; a parameter typed `PostgresClient<Contract>` rejects a connection, because a connection has no `connect`. See [ADR 263 — A serverless Postgres connection has the same query interface as a `postgres()` client](./architecture%20docs/adrs/ADR%20263%20-%20A%20serverless%20Postgres%20connection%20has%20the%20same%20query%20interface%20as%20a%20postgres%20client.md) for the architectural rationale and the rejected alternatives.

The practical version: a database connection (the `pg.Client` inside a runtime) kept at module scope across `fetch` invocations fails in the four ways ADR 263 lists: it goes stale after the isolate idles, concurrent `fetch` calls share it, nothing closes it, and Workers reject a socket used across requests. The serverless client makes the lifetime explicit at every call site:

```ts
export default {
  async fetch(_req: Request, env: Env): Promise<Response> {
    await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
    const users = await db.orm.public.User.all();
    // db.close() runs automatically when the fetch body returns
    // (including on the throw-and-rethrow path).
    return Response.json(users);
  },
};
```

Inside the handler, a connection supports the same query methods as a `postgres()` client. Any documented `db.orm...`, `db.sql...`, `db.raw...`, `db.transaction(...)`, `db.prepare(...)` or `db.query(...)` snippet works unchanged. Await every query before the `await using` scope ends. The connection's `close()` waits until the runtime has been idle for one turn of the event loop (a `setTimeout(0)`), then refuses new work.

If you return `db.orm.public.User.all()` or `db.query(plan)` without `await`, the lazy read starts after disposal. It rejects with `DRIVER.NOT_CONNECTED` ("Runtime is closed"). The error's `fix` points to the missing `await`.

Work already keeping the runtime busy can finish. This includes a `first()`, `execute()` or `transaction()`, an ORM write of several statements, including `include(...).create()` and a nested `create()`, and an async helper whose steps go through `db.orm`, `db.transaction()` or `db.prepare()`. Closing the connection lets a running transaction finish. If the callback throws, the transaction rolls back. A failure in unawaited work still rejects its promise.

A helper that calls `db.runtime()` after the scope has ended throws "Postgres connection is closed" at that call. Work that starts after the runtime was idle for a turn is refused. Whether a query sent after waiting on something other than the database counts as idle depends on when that callback runs relative to the timer, so do not rely on it. An unawaited promise that fails then, or fails for its own reason, rejects like any unawaited promise, and Node reports it as unhandled. Write `return await db.orm...`, not `return db.orm...`. `connect` connects to the database before it returns; when the database refuses the connection, rejects the credentials, or does not answer within 20 seconds, it rejects with `DRIVER.CONNECTION_FAILED`, so a handler that answers with a 503 catches it there. Answer a request that needs no query, such as an unknown route or a missing parameter, before `connect`: `connect` opens a database connection whether or not a query follows. Never call `connect` at module scope.

## Cloudflare Workers + Hyperdrive (worked example)

Cloudflare Workers + [Hyperdrive](https://developers.cloudflare.com/hyperdrive/) is the primary tested path. Hyperdrive is Cloudflare's managed Postgres connection pooler at the edge: the Worker connects to it with the standard Postgres wire protocol via the `pg` library, Hyperdrive terminates that connection at the edge and pools connections to your origin Postgres. The Worker reads the connection string off `env.HYPERDRIVE.connectionString`.

A complete worked example lives at `examples/prisma-8-cloudflare-worker/`. This section documents the pattern; the example documents the example.

### Architecture

```
┌─────────────────┐      ┌────────────────┐      ┌─────────────────┐
│ Worker isolate  │ ───→ │   Hyperdrive   │ ───→ │ Origin Postgres │
│ (per fetch)     │  pg  │ (edge pooler)  │  pg  │ (PPg, RDS, ...) │
│ connect() opens │      │   pgbouncer-   │      │                 │
│ one pg.Client   │      │   equivalent   │      │                 │
└─────────────────┘      └────────────────┘      └─────────────────┘
        ▲                                                 ▲
        │                                                 │
        │ runtime queries                       Node-side migrations
        │ (per fetch)                           run from Node directly
        │                                       against the origin URL,
        │                                       NOT through Hyperdrive
        │                                       (see Migrations below).
```

The runtime path goes Worker → Hyperdrive → origin. The control-plane (migrations) path goes Node → origin directly.

### Setup

#### 1. Provision the origin

Any Postgres-compatible origin works (Prisma Postgres / PPg, AWS RDS, Neon, Supabase, etc.). Hyperdrive holds the origin credentials; the Worker never sees them.

For [Prisma Postgres](https://www.prisma.io/docs/postgres/database/connection-pooling), give Hyperdrive the direct connection string so the two poolers do not stack.

**Without Hyperdrive**, use the Prisma Postgres pooled connection string in your Worker. Skip the Hyperdrive command in step 2 and omit only the `hyperdrive` property from its `wrangler.jsonc`. Keep `compatibility_flags: ["nodejs_compat"]`.

Instead of step 3, add `.dev.vars*` to `.gitignore`, then set `DATABASE_URL="<pooled connection string>"` in `.dev.vars` beside `wrangler.jsonc`. For deployment, set the same [Worker secret](https://developers.cloudflare.com/workers/configuration/secrets/). Keep the direct URL for migrations in the separate Node environment.

In the example below, replace the `HYPERDRIVE` field in `Env` with `DATABASE_URL: string` and call `postgres.connect({ url: env.DATABASE_URL })`.

#### 2. Provision Hyperdrive

```bash
pnpm exec wrangler hyperdrive create my-hyperdrive \
  --connection-string="postgres://USER:PASS@HOST:PORT/DBNAME"
```

Wrangler prints a binding ID. Wire it into `wrangler.jsonc`:

```jsonc
{
  "name": "my-worker",
  "main": "src/worker.ts",
  "compatibility_date": "2025-07-18",
  "compatibility_flags": ["nodejs_compat"],
  "hyperdrive": [
    {
      "binding": "HYPERDRIVE",
      "id": "<the-id-printed-by-wrangler-hyperdrive-create>"
    }
  ]
}
```

`nodejs_compat` is required: the Postgres driver (`pg`) uses several Node built-ins that workerd polyfills under that flag. An audit confirmed `pg` + `pg-cursor` work under `nodejs_compat` end-to-end (open / read / cursor early-break / close) when validated against a localhost Postgres origin and against `vitest-pool-workers`'s miniflare emulator — i.e., paths that do not put real Hyperdrive in front of the origin.

> **Production caveat — read this before deploying.** Against real Hyperdrive, reads with cursors on hang (`pg-cursor`'s extended-query named portal trips a Hyperdrive parser bug — full diagnostic in the [Reads with cursors on hang on Cloudflare Hyperdrive](#known-limitations) entry below). Cursors are off by default; until the upstream fix lands, keep the `cursor` option off the serverless client your routes use behind Hyperdrive. A route whose connection comes from a serverless client with the option, as in *Cursor streaming* below, hangs there. The miniflare emulator and localhost Postgres paths above don't reproduce the hang, so the example's local tests pass with cursors on — the bug only surfaces against a real deployed Hyperdrive config.

#### 3. Local dev

For `wrangler dev` and `vitest-pool-workers`, the Hyperdrive binding needs a local connection string. Wrangler reads it from a `WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING_NAME>` environment variable in `.env` ([Cloudflare docs](https://developers.cloudflare.com/hyperdrive/configuration/local-development)). For a binding named `HYPERDRIVE`:

```bash
# .env (gitignored)
WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE="postgres://user:pass@127.0.0.1:5432/mydb"
```

This goes in `.env`, not `.dev.vars`. `.dev.vars` is for runtime worker secrets; the `WRANGLER_*_LOCAL_CONNECTION_STRING_*` variable is consumed by Wrangler itself when it builds the Hyperdrive binding for local dev. The `WRANGLER_*` prefix is being deprecated in favour of `CLOUDFLARE_*` in newer Wrangler — both work as of `wrangler@4.87`.

### Worker code shape

The snippets use the contract in `examples/prisma-8-cloudflare-worker/src/prisma/`, including the `User` and `Post` models and their string IDs. Create a serverless client at module scope and open a connection per request. Run SQL, ORM queries and transactions on that connection. The optional streaming route below is for local emulation. See `examples/prisma-8-cloudflare-worker/src/worker.ts` for a complete Worker.

The samples use extensionless relative imports and `./contract.d`, which need `moduleResolution: "bundler"` in `tsconfig.json`; Worker projects built with wrangler use that setting, and so does the example.

The Worker calls `Temporal.Now.instant()` and reads `DateTime(as: temporal)` values. If the runtime lacks `Temporal`, install `temporal-polyfill` and import `temporal-polyfill/full/global` before the first use, as in `worker.ts` and `seed.ts`. The import only installs the runtime global. If TypeScript cannot find `Temporal`, include the example's `src/temporal-global.d.ts` in your project:

```ts
/// <reference types="temporal-polyfill/types/global" />
```

#### Module scope

```ts
// src/prisma/db.ts
import postgresServerless from '@prisma/orm-postgres/serverless';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

// Constructed once per isolate. Holds no database connection: only the
// static members (sql / raw / enums / nativeEnums / fragment / context /
// contract / stack), which are pure functions of the contract. Each fetch opens its
// own connection with postgres.connect(...).
export const postgres = postgresServerless({
  contract,
  // middleware: [...],   // optional — cache, telemetry, ...
  // extensions: [...],   // optional
});
```

#### Per request

The `POST /tx/example` demo writes data. Use a disposable test database containing `alice@example.com`. The example's `pnpm seed` creates that user after clearing the `post`, `task` and `user` tables with `CASCADE`.

```ts
// src/worker.ts
import 'temporal-polyfill/full/global';
import { postgres } from './prisma/db';

interface Env {
  HYPERDRIVE: { connectionString: string };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Answer requests that need no query before connect(): connect() opens a
    // database connection whether or not a query follows.
    if (!['/sql/users', '/orm/posts', '/tx/example'].includes(url.pathname)) {
      return new Response('not found', { status: 404 });
    }
    if (url.pathname === '/tx/example' && request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
    }

    // Fresh connection per fetch, with its own pg.Client, connected before
    // connect() resolves (an unreachable database rejects here with
    // DRIVER.CONNECTION_FAILED). When the fetch body returns (or throws),
    // db.close() runs and ends the pg.Client. No shared database connection
    // across concurrent fetches in this isolate.
    await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });

    // SQL DSL plan — db.query returns the rows.
    if (url.pathname === '/sql/users') {
      const rows = await db.query(
        db.sql.public.user.select('id', 'email').limit(10).build(),
      );
      return Response.json(rows);
    }

    // ORM — db.orm runs on this request's connection.
    if (url.pathname === '/orm/posts') {
      const rows = await db.orm.public.Post.orderBy((post) => post.createdAt.desc()).limit(10).all();
      return Response.json(rows);
    }

    // Transactions — BEGIN/COMMIT/ROLLBACK happen on this request's
    // pg.Client. Run every query inside the callback through tx.
    if (url.pathname === '/tx/example') {
      const result = await db.transaction(async (tx) => {
        const author = await tx.orm.public.User.where({ email: 'alice@example.com' }).first();
        if (author === null) throw new Error('No user with email alice@example.com');
        await tx.execute(
          tx.sql.public.user
            .update({ displayName: 'Alice, renamed in a transaction' })
            .where((f, fns) => fns.eq(f.id, author.id))
            .build(),
        );
        await tx.execute(
          tx.sql.public.post
            .insert([{ title: 'Written in a transaction', userId: author.id, createdAt: Temporal.Now.instant() }])
            .build(),
        );
        return { ok: true };
      });
      return Response.json(result);
    }

    return new Response('not found', { status: 404 });
  },
};
```

#### Cursor streaming

This example uses the **local Hyperdrive emulator** with a direct Postgres origin. Add `/cursor/large` to the route list above only when you include the streaming handler below. Leave this route disabled behind real Hyperdrive, where cursor reads can hang.

Reads are buffered by default. Keep the existing `postgres` client and add a second one with `cursor: { batchSize: 100 }`. If you configured middleware or extensions, pass the same options to both. Only the streaming route reads in batches through `pg-cursor`. Each request still opens one connection.

```ts
// src/prisma/db.ts — add after the postgres declaration
export const streamingPostgres = postgresServerless({
  contract,
  cursor: { batchSize: 100 },
});

// src/worker.ts — replace the earlier import
import { postgres, streamingPostgres } from './prisma/db';

// In fetch, replace the original `await using db` line after the route check.
const routePostgres = url.pathname === '/cursor/large' ? streamingPostgres : postgres;
await using db = await routePostgres.connect({ url: env.HYPERDRIVE.connectionString });
```

Finish or `break` the `for await` loop before sending another query through `db`. A cursor occupies the request's only connection. A query awaited inside the loop would wait for that connection indefinitely. With a pooled `postgres()` client, the query can take a second connection if one is available.

Insert this handler inside `fetch` after `await using db` and before the final 404. The loop closes the cursor on `break` without materializing the rest of the result:

```ts
if (url.pathname === '/cursor/large') {
  const consumed: { id: string; title: string }[] = [];
  // Bounded SELECT. Cursor-on means the driver
  // opens a server-side cursor and streams ~100-row batches — early
  // break only fetches one batch and closes the cursor. Cursor-off
  // would buffer all 10_000 rows before yielding the first one.
  const iter = db.query(
    db.sql.public.post.select('id', 'title').orderBy((f) => f.createdAt, { direction: 'asc' }).limit(10_000).build(),
  );
  for await (const row of iter) {
    consumed.push(row);
    if (consumed.length >= 50) break;
  }
  return Response.json({ consumed: consumed.length });
}
```

`postgres()` and `postgresServerless()` both default to cursors off and accept the same `cursor` option, `{ batchSize?: number | undefined }`. Setting the option turns cursors on: `{}` or `{ batchSize: undefined }` streams in batches of 100, `{ batchSize: 50 }` in batches of 50; a `batchSize` that is not a positive integer fails the factory call, and there is no flag that turns cursors off. Any other key in `cursor`, or a `batchSize` that is not a positive integer, fails the factory call with `RUNTIME.ARGUMENT_INVALID`, so JavaScript code that still passes `{ disabled: true }` does not silently turn cursors on. Turn cursors on, through a separate serverless client, only for a route that streams a large result and returns early, because isolate memory pressure makes buffering a 10k-row result before yielding the first row a foot-gun. Behind real Cloudflare Hyperdrive, that route hangs; the routes whose connections come from the serverless client without the option do not.

### Wiring the ORM client

`db.orm` is the ORM on a connection. To give models their own query methods, pass custom collection classes to the Worker's serverless client with the `collections` option. Every connection's `db.orm`, and the `tx.orm` of its transactions, then returns those classes. If the streaming route needs the same methods, pass the same `collections` to `streamingPostgres` too.

```ts
// src/prisma/db.ts
import postgresServerless from '@prisma/orm-postgres/serverless';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { PostCollection, UserCollection } from '../orm-client/collections';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

const collections = { User: UserCollection, Post: PostCollection };

export const postgres = postgresServerless({ contract, collections });

// in fetch:
// await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
// const rows = await db.orm.public.User.newestFirst().limit(10).all();
```

The classes are registered once, at module scope, and hold no database connection. Each query still runs on the connection it is called through. Anything that takes a runtime, such as `withTransaction` and a prepared statement's `query(runtime, params)`, takes `db.runtime()`, not `db` itself.

## Other per-request runtimes

Each call to `postgres.connect({ url })` opens a new `pg.Client`. The runtime needs PostgreSQL TCP support to reach a remote database. On Vercel Edge, move ORM queries to a Node.js function. For raw SQL against Prisma Postgres from the edge, use the separate [`@prisma/ppg` driver](https://www.prisma.io/docs/postgres/database/serverless-driver) with the direct connection string. It uses HTTP and WebSockets and cannot be passed to `postgresServerless()`.

Use the table when the runtime requires a separate connection per request. For a long-lived Node process that can reuse a pool across requests, use `postgres()` as described above. This guide provides a worked example and CI coverage only for Cloudflare Workers.

| Runtime                    | Connection-string source                                              |
| -------------------------- | --------------------------------------------------------------------- |
| AWS Lambda (Node)          | `process.env.DATABASE_URL` (set via Lambda env vars / secrets layer)  |
| Vercel Serverless (Node)   | `process.env.DATABASE_URL`                                            |
| Bun edge                   | `process.env.DATABASE_URL` (Bun's Node-compat env shim)               |

Create `postgres = postgresServerless({...})` at module scope and open a connection per request with `await using db = await postgres.connect({ url: <sourced URL> })`. Hyperdrive is Cloudflare-specific; on other runtimes the URL points directly at the origin or at whatever pooler your platform exposes (RDS Proxy on Lambda, Vercel Postgres pooler, etc.). When the database takes a short-lived token in place of a password, such as RDS with IAM authentication, pass it as `connect({ url, password })`, where `url` has no password and `password` is a function that returns the token or a promise of it; pg calls it on every `connect()` when the server asks for a password. See [Logging in with a password or a token](../packages/3-targets/postgres/9-facade/README.md#logging-in-with-a-password-or-a-token).

## Migrations

Migrations stay on Node, against the **origin** database connection string (not Hyperdrive).

There is no per-request migration story and there is no Hyperdrive control-plane driver. The reasons:

- Migration commands (`prisma db migrate`, `prisma db init`) are control-plane operations: they speak to the `migration` plane through the control-plane Postgres driver, run in long-lived Node processes (CI runners, dev workstations, deploy hooks), and are inherently long-lived shapes — DDL does not benefit from per-request lifecycle.
- Hyperdrive caches query results at the edge. That is desirable for many runtime read patterns and undesirable for DDL: a stale read of the migration ledger or contract signature leads to duplicate-apply or skipped-apply confusion. The Cloudflare-recommended pattern is to bypass Hyperdrive for control-plane operations, and we follow that.

The existing migration commands accept a connection string (typically via `DATABASE_URL`) and use the PostgreSQL control driver that `defineConfig` from `@prisma/orm-postgres/config` wires. Run them from CI / your deploy pipeline / a one-shot Node task pointed at the origin URL — see the existing migration docs and the [Getting Started guide](./onboarding/Getting-Started.md) for the command surface. Nothing about deploying to a per-request runtime changes that.

## Known limitations

- **Inside a transaction, run every query through `tx`.** A connection has one database connection, so inside `db.transaction(async (tx) => ...)` a query through `db` is not independent of the transaction; run every query through `tx`. A query that uses the connection's database connection directly, such as a `db.orm` read, `db.query(...)`, or a `db.orm` write that the ORM sends as one statement (usually a create of one row, `updateAll(...)`, `deleteAll()`, and an `updateFirst(...)` or `deleteFirst()` whose filter names a unique key), runs inside the open transaction without saying so. An operation that asks for a database connection of its own, such as `db.runtime().connection()`, a nested `db.transaction(...)`, or a `db.orm` write that the ORM sends as several statements (for example one that also writes related rows or loads includes, or an `updateFirst(...)` or `deleteFirst()` whose filter names no unique key), waits for the database connection the transaction holds, and the request hangs. Whether a write is one statement or several depends on the call and on the contract, so don't rely on it. A second connection opened inside the callback with `await using db2 = await postgres.connect(...)` has its own database connection, so statements sent through it are not part of the transaction.

- **Isolate memory limits.** Workers isolates have bounded memory (128 MiB by default; higher on Workers Unbound). ORM `findMany`-style operations materialize the result set into a JS array before returning; `limit(...)` is your hard memory cap on those. If you need to stream, open the route's connection from a separate serverless client created with `cursor: { batchSize }` (see *Cursor streaming*) and use the SQL DSL with `db.query(...)` — the iterator then reads through a cursor and yields rows as they arrive, with `for-await ... break` cancelling cleanly without buffering the rest of the result set. On that connection, end the loop before the next query through `db` (see *Cursor streaming*). That route hangs behind real Cloudflare Hyperdrive; see the next entry.

- **Reads with cursors on hang on Cloudflare Hyperdrive — cursors are off by default; behind Hyperdrive, only routes whose connections come from a serverless client without the `cursor` option work.** Empirically verified during the May 2026 production smoke. The cursor path uses `pg-cursor`'s extended-query named-portal protocol; after rows are returned and the client sends `Close portal + Sync`, Hyperdrive emits `Protocol Error: Unexpected protocol code: C` (SQLSTATE `58000`) and never follows up with the expected `ReadyForQuery`. The database connection wedges; Cloudflare's runtime kills the request at 30 s with error 1101. With cursors on, this affects every read path (SQL DSL, ORM `.all()` / `.first()`, `for await`) — there is no per-call short-circuit, the cursor decision is made at the driver layer for every read. Wrapping the read in `db.transaction(...)` does not help: the failure is in Hyperdrive's protocol parser state, not in connection pinning. Workaround: behind Hyperdrive, open connections from a serverless client without the `cursor` option, so reads take the buffered path. A route whose connection comes from a streaming serverless client hangs. Tracking upstream as a Cloudflare Hyperdrive bug.

- **The `@prisma/orm-postgres` package statically imports `pg-pool` and `pg-cloudflare`.** The serverless client does not construct a `pg.Pool` and does not exercise the pool path, but the `pg` library imports both at module load. The bundle includes them. This is not a correctness concern — `pg-cloudflare` activates only when `navigator.userAgent === 'Cloudflare-Workers'` is true at runtime — but it adds bundle weight. The example's README gives the measured size of its full bundle.

- **Migrations run from Node.** As above — no per-request migration story, no Hyperdrive control-plane driver. If your deploy pipeline expects to apply migrations from the same surface that runs the Worker, you need a separate Node task (CI step, deploy hook, one-shot script).

## Validating end-to-end

The `examples/prisma-8-cloudflare-worker/` example provides a `vitest-pool-workers` integration test that boots the Worker under `workerd`, points the Hyperdrive binding at a local Docker Postgres, and exercises SQL DSL, ORM, transactions, and cursor streaming. That suite is the canonical "does my pattern work end-to-end" reference and is the one you should mirror when bootstrapping your own deployment.

The example is intentionally minimal — minimum schema, minimum routes — so you can compare your setup against it side-by-side. See its README for the local-dev workflow (`pnpm db:up` / `pnpm db:init` / `pnpm seed` / `pnpm dev`) and the bundle-size / cold-start measurements.

## See also

- [ADR 263 — A serverless Postgres connection has the same query interface as a `postgres()` client](./architecture%20docs/adrs/ADR%20263%20-%20A%20serverless%20Postgres%20connection%20has%20the%20same%20query%20interface%20as%20a%20postgres%20client.md) — the architectural rationale for the client, the serverless client and the connection.
- [ADR 159 — Runtime Driver Lifecycle](./architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md) — how the underlying driver lifecycle works. `postgres()` follows it unchanged; a serverless `connect` opens the database connection before it returns, where ADR 159 leaves that to the first query, as ADR 263 explains.
- [Architecture Overview](./Architecture%20Overview.md) — Prisma 8's broader plane / target / adapter / driver model.
- [Cloudflare Hyperdrive docs](https://developers.cloudflare.com/hyperdrive/) — Hyperdrive setup, configuration, and observability.
- The example: `examples/prisma-8-cloudflare-worker/` (in this repo).
