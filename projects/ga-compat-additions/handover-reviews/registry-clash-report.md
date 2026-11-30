# Name clashes in registries our packages and extensions share

Research for `projects/ga-compat-additions/spec.md` ("What it changes", last bullet), at `c3c020d478` on `ga-compat-name-clash`. Read-only; nothing built or run.

## The shared spaces

| Space | Registered | Duplicate refused | When |
| --- | --- | --- | --- |
| Column operators and `fns` functions (one flat map; with `self` a field method, without `fns.<name>`) | `packages/2-sql-family/5-runtime/src/sql-context.ts:549-555` (target, adapter, then extensions) | `packages/1-framework/1-core/operations/src/index.ts:50-56`, `CONTRACT.PACK_CONTRIBUTION_INVALID` | Client creation. Types are an intersection, so not refused in types. |
| Aggregate operations | `types.aggregateDescriptors`, keyed by operation and input (`framework-components/src/shared/aggregate-descriptor.ts:95`) | Emit: `framework-components/src/control/control-stack.ts:504` `CONTRACT.AGGREGATE_DESCRIPTOR_DUPLICATE`. Client: `relational-core/src/aggregate-descriptor-registry.ts:86` `RUNTIME.DUPLICATE_AGGREGATE_DESCRIPTOR`, `:103` `RUNTIME.AMBIGUOUS_AGGREGATE_DESCRIPTOR`. `orm()`: `sql-orm-client/src/orm.ts:108` `ORM.AGGREGATE_OPERATION_RESERVED` | Emit and client creation |
| `using` methods | `collectionMethods` contributions | `sql-orm-client/src/collection-methods.ts:198` (same method name for one model), `:102` (same id), `ORM.ARGUMENT_INVALID` | `orm()` |

Spaces with no refusal:

- `fns` (`relational-core/src/functions.ts:231`): built-ins (`eq ne gt gte lt lte and or exists notExists in notIn raw`) silently win over a contributed operation of the same name. A later built-in would silently change an extension's `fns.<name>`.
- ORM field accessor (`sql-orm-client/src/model-accessor.ts:354-370`): contributed operations are assigned after the built-in comparison methods, so the extension wins (run time only checked). ADR 214 says overriding is disallowed.
- Codec ids (`RUNTIME.DUPLICATE_CODEC`): first-party extensions use the target's prefix (`pg/vector@1`, `pg/geometry@1`, `pg/citext@1`).

PSL type constructors are split by pack namespace (`pgvector.Vector`); traits follow ADR 214 Part C (`cipherstash:equality`).

## What our packages contribute

| Package | Operators and functions | Aggregates | `using` |
| --- | --- | --- | --- |
| Postgres target (`1-target/src/core/query-operations.ts:170`) | `ilike fullTextMatches fullTextRank fullTextHeadline websearchToTsquery toTsquery plaintoTsquery phrasetoTsquery` | `count sum avg min max countBigInt sumBigInt avgDecimal` | `postgres/fullText`, one method per full-text index |
| SQLite, MySQL targets | none | `count sum avg min max countBigInt sumBigInt` | none |
| pgvector | `cosineDistance cosineSimilarity` | none | `pgvector/nearest`, `<field>_nearest` |
| PostGIS | `distance distanceSphere dwithin contains within intersects intersectsBbox` | none | none |
| citext, arktype-json, supabase | none | none | none |

ADR 214's convention covers only replacement operators: "The naming convention is `<extensionPrefix><BuiltInName>` (e.g. `cipherstashEq`, `cipherstashIlike`, `pgvectorDistance`)", and "No mechanical guarantee enforces that an extension uses its declared prefix". None of the 17 operator names above carries a prefix; `pgvectorDistance` does not exist.

## Options

- **(a) Check the prefix.** Renames pgvector's 2 and PostGIS's 7 names unless first-party extensions are exempt. Contradicts ADR 020 (an extension may add `sum` over its own codec) and ADR 272 (`using` names come from the schema, "The ORM imposes no naming rule"). Still lets our name clash with an extension whose id starts it (`full` against `fullTextMatches`).
- **(b) Split the space** (a member per contributor). Changes every extension call site; ADR 342 rejected it for aggregates.
- **(c) The extension wins over a name we add after 8.0**, as ADR 342 does for collection members. No renames. Our own code must call our operations by reference, not by name (`nearest-collection-method.ts:66` calls `accessor.cosineDistance`; `full-text-collection-method.ts:65` calls `fns.fullTextMatches`). The emit-time aggregate refusal is in the framework domain.
- **(d) Narrow the refusal to real ambiguity.** Field operations dispatch per codec (`model-accessor.ts:232-256`), and aggregate rows are keyed by input, so most of our additions (over our own codecs) cannot meet an extension's (over its codecs). What remains: operations on the same codec or trait, and `fns`.

## Other systems

Kysely and Drizzle add nothing to a shared method space: extension features are imported functions, scoped by the module system. Rust: an inherent method beats a trait method; two trait methods with one name are an ambiguity error resolved by qualifying; adding a trait method is a minor change even though it can break callers. PostgreSQL overloads by argument types and lets any name be schema-qualified; PostGIS prefixes functions with `ST_`. (From the researcher's knowledge; pages not opened.)
