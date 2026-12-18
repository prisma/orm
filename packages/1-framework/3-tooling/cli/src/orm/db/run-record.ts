import {
  type MigrationPlannerConflict,
  migrationStatementJson,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { CliStructuredError, type Diagnostic } from '@prisma/cli-engine/protocol';
import { plannerConflictCode } from '../../utils/planner-conflict-code';
import { migrationStatementOf } from '../output/db';

const statementOf = (statement: Parameters<typeof migrationStatementJson>[0]) =>
  migrationStatementOf(migrationStatementJson(statement));

/**
 * What the planner of the `targetId` target flagged without refusing to plan it, as a `warn` diagnostic whose code is
 * the warning's `kind`, the documented code its target writes there. Its `meta` carries the warning's data: when set
 * `refusedOperationClass`, `refusedStatement` and `leaveOut`, each statement written as `appliedStatements` writes it.
 */
export function plannerWarningDiagnostic(
  targetId: string,
  warning: MigrationPlannerConflict,
): Diagnostic {
  return {
    code: plannerConflictCode(warning.kind, targetId, 'warning'),
    severity: 'warn',
    summary: warning.summary,
    ...ifDefined('why', warning.why),
    nextActions: [],
    meta: {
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
 * What a run records while it runs, to report on its result or on its error: the planner's warnings it hands to
 * `onPlannerWarnings`, any other finding `add` records, and whether it brought the Prisma contract space up to date
 * (`onPrismaContractSpaceApplied`). A successful run reports the findings on its envelope. `failure` gives a failed
 * run's error the findings and, when Prisma changed its own records, `prismaContractSpaceApplied: true` in its meta,
 * keeping its code, so `--json` says both either way.
 */
export function createRunRecord() {
  let plannerWarnings: {
    readonly targetId: string;
    readonly warnings: readonly MigrationPlannerConflict[];
  } = {
    targetId: '',
    warnings: [],
  };
  let prismaContractSpaceApplied = false;
  const found: Diagnostic[] = [];
  const diagnostics = (): readonly Diagnostic[] => [
    ...found,
    ...plannerWarnings.warnings.map((warning) =>
      plannerWarningDiagnostic(plannerWarnings.targetId, warning),
    ),
  ];
  return {
    /** The listener for the warnings of the planner of the `targetId` target. */
    onPlannerWarnings:
      (targetId: string) =>
      (warnings: readonly MigrationPlannerConflict[]): void => {
        plannerWarnings = { targetId, warnings };
      },
    add: (diagnostic: Diagnostic): void => {
      found.push(diagnostic);
    },
    onPrismaContractSpaceApplied: (): void => {
      prismaContractSpaceApplied = true;
    },
    diagnostics,
    /** The run's error, carrying what the run found before it failed, the findings `keep` accepts. */
    failure: (
      error: CliStructuredError,
      keep: (finding: Diagnostic) => boolean = () => true,
    ): CliStructuredError => {
      const findings = diagnostics().filter(keep);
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
