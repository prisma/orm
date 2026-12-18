import {
  DATA_PROTECTION_KEYS,
  type EnumValueCoordinateJson,
  type FieldCoordinateJson,
  type MigrationDataLossKind,
  type MigrationStatementJson,
  type MigrationSubjectJson,
  type ModelCoordinateJson,
  type OperationPreview,
  type ValueObjectFieldCoordinateJson,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { FutureCase } from '@internal/utils/types';
import { type } from 'arktype';
import type { ChangedStorageEntity } from '../../control-api/operations/changed-storage-entities';
import type {
  AppliedStatementReport,
  ConsentStatementJson,
} from '../../control-api/statements/report-applied-statements';
import type { TemporaryValueReport } from '../../control-api/statements/temporary-values';
import type {
  MigratePathDecision,
  MigrateSuccess,
  PerSpaceExecutionEntry,
} from '../../control-api/types';
import type { MigrationCommandResult, PlannedSubjectJson } from '../../utils/formatters/migrations';
import {
  everyValueOf,
  type KnownCases,
  leftoverSignatureOutput,
  leftoverSignaturesOf,
  migrationEndsOf,
  migrationOutput,
  openSet,
  operationOf,
  operationOutput,
  type PreviewOutput,
  policyDifferenceOf,
  policyDifferenceOutput,
  previewOutput,
  signatureNotRemovedOutput,
  signaturesNotRemovedOf,
  type TargetOutput,
  targetOutput,
} from './shapes';

/** The contract signature a database holds for a space: the storage hash of its contract, and its profile hash when known. */
export const signatureOutput = type({ storageHash: 'string', 'profileHash?': 'string' });
type SignatureOutput = typeof signatureOutput.infer;

/** A ref a run moved, or in `plan` mode would move: its name and the storage hash it names after the run. */
const advancedRefOutput = type({ name: 'string', hash: 'string' }).describe(
  'The ref the run moves: in `apply` mode it was moved, in `plan` mode it would be',
);

const SPACE_KINDS = everyValueOf<KnownCases<PerSpaceExecutionEntry['kind']>>()([
  'app',
  'extension',
]);

const perSpaceOutput = type({
  spaceId: 'string',
  kind: openSet(SPACE_KINDS),
  operations: operationOutput.array(),
  'signature?': signatureOutput.describe(
    'The signature the space holds after the run; in `apply` mode only',
  ),
});
type PerSpaceOutput = typeof perSpaceOutput.infer;

const RUN_MODES = everyValueOf<MigrationCommandResult['mode']>()(['plan', 'apply']);

const runModeOutput = type
  .enumerated(...RUN_MODES)
  .describe('`plan`: nothing was applied (--dry-run). `apply`: the run changed the database');

type CoordinateJson =
  | ModelCoordinateJson
  | FieldCoordinateJson
  | EnumValueCoordinateJson
  | ValueObjectFieldCoordinateJson;

type KeysOf<T> = T extends unknown ? keyof T : never;

/**
 * A record of every key in `Source` when `Source` and `Output` are the same set of keys. When they differ it
 * demands the keys only one side has, so the record's literal fails typecheck and names them.
 */
type KeysOfBoth<Source extends PropertyKey, Output extends PropertyKey> = [Source] extends [Output]
  ? [Output] extends [Source]
    ? Record<Source, true>
    : { readonly onlyInOutput: Exclude<Output, Source> }
  : { readonly onlyInSource: Exclude<Source, Output> };

/** Where a contract names something: every key optional, since each kind of coordinate has its own. */
const coordinateOutput = type({
  'namespaceId?': 'string',
  'model?': 'string',
  'field?': 'string',
  'enum?': 'string',
  'member?': 'string',
  'valueObject?': 'string',
});
type CoordinateOutput = typeof coordinateOutput.infer;

/**
 * The keys of a coordinate. Typed on both the framework's keys and the output's, so a key added to either side
 * fails typecheck until both list it. `coordinateOf` copies exactly the keys listed here.
 */
export const COORDINATE_KEYS: KeysOfBoth<KeysOf<CoordinateJson>, keyof CoordinateOutput> = {
  namespaceId: true,
  model: true,
  field: true,
  enum: true,
  member: true,
  valueObject: true,
};

const SUBJECT_KINDS = everyValueOf<KnownCases<MigrationSubjectJson['kind']>>()([
  'model',
  'field',
  'enumValue',
  'valueObjectField',
  'storage',
]);

const subjectOutput = coordinateOutput.and({
  kind: openSet(SUBJECT_KINDS),
  'name?': type('string').describe('The name the database knows a `storage` subject by'),
});
type SubjectOutput = typeof subjectOutput.infer;

/** The keys of a subject, typed on both sides as {@link COORDINATE_KEYS} is. `subjectOf` copies exactly the keys listed here. */
export const SUBJECT_KEYS: KeysOfBoth<KeysOf<MigrationSubjectJson>, keyof SubjectOutput> = {
  ...COORDINATE_KEYS,
  kind: true,
  name: true,
};

const STATEMENT_KINDS = everyValueOf<
  KnownCases<MigrationStatementJson['kind'] | ConsentStatementJson['kind']>
>()(['rename', 'convert', 'backfill', 'delete', 'allow']);

const STATEMENT_ENTITIES = everyValueOf<KnownCases<MigrationStatementJson['entity']>>()([
  'namespace',
  'model',
  'field',
  'enumValue',
  'valueObjectField',
]);

const statementOutput = type({
  kind: openSet(STATEMENT_KINDS),
  'entity?': openSet(STATEMENT_ENTITIES),
  'fromCoordinate?': coordinateOutput.describe('What a rename renames, in the origin contract'),
  'toCoordinate?': coordinateOutput.describe('What a rename names it, in the destination contract'),
  'coordinate?': coordinateOutput.describe('What a convert or backfill statement names'),
  'subject?': subjectOutput.describe('What a delete or allow statement consents to'),
});
type StatementOutput = typeof statementOutput.infer;

/**
 * Which output key carries each key a framework statement may have. A key the framework adds fails typecheck
 * here until it is mapped, and so does an output key no framework key fills; the mappers below then need a
 * branch that writes it.
 */
export const STATEMENT_KEYS = {
  kind: 'kind',
  entity: 'entity',
  from: 'fromCoordinate',
  to: 'toCoordinate',
  field: 'coordinate',
  model: 'coordinate',
  subject: 'subject',
} as const satisfies Record<
  KeysOf<MigrationStatementJson | ConsentStatementJson>,
  keyof StatementOutput
>;

/** Every output key of a statement, each the target of some framework key in {@link STATEMENT_KEYS}. */
export const STATEMENT_OUTPUT_KEYS: KeysOfBoth<
  keyof StatementOutput,
  (typeof STATEMENT_KEYS)[keyof typeof STATEMENT_KEYS]
> = {
  kind: true,
  entity: true,
  fromCoordinate: true,
  toCoordinate: true,
  coordinate: true,
  subject: true,
};

const CONSENT_VERBS = everyValueOf<NonNullable<PlannedSubjectJson['answeredBy']>['verb']>()([
  'delete',
  'allow',
]);

const LOSS_KINDS = everyValueOf<KnownCases<MigrationDataLossKind>>()(['drop', 'typeChange']);

const flagArgumentOutput = type('string').describe('The subject as --delete or --allow takes it');

const plannedSubjectOutput = type({
  operationIndex: 'number',
  subject: subjectOutput,
  argument: flagArgumentOutput,
  answered: 'boolean',
  'answeredBy?': {
    verb: type.enumerated(...CONSENT_VERBS),
    argument: flagArgumentOutput,
  },
  'removedNamespace?': 'string',
  'loss?': openSet(LOSS_KINDS),
});

/** The result `db init` and `db update` share; the fields marked as `db update`'s are absent from `db init`'s. */
const dbRunFields = {
  mode: runModeOutput,
  target: targetOutput,
  to: type('string').describe('The storage hash the plan ends at'),
  operations: operationOutput.array(),
  'preview?': previewOutput,
  'execution?': { operationsPlanned: 'number', operationsExecuted: 'number' },
  'signature?': signatureOutput.describe(
    "The application space's signature after the run; in `apply` mode only",
  ),
  'databasePoliciesUpdated?': policyDifferenceOutput.array(),
  'perSpace?': perSpaceOutput.array(),
  'advancedRef?': advancedRefOutput,
  'removedSignatures?': leftoverSignatureOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has that the run removed; in `apply` mode only',
    ),
  'signaturesNotRemoved?': signatureNotRemovedOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has that the run was to remove and did not; the next command that writes signatures removes them. In `apply` mode only',
    ),
  'signaturesToRemove?': leftoverSignatureOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has that an apply would remove; in `plan` mode only',
    ),
} as const;

export const dbInitOutput = type(dbRunFields);
export type DbInitOutput = typeof dbInitOutput.infer;

const STORAGE_PLANES = everyValueOf<ChangedStorageEntity['plane']>()(['domain', 'storage']);

/** A storage entity that differs between two contracts. */
export const changedStorageEntityOutput = type({
  plane: type.enumerated(...STORAGE_PLANES),
  'namespaceId?': 'string',
  entityKind: 'string',
  entityName: 'string',
});

/** A statement a plan applied, and the positions of its operations in the result's `operations`. */
export const appliedStatementOutput = type({
  statement: statementOutput,
  operationIndexes: 'number[]',
});

/** A new required field whose existing rows get a temporary value, as the target writes it. */
export const temporaryValueOutput = type({ field: 'string', value: 'string' });

export const dbUpdateOutput = type({
  ...dbRunFields,
  'changedStorageEntities?': changedStorageEntityOutput.array(),
  'appliedStatements?': appliedStatementOutput.array(),
  'temporaryValues?': temporaryValueOutput.array(),
  'dataLoss?': plannedSubjectOutput.array(),
  'accessChanges?': plannedSubjectOutput.array(),
  'permitted?': type.enumerated(...DATA_PROTECTION_KEYS).array(),
  'removedNamespaces?': type({
    namespaceId: 'string',
    'answeredBy?': { verb: "'delete'", argument: flagArgumentOutput },
  }).array(),
  'addedNamespaces?': 'string[]',
});
export type DbUpdateOutput = typeof dbUpdateOutput.infer;

const migrateMigrationOutput = migrationOutput.and({
  spaceId: 'string',
  'operationsExecuted?': type('number').describe('In `apply` mode only'),
});

export const dbMigrateOutput = type({
  mode: runModeOutput,
  migrations: migrateMigrationOutput.array(),
  'signature?': signatureOutput.describe(
    "The application space's signature after the run; in `apply` mode only",
  ),
  perSpace: perSpaceOutput.array(),
  'pathDecision?': {
    'from?': 'string',
    to: 'string',
    alternativeCount: 'number',
    'ref?': { name: 'string' },
    requiredInvariants: 'string[]',
    satisfiedInvariants: 'string[]',
    selectedPath: migrationOutput.and({ providedInvariants: 'string[]' }).array(),
  },
  'advancedRef?': advancedRefOutput,
  'databasePoliciesUpdated?': policyDifferenceOutput.array(),
  'removedSignatures?': leftoverSignatureOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has that the run removed; in `apply` mode only',
    ),
  'signaturesNotRemoved?': signatureNotRemovedOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has that the run was to remove and did not; the next command that writes signatures removes them. In `apply` mode only',
    ),
  'signaturesToRemove?': leftoverSignatureOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has that an apply would remove; in `plan` mode, when the dry run read the database',
    ),
});
export type DbMigrateOutput = typeof dbMigrateOutput.infer;

const refOf = (ref: { readonly name: string; readonly hash: string } | null | undefined) =>
  ref === null || ref === undefined ? undefined : { name: ref.name, hash: ref.hash };

function signatureOf(hashes: {
  readonly storageHash: string;
  readonly profileHash?: string;
}): SignatureOutput {
  return { storageHash: hashes.storageHash, ...ifDefined('profileHash', hashes.profileHash) };
}

/** The result of `db init` or `db update`, from what the run reports for its human output. */
export function dbRunOutputOf(
  result: MigrationCommandResult,
  target: TargetOutput,
): DbUpdateOutput {
  return {
    mode: result.mode,
    target,
    to: result.plan.destination.storageHash,
    operations: result.plan.operations.map(operationOf),
    ...ifDefined(
      'preview',
      result.plan.preview === undefined ? undefined : previewOf(result.plan.preview),
    ),
    ...ifDefined('execution', result.execution === undefined ? undefined : { ...result.execution }),
    ...ifDefined(
      'signature',
      result.signature === undefined ? undefined : signatureOf(result.signature),
    ),
    ...ifDefined(
      'databasePoliciesUpdated',
      result.databasePoliciesUpdated?.map(policyDifferenceOf),
    ),
    ...ifDefined('perSpace', result.perSpace?.map(perSpaceOf)),
    ...ifDefined('advancedRef', refOf(result.advancedRef ?? result.plannedAdvanceRef)),
    ...ifDefined('removedSignatures', leftoverSignaturesOf(result.removedSignatures)),
    ...ifDefined('signaturesNotRemoved', signaturesNotRemovedOf(result.signaturesNotRemoved)),
    ...ifDefined('signaturesToRemove', leftoverSignaturesOf(result.signaturesToRemove)),
    ...ifDefined(
      'changedStorageEntities',
      result.changedStorageEntities?.map(changedStorageEntityOf),
    ),
    ...ifDefined('appliedStatements', result.appliedStatements?.map(appliedStatementOf)),
    ...ifDefined('temporaryValues', result.temporaryValues?.map(temporaryValueOf)),
    ...ifDefined('dataLoss', result.dataLoss?.map(plannedSubjectOf)),
    ...ifDefined('accessChanges', result.accessChanges?.map(plannedSubjectOf)),
    ...ifDefined('permitted', result.permitted === undefined ? undefined : [...result.permitted]),
    ...ifDefined(
      'removedNamespaces',
      result.removedNamespaces?.map((removed) => ({
        namespaceId: removed.namespaceId,
        ...ifDefined(
          'answeredBy',
          removed.answeredBy === undefined
            ? undefined
            : { verb: removed.answeredBy.verb, argument: removed.answeredBy.text },
        ),
      })),
    ),
    ...ifDefined(
      'addedNamespaces',
      result.addedNamespaces === undefined ? undefined : [...result.addedNamespaces],
    ),
  };
}

export function changedStorageEntityOf(
  entity: ChangedStorageEntity,
): typeof changedStorageEntityOutput.infer {
  return {
    plane: entity.plane,
    ...ifDefined('namespaceId', entity.namespaceId),
    entityKind: entity.entityKind,
    entityName: entity.entityName,
  };
}

export function appliedStatementOf(
  applied: AppliedStatementReport,
): typeof appliedStatementOutput.infer {
  const operationIndexes = [...applied.operationIndexes];
  switch (applied.verb) {
    case 'rename':
    case 'convert':
    case 'backfill':
      return { statement: migrationStatementOf(applied.statement), operationIndexes };
    case 'delete':
    case 'allow':
      return { statement: consentStatementOf(applied.statement), operationIndexes };
    default: {
      const later: FutureCase = applied.verb;
      return { statement: { kind: later }, operationIndexes };
    }
  }
}

export function temporaryValueOf(
  temporary: TemporaryValueReport,
): typeof temporaryValueOutput.infer {
  return { field: temporary.field, value: temporary.value };
}

export function previewOf(preview: OperationPreview): PreviewOutput {
  return {
    statements: preview.statements.map(({ text, language }) => ({ body: text, language })),
  };
}

export function perSpaceOf(entry: PerSpaceExecutionEntry): PerSpaceOutput {
  return {
    spaceId: entry.spaceId,
    kind: entry.kind,
    operations: entry.operations.map(operationOf),
    ...ifDefined(
      'signature',
      entry.signature === undefined ? undefined : signatureOf(entry.signature),
    ),
  };
}

/** Each key of `keys` whose value in `source` is a string, so a key the record lists is always copied when present. */
function copiedKeys<K extends string>(
  source: object,
  keys: Readonly<Record<K, true>>,
): { [P in K]?: string } {
  const copied: { [P in K]?: string } = {};
  for (const key of blindCast<readonly K[], 'Object.keys of a record keyed by K'>(
    Object.keys(keys),
  )) {
    const value: unknown = Reflect.get(source, key);
    if (typeof value === 'string') copied[key] = value;
  }
  return copied;
}

function coordinateOf(
  coordinate: CoordinateJson | { readonly namespaceId: string },
): CoordinateOutput {
  return copiedKeys(coordinate, COORDINATE_KEYS);
}

function subjectOf(subject: MigrationSubjectJson): SubjectOutput {
  return { ...copiedKeys(subject, SUBJECT_KEYS), kind: subject.kind };
}

/**
 * A statement as the result writes it. Coordinates get names of their own (`fromCoordinate`, `coordinate`),
 * since `from`, `to`, `field` and `model` name strings elsewhere in the same result.
 */
export function migrationStatementOf(statement: MigrationStatementJson): StatementOutput {
  switch (statement.kind) {
    case 'rename':
      switch (statement.entity) {
        case 'namespace':
        case 'model':
        case 'field':
        case 'enumValue':
        case 'valueObjectField':
          return {
            kind: statement.kind,
            entity: statement.entity,
            fromCoordinate: coordinateOf(statement.from),
            toCoordinate: coordinateOf(statement.to),
          };
        default: {
          const later: FutureCase = statement.entity;
          return { kind: statement.kind, entity: later };
        }
      }
    case 'convert':
    case 'backfill':
      switch (statement.entity) {
        case 'field':
        case 'valueObjectField':
          return {
            kind: statement.kind,
            entity: statement.entity,
            coordinate: coordinateOf(statement.field),
          };
        case 'model':
          return {
            kind: statement.kind,
            entity: statement.entity,
            coordinate: coordinateOf(statement.model),
          };
        default: {
          const later: FutureCase = statement.entity;
          return { kind: statement.kind, entity: later };
        }
      }
    default: {
      const later: FutureCase = statement.kind;
      return { kind: later, entity: statement.entity };
    }
  }
}

function consentStatementOf(statement: ConsentStatementJson): StatementOutput {
  return { kind: statement.kind, subject: subjectOf(statement.subject) };
}

function plannedSubjectOf(planned: PlannedSubjectJson): typeof plannedSubjectOutput.infer {
  return {
    operationIndex: planned.operationIndex,
    subject: subjectOf(planned.subject),
    argument: planned.text,
    answered: planned.answered,
    ...ifDefined(
      'answeredBy',
      planned.answeredBy === undefined
        ? undefined
        : { verb: planned.answeredBy.verb, argument: planned.answeredBy.text },
    ),
    ...ifDefined('removedNamespace', planned.removedNamespace),
    ...ifDefined('loss', planned.loss),
  };
}

function migrationFromHash(from: string): string | undefined {
  return from === EMPTY_CONTRACT_HASH ? undefined : from;
}

/** A migration `db migrate` runs or would run: `from` is left out when it starts from the empty contract. */
export function migrateMigrationOf(migration: {
  readonly spaceId: string;
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from: string;
  readonly to: string;
  readonly operationsExecuted?: number;
}): DbMigrateOutput['migrations'][number] {
  return {
    spaceId: migration.spaceId,
    ...migrationEndsOf({ ...migration, from: migrationFromHash(migration.from) ?? null }),
    ...ifDefined('operationsExecuted', migration.operationsExecuted),
  };
}

export function pathDecisionOf(
  decision: MigratePathDecision,
): NonNullable<DbMigrateOutput['pathDecision']> {
  return {
    ...ifDefined('from', migrationFromHash(decision.fromHash)),
    to: decision.toHash,
    alternativeCount: decision.alternativeCount,
    ...ifDefined('ref', decision.refName === undefined ? undefined : { name: decision.refName }),
    requiredInvariants: [...decision.requiredInvariants],
    satisfiedInvariants: [...decision.satisfiedInvariants],
    selectedPath: decision.selectedPath.map((step) => ({
      ...migrationEndsOf({ ...step, from: migrationFromHash(step.from) ?? null }),
      providedInvariants: [...step.invariants],
    })),
  };
}

/** What `db migrate` ran, or with --dry-run would run: the parts both modes share. */
export function dbMigrateOutputOf(inputs: {
  readonly mode: DbMigrateOutput['mode'];
  readonly migrations: readonly Parameters<typeof migrateMigrationOf>[0][];
  readonly perSpace: readonly PerSpaceExecutionEntry[];
  readonly pathDecision: MigratePathDecision | undefined;
  readonly advancedRef: { readonly name: string; readonly hash: string } | null | undefined;
  readonly signatureHash?: string;
  readonly databasePoliciesUpdated?: MigrateSuccess['databasePoliciesUpdated'];
  readonly removedSignatures?: MigrateSuccess['removedSignatures'];
  readonly signaturesNotRemoved?: MigrateSuccess['signaturesNotRemoved'];
  readonly signaturesToRemove?: MigrateSuccess['removedSignatures'];
}): DbMigrateOutput {
  return {
    mode: inputs.mode,
    migrations: inputs.migrations.map(migrateMigrationOf),
    ...ifDefined(
      'signature',
      inputs.signatureHash === undefined ? undefined : { storageHash: inputs.signatureHash },
    ),
    perSpace: inputs.perSpace.map(perSpaceOf),
    ...ifDefined(
      'pathDecision',
      inputs.pathDecision === undefined ? undefined : pathDecisionOf(inputs.pathDecision),
    ),
    ...ifDefined('advancedRef', refOf(inputs.advancedRef)),
    ...ifDefined(
      'databasePoliciesUpdated',
      inputs.databasePoliciesUpdated?.map(policyDifferenceOf),
    ),
    ...ifDefined('removedSignatures', leftoverSignaturesOf(inputs.removedSignatures)),
    ...ifDefined('signaturesNotRemoved', signaturesNotRemovedOf(inputs.signaturesNotRemoved)),
    ...ifDefined('signaturesToRemove', leftoverSignaturesOf(inputs.signaturesToRemove)),
  };
}

export function dbMigrateApplyOutputOf(
  success: MigrateSuccess,
  advancedRef: { readonly name: string; readonly hash: string } | null,
): DbMigrateOutput {
  return dbMigrateOutputOf({
    mode: 'apply',
    migrations: success.applied,
    perSpace: success.perSpace,
    pathDecision: success.pathDecision,
    advancedRef,
    signatureHash: success.signature.storageHash,
    databasePoliciesUpdated: success.databasePoliciesUpdated,
    removedSignatures: success.removedSignatures,
    signaturesNotRemoved: success.signaturesNotRemoved,
  });
}
