import { MigrationToolsError } from '@internal/migration-tools/errors';
import { ifDefined } from '@internal/utils/defined';
import { notOk, type Result } from '@internal/utils/result';
import { dirname, relative } from 'pathe';
import {
  CliStructuredError,
  errorContractValidationFailed,
  errorFileNotFound,
  errorSnapshotMissing,
  errorUnexpected,
} from '../../utils/cli-errors';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import { type SnapshotHead, snapshotRewriteAt } from '../../utils/next-actions';
import type { CliInvocation } from '../../utils/printed-command';

export function mapContractAtError(
  error: unknown,
  options?: {
    readonly artifactRole?: 'from' | 'to';
    /** The space whose head the snapshot is at, when it is: a command writes that snapshot again once it is deleted. */
    readonly atHeadOf?: SnapshotHead;
    /** The command line whose `--config` and `--db` the advice repeats. */
    readonly invocation?: CliInvocation;
  },
): Result<never, CliStructuredError> {
  const rewrittenBy = (filePath: string) =>
    options?.atHeadOf === undefined || filePath === 'unknown'
      ? {}
      : {
          rewrittenBy: snapshotRewriteAt(
            options.atHeadOf,
            relative(process.cwd(), dirname(filePath)),
            options.invocation,
          ),
        };
  if (MigrationToolsError.is(error)) {
    switch (error.code) {
      case 'MIGRATION.REF_NOT_RESOLVABLE': {
        return notOk(
          errorSnapshotMissing(refNameOf(error.meta), {
            cause: error,
            invocation: options?.invocation,
          }),
        );
      }
      case 'MIGRATION.CONTRACT_DESERIALIZATION_FAILED': {
        const filePath =
          typeof error.meta?.['filePath'] === 'string' ? error.meta['filePath'] : 'unknown';
        const message =
          typeof error.meta?.['message'] === 'string' ? error.meta['message'] : error.message;
        const role = options?.artifactRole ?? 'from';
        return notOk(
          errorContractValidationFailed(
            `${role === 'to' ? 'Target' : 'Predecessor'} contract at ${filePath} failed to deserialize: ${message}`,
            {
              where: { path: filePath },
              cause: error,
              meta: contractValidationMeta(error),
              artifact: 'snapshot',
              ...rewrittenBy(filePath),
            },
          ),
        );
      }
      case 'MIGRATION.INVALID_JSON': {
        const filePath =
          typeof error.meta?.['filePath'] === 'string' ? error.meta['filePath'] : 'unknown';
        const message =
          typeof error.meta?.['parseError'] === 'string' ? error.meta['parseError'] : error.message;
        const role = options?.artifactRole ?? 'from';
        return notOk(
          errorContractValidationFailed(
            role === 'to'
              ? `Target contract at ${filePath} failed to deserialize: ${message}`
              : `Predecessor contract at ${filePath} failed to deserialize: ${message}`,
            {
              where: { path: filePath },
              cause: error,
              artifact: 'snapshot',
              ...rewrittenBy(filePath),
            },
          ),
        );
      }
      case 'MIGRATION.BUNDLE_NOT_FOUND_FOR_GRAPH_NODE':
        return notOk(
          errorUnexpected(error.message, {
            why: error.why,
            ...ifDefined('fix', error.fix),
            ...ifDefined('nextActions', error.nextActions),
            cause: error,
          }),
        );
      case 'MIGRATION.CONTRACT_SNAPSHOT_MISSING': {
        const expectedPath =
          typeof error.meta?.['expectedPath'] === 'string'
            ? error.meta['expectedPath']
            : 'migrations/snapshots/';
        const role = options?.artifactRole ?? 'from';
        return notOk(
          errorFileNotFound(expectedPath, {
            why:
              role === 'to'
                ? `Target migration is missing its contract snapshot at ${expectedPath}`
                : `Predecessor migration is missing its contract snapshot at ${expectedPath}`,
            ...ifDefined('fix', error.fix),
            ...ifDefined('nextActions', error.nextActions),
            cause: error,
          }),
        );
      }
      default:
        return notOk(error);
    }
  }
  if (CliStructuredError.is(error)) {
    return notOk(error);
  }
  throw error;
}

function refNameOf(meta: Readonly<Record<string, unknown>> | undefined): string {
  const ref = meta?.['ref'];
  const name = typeof ref === 'object' && ref !== null ? Reflect.get(ref, 'name') : undefined;
  return typeof name === 'string' ? name : 'unknown';
}
