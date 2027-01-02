import {
  failedPrecheckWhy,
  migrationRunnerFailure,
  type SchemaDiffIssue,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { ifDefined } from '@internal/utils/defined';
import type { RunnerFailureFacts } from '../../src/control-api/types';
import { dbInitRunnerFailureError } from '../../src/utils/db-init-failure';
import { dbUpdateRunnerFailureError } from '../../src/utils/db-update-failure';
import { migrateRunnerFailureError } from '../../src/utils/migrate-failure';
import type { CliInvocation } from '../../src/utils/printed-command';
import type { FailedMigrationOnDisk } from '../../src/utils/runner-failure-advice';
import { originOf, reference, toEmitted } from './plan-origins';

/** A failed migration as a test states it: its directory, the contract it starts from, and its extension space. */
export interface WrittenMigration {
  readonly directory: string;
  readonly from: string;
  readonly extensionSpaceId?: string;
}

/** The failed migration as `db migrate` hands it to the advice, replanned from where it started. */
export function onDisk(written: WrittenMigration): FailedMigrationOnDisk {
  const { from, ...rest } = written;
  return { ...rest, replanFrom: reference(from === EMPTY_CONTRACT_HASH ? '@empty' : from) };
}

/** A runner failure and the facts its advice names, as the advice tests state them. */
interface AdviceInput extends Omit<RunnerFailureFacts, 'failedMigration'> {
  readonly summary: string;
  readonly why: string | undefined;
  readonly failedMigration?: WrittenMigration;
  readonly schemaIssues?: readonly SchemaDiffIssue[];
  readonly planFrom?: string;
  readonly conflicts?: undefined;
  /** Whether the database is as it was before the failed apply; the SQL runners say it is. */
  readonly databaseUnchanged?: boolean | undefined;
}

/** The failure as a runner builds it: it explains a failed precheck it has no other words for. */
function runnerFailureOf(input: AdviceInput) {
  const precheck = input.failedPrecheck;
  return migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', input.summary, {
    why:
      input.why ??
      (precheck === undefined
        ? undefined
        : failedPrecheckWhy({
            operationId: precheck.operationId,
            phase: 'precheck',
            description: precheck.description,
          })),
    meta: {
      ...ifDefined('schemaIssues', input.schemaIssues),
      ...ifDefined(
        'databaseUnchanged',
        'databaseUnchanged' in input ? input.databaseUnchanged : true,
      ),
    },
  });
}

function factsOf(input: AdviceInput): RunnerFailureFacts {
  return {
    ...ifDefined('failedTypeChange', input.failedTypeChange),
    ...ifDefined('rowsWithoutValue', input.rowsWithoutValue),
    ...ifDefined('failedPrecheck', input.failedPrecheck),
  };
}

export function migrateError(input: AdviceInput, invocation: CliInvocation, signPermitted = true) {
  return migrateRunnerFailureError(
    runnerFailureOf(input),
    factsOf(input),
    input.failedMigration === undefined ? undefined : onDisk(input.failedMigration),
    invocation,
    signPermitted,
  );
}

export function dbUpdateError(input: AdviceInput, invocation: CliInvocation) {
  return dbUpdateRunnerFailureError(runnerFailureOf(input), factsOf(input), {
    migrationPlan: toEmitted(originOf(input.planFrom)),
    invocation,
  });
}

export function dbInitError(input: AdviceInput, invocation: CliInvocation) {
  return dbInitRunnerFailureError(runnerFailureOf(input), factsOf(input), {
    invocation,
    familyInfersContract: false,
    signatureState: 'first-contract',
    hasMigrationsOrDbRef: false,
  });
}
