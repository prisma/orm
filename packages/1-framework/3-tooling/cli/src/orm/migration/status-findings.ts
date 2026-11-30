import type { ChangeStrategy } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import type { StatusDiagnosticJson } from '../../commands/json/schemas';
import type { CliStructuredError } from '../../utils/cli-errors';
import { chooseAction, runCommandAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand, cliSubcommand } from '../../utils/printed-command';

/**
 * One condition `migration status` found while still delivering its full
 * answer. Each is recorded twice: in the `--json` document's `diagnostics`
 * array, whose shape is the published contract, and as an engine diagnostic on
 * the completed envelope.
 *
 * None is an `error`: the run answered the question the user asked and flags
 * something to look at. That is also what keeps exit 0 legal: the engine
 * refuses a severity-`error` diagnostic on a run that exits 0.
 */
export interface StatusFinding {
  readonly document: StatusDiagnosticJson;
  readonly diagnostic: Diagnostic;
}

/** A ref or migration `migration status` leaves out because its file cannot be read; see `unreadableFileDiagnostics`. */
export function unreadableFileFinding(diagnostic: Diagnostic): StatusFinding {
  return {
    document: {
      code:
        diagnostic.code === 'MIGRATION.CHECK_REF_UNREADABLE'
          ? 'MIGRATION.CHECK_REF_UNREADABLE'
          : 'MIGRATION.CHECK_PACKAGE_UNLOADABLE',
      severity: 'warn',
      message: diagnostic.summary,
      hints: (diagnostic.nextActions ?? []).map((action) =>
        action.kind === 'run-command' ? `${action.label}: ${action.command}` : action.label,
      ),
    },
    diagnostic,
  };
}

export function contractUnreadableFinding(
  reason: string,
  invocation: CliInvocation | undefined,
): StatusFinding {
  const message = `Could not read contract: ${reason}`;
  const emit = cliCommand(invocation, 'contract emit');
  return {
    document: {
      code: 'CONTRACT.UNREADABLE',
      severity: 'warn',
      message,
      hints: [`Run '${cliSubcommand(invocation, 'contract emit')}' to generate a valid contract`],
    },
    diagnostic: {
      code: 'CONTRACT.UNREADABLE',
      severity: 'warn',
      summary: message,
      why: 'The status tree falls back to the on-disk migration graph when the emitted contract cannot be read.',
      nextActions: [runCommandAction('Regenerate the contract', emit)],
    },
  };
}

/**
 * The database has no contract signature and migrations are left to apply: `adoptFirst` says why `db migrate`
 * fits it only when it is empty, and how to adopt it when it is not. An `info`, since a new empty
 * database is in this state too.
 */
/** `hint` is `adoptFirst` without `{bin}`, which the engine fills in only for next actions. */
export function signatureMissingFinding(adoptFirst: string, hint: string): StatusFinding {
  const message = 'Database not signed';
  return {
    document: {
      code: 'CONTRACT.SIGNATURE_MISSING',
      severity: 'info',
      message,
      hints: [hint],
    },
    diagnostic: {
      code: 'CONTRACT.SIGNATURE_MISSING',
      severity: 'info',
      summary: message,
      why: 'No contract signature is found in the database, and the application has migrations left to apply.',
      nextActions: [chooseAction(adoptFirst)],
    },
  };
}

const AUTHOR_MIGRATIONS_BACK =
  "This database's change policy permits only migrations: author migrations that bring it back onto the migration graph, commit them, and deploy again";

/**
 * The signature of `space` names no contract in the migration graph. The advice follows the database's
 * change policy `change`; when the policies cannot be read (`undefined`), it recommends no command,
 * since the policy might forbid it.
 */
export function signatureNotInGraphFinding(
  space: string,
  change: readonly ChangeStrategy[] | undefined,
  invocation: CliInvocation | undefined,
): StatusFinding {
  const message = `Database was updated outside the migration system (contract signature for space "${space}" does not match any migration)`;
  const why =
    'The contract signature the database carries names no contract in the on-disk migration graph.';
  if (change === undefined) {
    return {
      document: {
        code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        severity: 'warn',
        message,
        hints: [POLICIES_FIRST],
      },
      diagnostic: {
        code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        severity: 'warn',
        summary: message,
        why: `${why} ${POLICIES_FIRST}.`,
        meta: { spaceId: space },
        nextActions: [],
      },
    };
  }
  const reconciles = change.includes('reconcile');
  const sign = cliCommand(invocation, 'db sign');
  const update = cliCommand(invocation, 'db update');
  const hints = reconciles
    ? [
        `Run '${cliSubcommand(invocation, 'db sign')}' to overwrite the contract signature if the database already matches the contract`,
        `Run '${cliSubcommand(invocation, 'db update')}' to push the current contract to the database`,
      ]
    : [AUTHOR_MIGRATIONS_BACK];
  return {
    document: { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH', severity: 'warn', message, hints },
    diagnostic: {
      code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      severity: 'warn',
      summary: message,
      why,
      meta: { spaceId: space, change: [...change] },
      nextActions: reconciles
        ? [
            runCommandAction(
              'Overwrite the contract signature if the database already matches the contract',
              sign,
            ),
            runCommandAction('Or push the current contract to the database', update),
          ]
        : [chooseAction(AUTHOR_MIGRATIONS_BACK)],
    },
  };
}

const POLICIES_FIRST =
  "The database's change policy cannot be read, so the way back onto the graph cannot be chosen: have whoever owns the database make its policies readable first";

/** The policies the database records cannot be read, because they are not valid or the role may not read them; `migration status` reports it and goes on. */
export function policiesUnreadableFinding(unreadable: CliStructuredError): StatusFinding {
  const message = `${unreadable.message}: ${unreadable.why ?? ''}`;
  const code =
    unreadable.code === 'CONTRACT.DATABASE_POLICIES_READ_FAILED'
      ? 'CONTRACT.DATABASE_POLICIES_READ_FAILED'
      : 'CONTRACT.DATABASE_POLICIES_CORRUPT';
  return {
    document: {
      code,
      severity: 'warn',
      message,
      hints: unreadable.fix === undefined ? [] : [unreadable.fix],
    },
    diagnostic: {
      code,
      severity: 'warn',
      summary: unreadable.message,
      ...ifDefined('why', unreadable.why),
      nextActions: unreadable.nextActions ?? [],
      ...ifDefined('meta', unreadable.meta),
    },
  };
}

export function missingInvariantsFinding(inputs: {
  readonly missing: readonly string[];
  readonly refName: string | undefined;
  readonly invocation: CliInvocation | undefined;
}): StatusFinding {
  const message = `missing invariant(s): ${inputs.missing.join(', ')}`;
  return {
    document: {
      code: 'MIGRATION.MISSING_INVARIANTS',
      severity: 'warn',
      ...ifDefined('ref', inputs.refName),
      invariants: [...inputs.missing],
      message,
    },
    diagnostic: {
      code: 'MIGRATION.MISSING_INVARIANTS',
      severity: 'warn',
      summary: message,
      why:
        inputs.refName === undefined
          ? "The database's contract signature does not carry every invariant the target requires."
          : `The database's contract signature does not carry every invariant \`${inputs.refName}\` requires.`,
      nextActions: [
        runCommandAction(
          'Apply the migrations that provide them',
          cliCommand(inputs.invocation, 'db migrate'),
        ),
      ],
      meta: { invariants: [...inputs.missing], ...ifDefined('ref', inputs.refName) },
    },
  };
}
