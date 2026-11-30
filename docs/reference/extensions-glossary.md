# Extensions Glossary

This glossary defines key terms related to Prisma 8's extensions, packs, and capabilities model.

## Core Concepts

### Data Contract
A canonical, verifiable JSON artifact that describes an application's data model, relationships, invariants, and policies. The data contract serves as a binding agreement between the application and database, and declares **required capabilities** under `contract.requiredCapabilities`. Serialized as `contract.json` and includes `storageHash`, optional `executionHash`, and optional `profileHash`.

### StorageHash
A SHA-256 hash of the meaningful storage components (storage layout and related structural inputs) that represent the schema’s storage contract. Changes to schema structure that require migrations affect the `storageHash`. Used for contract verification and migration planning.

### ExecutionHash
A SHA-256 hash of execution defaults (for example, execution-time defaults or policies encoded under the `execution` section). Used to detect drift in execution semantics without altering the storage hash.

### ProfileHash
A SHA-256 hash of the contract's `requiredCapabilities` section, the capabilities the contract requires ([ADR 332](../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). It does not change the logical meaning of the data contract. `db sign` and the migration runner write it to the marker, and at runtime a mismatch with the marker logs a warning (`CONTRACT.MARKER_MISMATCH`); `prisma db verify` fails on it. Nothing is negotiated with the adapter: the contract's capabilities are fixed when it is emitted.

### Capability Key
A canonical identifier for a feature that a database version or a connection provides and a contract requires (e.g., `db.lateral`, `db.returning`, `conn.interactiveTransactions`). The prefix names the provider: `db.` the database, `conn.` the connection. A published key does not change its meaning. Extension packs declare no capability keys. Used for feature gating. See the [capabilities reference](./capabilities.md).

### Extension Pack
A versioned, installable npm package that extends Prisma 8 with domain-specific features like vector search (pgvector) or geospatial operations (PostGIS). Packs declare a namespace, provide schemas for contract decorations, and implement SPIs for authoring, runtime, and migration integration.

### Bundle
A self-contained artifact for hosted preflight containing `contract.json`, migration edges, pack code as ESM files, and pack manifests. Bundles ensure deterministic execution with all dependencies inlined and no network access, enabling safe execution in sandboxed environments.

### Plan Annotations
Structured metadata attached to query Plans that enable policy checks and verification without parsing SQL. Include intent (`read`/`write`/`admin`), sensitivity levels, budget constraints, and extension-specific claims. Required for raw SQL Plans to maintain safety guarantees.

### Codec
A deterministic encoder/decoder pair for converting between JavaScript values and database wire formats. Extension codecs handle domain-specific types like vectors or geometries, providing lossless round-trip conversion and branded TypeScript types for type safety.

### Branded Type
A TypeScript nominal type that carries semantic information about extension values (e.g., `Vector<1536>`, `Geography`). Branded types prevent mixing incompatible extension values and enable compile-time verification of extension usage.

## Extension Architecture

### Namespace
A lowercase identifier (`^[a-z][a-z0-9_-]*$`) that uniquely identifies an extension pack. Each pack owns exactly one namespace and must not collide with core attributes or other packs. Used for PSL constructor paths (`pgvector.Vector(...)`) and contract organization.

### Contract Extensions
A section in `contract.json` under `extensions.<namespace>` containing pack-specific decorations and constructs. Includes version pinning, decorations (metadata attached to core nodes), and constructs (extension-owned entities).

### Decorations
Structured metadata attached to existing core nodes (tables, columns, indexes) via stable references. Decorations are advisory and interpretable by adapters and tools without mutating core node keys.

### Constructs
Extension-owned entities referenced by name within a namespace (e.g., operator classes, custom codecs). Constructs are validated by pack schemas and can be referenced by decorations or used by adapters during lowering.

### Capability Checks
The contract lists the capabilities it requires, fixed at emit. On PostgreSQL the author writes the list, from the lists Prisma exports for each database version and for the driver. The client checks, when it is created, that its adapter and driver provide the capabilities that are not the database's (`CONTRACT.CAPABILITIES_NOT_PROVIDED`). `db verify`, `db sign` and the migration commands check that the database provides the database's capabilities (`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`). Nothing is checked at `connect()`. See the [capabilities reference](./capabilities.md).

### Pack Manifest
A JSON document declaring pack metadata including namespace, version, supported targets, entry points, and security policies. It declares no capabilities. Required for pack discovery, validation, and integration with the Prisma 8 toolchain.

## Runtime Integration

### Database Version
On PostgreSQL, the target's table says which capabilities each database version provides. The facade exports a list of keys for each supported version (`postgres15` to `postgres18`) and one for the driver's connection (`postgresDriver`), and the author spreads the ones the contract requires into `requiredCapabilities`. Signing checks that the database's version provides them. Other targets' contracts take a fixed list from their adapter.

### Codec Resolution
The deterministic process of assembling active codecs with strict precedence: app-provided → pack codecs → adapter built-ins → driver fallbacks. Resolution is cached per contract type and adapter profile.

### Extension Guardrails
Policy enforcement for extension usage including budget constraints, and security sandboxing. Guardrails prevent unsafe operations and ensure deterministic behavior across environments.

### Bundle Validation
Security checks for preflight bundles including integrity verification, policy compliance (no network, no WASM), and the contract, whose `db.` capabilities PPg checks against its database's version. Bundles must pass validation before execution in hosted environments.

## Authoring and Development

### PSL Extension Syntax
The extension-owned syntax slots available in Prisma Schema Language. In the current SQL PSL surface this primarily means namespaced constructor expressions such as `pgvector.Vector(length: 1536)`. Other namespaced attribute forms are not broadly supported yet and are treated as strict errors unless explicitly implemented.

### TS Builder Integration
TypeScript helpers for extension authoring that produce identical contract JSON to PSL-first mode. Includes typed decorators and extension registration APIs for pack integration.

### Function Registry
A catalog of extension functions and operators with signatures, type inference rules, and rendering hooks. Registry enables type-safe usage of extension features in query DSLs.

### Canonicalization
Deterministic normalization of extension data for stable hashing and cross-platform compatibility. Includes key ordering, scalar normalization, and array ordering semantics per pack schema.

## Migration and Deployment

### Extension-Aware Migrations
Migration operations that understand extension-specific DDL and gate execution on pack availability. Includes pre/post checks for extension-specific constraints and rollback strategies.

### Bundle Signing
Cryptographic signatures for preflight bundles ensuring integrity and authenticity. Required for production preflight and enables secure execution in hosted environments.

### Capability Gating
A feature that needs a capability the contract does not require is unavailable: a type error where the types can see it, otherwise `ORM.CAPABILITY_MISSING`. A database whose version lacks a `db.` capability the contract requires is refused by signing and migrations (`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`). See [ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md).

### Profile Parity
Local and hosted preflight check the same contract's `db.` capabilities against their database's version, so preflight results are representative of production behavior.

## Security and Compliance

### Sandbox Constraints
Execution limits for extension code including no network access, no WASM engines, and resource caps. Enforced in hosted preflight and bundle execution environments.

### Redaction Policy
Privacy controls for extension diagnostics including parameter masking, column name obfuscation, and sensitivity-based filtering. Configurable per environment and compliance requirements.

### Audit Trail
Structured logging of extension usage including capability checks, codec operations, and policy enforcement decisions. Enables compliance reporting and security monitoring.

### Trust Model
Security boundaries between core Prisma 8, extension packs, and hosted services. Defines what code can execute where and under what constraints.
