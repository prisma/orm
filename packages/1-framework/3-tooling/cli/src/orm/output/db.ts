import type { OperationPreview } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import type { ChangedStorageEntity } from '../../control-api/operations/changed-storage-entities';
import type { AppliedStatementReport } from '../../control-api/statements/report-applied-statements';
import type { TemporaryValueReport } from '../../control-api/statements/temporary-values';
import type {
  MigratePathDecision,
  MigrateSuccess,
  PerSpaceExecutionEntry,
} from '../../control-api/types';
import type { MigrationCommandResult, PlannedSubjectJson } from '../../utils/formatters/migrations';
import {
  migrationEndsOf,
  migrationOutput,
  openSet,
  operationOf,
  operationOutput,
  type PreviewOutput,
  policyDifferenceOf,
  policyDifferenceOutput,
  previewOutput,
  type TargetOutput,
  targetOutput,
} from './shapes';

const hashesOutput = type({ storageHash: 'string', 'profileHash?': 'string' });

/** A ref a run moved, or would move: its name and the storage hash it names after the run. */
const movedRefOutput = type({ name: 'string', hash: 'string' });

const perSpaceOutput = type({
  spaceId: 'string',
  kind: openSet(['app', 'extension']),
  operations: operationOutput.array(),
  'signature?': { storageHash: 'string' },
});
type PerSpaceOutput = typeof perSpaceOutput.infer;

const runModeOutput = type
  .enumerated('plan', 'apply')
  .describe('`plan`: nothing was applied (--dry-run). `apply`: the run changed the database');

/** Where a contract names something: every key optional, since each kind of subject has its own. */
const coordinateOutput = type({
  'namespaceId?': 'string',
  'model?': 'string',
  'field?': 'string',
  'enum?': 'string',
  'member?': 'string',
  'valueObject?': 'string',
});

const subjectOutput = coordinateOutput.and({
  kind: openSet(['model', 'field', 'enumValue', 'valueObjectField', 'storage']),
  'name?': 'string',
});

const statementOutput = type({
  kind: openSet(['rename', 'convert', 'backfill', 'delete', 'allow']),
  'entity?': openSet(['namespace', 'model', 'field', 'enumValue', 'valueObjectField']),
  'from?': coordinateOutput,
  'to?': coordinateOutput,
  'field?': coordinateOutput,
  'model?': coordinateOutput,
  'subject?': subjectOutput,
});

const plannedSubjectOutput = type({
  operationIndex: 'number',
  subject: subjectOutput,
  text: type('string').describe('The subject as --delete or --allow takes it'),
  answered: 'boolean',
  'answeredBy?': { verb: type.enumerated('delete', 'allow'), text: 'string' },
  'removedNamespace?': 'string',
  'loss?': openSet(['drop', 'typeChange']),
});

/** The result `db init` and `db update` share; the fields marked as `db update`'s are absent from `db init`'s. */
const dbRunFields = {
  mode: runModeOutput,
  target: targetOutput,
  plan: {
    destination: hashesOutput,
    operations: operationOutput.array(),
    'preview?': previewOutput,
  },
  'execution?': { operationsPlanned: 'number', operationsExecuted: 'number' },
  'signature?': hashesOutput,
  'databasePoliciesUpdated?': policyDifferenceOutput.array(),
  'perSpace?': perSpaceOutput.array(),
  'advancedRef?': movedRefOutput,
  'plannedAdvanceRef?': movedRefOutput,
} as const;

export const dbInitOutput = type(dbRunFields);
export type DbInitOutput = typeof dbInitOutput.infer;

/** A storage entity that differs between two contracts. */
export const changedStorageEntityOutput = type({
  plane: type.enumerated('domain', 'storage'),
  'namespaceId?': 'string',
  entityKind: 'string',
  entityName: 'string',
});

/** A statement a plan applied, and the positions of its operations in the result's `operations`. */
export const appliedStatementOutput = type({
  verb: openSet(['rename', 'convert', 'backfill', 'delete', 'allow']),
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
  'permitted?': type.enumerated('dataLoss', 'accessWidening').array(),
  'removedNamespaces?': type({
    namespaceId: 'string',
    'answeredBy?': { verb: "'delete'", text: 'string' },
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
  'signatureHash?': type('string').describe(
    "The application space's storage hash the database is signed with after the run; in `apply` mode only",
  ),
  'perSpace?': perSpaceOutput.array(),
  'pathDecision?': {
    'from?': 'string',
    to: 'string',
    alternativeCount: 'number',
    'ref?': { name: 'string' },
    requiredInvariants: 'string[]',
    satisfiedInvariants: 'string[]',
    selectedPath: migrationOutput.and({ providedInvariants: 'string[]' }).array(),
  },
  'advancedRef?': movedRefOutput,
  'databasePoliciesUpdated?': policyDifferenceOutput.array(),
});
export type DbMigrateOutput = typeof dbMigrateOutput.infer;

const ifRef = (ref: { readonly name: string; readonly hash: string } | null | undefined) =>
  ref === null || ref === undefined ? undefined : { name: ref.name, hash: ref.hash };

/** The result of `db init` or `db update`, from what the run reports for its human output. */
export function dbRunOutputOf(
  result: MigrationCommandResult,
  target: TargetOutput,
): DbUpdateOutput {
  return {
    mode: result.mode,
    target,
    plan: {
      destination: hashesOf(result.plan.destination),
      operations: result.plan.operations.map(operationOf),
      ...ifDefined(
        'preview',
        result.plan.preview === undefined ? undefined : previewOf(result.plan.preview),
      ),
    },
    ...ifDefined('execution', result.execution === undefined ? undefined : { ...result.execution }),
    ...ifDefined(
      'signature',
      result.signature === undefined ? undefined : hashesOf(result.signature),
    ),
    ...ifDefined(
      'databasePoliciesUpdated',
      result.databasePoliciesUpdated?.map(policyDifferenceOf),
    ),
    ...ifDefined('perSpace', result.perSpace?.map(perSpaceOf)),
    ...ifDefined('advancedRef', ifRef(result.advancedRef)),
    ...ifDefined('plannedAdvanceRef', ifRef(result.plannedAdvanceRef)),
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
          removed.answeredBy === undefined ? undefined : { ...removed.answeredBy },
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
  return {
    verb: applied.verb,
    statement: statementOf(Object(Reflect.get(applied, 'statement'))),
    operationIndexes: [...applied.operationIndexes],
  };
}

export function temporaryValueOf(
  temporary: TemporaryValueReport,
): typeof temporaryValueOutput.infer {
  return { field: temporary.field, value: temporary.value };
}

function hashesOf(hashes: { readonly storageHash: string; readonly profileHash?: string }) {
  return { storageHash: hashes.storageHash, ...ifDefined('profileHash', hashes.profileHash) };
}

export function previewOf(preview: OperationPreview): PreviewOutput {
  return { statements: preview.statements.map(({ text, language }) => ({ text, language })) };
}

export function perSpaceOf(entry: PerSpaceExecutionEntry): PerSpaceOutput {
  return {
    spaceId: entry.spaceId,
    kind: entry.kind,
    operations: entry.operations.map(operationOf),
    ...ifDefined(
      'signature',
      entry.signature === undefined ? undefined : { storageHash: entry.signature.storageHash },
    ),
  };
}

type CoordinateOutput = typeof coordinateOutput.infer;
type SubjectOutput = typeof subjectOutput.infer;

function coordinateOf(coordinate: object): CoordinateOutput {
  const read = (key: string): string | undefined => {
    const value: unknown = Reflect.get(coordinate, key);
    return typeof value === 'string' ? value : undefined;
  };
  return {
    ...ifDefined('namespaceId', read('namespaceId')),
    ...ifDefined('model', read('model')),
    ...ifDefined('field', read('field')),
    ...ifDefined('enum', read('enum')),
    ...ifDefined('member', read('member')),
    ...ifDefined('valueObject', read('valueObject')),
  };
}

function subjectOf(subject: object): SubjectOutput {
  const name: unknown = Reflect.get(subject, 'name');
  return {
    kind: String(Reflect.get(subject, 'kind')),
    ...coordinateOf(subject),
    ...ifDefined('name', typeof name === 'string' ? name : undefined),
  };
}

function statementOf(statement: object): typeof statementOutput.infer {
  const coordinateAt = (key: string): CoordinateOutput | undefined => {
    const value: unknown = Reflect.get(statement, key);
    return typeof value === 'object' && value !== null ? coordinateOf(value) : undefined;
  };
  const entity: unknown = Reflect.get(statement, 'entity');
  const subject: unknown = Reflect.get(statement, 'subject');
  return {
    kind: String(Reflect.get(statement, 'kind')),
    ...ifDefined('entity', typeof entity === 'string' ? entity : undefined),
    ...ifDefined('from', coordinateAt('from')),
    ...ifDefined('to', coordinateAt('to')),
    ...ifDefined('field', coordinateAt('field')),
    ...ifDefined('model', coordinateAt('model')),
    ...ifDefined(
      'subject',
      typeof subject === 'object' && subject !== null ? subjectOf(subject) : undefined,
    ),
  };
}

function plannedSubjectOf(planned: PlannedSubjectJson): typeof plannedSubjectOutput.infer {
  return {
    operationIndex: planned.operationIndex,
    subject: subjectOf(planned.subject),
    text: planned.text,
    answered: planned.answered,
    ...ifDefined(
      'answeredBy',
      planned.answeredBy === undefined ? undefined : { ...planned.answeredBy },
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

export function dbMigrateApplyOutputOf(
  success: MigrateSuccess,
  advancedRef: { readonly name: string; readonly hash: string } | null,
): DbMigrateOutput {
  return {
    mode: 'apply',
    migrations: success.applied.map(migrateMigrationOf),
    signatureHash: success.signatureHash,
    perSpace: success.perSpace.map(perSpaceOf),
    ...ifDefined(
      'pathDecision',
      success.pathDecision === undefined ? undefined : pathDecisionOf(success.pathDecision),
    ),
    ...ifDefined('advancedRef', ifRef(advancedRef)),
    ...ifDefined(
      'databasePoliciesUpdated',
      success.databasePoliciesUpdated?.map(policyDifferenceOf),
    ),
  };
}
