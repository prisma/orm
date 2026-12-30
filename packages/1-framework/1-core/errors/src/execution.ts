import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import {
  type Diagnostic,
  isStructuredError,
  type NextAction,
  type StructuredError,
} from '@internal/utils/structured-error';
import { adviceOr } from './advice-or';
import { CliStructuredError } from './control';
import { whyWithCause } from './why-with-cause';

// ============================================================================
// Runtime Errors (CONTRACT.*, MIGRATION.*)
// ============================================================================

/**
 * Contract signature not found in database.
 */
export function errorSignatureMissing(options?: {
  readonly why?: string;
  /** What to do, in place of the generic advice. */
  readonly nextActions?: readonly NextAction[];
}): CliStructuredError {
  return new CliStructuredError('CONTRACT.SIGNATURE_MISSING', 'Database not signed', {
    why: options?.why ?? 'The database has no contract signature',
    nextActions: options?.nextActions ?? [
      {
        kind: 'user-choice',
        label:
          'Sign the database with `{bin} db sign`, and the --db and --config that you gave, if any',
      },
    ],
  });
}

/**
 * The database is signed with a different contract than this one. Whoever raises it has not read the database's change policy, so a command that depends on the policy stands in the label of a choice: a program that runs the first `run-command` action must not change a database that forbids it.
 */
export function errorSignatureMismatch(options?: {
  readonly why?: string;
  readonly expected?: string;
  readonly actual?: string;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.SIGNATURE_MISMATCH',
    'The database is signed with a different contract',
    {
      why:
        options?.why ??
        "The database's contract signature records a different contract than this one: the database has not been brought to this contract, or this contract is older than the database's.",
      nextActions: [
        {
          kind: 'run-command',
          label: 'See whether migrations on disk lead to this contract',
          command: '{bin} migration status',
        },
        {
          kind: 'user-choice',
          label:
            "If migrations on disk lead to this contract and the database's change policy permits migrate, apply them with `{bin} db migrate`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "If this contract is the one the database should be at, no migration leads to it, and the database's change policy permits reconcile, change the database to it with `{bin} db update`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "If this contract is older than the database's, deploy the newer contract instead.",
        },
      ],
      ...(options?.expected !== undefined || options?.actual !== undefined
        ? {
            meta: {
              ...ifDefined('expected', options?.expected),
              ...ifDefined('actual', options?.actual),
            },
          }
        : {}),
    },
  );
}

/**
 * Contract target does not match config target.
 */
export function errorTargetMismatch(
  expected: string,
  actual: string,
  options?: {
    readonly why?: string;
  },
): CliStructuredError {
  return new CliStructuredError('CONTRACT.TARGET_MISMATCH', 'Target mismatch', {
    why:
      options?.why ??
      `Contract target does not match config target (expected: ${expected}, actual: ${actual})`,
    nextActions: [{ kind: 'user-choice', label: 'Align contract target and config target' }],
    meta: { expected, actual },
  });
}

/**
 * Signature row exists but column values fail schema validation. The `db sign` that writes a fresh signature fails the same way until the row is deleted, so the action that names it says to delete the row first. That action is a choice and not a `run-command`, because it depends on the database's change policy, which has not been read.
 */
export function errorSignatureRowCorrupt(options: {
  readonly why: string;
  readonly space: string;
  readonly signatureLocation: string;
  readonly cause?: unknown;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.SIGNATURE_ROW_CORRUPT',
    'Contract signature row is corrupt or incompatible',
    {
      why: whyWithCause(
        options.why,
        `The ${options.signatureLocation} row for space "${options.space}" contains invalid data.`,
      ),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            "Where the database's change policy permits reconcile, delete the row, then write a fresh signature with `{bin} db sign`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "Where the database's change policy does not permit reconcile, report the row to whoever owns the database.",
        },
      ],
      meta: { spaceId: options.space },
      ...ifDefined('cause', options.cause),
    },
  );
}

/**
 * The database records policies that are not valid. Deleting them would leave the database with the default policies, so the advice keeps them.
 */
export function errorDatabasePoliciesCorrupt(options: {
  readonly why: string;
  readonly databaseConfigLocation: string;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.DATABASE_POLICIES_CORRUPT',
    "The database's policies are not valid",
    {
      why: options.why,
      nextActions: [
        {
          kind: 'user-choice',
          label: `Ask whoever owns this database to correct the policies recorded in ${options.databaseConfigLocation}. Do not delete them: the database would then read as having the default policies.`,
        },
      ],
      meta: { databaseConfigLocation: options.databaseConfigLocation },
    },
  );
}

/** The `why` of a failed read, followed by `failure`, which names what could not be read. Without `failure` when the caller gives its own advice: such a caller knows the cause and names the place in its own `why`. */
function readFailureWhy(
  options: {
    readonly why: string;
    readonly fix?: string;
    readonly nextActions?: readonly NextAction[];
  },
  failure: string,
): string {
  return options.fix === undefined && options.nextActions === undefined
    ? whyWithCause(options.why, failure)
    : options.why;
}

const READ_AGAIN: readonly NextAction[] = [
  {
    kind: 'user-choice',
    label: 'Verify read permissions, connectivity, and locks, then retry.',
  },
];

/**
 * The database's policies could not be read: the role may not read where they are recorded, or the read failed.
 */
export function errorDatabasePoliciesReadFailed(options: {
  readonly why: string;
  readonly databaseConfigLocation: string;
  /** What to change, when the caller knows why the read failed; otherwise the generic advice. */
  readonly fix?: string;
  /** What to change, as typed steps. Like `fix`, it replaces the generic advice; a caller can give either or both. */
  readonly nextActions?: readonly NextAction[];
  readonly cause?: unknown;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.DATABASE_POLICIES_READ_FAILED',
    "Could not read the database's policies",
    {
      why: readFailureWhy(
        options,
        `Could not read the database's policies from ${options.databaseConfigLocation}.`,
      ),
      ...adviceOr(options, READ_AGAIN),
      meta: { databaseConfigLocation: options.databaseConfigLocation },
      ...ifDefined('cause', options.cause),
    },
  );
}

/**
 * The contract signature could not be read: the role may not read where it is recorded, or the read failed.
 */
export function errorSignatureReadFailed(options: {
  readonly why: string;
  readonly space: string;
  readonly signatureLocation: string;
  /** What to change, when the caller knows why the read failed; otherwise the generic advice. */
  readonly fix?: string;
  /** What to change, as typed steps. Like `fix`, it replaces the generic advice; a caller can give either or both. */
  readonly nextActions?: readonly NextAction[];
  readonly cause?: unknown;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.SIGNATURE_READ_FAILED',
    'Could not read the contract signature',
    {
      why: readFailureWhy(
        options,
        `Could not read the contract signature at ${options.signatureLocation} for space "${options.space}".`,
      ),
      ...adviceOr(options, READ_AGAIN),
      meta: { spaceId: options.space },
      ...ifDefined('cause', options.cause),
    },
  );
}

/**
 * The ledger of applied migrations could not be read: the role may not read where it is recorded, or the read failed. `space` is undefined for a read of every space's ledger.
 */
export function errorLedgerReadFailed(options: {
  readonly why: string;
  readonly space: string | undefined;
  readonly ledgerLocation: string;
  /** What to change, when the caller knows why the read failed; otherwise the generic advice. */
  readonly fix?: string;
  /** What to change, as typed steps. Like `fix`, it replaces the generic advice; a caller can give either or both. */
  readonly nextActions?: readonly NextAction[];
  readonly cause?: unknown;
}): CliStructuredError {
  const where =
    options.space === undefined
      ? options.ledgerLocation
      : `${options.ledgerLocation} for space "${options.space}"`;
  return new CliStructuredError(
    'CONTRACT.LEDGER_READ_FAILED',
    'Could not read the ledger of applied migrations',
    {
      why: readFailureWhy(options, `Could not read the ledger at ${where}.`),
      ...adviceOr(options, READ_AGAIN),
      meta: { ...ifDefined('spaceId', options.space) },
      ...ifDefined('cause', options.cause),
    },
  );
}

export async function withLedgerReadErrorHandling<T>(
  operation: () => Promise<T>,
  context: { readonly space: string | undefined; readonly ledgerLocation: string },
): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (CliStructuredError.is(err) || isDriverError(err) || isInvariantError(err)) {
      throw err;
    }
    throw errorLedgerReadFailed({
      why: err instanceof Error ? err.message : String(err),
      ...context,
      cause: err,
    });
  }
}

function isDriverError(err: unknown): boolean {
  return isStructuredError(err) && err.code.startsWith('DRIVER.');
}

function isSignatureRowCorruptError(err: unknown): err is StructuredError {
  return isStructuredError(err) && err.code === 'CONTRACT.SIGNATURE_ROW_CORRUPT';
}

export function rethrowSignatureReadError(
  err: unknown,
  context: { readonly space: string; readonly signatureLocation: string },
): never {
  if (CliStructuredError.is(err) || isDriverError(err)) {
    throw err;
  }
  if (isSignatureRowCorruptError(err)) {
    throw errorSignatureRowCorrupt({
      why: err.message,
      space: context.space,
      signatureLocation: context.signatureLocation,
      cause: err,
    });
  }
  const message = err instanceof Error ? err.message : String(err);
  throw errorSignatureReadFailed({
    why: message,
    space: context.space,
    signatureLocation: context.signatureLocation,
    cause: err,
  });
}

export async function withSignatureReadErrorHandling<T>(
  operation: () => Promise<T>,
  context: { readonly space: string; readonly signatureLocation: string },
): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    rethrowSignatureReadError(err, context);
  }
}

export function parseSignatureRowSafely<T>(
  row: unknown,
  parse: (value: unknown) => T,
  context: { readonly space: string; readonly signatureLocation: string },
): T {
  try {
    return parse(row);
  } catch (err) {
    rethrowSignatureReadError(err, context);
  }
}

/**
 * Generic runtime error carrying a caller-provided dotted code.
 */
export function errorRuntime(
  code: `${string}.${string}`,
  summary: string,
  options?: {
    readonly why?: string;
    readonly fix?: string;
    readonly nextActions?: readonly NextAction[];
    readonly diagnostics?: readonly Diagnostic[];
    readonly meta?: Record<string, unknown>;
    readonly cause?: unknown;
  },
): CliStructuredError {
  return new CliStructuredError(code, summary, {
    ...ifDefined('why', options?.why),
    ...ifDefined('fix', options?.fix),
    ...ifDefined('nextActions', options?.nextActions),
    ...ifDefined('diagnostics', options?.diagnostics),
    ...ifDefined('meta', options?.meta),
    ...ifDefined('cause', options?.cause),
  });
}
