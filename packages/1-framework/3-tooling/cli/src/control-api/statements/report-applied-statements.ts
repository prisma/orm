import type { ContractWithDomain } from '@internal/contract/types';
import {
  type AppliedMigrationStatement,
  describeMigrationStatement,
  type MigrationStatementJson,
  type MigrationSubjectJson,
  migrationStatementJson,
  migrationSubjectJson,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';
import { type ConsentedSubject, consentDescription } from './plan-questions';

/** A delete or allow statement in JSON output: the subject whose data or access it consents to. */
export interface ConsentStatementJson {
  readonly kind: NonExhaustive<'delete' | 'allow'>;
  readonly subject: MigrationSubjectJson;
}

/**
 * A statement a plan applied, as the CLI reports it: its verb, the statement as JSON output writes
 * it, the positions of its operations in the result's `operations`, and its description.
 */
export type AppliedStatementReport = NonExhaustive<
  | {
      readonly verb: Exclude<ResolvedMigrationStatement['kind'], FutureCase>;
      readonly statement: MigrationStatementJson;
      readonly operationIndexes: readonly number[];
      /** The statement in domain names, for example `rename model "Profile" to "User"` or `convert field "User.age"`. */
      readonly description: string;
    }
  | {
      readonly verb: 'delete' | 'allow';
      readonly statement: ConsentStatementJson;
      readonly operationIndexes: readonly number[];
      /** The statement as its question named the subject, for example `delete model "Legacy"`. */
      readonly description: string;
    },
  'verb',
  'operationIndexes' | 'description'
>;

function reportedVerb(statement: ResolvedMigrationStatement) {
  switch (statement.kind) {
    case 'rename':
    case 'convert':
    case 'backfill':
      return statement.kind;
    default: {
      const later: FutureCase = statement.kind;
      throw new InvariantError(`A plan applied a statement of kind "${later}".`);
    }
  }
}

/**
 * `operationOffset` is the number of operations the result lists before the plan that applied the
 * statements, so that each position indexes the result's `operations`.
 */
export function reportAppliedStatements(
  applied: readonly AppliedMigrationStatement[],
  fromContract: ContractWithDomain | null,
  contract: ContractWithDomain,
  operationOffset: number,
): readonly AppliedStatementReport[] {
  return applied.map((entry) => ({
    verb: reportedVerb(entry.statement),
    statement: migrationStatementJson(entry.statement),
    operationIndexes: entry.operationIndexes.map((index) => operationOffset + index),
    description: describeMigrationStatement(entry.statement, fromContract ?? contract, contract),
  }));
}

/** A delete or allow statement a plan applied, with the positions of the operations it consented to. */
export function reportConsentStatement(
  consented: ConsentedSubject,
  operationIndexes: readonly number[],
): AppliedStatementReport {
  return {
    verb: consented.verb,
    statement: { kind: consented.verb, subject: migrationSubjectJson(consented.subject) },
    operationIndexes,
    description: consentDescription(
      consented.verb,
      consented.subject,
      consented.text,
      consented.loss,
    ),
  };
}
