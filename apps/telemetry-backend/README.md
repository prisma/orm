# `telemetry-backend`

A telemetry HTTP service that receives Prisma 8 CLI events, validates them
with arktype, and inserts them into Postgres through Prisma 8 itself
(dogfooded). The production/deploy entrypoint uses `Bun.serve`; the same
handler can also run behind `node:http` for repo tests that must not require a
Bun binary. The service is unauthenticated by design — events are anonymous —
and rate-limited per client address to mitigate abuse.

This package lives under `apps/` rather than `packages/` because the
backend is a deployable service, not a framework component. It sits
outside the framework domain boundary in `architecture.config.json` by
construction (the `packages` glob and `lint:deps` configuration both
scope to `packages/`), so it consumes the full Prisma 8 stack without
violating domain layering.

## Endpoint

- `POST /events` — accept a JSON event payload.

Responses:

| Status | Meaning |
| --- | --- |
| `202` | Event validated and inserted. |
| `400` | Payload was not JSON, missed a required field, or exceeded a field/array schema bound. |
| `413` | `Content-Length` or the streamed body exceeded the 32 KiB request cap. |
| `404` | Path other than `/events`. |
| `405` | Method other than `POST`. |
| `429` | Per-IP rate limit exceeded. |

### Wire format

The accepted payload shape (described as a TypeScript signature; arktype
enforces the same at runtime in `src/schema.ts`):

```ts
interface TelemetryEventPayload {
  installationId: string;   // required, non-empty, <= 512 chars
  version: string;          // required, non-empty, <= 512 chars
  command: string;          // required, non-empty, <= 512 chars
  runtimeName: string;      // required, non-empty, <= 512 chars
  runtimeVersion: string;   // required, non-empty, <= 512 chars
  os: string;               // required, non-empty, <= 512 chars
  arch: string;             // required, non-empty, <= 512 chars
  flags?: string[];         // defaults to [], each item <= 128 chars; total payload <= 32 KiB
  packageManager?: string | null; // defaults to null, string <= 512 chars
  databaseTarget?: string | null; // defaults to null, string <= 512 chars
  tsVersion?: string | null;      // defaults to null, string <= 512 chars
  agent?: string | null;          // defaults to null, string <= 512 chars
  extensions?: string[];    // defaults to [], each item <= 128 chars; total payload <= 32 KiB
}
```

Missing any required field returns `400 Bad Request`. Optional arrays
default to `[]`; optional nullable scalars default to `null`.

Forward compatibility: any keys outside this shape are silently
dropped before persistence — newer clients can introduce fields without
a backend update.

Request-size guardrail: requests are capped at 32 KiB. If
`Content-Length` is present and exceeds the cap, the backend returns
`413 Payload Too Large` before reading the body. Requests without a
trustworthy `Content-Length` are still read through the same hard cap,
so chunked or lying clients cannot stream unbounded data.

## Configuration

The service is configured exclusively through environment variables:

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | — | Postgres connection string (`postgres://` or `postgresql://`). |
| `PORT` | no | `8080` | TCP port for the HTTP server. |
| `RATE_LIMIT_RPM` | no | `120` | Requests/minute/IP. The token-bucket capacity is set to this value (i.e. it doubles as the burst budget). |
| `TRUST_FORWARDED_FOR` | no | `false` | Set to `1` / `true` / `yes` only when the backend sits behind a proxy that strips inbound `x-forwarded-for` and writes its own (e.g. Prisma Compute). When unset, the per-IP rate-limit key is taken from the socket address, because any direct caller could otherwise set the header to bypass the limit. |

The Postgres schema is the model authored in `src/prisma/contract.prisma` (committed in `src/prisma/contract.json` / `contract.d.ts`). Every deploy applies the migrations in `migrations/`. After a contract change, run `pnpm exec prisma migration plan --name <name>` and commit the result.

## Local development

```bash
pnpm install
pnpm --filter telemetry-backend emit       # refresh contract.json / contract.d.ts
pnpm --filter telemetry-backend test       # vitest, spins up @prisma/dev Postgres
pnpm --filter telemetry-backend typecheck
pnpm --filter telemetry-backend lint
```

To run the whole app locally, with its database, run `pnpm --filter telemetry-backend dev`.

To start the Bun server against a Postgres of your choice:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5433/telemetry \
  PORT=8080 \
  pnpm --filter telemetry-backend start
```

For Node-only test harnesses, the equivalent `node:http` entrypoint is:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5433/telemetry \
  PORT=8080 \
  pnpm --filter telemetry-backend start:node
```

The repository ships a `docker-compose.yaml` at its root that exposes
Postgres on `localhost:5433` for local-dev use.

## Deployment

The app is described in `prisma.config.ts` and deployed with Prisma Composer. It uses the published Prisma packages, not this workspace's, so a change to the ORM on `main` cannot break telemetry.

On every push to `main` that touches this folder, [`deploy-telemetry-backend.yml`](../../.github/workflows/deploy-telemetry-backend.yml) deploys two services that run the same code and write to the same database:

1. `prisma deploy` creates or updates the database in the project `cli-telemetry`, applies the pending migrations, and deploys the service `events`. No CLI sends to it yet. It is there for a later CLI release, which can then use a hostname of our own.
2. `pnpm run deploy:for-released-clis` deploys to the service whose address is compiled into every published CLI. Composer cannot manage a service it did not create, so this stays until those versions are out of use.

| Secret | Meaning |
| --- | --- |
| `TELEMETRY_DEPLOY_SERVICE_TOKEN` | Prisma service token that can deploy to that project, in the workspace "ORM Telemetry". |
| `TELEMETRY_DEPLOY_PROJECT_ID` | The project `cli-telemetry`, which holds both services. |
| `TELEMETRY_DEPLOY_SERVICE_ID` | The service whose address released CLIs use. |
| `TELEMETRY_DATABASE_URL` | Direct connection string of the database `prisma deploy` created. Create a connection only for this in the Prisma Console after the first deploy, then run the workflow again. When you rotate it, update the secret and run the workflow. |

**These changes make stored events disappear or go to the wrong place:** removing or renaming the `database` entry in `prisma.config.ts`, or changing `PRISMA_REGION` in the workflow, makes the next deploy replace the database with an empty one. Changing the app's name in `prisma.config.ts` makes the next deploy create a new project with an empty database, while released CLIs' events keep going to the old one. To rename the project, change its name in the Prisma Console, in `prisma.config.ts` and in the deploy workflow together. Deleting the project also deletes the service that released CLIs use, and its address cannot be created again.

### Reading the events

Events up to 4 June 2026 are in the project's old database, `telemetry-events`. From then until 24 December 2026 none were stored, so that gap says nothing about usage. Later ones are in the database Composer created, whose name in the Prisma Console starts with `cli-telemetry-`. Leave out rows whose `installationId` is `telemetry-check`.

### Checking that events are stored

The service answers `202` only after the event is in the database. [`check-telemetry-backend.yml`](../../.github/workflows/check-telemetry-backend.yml) sends an event to the address released CLIs use, after each deploy and every six hours. It waits as long as a CLI does, 1.5 seconds, and posts to Slack when the event was not stored in that time.
