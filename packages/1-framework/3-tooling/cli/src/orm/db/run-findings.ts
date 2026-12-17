import {
  type MigrationPlannerConflict,
  migrationStatementJson,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { CliStructuredError, type Diagnostic } from '@prisma/cli-engine/protocol';
import { migrationStatementOf } from '../output/db';

const statementOf = (statement: Parameters<typeof migrationStatementJson>[0]) =>
  migrationStatementOf(migrationStatementJson(statement));

/**
 * What the planner flagged without refusing to plan it, as a `warn` diagnostic. Its `meta` carries the warning's
 * data: `kind`, and when set `refusedOperationClass`, `refusedStatement` and `leaveOut`, each statement written as
 * `appliedStatements` writes it.
 */
export function plannerWarningDiagnostic(warning: MigrationPlannerConflict): Diagnostic {
  return {
    code: 'MIGRATION.PLANNER_WARNING',
    severity: 'warn',
    summary: warning.summary,
    ...ifDefined('why', warning.why),
    nextActions: [],
    meta: {
      kind: warning.kind,
      ...ifDefined('refusedOperationClass', warning.refusedOperationClass),
      ...ifDefined(
        'refusedStatement',
        warning.refusedStatement === undefined ? undefined : statementOf(warning.refusedStatement),
      ),
      ...ifDefined('leaveOut', warning.leaveOut?.map(statementOf)),
    },
  };
}

/**
 * Collects what a run finds while it runs: the planner's warnings it hands to `onPlannerWarnings`, any other
 * finding `add` records, and whether it brought the Prisma contract space up to date first. A successful run reports
 * the findings on its envelope, and a failed one attaches them to its error, with `prismaContractSpaceApplied: true`
 * in the error's meta when it changed Prisma's own records, so `--json` carries them either way.
 */
export function runFindingsCollector() {
  let plannerWarnings: readonly MigrationPlannerConflict[] = [];
  let prismaContractSpaceApplied = false;
  const found: Diagnostic[] = [];
  const diagnostics = (): readonly Diagnostic[] => [
    ...found,
    ...plannerWarnings.map(plannerWarningDiagnostic),
  ];
  return {
    onPlannerWarnings: (warnings: readonly MigrationPlannerConflict[]): void => {
      plannerWarnings = warnings;
    },
    add: (diagnostic: Diagnostic): void => {
      found.push(diagnostic);
    },
    onPrismaContractSpaceApplied: (): void => {
      prismaContractSpaceApplied = true;
    },
    diagnostics,
    /** The run's error, carrying what the run found before it failed. */
    failure: (error: CliStructuredError): CliStructuredError => {
      const findings = diagnostics();
      if (findings.length === 0 && !prismaContractSpaceApplied) return error;
      const meta = prismaContractSpaceApplied
        ? { ...error.meta, prismaContractSpaceApplied: true }
        : error.meta;
      return new CliStructuredError(error.code, error.message, {
        severity: error.severity,
        nextActions: error.nextActions,
        diagnostics: [...error.diagnostics, ...findings],
        ...ifDefined('why', error.why),
        ...ifDefined('where', error.where),
        ...ifDefined('meta', meta),
        ...ifDefined('docsUrl', error.docsUrl),
        cause: error,
      });
    },
  };
}
