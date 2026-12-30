import { ContractValidationError } from '@internal/contract/contract-validation-error';
import {
  errorContractDeserializationFailed,
  errorContractSnapshotMissing,
  MigrationToolsError,
} from '@internal/migration-tools/errors';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { mapContractAtError } from '../../src/control-api/operations/contract-at-errors';
import { contractValidationMeta } from '../../src/utils/contract-validation-meta';

const refusedDefaults = [{ namespaceId: 'public', table: 'Token', column: 'value' }];
const refused = () => new ContractValidationError('refused', 'storage', { refusedDefaults });

describe('contractValidationMeta', () => {
  it('gives the meta of a contract the family refused to load', () => {
    expect(contractValidationMeta(refused())).toEqual({ refusedDefaults });
  });

  it('gives the refused defaults a snapshot that failed to load kept', () => {
    const snapshot = errorContractDeserializationFailed('/m/snapshots/x/contract.json', 'refused', {
      cause: refused(),
    });
    expect(contractValidationMeta(snapshot)).toEqual({ refusedDefaults });
  });

  it('gives nothing for another error', () => {
    expect({
      other: contractValidationMeta(structuredError('CONTRACT.DEFAULT_INVALID', 'x', { meta: {} })),
      plain: contractValidationMeta(new Error('x')),
    }).toEqual({ other: undefined, plain: undefined });
  });
});

describe('mapContractAtError on a snapshot the family refused', () => {
  it('reports the contract validation failure with the refused defaults', () => {
    const mapped = mapContractAtError(
      errorContractDeserializationFailed('/m/snapshots/x/contract.json', 'refused', {
        cause: refused(),
      }),
    );
    expect(mapped.ok ? undefined : mapped.failure).toMatchObject({
      code: 'CONTRACT.VALIDATION_FAILED',
      meta: { refusedDefaults },
    });
  });
});

describe('mapContractAtError on a missing snapshot', () => {
  it('gives the steps that write the snapshot again', () => {
    const missing = errorContractSnapshotMissing('sha256:abc', '/m/snapshots/abc/contract.json');
    const mapped = mapContractAtError(missing);
    expect(mapped.ok ? undefined : mapped.failure).toMatchObject({
      code: 'CLI.FILE_NOT_FOUND',
      nextActions: missing.nextActions,
    });
    expect(missing.nextActions).toHaveLength(4);
  });
});

describe('mapContractAtError on a graph node no migration package ends at', () => {
  it('keeps the advice of the error', () => {
    const nextActions = [
      {
        kind: 'user-choice',
        label: 'Provide a ref or hash that corresponds to an existing migration package',
      },
      {
        kind: 'run-command',
        label: 'Or see available migrations',
        command: '{bin} migration list',
      },
    ] as const;
    const mapped = mapContractAtError(
      new MigrationToolsError(
        'MIGRATION.BUNDLE_NOT_FOUND_FOR_GRAPH_NODE',
        'No migration bundle found',
        { why: 'No migration ends there.', nextActions },
      ),
    );
    expect(mapped.ok ? undefined : mapped.failure).toMatchObject({
      code: 'CLI.UNEXPECTED',
      why: 'No migration ends there.',
      nextActions,
    });
  });
});
