import { ifDefined } from '@internal/utils/defined';
import {
  type Diagnostic,
  isStructuredError,
  type NextAction,
  type StructuredError,
} from '@internal/utils/structured-error';
import { CliStructuredError } from './control';

// ============================================================================
// Runtime Errors (CONTRACT.*, MIGRATION.*)
// ============================================================================

/**
 * Contract marker not found in database.
 */
export function errorSignatureMissing(options?: { readonly why?: string }): CliStructuredError {
  return new CliStructuredError('CONTRACT.SIGNATURE_MISSING', 'Database not signed', {
    why: options?.why ?? 'No database signature (marker) found',
    fix: 'Run `{bin} db sign --db <url>` to sign the database',
    nextActions: [
      { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign --db <url>' },
    ],
  });
}

/**
 * Contract hash does not match database marker.
 */
export function errorHashMismatch(options?: {
  readonly why?: string;
  readonly expected?: string;
  readonly actual?: string;
}): CliStructuredError {
  return new CliStructuredError('CONTRACT.SIGNATURE_MISMATCH', 'Hash mismatch', {
    why: options?.why ?? 'Contract hash does not match database marker',
    fix: 'Migrate database or re-sign if intentional',
    ...(options?.expected !== undefined || options?.actual !== undefined
      ? {
          meta: {
            ...ifDefined('expected', options?.expected),
            ...ifDefined('actual', options?.actual),
          },
        }
      : {}),
  });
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
    fix: 'Align contract target and config target',
    meta: { expected, actual },
  });
}

/**
 * Marker row exists but column values fail schema validation. It carries no next action: the `db sign` that writes a fresh marker fails the same way until the row is deleted, so the fix, which says to do both, is the advice.
 */
export function errorSignatureRowCorrupt(options: {
  readonly why: string;
  readonly space: string;
  readonly signatureLocation: string;
  readonly cause?: unknown;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.SIGNATURE_ROW_CORRUPT',
    'Marker row is corrupt or incompatible',
    {
      why: options.why,
      fix: `The ${options.signatureLocation} row for space "${options.space}" contains invalid data. Where the database's change policy permits reconcile, delete the row, then run \`{bin} db sign --db <url>\` to write a fresh marker; where it does not, report the row to whoever owns the database.`,
      meta: { space: options.space },
      ...ifDefined('cause', options.cause),
    },
  );
}

/**
 * The database records policies that cannot be read. Deleting them would leave the database with the default policies, so the advice keeps them.
 */
export function errorDatabasePoliciesCorrupt(options: {
  readonly why: string;
  readonly databaseConfigLocation: string;
}): CliStructuredError {
  const advice = `Ask whoever owns this database to correct the policies recorded in ${options.databaseConfigLocation}.`;
  return new CliStructuredError(
    'CONTRACT.DATABASE_POLICIES_CORRUPT',
    "The database's policies cannot be read",
    {
      why: options.why,
      fix: `${advice} Do not delete them: the database would then read as having the default policies.`,
      nextActions: [{ kind: 'user-choice', label: advice }],
      meta: { databaseConfigLocation: options.databaseConfigLocation },
    },
  );
}

/**
 * The database's policies could not be read: the role may not read where they are recorded, or the read failed.
 */
export function errorDatabasePoliciesReadFailed(options: {
  readonly why: string;
  readonly databaseConfigLocation: string;
  /** What to change, when the caller knows why the read failed; otherwise the generic advice. */
  readonly fix?: string;
  readonly cause?: unknown;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.DATABASE_POLICIES_READ_FAILED',
    "Could not read the database's policies",
    {
      why: options.why,
      fix:
        options.fix ??
        `Could not read the database's policies from ${options.databaseConfigLocation}. Verify read permissions, connectivity, and locks, then retry.`,
      meta: { databaseConfigLocation: options.databaseConfigLocation },
      ...ifDefined('cause', options.cause),
    },
  );
}

/**
 * Driver-level failure while reading the contract marker table.
 */
export function errorSignatureReadFailed(options: {
  readonly why: string;
  readonly space: string;
  readonly signatureLocation: string;
  readonly cause?: unknown;
}): CliStructuredError {
  return new CliStructuredError(
    'CONTRACT.SIGNATURE_READ_FAILED',
    'Database error while reading contract marker',
    {
      why: options.why,
      fix: `Could not read marker at ${options.signatureLocation} for space "${options.space}". Verify read permissions, connectivity, and locks, then retry.`,
      meta: { space: options.space },
      ...ifDefined('cause', options.cause),
    },
  );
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
 * Database marker is required but not found.
 * Used by commands that require a pre-existing marker as a precondition.
 */
export function errorMarkerRequired(options?: {
  readonly why?: string;
  readonly fix?: string;
  readonly nextActions?: readonly NextAction[];
}): CliStructuredError {
  return new CliStructuredError('CONTRACT.MARKER_REQUIRED', 'Database must be signed first', {
    why: options?.why ?? 'No database signature (marker) found',
    fix: options?.fix ?? 'Run `{bin} db init` first to sign the database',
    nextActions: options?.nextActions ?? [
      { kind: 'run-command', label: 'Sign the database', command: '{bin} db init' },
    ],
  });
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
    readonly diagnostics?: readonly Diagnostic[];
    readonly meta?: Record<string, unknown>;
    readonly cause?: unknown;
  },
): CliStructuredError {
  return new CliStructuredError(code, summary, {
    ...ifDefined('why', options?.why),
    ...ifDefined('fix', options?.fix),
    ...ifDefined('diagnostics', options?.diagnostics),
    ...ifDefined('meta', options?.meta),
    ...ifDefined('cause', options?.cause),
  });
}
