import { ifDefined } from '@internal/utils/defined';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import type { CliStructuredError } from '../../utils/cli-errors';
import { runCommandAction } from '../../utils/next-actions';
import {
  adoptFirstAction,
  type CliInvocation,
  cliCommand,
  dbMigrateTo,
  quotedInvariants,
} from '../../utils/printed-command';
import {
  type ContractSignatureOutsideGraph,
  errorSignatureOutsideGraph,
} from '../../utils/signature-not-in-graph';

/**
 * One condition `migration status` found while still delivering its full answer, as an envelope diagnostic.
 *
 * None is an `error`: the run answered the question the user asked and flags something to look at. That is also
 * what keeps exit 0 legal: the engine refuses a severity-`error` diagnostic on a run that exits 0.
 */
export type StatusFinding = Diagnostic;

export function contractUnreadableFinding(
  reason: string,
  invocation: CliInvocation | undefined,
): StatusFinding {
  const message = `Could not read contract: ${reason}`;
  const emit = cliCommand(invocation, 'contract emit');
  return {
    code: 'CONTRACT.UNREADABLE',
    severity: 'warn',
    summary: message,
    why: 'The status tree falls back to the on-disk migration graph when the emitted contract cannot be read.',
    nextActions: [runCommandAction('Regenerate the contract', emit)],
  };
}

/**
 * The database has no contract signature and migrations are left to apply: `adoptFirst` says why `db migrate`
 * fits it only when it is empty, and how to adopt it when it is not. An `info`, since a new empty
 * database is in this state too.
 */
export function signatureMissingFinding(adoptFirst: string): StatusFinding {
  const message = 'Database not signed';
  return {
    code: 'CONTRACT.SIGNATURE_MISSING',
    severity: 'info',
    summary: message,
    why: 'No contract signature is found in the database, and the application has migrations left to apply.',
    nextActions: [adoptFirstAction(adoptFirst)],
  };
}

/**
 * The signature of a space names no contract in the migration graph, in the words and with the advice `db migrate` gives
 * for it. When the policies cannot be read, it recommends no command that changes the database, since the policy might
 * forbid it; its `why` says so when it has no other advice to give.
 */
export function signatureNotInGraphFinding(found: ContractSignatureOutsideGraph): StatusFinding {
  const error = errorSignatureOutsideGraph(found);
  const nextActions = error.nextActions ?? [];
  const why =
    nextActions.length === 0 && error.fix !== undefined ? `${error.why} ${error.fix}` : error.why;
  return {
    code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    severity: 'warn',
    summary: error.message,
    ...ifDefined('why', why),
    nextActions,
    ...ifDefined('meta', error.meta),
  };
}

/** The policies the database records cannot be read, because they are not valid or the role may not read them; `migration status` reports it and goes on. */
export function policiesUnreadableFinding(unreadable: CliStructuredError): StatusFinding {
  const code =
    unreadable.code === 'CONTRACT.DATABASE_POLICIES_READ_FAILED'
      ? 'CONTRACT.DATABASE_POLICIES_READ_FAILED'
      : 'CONTRACT.DATABASE_POLICIES_CORRUPT';
  return {
    code,
    severity: 'warn',
    summary: unreadable.message,
    ...ifDefined('why', unreadable.why),
    nextActions: unreadable.nextActions ?? [],
    ...ifDefined('meta', unreadable.meta),
  };
}

export function missingInvariantsFinding(inputs: {
  /** The invariants the target requires that the signature does not record. */
  readonly required: readonly string[];
  readonly refName: string | undefined;
  /** Whether a migration that provides one of them is pending and in the ledger, marked `pending, runs again`. */
  readonly runsAgain: boolean;
  readonly invocation: CliInvocation | undefined;
}): StatusFinding {
  const subject = inputs.refName === undefined ? 'The target' : `Ref \`${inputs.refName}\``;
  const migrate = dbMigrateTo(inputs.invocation, inputs.refName);
  const why = [
    `${subject} requires data changes that the database's contract signature does not record.`,
    `\`${migrate}\` runs the migrations that provide them, and the signature then records them.`,
    ...(inputs.runsAgain
      ? [
          'If a migration that provides one is marked `pending, runs again`, the ledger already records it as applied. It runs again because the signature does not record its data change.',
        ]
      : []),
  ].join(' ');
  return {
    code: 'MIGRATION.MISSING_INVARIANTS',
    severity: 'warn',
    summary: `The database's contract signature does not record data changes: ${quotedInvariants(inputs.required)}`,
    why,
    nextActions: [runCommandAction('Apply the migrations that provide them', migrate)],
    meta: {
      invariants: [...inputs.required],
      ...ifDefined('ref', inputs.refName === undefined ? undefined : { name: inputs.refName }),
    },
  };
}
