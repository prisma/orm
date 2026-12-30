---
type: ADR
title: "Bundle inclusion policy for packs"
description: "A bundle for a hosted preflight service would only list the extensions that a project needs, with their versions. It would contain no program files of database extensions, no code from packs except custom migration operations, and no network addresses. The host would have its own catalogue, and refuse a bundle whose extension is missing there."
x-belongs-to: "/design/subjects/extensions.md"
---

# ADR 118 — Bundle inclusion policy for packs

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Extensions](../../design/subjects/extensions.md). <!-- recall -->

## Context

Preflight-as-a-service (PPg, [ADR 365](ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)), which is not built, would validate migrations and query Plans using a hosted Postgres cluster. Many apps depend on server extensions like pgvector or PostGIS. These extensions live on the database, not in the application bundle. The preflight service would need to know which packs are required, ensure the matching extensions are present, and execute deterministically without cloning user repos or fetching packages.

## Problem

- A hosted preflight service needs a database with the right extensions and versions
- Bundles must be self-contained, with no network or registry access, yet convey required packs
- Results must be reproducible across runs and environments
- Security boundary must prevent arbitrary code execution and supply-chain risks

## Decision

Define a strict bundle inclusion policy for packs that is declaration-only. Bundles enumerate required packs and carry the contract, but never include server-side binaries. PPg would maintain a curated catalog of available packs per region, and would check the contract's `requiredCapabilities` against its database's version as `prisma db sign` does ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

## Bundle structure updates

A preflight bundle must include the following pack artifacts:

- `contract.json` canonical data contract with `coreHash`
- `bundle.json` index with `coreHash`, `profileTarget` (e.g. `postgres@XX`), list of edges and plan manifests
- `packs/manifest.json` pack declarations and resolved requirements
- `plans/**/*.json` or ndjson for recorded Plans, each with annotations per ADR 018
- `migrations/*/migration.json` migration definitions and node tasks with op IDs and args
- `ops/*.js` custom operation implementations when present, plus `ops/*.manifest.json` per ADR 041
- `fixtures/**` optional seed data for that database

**No server extension binaries, installers, or network references allowed**

## packs/manifest.json schema

```json
{
  "target": "postgres",
  "packs": [
    {
      "id": "pgvector/pgvector",
      "version": "0.7.2"
    },
    {
      "id": "postgis/postgis",
      "version": "3.4.2"
    }
  ],
  "derivedFrom": {
    "coreHash": "...",
    "generator": "prisma-next@1.0.0"
  }
}
```

- `id` follows ADR 112 identity `vendor/name`
- `derivedFrom` documents provenance

## Policy enforcement

On bundle ingestion PPg performs:

1. **Schema validation**
   - Validate `packs/manifest.json` against the published JSON schema

2. **Catalog check**
   - Ensure each `id@version` exists in the PPg regional catalog and is installable

3. **Database version**
   - Check that the cluster's database version provides the contract's `db.` capabilities

## What is included vs excluded

### Included

- Pack declarations, and the contract with its required capabilities
- References to extension-specific operators or types in Plan annotations

### Excluded

- Extension binaries or installers
- Any code from packs, except custom migration ops explicitly bundled as isolated ESM per ADR 041
- Network endpoints, dynamic imports, or transitive fetches

## Hosted catalog

- PPg would maintain a per-region catalog of pack IDs and versions with installation recipes
- Regional differences would be documented and returned in diagnostics

## Determinism and hashing

- `packs/manifest.json` is canonicalized per ADR 106
- The `profileHash` is the contract's, computed from its `requiredCapabilities` alone ([ADR 004](ADR%20004%20-%20Storage%20Hash%20vs%20Profile%20Hash.md)); PPg would not compute one from its environment

## Preflight behavior matrix

- **Apply mode**: PPg would apply the migrations to a database with the required packs enabled. If a required pack is unavailable in the region, the job would fail with `E_PACK_UNAVAILABLE`
- **EXPLAIN-only mode**: Would require the same packs to produce realistic plans. If packs were unavailable, PPg would fail with `E_PACK_UNAVAILABLE` rather than attempt a degraded parse-only mode

## Security and privacy

- No network or registry access during preflight
- Only declared ESM custom ops run in a sandbox per ADR 040
- Bundle content would be signed, and verified before execution
- No raw data persisted beyond diagnostics allowed by ADR 024

## Local parity

- The same `packs/manifest.json` is produced locally by the CLI when building a bundle
- `prisma db sign` checks the developer database's version against the same `db.` capabilities as PPg would check its own

## Alternatives considered

- **Bundling extension binaries or container images**
  - Rejected due to security, portability, and operational overhead
- **Inferring packs solely from SQL text**
  - Rejected as brittle and incomplete, especially for migration ops and guardrails

## Consequences

### Positive

- Deterministic, declaration-only packs make preflight reproducible and secure
- Clear parity story between local and hosted environments
- Lanes and planners branch on capabilities, not targets, keeping code portable

### Negative

- Users must manage a small additional manifest
- Regional catalog differences can block preflight until enabled

## Open questions

- Do we expose an API to preview regional pack availability for IDE tooling
