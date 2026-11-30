import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { CliStructuredError } from '../src/control';
import {
  errorDatabasePoliciesCorrupt,
  errorDatabasePoliciesReadFailed,
  errorHashMismatch,
  errorMarkerRequired,
  errorRuntime,
  errorSignatureMissing,
  errorSignatureReadFailed,
  errorSignatureRowCorrupt,
  errorTargetMismatch,
  parseSignatureRowSafely,
  rethrowSignatureReadError,
  withSignatureReadErrorHandling,
} from '../src/execution';

describe('Runtime Errors', () => {
  it('errorSignatureMissing creates correct error', () => {
    const error = errorSignatureMissing();
    expect(error.code).toBe('CONTRACT.SIGNATURE_MISSING');
    expect(error.message).toBe('Database not signed');
  });

  it('errorSignatureMissing with custom why', () => {
    const error = errorSignatureMissing({ why: 'Custom reason' });
    expect(error.why).toBe('Custom reason');
  });

  it('errorHashMismatch creates correct error', () => {
    const error = errorHashMismatch();
    expect(error.code).toBe('CONTRACT.SIGNATURE_MISMATCH');
    expect(error.message).toBe('Hash mismatch');
  });

  it('errorHashMismatch with expected and actual', () => {
    const error = errorHashMismatch({ expected: 'hash1', actual: 'hash2' });
    expect(error.meta?.['expected']).toBe('hash1');
    expect(error.meta?.['actual']).toBe('hash2');
  });

  it('errorHashMismatch with expected only', () => {
    const error = errorHashMismatch({ expected: 'hash1' });
    expect(error.meta?.['expected']).toBe('hash1');
    expect(error.meta?.['actual']).toBeUndefined();
  });

  it('errorHashMismatch with actual only', () => {
    const error = errorHashMismatch({ actual: 'hash2' });
    expect(error.meta?.['expected']).toBeUndefined();
    expect(error.meta?.['actual']).toBe('hash2');
  });

  it('errorHashMismatch with custom why', () => {
    const error = errorHashMismatch({ why: 'Custom reason' });
    expect(error.why).toBe('Custom reason');
  });

  it('errorTargetMismatch creates correct error', () => {
    const error = errorTargetMismatch('postgres', 'mysql');
    expect(error.code).toBe('CONTRACT.TARGET_MISMATCH');
    expect(error.message).toBe('Target mismatch');
    expect(error.why).toContain('postgres');
    expect(error.why).toContain('mysql');
    expect(error.meta?.['expected']).toBe('postgres');
    expect(error.meta?.['actual']).toBe('mysql');
  });

  it('errorTargetMismatch with custom why', () => {
    const error = errorTargetMismatch('postgres', 'mysql', { why: 'Custom reason' });
    expect(error.why).toBe('Custom reason');
  });

  it('errorMarkerRequired creates correct error', () => {
    const error = errorMarkerRequired();
    expect(error.code).toBe('CONTRACT.MARKER_REQUIRED');
    expect(error.message).toBe('Database must be signed first');
  });

  it('errorMarkerRequired with custom why and fix', () => {
    const error = errorMarkerRequired({ why: 'Custom reason', fix: 'Custom fix' });
    expect(error.why).toBe('Custom reason');
    expect(error.fix).toBe('Custom fix');
  });

  it('errorRuntime carries the caller-provided code', () => {
    const error = errorRuntime('MIGRATION.SPACE_NOT_FOUND', 'Something failed');
    expect(error.code).toBe('MIGRATION.SPACE_NOT_FOUND');
    expect(error.message).toBe('Something failed');
    expect(error.why).toBeUndefined();
    expect(error.fix).toBeUndefined();
  });

  it('errorRuntime with all options', () => {
    const error = errorRuntime('CONTRACT.VERIFY_FAILED', 'Something failed', {
      why: 'Custom why',
      fix: 'Custom fix',
      meta: { key: 'value' },
    });
    expect(error.code).toBe('CONTRACT.VERIFY_FAILED');
    expect(error.why).toBe('Custom why');
    expect(error.fix).toBe('Custom fix');
    expect(error.meta).toEqual({ key: 'value' });
  });

  it('errorRuntime forwards cause', () => {
    const cause = new Error('underlying failure');
    const error = errorRuntime('DRIVER.CONNECTION_FAILED', 'Something failed', { cause });
    expect(error.cause).toBe(cause);
  });

  it('errorRuntime without cause leaves no own cause property', () => {
    const error = errorRuntime('DRIVER.CONNECTION_FAILED', 'Something failed');
    expect(Object.hasOwn(error, 'cause')).toBe(false);
  });

  it('errorDatabasePoliciesCorrupt names where the policies are recorded and keeps them', () => {
    const error = errorDatabasePoliciesCorrupt({
      why: 'The policies the database records are not a valid policy declaration',
      databaseConfigLocation: 'the table prisma.config',
    });
    expect({
      code: error.code,
      message: error.message,
      why: error.why,
      fix: error.fix,
      nextActions: error.nextActions,
      meta: error.meta,
    }).toEqual({
      code: 'CONTRACT.DATABASE_POLICIES_CORRUPT',
      message: "The database's policies cannot be read",
      why: 'The policies the database records are not a valid policy declaration',
      fix: 'Ask whoever owns this database to correct the policies recorded in the table prisma.config. Do not delete them: the database would then read as having the default policies.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Ask whoever owns this database to correct the policies recorded in the table prisma.config.',
        },
      ],
      meta: { databaseConfigLocation: 'the table prisma.config' },
    });
  });

  it('errorDatabasePoliciesReadFailed names where the policies are recorded and keeps the cause', () => {
    const cause = new Error('permission denied for table config');
    const error = errorDatabasePoliciesReadFailed({
      why: 'The role may not read the table prisma.config.',
      databaseConfigLocation: 'the table prisma.config',
      cause,
    });
    expect({
      code: error.code,
      message: error.message,
      why: error.why,
      fix: error.fix,
      meta: error.meta,
      cause: error.cause,
    }).toEqual({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
      message: "Could not read the database's policies",
      why: 'The role may not read the table prisma.config.',
      fix: "Could not read the database's policies from the table prisma.config. Verify read permissions, connectivity, and locks, then retry.",
      meta: { databaseConfigLocation: 'the table prisma.config' },
      cause,
    });
  });

  it('errorDatabasePoliciesReadFailed gives the fix its caller knows in place of the generic one', () => {
    const error = errorDatabasePoliciesReadFailed({
      why: 'The role that runs this command may not read the table prisma.config.',
      fix: 'Grant the role SELECT on the table prisma.config.',
      databaseConfigLocation: 'the table prisma.config',
    });
    expect({ fix: error.fix, nextActions: error.nextActions }).toEqual({
      fix: 'Grant the role SELECT on the table prisma.config.',
      nextActions: undefined,
    });
  });

  it('errorSignatureRowCorrupt creates CONTRACT.SIGNATURE_ROW_CORRUPT envelope', () => {
    const error = errorSignatureRowCorrupt({
      why: 'Invalid contract marker row: invariants must be string[]',
      space: 'app',
      signatureLocation: 'prisma_contract.marker',
    });
    expect(error.toEnvelope().code).toBe('CONTRACT.SIGNATURE_ROW_CORRUPT');
    expect(error.message).toBe('Marker row is corrupt or incompatible');
    expect(error.fix).toBe(
      'The prisma_contract.marker row for space "app" contains invalid data. Where the database\'s change policy permits reconcile, delete the row, then run `{bin} db sign --db <url>` to write a fresh marker; where it does not, report the row to whoever owns the database.',
    );
  });

  it('errorSignatureRowCorrupt offers neither --force nor --permit-policy-change', () => {
    const error = errorSignatureRowCorrupt({
      why: 'Invalid contract marker row: invariants must be string[]',
      space: 'app',
      signatureLocation: 'prisma.signatures',
    });
    expect(JSON.stringify(error.toEnvelope())).not.toMatch(/--force|--permit-policy-change/);
  });

  it('errorSignatureReadFailed creates CONTRACT.SIGNATURE_READ_FAILED envelope', () => {
    const error = errorSignatureReadFailed({
      why: 'permission denied for table marker',
      space: 'app',
      signatureLocation: 'prisma_contract.marker',
    });
    expect(error.toEnvelope().code).toBe('CONTRACT.SIGNATURE_READ_FAILED');
    expect(error.message).toBe('Database error while reading contract marker');
    expect(error.fix).toContain('space "app"');
    expect(error.fix).toContain('prisma_contract.marker');
    expect(error.meta).toEqual({ space: 'app' });
  });

  it('rethrowSignatureReadError maps a CONTRACT.SIGNATURE_ROW_CORRUPT error to the corrupt-row error, whatever its message', () => {
    const corrupt = structuredError('CONTRACT.SIGNATURE_ROW_CORRUPT', 'the marker is broken');

    expect(() =>
      rethrowSignatureReadError(corrupt, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
        why: 'the marker is broken',
        cause: corrupt,
      }),
    );
  });

  it('rethrowSignatureReadError reads a plain Error as a read failure, even when its message names a corrupt row', () => {
    const plain = new Error('Invalid contract marker row: core_hash must be string');

    expect(() =>
      rethrowSignatureReadError(plain, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.SIGNATURE_READ_FAILED', cause: plain }));
  });

  it('rethrowSignatureReadError maps driver failures to CONTRACT.SIGNATURE_READ_FAILED', () => {
    const invoke = () =>
      rethrowSignatureReadError(new Error('permission denied for table marker'), {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      });

    expect(invoke).toThrow(CliStructuredError);

    try {
      invoke();
    } catch (err) {
      expect(CliStructuredError.is(err)).toBe(true);
      if (CliStructuredError.is(err)) {
        expect(err.toEnvelope().code).toBe('CONTRACT.SIGNATURE_READ_FAILED');
        expect(err.meta).toEqual({ space: 'app' });
      }
    }
  });

  it('rethrowSignatureReadError preserves cause on the corrupt-row path', () => {
    const original = structuredError('CONTRACT.SIGNATURE_ROW_CORRUPT', 'core_hash must be string');
    expect(() =>
      rethrowSignatureReadError(original, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(expect.objectContaining({ cause: original }));
  });

  it('rethrowSignatureReadError preserves cause on the read-failed path', () => {
    const original = new Error('permission denied for table marker');
    expect(() =>
      rethrowSignatureReadError(original, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(expect.objectContaining({ cause: original }));
  });

  it('rethrowSignatureReadError rethrows existing CliStructuredError', () => {
    const existing = errorSignatureMissing();
    expect(() =>
      rethrowSignatureReadError(existing, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(existing);
  });

  it('rethrowSignatureReadError passes a DRIVER error through unchanged', () => {
    const driverError = Object.assign(new Error('Postgres driver is closed'), {
      code: 'DRIVER.NOT_CONNECTED',
      category: 'DRIVER',
      severity: 'error',
    });
    const invoke = () =>
      rethrowSignatureReadError(driverError, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      });

    expect(invoke).toThrow(
      expect.objectContaining({
        code: 'DRIVER.NOT_CONNECTED',
        category: 'DRIVER',
        message: 'Postgres driver is closed',
      }),
    );
    expect(invoke).not.toThrow(CliStructuredError);
  });

  it('withSignatureReadErrorHandling passes a DRIVER error through unchanged', async () => {
    const driverError = Object.assign(new Error('connection lost'), {
      code: 'DRIVER.NOT_CONNECTED',
      category: 'DRIVER',
    });

    await expect(
      withSignatureReadErrorHandling(
        async () => {
          throw driverError;
        },
        { space: 'app', signatureLocation: 'prisma_contract.marker' },
      ),
    ).rejects.toBe(driverError);
  });

  it('rethrowSignatureReadError passes a DRIVER-namespace structured error without a category through unchanged', () => {
    const closed = structuredError('DRIVER.NOT_CONNECTED', 'Runtime is closed');

    expect(() =>
      rethrowSignatureReadError(closed, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(closed);
  });

  it('rethrowSignatureReadError wraps a structured error outside the DRIVER namespace', () => {
    const other = structuredError('RUNTIME.ENCODE_FAILED', 'encode failed');

    expect(() =>
      rethrowSignatureReadError(other, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.SIGNATURE_READ_FAILED', cause: other }));
  });

  it('rethrowSignatureReadError wraps a plain Error', () => {
    const plain = new Error('socket reset');

    expect(() =>
      rethrowSignatureReadError(plain, {
        space: 'app',
        signatureLocation: 'prisma_contract.marker',
      }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.SIGNATURE_READ_FAILED', cause: plain }));
  });

  it('withSignatureReadErrorHandling wraps async query failures', async () => {
    await expect(
      withSignatureReadErrorHandling(
        async () => {
          throw new Error('connection reset');
        },
        { space: 'app', signatureLocation: 'prisma_contract.marker' },
      ),
    ).rejects.toMatchObject({ code: 'CONTRACT.SIGNATURE_READ_FAILED' });
  });

  it('parseSignatureRowSafely wraps parse failures', () => {
    expect(() =>
      parseSignatureRowSafely(
        {},
        () => {
          throw structuredError('CONTRACT.SIGNATURE_ROW_CORRUPT', 'invariants must be string[]');
        },
        { space: 'ext', signatureLocation: '_prisma_marker' },
      ),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.SIGNATURE_ROW_CORRUPT' }));
  });
});
