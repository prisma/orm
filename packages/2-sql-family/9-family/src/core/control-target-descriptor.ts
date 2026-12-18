import type { Contract } from '@internal/contract/types';
import type { DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import type { GeneratorFunctionRegistry } from '@internal/framework-components/components';
import type {
  AssembledAuthoringContributions,
  ContractSerializer,
  DiffSubjectGranularity,
  MigratableTargetDescriptor,
  MigrationAccessChange,
  MigrationPlanOperation,
  SchemaVerifier,
} from '@internal/framework-components/control';
import type { PslDocumentAst } from '@internal/framework-components/psl-ast';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlOperationDescriptors } from '@internal/sql-operations';
import type { SqlSchemaIR, SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import type { SqlControlAdapter } from './control-adapter';
import type { SqlControlFamilyInstance } from './control-instance';
import type { SqlDatabaseCapabilitiesNotProvidedFn } from './diff/database-capabilities-not-provided';
import type { SqlOperationsReader } from './migrations/operations-reader';
import type { SqlSchemaDiffFn } from './migrations/schema-differ';
import type { SqlMigrationPlanner, SqlMigrationRunner } from './migrations/types';

/**
 * One stack extension pack's already-assembled contract, paired with the
 * `spaceId` its extension descriptor was registered under. `contract infer`
 * needs both: the contract to know which elements the pack describes and to
 * resolve the domain model a cross-space foreign key targets, the `spaceId`
 * to qualify the emitted relation type (`<spaceId>:<namespace>.<Model>`).
 * Neither the contract JSON nor the framework's `ContractSpace` wrapper
 * self-declares its owning space id — it is only known from the extension
 * descriptor that carries the `ContractSpace`.
 */
export interface SqlDescribedContractSpace {
  readonly spaceId: string;
  readonly contract: Contract<SqlStorage>;
}

/**
 * The parts of the composed stack a target builds a PSL document with. The PSL contract source reads the document with the same parts, so the target writes a column type as a type constructor the stack contributes, a literal default through the data type of the column's codec, and a generated value as a default function or generator function the stack contributes, and all of them read back.
 */
export interface SqlPslBuildContext {
  readonly authoringContributions: Pick<AssembledAuthoringContributions, 'type'>;
  readonly codecLookup: CodecLookupWithDescriptors;
  readonly dataTypes: DataTypeSupport;
  /** The generator functions of the stack, which write each generator as `@onCreate(fn(...))` or `@onUpdate(fn(...))`. */
  readonly generatorFunctions: GeneratorFunctionRegistry;
  /** For each generator id the stack registers, the id of the component that registers it, when that component has one. */
  readonly componentIdsByGenerator: ReadonlyMap<string, string | undefined>;
}

export interface SqlControlTargetDescriptor<
  TTargetId extends string,
  TTargetDetails,
  TContract extends Contract<SqlStorage> = Contract<SqlStorage>,
> extends MigratableTargetDescriptor<'sql', TTargetId, SqlControlFamilyInstance> {
  readonly queryOperations?: () => SqlOperationDescriptors;
  /**
   * JSON ⇄ class boundary for the SQL target's contract. The descriptor
   * composes a concrete `SqlContractSerializerBase` subclass; the rest
   * of the control stack reaches `descriptor.contractSerializer` rather
   * than importing a per-target deserialization function.
   */
  readonly contractSerializer: ContractSerializer<TContract>;
  /**
   * Per-target schema verifier walking the contract against
   * `SqlSchemaIR`. The descriptor composes a concrete
   * `SqlSchemaVerifierBase` subclass; the family-shared walk lives on
   * the base, the target-specific dispatch on the subclass.
   */
  readonly schemaVerifier: SchemaVerifier<TContract, SqlSchemaIR>;
  /**
   * Database→PSL inference for `contract infer`. Target logic (owns the dialect
   * maps), so it lives on the descriptor. Optional: targets without `contract
   * infer` (Mongo) omit it, and the family instance throws when it is absent.
   * `context` is the stack `contract emit` reads the inferred schema with, so a
   * default is written in the form the codec of the column's type constructor
   * reads back. `describedContracts` carries the stack's extension packs'
   * already-assembled contracts (each paired with its `spaceId`) so the inferrer
   * can omit elements they already describe, and can qualify a cross-space
   * relation with the owning pack's space id.
   */
  readonly inferPslContract?: (
    schema: SqlSchemaIRNode,
    context: SqlPslBuildContext,
    describedContracts?: readonly SqlDescribedContractSpace[],
  ) => Promise<PslDocumentAst>;
  /**
   * Builds the PSL document of a contract, which `contract print` renders as text. `contract` must be one `contractSerializer.deserializeContract` accepted; the hook does not check its structure again. Like {@link inferPslContract} it produces a PSL document, but from an assembled contract and the stack parts in `context`. The document reads back as the same contract; the hook throws `CONTRACT.PRINT_UNSUPPORTED` for a contract PSL cannot express. The implementation sits in the target, though most of it inverts this family's PSL reader; only its column types, defaults, native enums, derived checks and row-level security are dialect logic. Optional: targets without `contract print` omit it, and the family instance throws when it is absent.
   */
  readonly buildPslContract?: (contract: TContract, context: SqlPslBuildContext) => PslDocumentAst;
  /**
   * The full-tree node diff the family verify verdict derives from —
   * expected-tree derivation, pre-diff normalization, the generic differ,
   * and ownership scoping, all target-side. The family applies strict
   * gating + control-policy disposition over the returned issues; verify
   * rejects when a surviving issue is a failure.
   */
  readonly diffSchema: SqlSchemaDiffFn;
  /**
   * What the introspected database does not provide of what the contract requires of it, as data. The family renders it into the issue and the summary with the framework's text function, and the CLI prints that text. The family's `verifySchema` fails on it with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, and no control policy or strictness relaxes it. A target that implements it must also refuse the same database in its runner before any space runs, because the CLI gives no advice that would change the database for the whole run. Optional: a target that declares none of its database's capabilities omits it.
   */
  readonly databaseCapabilitiesNotProvided?: SqlDatabaseCapabilitiesNotProvidedFn;
  /**
   * The database capabilities (`db.`) the introspected database provides, by its version. `contract infer` lists them, with the driver's, in the contract it writes, so the contract requires only what the database it was read from provides. Optional: a target without `contract infer` omits it.
   */
  readonly databaseCapabilitiesProvided?: (schema: SqlSchemaIRNode) => readonly string[];
  /**
   * Classifies a diff-tree node's `nodeKind` into its framework-neutral
   * {@link DiffSubjectGranularity} — the target owns the full node vocabulary
   * that appears in its diff tree (its own kinds plus the relational kinds it
   * delegates to), so it is the one place that can resolve this. The family
   * verdict calls it inline per issue (never stamping the result); the
   * framework aggregate's unclaimed-elements sweep reaches the same
   * classifier via the family instance's `classifySubjectGranularity`
   * capability.
   */
  readonly classifySubjectGranularity: (nodeKind: string) => DiffSubjectGranularity;
  /**
   * Classifies a diff-tree node's `nodeKind` into its storage `entityKind` —
   * the same vocabulary the contract storage's `entries` dictionary keys use
   * (e.g. `'table'`). Sibling of `classifySubjectGranularity`, resolved the
   * same way: the target owns the full node vocabulary, so it is the one
   * place that can resolve this. `undefined` for a node kind with no
   * storage entity of its own (a column, an index, …). The framework
   * aggregate's unclaimed-elements sweep reaches this via the family
   * instance's `classifyEntityKind` capability, so it never hardcodes a
   * family entity kind.
   */
  readonly classifyEntityKind: (nodeKind: string) => string | undefined;
  /** The operations of one recorded migration that change who can read or write rows; the family instance's `accessChangesOf` delegates here. */
  readonly accessChangesOf: (
    operations: readonly MigrationPlanOperation[],
  ) => readonly MigrationAccessChange[];
  /** Reads the operations of an `ops.json` in this target's format, refusing a key the format does not define. The runner, the statement preview and the checks of a recorded path read through it; the commands that only list migrations do not. */
  readonly readOperations: SqlOperationsReader<TTargetDetails>;
  createPlanner(adapter: SqlControlAdapter<TTargetId>): SqlMigrationPlanner<TTargetDetails>;
  createRunner(family: SqlControlFamilyInstance): SqlMigrationRunner<TTargetDetails>;
}
