---
type: ADR
title: "Refs with paired contract snapshots and universal graph-node invariant"
description: "A migration may start only at a contract that a migration on disk starts or ends at, or at the empty one. The exception is an empty graph: `migration plan` then also writes a first migration up to the `db` ref. Planning never opens a connection. `db` is a default name, not protected. No longer valid: snapshots beside each ref (ADR 240), and when commands move `db` (ADR 327, 343)."
x-belongs-to: "/design/subjects/migrations.md"
---

# ADR 218 — Refs with paired contract snapshots and universal graph-node invariant

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

## Status

**Accepted** — closes the dev → ship transition trap tracked in [TML-2629](https://linear.app/prisma-company/issue/TML-2629/dev-ship-transition-broken-first-migration-plan-after-db-update). [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md) adds an optional `policies` field to the ref pointer and requires every ref writer to keep the fields it does not change. Partly superseded by [ADR 327](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md): `db migrate` now advances the `db` ref by default. [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) adds `formatVersion` to the ref pointer and makes its readers refuse a field they do not know. [ADR 350](ADR%20350%20-%20A%20person%20changes%20the%20invariants%20a%20ref%20requires%20with%20migration%20ref%20invariant%2C%20and%20a%20promotion%20keeps%20both%20refs'%20invariants.md) adds `migration ref invariant add|delete` to the ref writers, makes `ref set` with another ref as its contract keep both refs' invariants, and has every writer sort the invariants.

The **paired contract snapshot** part of this decision (a ref carrying its own `<name>.contract.json` / `<name>.contract.d.ts` copy) was folded into the shared content-addressed store introduced by [ADR 240](ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md) (TML-3072). A ref is now only its pointer file (`{hash, invariants}`); the contract bytes it names resolve through `migrations/snapshots/<hex>/contract.{json,d.ts}` by that hash, the same store every graph node resolves through. The **universal graph-node invariant** and **asymmetric ref-advancement** decisions below are unaffected and remain current. `db sign` was later added to the implicit-advancement set (see the row in the table under *Asymmetric ref-advancement*); unlike `db init` / `db update`, its `--db` flag does not suppress the advancement; `--no-advance-ref` skips it. The `migrate` row of that table, and the rejected alternative "Implicit `db` ref advancement on `migrate`", are **superseded** by [ADR 327](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md): `db migrate` now advances `db` when the connection comes from the config and the run is not in CI. The `db init` and `db update` rows of that table are superseded by [ADR 343](ADR%20343%20-%20db%20init%20and%20db%20update%20advance%20the%20db%20ref%20by%20the%20rule%20db%20migrate%20follows.md), which gives them the same rule. *Plan-time enforcement* below gives the recovery the refusal prints for a ref outside the migration graph.

## Context

Prisma Next's migration workflow is deliberately Git-shaped: named **refs** point at contract hashes, the on-disk **migration graph** records committed edges between hashes, and the live database **contract signature** records which hash the database was last brought up to. In healthy operation those three views agree. In the dev-shaped loop — iterate locally with `db init` / `db update`, then publish with `migration plan` and `migrate` — they can drift apart with no precise diagnostic.

The failure mode that motivated this ADR is the **dev → ship transition trap** (TML-2629). A typical dev → ship transition reproduction looks like this:

1. `db init` stamps the database and advances local dev state to contract hash **H_A**; the migration graph is still **empty**.
2. The developer edits the schema and runs `contract emit` → **H_B**, then `db update` → signature **H_B**, still with an **empty graph**.
3. Another edit → **H_C**; `migration plan` (defaulting `from` to the `db` ref at **H_B**) emits a single bundle `from=H_B, to=H_C`.
4. `migrate` refuses: **H_B** is not a node in the on-disk graph, so no path exists from the signature to **H_C**.

The symptom is an **unapplyable migration** produced at plan time — the worst class of failure because the bad artefact is already on disk and headed for git. Secondary symptoms made recovery harder: drift between the local DB, the on-disk graph, and the live signature surfaced only as generic path-unreachable errors without naming which view was authoritative or what to run next.

Three architectural choices are coupled here. Splitting them across separate ADRs would obscure why they land together: paired ref snapshots exist so the **offline** planner can diff against dev-state hashes that are not yet graph nodes; the universal graph-node invariant ensures every *committed* edge is structurally coherent; asymmetric ref-advancement keeps production-shaped commands explicit while dev-shaped commands remain ergonomic. This ADR records all three as one decision.

See also the [Migration System subsystem doc](../subsystems/7.%20Migration%20System.md) for per-command behaviour and recovery affordances.

## Decision

### (1) Refs are stored with paired contract snapshots

Each on-disk ref `<name>` is a **pointer file** plus a **paired contract snapshot**:

```text
migrations/app/refs/
├── db.json                 # { "formatVersion": 1, "hash": "…", "invariants": [] }
├── db.contract.json        # full contract IR at that hash
└── db.contract.d.ts        # TypeScript handle for the snapshot
```

The pointer shape is unchanged from [ADR 169 — On-disk migration persistence](ADR%20169%20-%20On-disk%20migration%20persistence.md). The snapshot mirrors the convention migration bundles already use for `end-contract.json` / `end-contract.d.ts` ([ADR 197 — Migration packages snapshot their own contract](ADR%20197%20-%20Migration%20packages%20snapshot%20their%20own%20contract.md)): the same pattern applied to refs.

**Write rule:** whenever a ref is written or changed, its paired snapshot is written or refreshed in the same logical operation. Whenever a ref is deleted, the paired snapshot is deleted in the same step. No stale ref contracts.

**Atomic paired primitives** implement this rule. `writeRefPaired` writes the snapshot files first, then the pointer; on pointer failure it rolls back the snapshot. `deleteRefPaired` removes pointer and snapshot together and tolerates orphan halves (pointer without snapshot, or the reverse) so recovery commands can heal partial states.

```74:165:packages/1-framework/3-tooling/migration/src/refs/snapshot.ts
export async function writeRefSnapshot(
  refsDir: string,
  name: string,
  snapshot: ContractIR,
): Promise<void> {
  // … atomicWriteFile for .contract.json and .contract.d.ts …
}

export async function writeRefPaired(
  refsDir: string,
  name: string,
  entry: RefEntry,
  snapshot: ContractIR,
): Promise<void> {
  await writeRefSnapshot(refsDir, name, snapshot);
  try {
    await writeRef(refsDir, name, entry);
  } catch (writeError) {
    try {
      await deleteRefSnapshot(refsDir, name);
    } catch {
      // Rollback failure is secondary; preserve the original writeRef error.
    }
    throw writeError;
  }
}
```

**Who writes paired snapshots:**

| Writer | Snapshot source |
|---|---|
| `db init` / `db update` (with ref advancement) | Contract IR already in hand at command completion |
| `migrate --advance-ref <name>` | Post-apply contract (or bundle `end-contract` when `--to` is a ref) |
| `ref set <name> <hash>` | Synthesised from the migration bundle whose `to == <hash>` (`end-contract.json` / `.d.ts`) |
| `ref invariant add` / `ref invariant delete` (added by ADR 350) | None: they change only the ref's `invariants` and keep its `hash` |

**Read rule for the planner:** when `from` resolves via a ref name, the planner reads `<name>.contract.json` directly. No fallback chain, no live-DB read. If the snapshot is missing, the command refuses with `MIGRATION.SNAPSHOT_MISSING` (see § (2)).

### (2) Universal "from must be a graph node" invariant

Any hash that participates as a **`from` end** — whether supplied explicitly (`--from`), resolved implicitly (default `db` ref), or set via `ref set` — must be a **node in the on-disk migration graph**, or the operation refuses with a structured diagnostic.

A **graph node** is a contract hash that appears as the `from` or `to` of any on-disk migration bundle, or the `null` empty-graph sentinel (`empty`). A hash that is valid on its own but appears in no bundle is *not* a graph node. That distinction is load-bearing: it is exactly the condition that made the single-bundle plan in the reproduction above impossible to apply.

Enforcement is centralized in `isGraphNode` / `assertHashIsGraphNode`:

```5:17:packages/1-framework/3-tooling/migration/src/graph-membership.ts
export function isGraphNode(hash: string, graph: MigrationGraph): boolean {
  if (hash === EMPTY_CONTRACT_HASH) {
    return true;
  }
  return graph.nodes.has(hash);
}

export function assertHashIsGraphNode(hash: string, graph: MigrationGraph): asserts hash is string {
  if (isGraphNode(hash, graph)) {
    return;
  }
  throw errorHashNotInGraph(hash, graph);
}
```

**Plan-time enforcement** lives in `resolveFromForPlan` (`cli/src/utils/plan-resolution.ts`). After resolving `from` to a hash and materialising its contract (from a paired snapshot or a bundle `end-contract`), a non-empty graph triggers `assertFromIsGraphNode`. Failure maps to `MIGRATION.HASH_NOT_IN_GRAPH`. When the origin is a ref, the refusal says that the ref points at a contract not present in the migration graph and prints the recovery for that origin:

| Origin | Recovery | Why |
| --- | --- | --- |
| The `db` ref | The command that refused, from each end of the migration graph (`migration plan --from <end>`, a plan to the emitted contract, or `migration new --from <end>`), with the user's flags except `--to`. Then, when the ref is not at the emitted contract, `db update --advance-ref db`. | A plan to the ref's own contract could put a contract an earlier `db update` passed through into the history that ships. `db update` brings the development database and the `db` ref to the emitted contract, which the plan puts in the graph. |
| Another ref | `migration plan --from <end> --to <ref> --name=<ref>`, then the command that refused, with all its flags. The catch-up is named `<ref>_catch_up` instead when the rerun's migration directory would otherwise get the same name. | The ref names the contract its environment's deploy migrates to next. The plan records that contract in the graph, so a deploy to the ref can find a path to it. |
| A full hash no migration records | The command that refused, with `--from` each ref whose contract is in the graph (`@empty` for a ref at the empty contract), or, when there is none, each end of the graph. | Only a contract in the migration graph, one a migration starts or ends at or the empty contract, can start a plan. |

`ref set` does not appear in this recovery, because it refuses a contract outside the graph. The refusal does not guess why the ref is outside the graph (`db update` moved it, `db.json` came from another branch, a migration was removed), because the recovery is the same for each. An explicit `--from` naming a ref or contract in the graph is accepted. The [migration subsystem doc](../subsystems/7.%20Migration%20System.md#migration-plan) has the rules every printed command follows.

**Apply-time enforcement** is complementary: `migrate` reads the live contract signature before DDL and refuses with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` when the signed contract hash is not a graph node — catching drift the planner cannot see offline.

**The one well-defined exception — auto-baseline emission:** when the migration graph is **empty** and `from` resolves to a **non-null** hash with an available paired snapshot (typical: default `db` ref after `db update`), `migration plan` emits **two** bundles instead of refusing:

1. Baseline: `null → from-hash` (introduces `from-hash` as a graph node)
2. Delta: `from-hash → current_contract`

By the time downstream checks run, the baseline bundle has materialised the `from` hash on disk. This is the mechanism that closes the dev → ship transition trap without requiring a separate `--baseline` command or a live-DB connection at plan time.

`ref set` enforces the same invariant: the hash being set must be a graph node; the command synthesises the paired snapshot from the matching bundle's `end-contract` files.

**Sibling invariant for `migrate --to`:** Target reachability is separate from the universal `from`-membership rule above. `migrate --to <ref-or-hash>` requires a path from the live signature to the target in the on-disk graph; path resolution refuses with `MIGRATION.PATH_UNREACHABLE` when none exists. At apply time, the database's contract signature is the implicit `from` of the apply — it must be a graph node, checked before the runner executes DDL (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`). `migration status` reports the same code as a warning when the database's contract signature names no contract in the migration graph — a report at a different layer, not a restatement of the plan-time `from` invariant.

### (3) Asymmetric ref-advancement

Ref advancement is **implicit** for dev-shaped reconciliation commands and **opt-in** for production-shaped commands.

| Command | Default ref advancement | Override |
|---|---|---|
| `db init` (superseded by [ADR 343](ADR%20343%20-%20db%20init%20and%20db%20update%20advance%20the%20db%20ref%20by%20the%20rule%20db%20migrate%20follows.md)) | Advances `db` when `--db` is omitted (project default URL) | `--advance-ref <name>` |
| `db update` (superseded by [ADR 343](ADR%20343%20-%20db%20init%20and%20db%20update%20advance%20the%20db%20ref%20by%20the%20rule%20db%20migrate%20follows.md)) | Same | `--advance-ref <name>`; **no** implicit advance with any explicit `--db` (even one naming the default URL) unless `--advance-ref` is explicit |
| `migrate` (superseded by [ADR 327](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md)) | **None** | `--advance-ref <name>` only |
| `ref set` | Sets `<name>` (always explicit) | N/A — user names the ref |
| `db sign` (added after this ADR) | Advances `db` whether or not `--db` is given — sign never mutates the schema, and adoption normally names the database with `--db`; `--no-advance-ref` skips it | `--advance-ref <name>`; `--no-advance-ref` |

(Superseded by [ADR 343](ADR%20343%20-%20db%20init%20and%20db%20update%20advance%20the%20db%20ref%20by%20the%20rule%20db%20migrate%20follows.md): `db init` and `db update` now decide with `refAdvancementDecision`, the rule `db migrate` follows, and the CLI no longer calls `computeRefAdvancementName`.) The default name selection for `db init` and `db update` was implemented in `computeRefAdvancementName`; `db sign` does not go through it — the sign command picks `--advance-ref <name>` if given, else `db`:

```25:36:packages/1-framework/3-tooling/cli/src/control-api/operations/ref-advancement.ts
export function computeRefAdvancementName(options: {
  readonly advanceRef?: string;
  readonly db?: string;
}): string | null {
  if (options.advanceRef !== undefined) {
    return options.advanceRef;
  }
  if (options.db === undefined) {
    return 'db';
  }
  return null;
}
```

**Rationale:** (The part about `migrate` is superseded by [ADR 327](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md).) `db init` and `db update` exist to reconcile the **project dev database** with the emitted contract. Advancing a local ref (default `db`) is part of what those commands *mean*. `migrate` is generic — deploy, CI apply, rollback rehearsal — and must not infer dev-state intent. A plain `migrate` leaves the `db` ref unchanged; the live contract signature advances while the ref may lag until the developer runs `db update` (no-op on DB when already current) or `migrate --advance-ref db`.

`db` is a **default name**, not a reserved or magic ref. The framework overwrites `db` on the next dev cycle; users may `ref set db <hash>` and accept that a subsequent `db update` replaces it. No ref names are protected.

## Consequences

### Positive

- **Dev → ship transition trap closed.** Empty graph + non-null `db` ref + paired snapshot → auto-baseline two-bundle output; `migrate` finds a path `null → H_B → H_C` and applies the delta while the baseline is idempotently satisfied.
- **Plans can be applied by construction** for the dev → ship loop: every emitted `from` either was already a graph node or is introduced by the baseline bundle in the same plan invocation.
- **Offline planner preserved.** No `migration plan` code path opens a database connection to read the contract signature; drift signal comes from on-disk refs + snapshots + graph membership.
- **Discoverable recovery.** Plan-time `MIGRATION.HASH_NOT_IN_GRAPH` and `MIGRATION.SNAPSHOT_MISSING`, apply-time `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, and improved `MIGRATION.PATH_UNREACHABLE` payloads name both hashes and suggest concrete next commands (for a ref outside the graph, a `migration plan` from an end of the graph, and `db update --advance-ref db` for the `db` ref; `db update --advance-ref <name>`).
- **Uniform ref namespace.** Framework and user refs share one shape; `db` is not special-cased in storage, only in default advancement rules for dev commands.

### Negative

- **Extra on-disk files** per ref (two snapshot siblings). Acceptable for the safety of atomic paired writes and offline planning.
- **`db` ref staleness after plain `migrate`.** (Superseded by [ADR 327](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md).) Accepted; apply-time drift checks and an explicit `db update` or `migrate --advance-ref db` are the remediation.
- **Two-bundle visibility.** Auto-baseline shows two directories in `git status` before commit — intentional transparency, not silent graph extension.

### Neutral

- **Paired snapshot size** tracks contract IR size; same order of magnitude as per-migration `end-contract.json` snapshots teams already commit.
- **`ref list` / `readRefs`** must ignore `*.contract.json` basename patterns so snapshots do not appear as phantom refs (enforced at the tools layer).
- **Legacy `writeRef` / `deleteRef`** remain for internal compatibility; all CLI ref writes go through paired primitives.

## Alternatives considered

### Implicit `db` ref advancement on `migrate` (superseded by [ADR 327](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md))

**Rejected.** Would make `db` behave like a magic reserved ref and blur the boundary between "apply migrations" and "record dev iteration state." Production-shaped commands must be explicit; dev-shaped commands own the implicit default.

### `migration plan` connecting to the DB to read the contract signature

**Rejected.** Breaks the offline-planner invariant: once plan time opens a connection, future features will expand the read surface. The on-disk `db` ref + paired snapshot achieves the same outcome without coupling planning to runtime infrastructure ([NFR: planner stays offline](ADR%20169%20-%20On-disk%20migration%20persistence.md)).

### First-time-only baseline (refuse `--from` past graph tip after the first migration)

**Rejected.** Long-running projects routinely pass `--from production` (or similar) when the `db` ref has moved ahead of the graph tip. That is a valid explicit workflow; the refusal of a ref outside the graph handles the *implicit* default case without blocking explicit `--from`.

### Generalised catch-up emission whenever `from` is off-graph

**Rejected.** Would silently emit bundles the user did not intend when they forgot to pass `--from <graph-node>`. Auto-baseline is scoped strictly to **empty graph + non-null ref-resolved `from` with snapshot**.

### Reserved / protected `db` ref name

**Rejected.** Users own refs; the framework overwrites `db` only when dev commands run with the default advancement rules. Protection-from-self adds complexity without matching how other refs behave.

### Per-ref directory layout (`refs/<name>/ref.json` + `contract.json`)

**Rejected for this scope.** Would migrate existing flat `<name>.json` refs in projects that already use the surface. Re-evaluate if refs accumulate more paired artefacts.

## Relation to existing ADRs

| ADR | Relationship |
|---|---|
| [197 — Migration packages snapshot their own contract](ADR%20197%20-%20Migration%20packages%20snapshot%20their%20own%20contract.md) | Paired ref snapshots apply the same snapshot-copy pattern at the ref layer. |
| [198 — Runner decoupled from driver via visitor SPIs](ADR%20198%20-%20Runner%20decoupled%20from%20driver%20via%20visitor%20SPIs.md) | Apply-time contract signature-vs-graph drift check (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`) lives in the CLI before the runner executes DDL — not in the runner package. |
| [199 — Storage-only migration identity](ADR%20199%20-%20Storage-only%20migration%20identity.md) | Graph-node identity is by `storageHash` appearing in bundle `from`/`to` bookends; ref pointers store the same hash vocabulary. |
| [169 — On-disk migration persistence](ADR%20169%20-%20On-disk%20migration%20persistence.md) | Ref file layout and version-control expectations. |
| [039 — Migration graph path resolution & integrity](ADR%20039%20-%20Migration%20graph%20path%20resolution%20&%20integrity.md) | Pathfinding and `MIGRATION.PATH_UNREACHABLE`; improved CLI `fix` text is additive. |
| [021 — Contract Signature Storage](ADR%20021%20-%20Contract%20Signature%20Storage.md) | Live contract signature semantics that `migrate` compares against the on-disk graph. |
| [123 — Drift Detection, Recovery & Reconciliation](ADR%20123%20-%20Drift%20Detection,%20Recovery%20&%20Reconciliation.md) | Taxonomy for drift types; this ADR adds plan-time and pre-apply CLI diagnostics. |

## References

- [Migration System subsystem doc](../subsystems/7.%20Migration%20System.md) — command-level behaviour, `--advance-ref`, recovery affordances
- Implementation: `packages/1-framework/3-tooling/migration/src/refs/snapshot.ts`, `graph-membership.ts`; `packages/1-framework/3-tooling/cli/src/utils/plan-resolution.ts`, `ref-advancement.ts`, `cli-errors.ts`
- Linear: [TML-2629](https://linear.app/prisma-company/issue/TML-2629/dev-ship-transition-broken-first-migration-plan-after-db-update)
