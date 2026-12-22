import type { DataType } from '@internal/framework-components/codec';
import type { RuntimeExtensionDescriptor } from '@internal/framework-components/execution';
import { sqliteDataTypes } from '@internal/target-sqlite/data-types';
import sqliteRuntimeTargetDescriptor from '@internal/target-sqlite/runtime';
import { describe, expect, it } from 'vitest';
import sqliteRuntimeAdapterDescriptor from '../src/exports/runtime';

function extensionDeclaring(
  id: string,
  dataTypes: readonly DataType[],
): RuntimeExtensionDescriptor<'sql', 'sqlite'> {
  return {
    kind: 'extension',
    id,
    version: '0.0.1',
    familyId: 'sql',
    targetId: 'sqlite',
    dataTypes,
    create() {
      return { familyId: 'sql', targetId: 'sqlite' };
    },
  };
}

function createRuntimeAdapter(extensions: readonly RuntimeExtensionDescriptor<'sql', 'sqlite'>[]) {
  return sqliteRuntimeAdapterDescriptor.create({
    target: sqliteRuntimeTargetDescriptor,
    adapter: sqliteRuntimeAdapterDescriptor,
    driver: undefined,
    extensions,
  });
}

describe('the SQLite runtime adapter descriptor', () => {
  const [targetDataType] = sqliteDataTypes;
  if (targetDataType === undefined) {
    throw new Error('the SQLite target declares no data types');
  }

  it('creates an adapter for a stack whose components declare distinct data types', () => {
    expect(createRuntimeAdapter([extensionDeclaring('no-data-types', [])]).profile.target).toBe(
      'sqlite',
    );
  });

  it('refuses a stack in which an extension declares a data type the target declares', () => {
    expect(() => createRuntimeAdapter([extensionDeclaring('duplicate', [targetDataType])])).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DATA_TYPE_DUPLICATE',
        message: `Duplicate data type "${targetDataType.id}". Component "duplicate" conflicts with "sqlite". Each data type has exactly one owner across the composed stack.`,
      }),
    );
  });
});
