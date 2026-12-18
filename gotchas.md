# Gotchas

A running log of surprises, workarounds, and undocumented behaviour hit while *consuming* **Prisma 8**, **Prisma Compute**, or **Prisma Postgres** in this repo's examples and public surfaces. Each entry captures friction a real user of these products would also experience.

Each entry should also be filed as a Triage-state Linear ticket in the matching gotchas project so the team can pick them up:

- Prisma 8 → [`pn-gotchas`](https://linear.app/prisma-company/project/pn-gotchas-a6f6f5157a5c/overview)
- Prisma Compute → [`compute-gotchas`](https://linear.app/prisma-company/project/compute-gotchas-dd3ac34b5ad4/overview)
- Prisma Postgres → [`ppg-gotchas`](https://linear.app/prisma-company/project/ppg-gotchas-afe77336f696/overview)

The capture workflow is documented in [`skills-contrib/record-gotcha/SKILL.md`](skills-contrib/record-gotcha/SKILL.md).

---

## Contents

- [Demo fixture contract snapshots fail to deserialize during `migrate` (PN-CLI-4003)](#demo-fixture-contract-snapshots-fail-to-deserialize-during-migrate-pn-cli-4003)
- [`migration plan` silently planned from an empty database when no `db` ref existed (resolved)](#migration-plan-silently-planned-from-an-empty-database-when-no-db-ref-existed-resolved)
- [`migration plan --from db` failed with MIGRATION.NO_TARGET once a rollback cycle existed (resolved)](#migration-plan---from-db-failed-with-migrationno_target-once-a-rollback-cycle-existed-resolved)
- [`DateTime` columns come back as `Temporal.PlainDateTime` and Node 24 has no `Temporal` (resolved)](#datetime-columns-come-back-as-temporalplaindatetime-and-node-24-has-no-temporal-resolved)
- [`@prisma/client@7`'s peer on `prisma` makes `prisma` resolve to Prisma 7 beside Prisma 8](#prismaclient7s-peer-on-prisma-makes-prisma-resolve-to-prisma-7-beside-prisma-8)
- [pnpm's `no-downgrade` trust policy refuses `prisma@7.10.0`](#pnpms-no-downgrade-trust-policy-refuses-prisma7100)
- [Every Prisma 7 command needed `--config prisma7.config.ts` once Prisma 8 owned `prisma.config.ts` (resolved)](#every-prisma-7-command-needed---config-prisma7configts-once-prisma-8-owned-prismaconfigts-resolved)

---

## Demo fixture contract snapshots fail to deserialize during `migrate` (PN-CLI-4003)

**Filed upstream:** [TML-4004](https://linear.app/prisma-company/issue/TML-4004)
**Product:** Prisma 8
**Version:** `main` @ `e7bd0deb8` (workspace `0.14.0`)
**First hit:** running the migration-graph demo fixtures end-to-end while writing the public migrations docs
**Cost:** ~30 minutes (ruling out my own setup before reading the snapshots)

**Symptom.** The graph fixtures under `examples/prisma-8-demo/fixtures/` render fine with the offline commands, but applying one against a live database fails before any SQL runs:

```text
$ pnpm prisma-next migrate --to prod --db $DB --config fixtures/diamond/prisma.config.ts
✖ Contract validation failed (PN-CLI-4003)
  Why: Predecessor contract at .../fixtures/diamond/migrations/snapshots/93be6c.../contract.json failed to deserialize:
       Contract structural validation failed: storage.namespaces.unbound.entries must be an object (was missing);
       storage.namespaces.unbound.tables must be removed;
       execution.mutations.defaults[0].ref.namespace must be a string (was missing)
```

**Cause.** The contract serialization format moved under the fixtures (e.g. the database→namespace→table diff-tree restructure, #894), and the fixtures' committed predecessor contract snapshot in `migrations/snapshots/<hex>/contract.json` was emitted with the older shape. `migration graph`, `list` and `show` never deserialize predecessor contracts, so they still render the fixtures. `migration check` reads strictly the snapshot each ref names, the snapshot at the head, and each one no migration starts from, so it now reports `MIGRATION.CHECK_SNAPSHOT_UNPARSEABLE` for six of the seven fixtures (all but `skip-rollback`). No CI job runs `migration check` on them, and no script regenerates them: `scripts/regen-example-migrations.mjs` covers `examples/prisma-8-demo/migrations/app`, not `fixtures/`.

**Workaround.** Treat the fixtures as offline-only (graph rendering) for now. For a live apply walkthrough, create a fresh fixture with the current CLI (`contract emit` + `migration plan`) instead of reusing the committed ones.

**Reproduction.**
1. `docker run -d -p 5433:5432 -e POSTGRES_PASSWORD=postgres postgres:15-alpine`, create any empty database.
2. `cd examples/prisma-8-demo && pnpm prisma contract emit --config fixtures/diamond/prisma.config.ts`
3. `pnpm prisma-next migrate --to prod --db <url> --config fixtures/diamond/prisma.config.ts` → PN-CLI-4003 as above.

**References.**
- Fixture snapshot: [`examples/prisma-8-demo/fixtures/diamond/migrations/snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract.json`](examples/prisma-8-demo/fixtures/diamond/migrations/snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract.json)
- Restructure that moved the format: #894

---

## `migration plan` silently planned from an empty database when no `db` ref existed (resolved)

**Filed upstream:** not filed; resolved before it was filed.
**Product:** Prisma 8
**Version:** `main` @ `e7bd0deb8` (workspace `0.14.0`)
**First hit:** planning the second migration of a fresh walkthrough project while writing the public migrations docs

**Symptom.** With one migration already on disk and applied, adding a nullable field and running `prisma migration plan --name add_phone` produced a **full greenfield migration** (`from: null`, `Create schema "public"` + `Create table "user"`) instead of a one-column delta. No warning that the existing history was ignored.

**Cause.** `resolveFromForPlan` ([`packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts`](packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts), `optionsFrom === undefined` branch) falls back to the ref named `db` and, when it does not exist, straight to greenfield. Nothing advances the `db` ref unless the user opted in with `migrate --advance-ref db`, so the very first delta plan of a project that skipped that flag rebuilds the world. The command's own help ("Compares the emitted contract against the latest on-disk migration state") promises more than the default does.

**Workaround.** Either apply with `prisma-next migrate --advance-ref db` from the start, or always pass `--from <latest-migration-dir>`. A CLI warning when the graph is non-empty but planning resolves to greenfield would remove the trap entirely.

**Resolved.** `migration plan` now refuses this case instead of planning: when default origin resolution finds no `--from` and no `db` ref while migrations exist on disk, it fails with `MIGRATION.PLAN_ORIGIN_UNKNOWN` and names the three exits — set the `db` ref (`migration ref set db <contract>`, or advance it via `db update`), pass `--from <contract>`, or pass `--from @empty` to plan from an empty database deliberately. The first plan of a fresh project (empty graph) stays silently greenfield. `db migrate` now also advances the `db` ref when its connection comes from `prisma.config.ts` and the CLI does not detect CI ([ADR 327](docs/architecture%20docs/adrs/ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md)), so step 1 of the reproduction leaves a `db` ref and step 3 plans the one-column delta.

**Reproduction.**
1. Fresh project: `contract emit`, `migration plan --name init`, `migrate` (no `--advance-ref`).
2. Add `phone String?` to the model, `contract emit`.
3. `migration plan --name add_phone` → planned operations are `Create schema` + `Create table`, `from: null`.

**References.**
- From-resolution: [`packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts`](packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts)
- The behaviour was documented defensively in the public docs (prisma/web#8025, generating-a-migration page warning) back when the CLI itself stayed silent; the CLI now refuses with `MIGRATION.PLAN_ORIGIN_UNKNOWN`.

---

## `migration plan --from db` failed with MIGRATION.NO_TARGET once a rollback cycle existed (resolved)

**Filed upstream:** not filed; resolved before it was filed.
**Product:** Prisma 8
**Version:** `main` @ `e7bd0deb8` (workspace `0.14.0`)
**First hit:** planning the next forward migration after a verified rollback, while writing the public migrations docs

**Symptom.** After a rollback edge creates a cycle (`C1→C2→C1`), planning the next migration fails even when the planning origin is supplied via a ref:

```text
$ prisma migration plan --name add_bio --from db
code: 'MIGRATION.NO_TARGET'
why:  The migration history contains cycles and no target can be resolved automatically
      (reachable hashes: sha256:705b1a6..., sha256:e6b5c28...). This typically happens after
      rollback migrations (e.g., C1→C2→C1).
fix:  Use --from <hash> to specify the planning origin explicitly.
```

The same command with `--from 20260707T1005_init` (a migration directory name) succeeds, and so does a full hash. Only the ref-name form (and the implicit `db`-ref default, which is the advertised no-flag workflow) hits the error, and the error's own fix text ("Use --from") is confusing when `--from` *was* passed.

**Cause.** Unconfirmed; the ref-name resolution path appears to still run the latest-tip inference that throws on cyclic graphs, while the directory-name path resolves the origin directly. Worth a look at the plan target/origin resolution in [`packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts`](packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts) and the `MIGRATION.NO_TARGET` throw site.

**Workaround.** After any rollback, pass `--from <migration-directory>` or `--from <full-hash>` explicitly. Ref names work again once the next forward migration breaks the ambiguity.

**Resolved.** `migration plan` resolves a ref named in `--from`, and the `db` ref it uses by default, straight to the contract hash the ref records (`resolveFromForPlan` in [`plan-resolution.ts`](packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts)). It no longer infers a latest tip, so a cycle in the graph does not stop it, and the `MIGRATION.NO_TARGET` error no longer exists. The rollback-cycle journey ([`rollback-cycle.e2e.test.ts`](test/integration/test/cli-journeys/rollback-cycle.e2e.test.ts)) plans forward out of a cycle.

**Reproduction.**
1. Project with `init` → `add_display_name` applied, then plan and apply a rollback (`migration plan --to add_display_name^ …`, `migrate --to add_display_name^`), giving the graph a cycle.
2. `ref set db <init-hash>` (or rely on an advanced `db` ref).
3. Change the contract, `contract emit`, then `migration plan --name add_bio --from db` → MIGRATION.NO_TARGET; retry with `--from <init-dir-name>` → succeeds.

**References.**
- Plan origin resolution: [`packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts`](packages/1-framework/3-tooling/cli/src/control-api/operations/plan-resolution.ts)
- Related UX note: the public rollbacks docs (prisma/web#8025) currently tell users to pass `--from <dir>` after any rollback because of this.

---

## `DateTime` columns come back as `Temporal.PlainDateTime` and Node 24 has no `Temporal` (resolved)

**Filed upstream:** not filed; resolved before it was filed.
**Product:** Prisma 8
**Version:** workspace `8.0.0-rc.11`, Node 24.13
**First hit:** `examples/prisma7-adoption`, reading a Prisma 7 `DateTime @updatedAt` column through the Prisma 8 ORM

**Symptom.** The first read of a `DateTime` column (Postgres `timestamp(3)`, codec `pg/timestamp-temporal@1`) fails with `RUNTIME.TEMPORAL_UNAVAILABLE`, and a write to an `@updatedAt` column fails the same way, because the codec and the generator construct `Temporal` values and Node 24 ships no global `Temporal`.

**Cause.** Prisma 8's temporal codecs return `Temporal.PlainDateTime` (`timestamp`) and `Temporal.Instant` (`timestamptz`); nothing in the client installs a polyfill. A Prisma 7 user expects a `Date`.

**Workaround.** `import 'temporal-polyfill/full/global'` before the client is created (the example did so in `src/db.ts` before the fix), or author the column with a `*String` type, such as `TimestamptzString`, to receive ISO 8601 text.

**Resolved.** `prisma7Schema(...)` and `contract infer` now write the convenience types' defaults for these columns: `DateTime(storage: timestamp)` (`TimestampJsDate(3)`) and `DateTime(precision: p)` (`TimestamptzJsDate(p)`), which read a JavaScript `Date` as Prisma 7 did, and `Date`, `Time(precision: p)` and `Time(storage: timetz)`, which read ISO strings. `@updatedAt` writes a `Date`, and the application needs no `Temporal`. A column written by hand as `TimestamptzTemporal(p)`, `TimestampTemporal(p)`, `DateTemporal` or `TimeTemporal(p)`, or as a convenience type with `as: temporal`, still reads as a `Temporal` value and still needs one; the convenience types `DateTime`, `Date` and `Time` need none at their defaults.

**Reproduction.**
1. `cd examples/prisma7-adoption && pnpm db:start`, then `pnpm v7:migrate && pnpm emit && pnpm sign && pnpm seed`.
2. Before the fix: remove the polyfill import from `src/db.ts` and run `pnpm start`.

**References.**
- Fix: [`packages/3-targets/postgres/1-target/src/core/prisma7-type-map.ts`](packages/3-targets/postgres/1-target/src/core/prisma7-type-map.ts)
- Codec: [`packages/3-targets/postgres/1-target/src/core/temporal-codec-helpers.ts`](packages/3-targets/postgres/1-target/src/core/temporal-codec-helpers.ts)

---

## `@prisma/client@7`'s peer on `prisma` makes `prisma` resolve to Prisma 7 beside Prisma 8

**Filed upstream:** not filed. Prisma 8 cannot change the peer dependency that `@prisma/client@7` publishes; the upgrade guide's explicit `prisma@latest` dev dependency is the answer, and the [`prisma7-adoption` example](examples/prisma7-adoption/README.md) documents it.
**Product:** Prisma 8
**Version:** `@prisma/client@7.10.0`, `@prisma/prisma7@7.10.0`, pnpm 10.27
**First hit:** `examples/prisma7-adoption`, running `prisma contract emit` after installing Prisma 7 as the upgrade guide describes

**Symptom.** `pnpm prisma --version` in the project prints `prisma : 7.10.0`, and `prisma contract emit` fails as an unknown Prisma 7 command, even though the guide's phase 1 replaced `prisma` with `@prisma/prisma7` (binary `prisma7`).

**Cause.** `@prisma/client@7.10.0` declares `prisma` as a peer dependency (`"prisma": "*"`). pnpm installs missing peers automatically, and the only `prisma` it can find is Prisma 7's, a dependency of `@prisma/prisma7`, so `node_modules/.bin/prisma` becomes Prisma 7.

**Workaround.** Keep an explicit Prisma 8 `prisma` dev dependency (the guide's `prisma@latest`; inside this repository the workspace alias `"prisma": "workspace:@repo/prisma-bin@..."`). A direct dependency's bin wins and the peer is satisfied by it.

**Reproduction.**
1. In a project with `@prisma/prisma7` and `@prisma/client` at 7.10.0 and no `prisma` dev dependency, `pnpm install`.
2. `pnpm prisma --version` prints Prisma 7.

**References.**
- Workaround source: [`examples/prisma7-adoption/package.json`](examples/prisma7-adoption/package.json)

---

## pnpm's `no-downgrade` trust policy refuses `prisma@7.10.0`

**Filed upstream:** [TML-4097](https://linear.app/prisma-company/issue/TML-4097)
**Product:** Prisma 8
**Version:** `prisma@7.10.0` (dependency of `@prisma/prisma7@7.10.0`), pnpm 10.27
**First hit:** `examples/prisma7-adoption`, first `pnpm install` after adding Prisma 7

**Symptom.** `ERR_PNPM_TRUST_DOWNGRADE  High-risk trust downgrade for "prisma@7.10.0" (possible package takeover)`; the install stops.

**Cause.** With `trustPolicy: no-downgrade`, pnpm refuses a version with weaker trust evidence than any earlier-published one. Earlier `prisma` releases carried provenance attestation; 7.10.0 (published 2026-08-25) does not, so a Prisma 7 user on pnpm with that policy cannot install the version the upgrade guide names without an exemption.

**Workaround.** Add the exact version to `trustPolicyExclude` in `pnpm-workspace.yaml` with a comment, as this repository does. Remove the entry once a `prisma` 7.x release carries provenance again.

**Reproduction.**
1. `trustPolicy: no-downgrade` in `pnpm-workspace.yaml`; add `@prisma/prisma7@7.10.0` as a dev dependency.
2. `pnpm install`.

**References.**
- Workaround source: [`pnpm-workspace.yaml`](pnpm-workspace.yaml)

---

## Every Prisma 7 command needed `--config prisma7.config.ts` once Prisma 8 owned `prisma.config.ts` (resolved)

**Filed upstream:** not filed; resolved before it was filed.
**Product:** Prisma 8
**Version:** `@prisma/prisma7@7.10.0`
**First hit:** `examples/prisma7-adoption`, running `prisma7 migrate deploy` after renaming the config as the upgrade guide describes

**Symptom.** `prisma7 migrate deploy` loads `prisma.config.ts`, which is now Prisma 8's file, and fails on its shape (`definePrismaConfig` with an `orm` section is not a Prisma 7 config).

**Cause.** The `prisma7` binary is the Prisma 7 CLI with a different name; it still discovers `prisma.config.ts` by default. The guide renames the file to `prisma7.config.ts` but its script examples (`prisma7 generate`, `prisma7 migrate dev`) do not pass `--config`.

**Workaround.** Pass `--config prisma7.config.ts` on every Prisma 7 command; the example's `v7:*` scripts do.

**Resolved.** Prisma 7.10.0 looks for `prisma7.config.*` before `prisma.config.*`, so `prisma7` finds its own config without `--config`. The example's scripts still pass it, so each command shows which config it reads ([`examples/prisma7-adoption/README.md`](examples/prisma7-adoption/README.md)).

**Reproduction.**
1. A project with both config files, as the guide's phases 1 and 2 leave it.
2. `pnpm prisma7 migrate status` without `--config`.

**References.**
- Workaround source: [`examples/prisma7-adoption/package.json`](examples/prisma7-adoption/package.json)

