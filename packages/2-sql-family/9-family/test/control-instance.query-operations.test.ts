import type {
  ControlExtensionDescriptor,
  ControlFamilyDescriptor,
  ControlStack,
  ControlTargetDescriptor,
} from '@internal/framework-components/control';
import { createControlStack } from '@internal/framework-components/control';
import type { SqlOperationDescriptors } from '@internal/sql-operations';
import { describe, expect, it } from 'vitest';
import { createSqlFamilyInstance } from '../src/core/control-instance';

const impl = () => ({ returnType: { codecId: 'pg/float8@1', nullable: false } });

function stackWith(
  targetOperations: SqlOperationDescriptors,
  extensionOperations: SqlOperationDescriptors,
): ControlStack<'sql', 'postgres'> {
  return createControlStack({
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '0.0.1',
      create: (() => ({})) as unknown as ControlFamilyDescriptor<'sql'>['create'],
    } as unknown as ControlFamilyDescriptor<'sql'>,
    target: {
      kind: 'target',
      id: 'postgres',
      version: '0.0.1',
      familyId: 'sql',
      targetId: 'postgres',
      queryOperations: () => targetOperations,
      create: () => ({ familyId: 'sql', targetId: 'postgres' }),
    } as unknown as ControlTargetDescriptor<'sql', 'postgres'>,
    adapter: {
      kind: 'adapter',
      id: 'postgres',
      version: '0.0.1',
      familyId: 'sql',
      targetId: 'postgres',
      create: (() => ({ familyId: 'sql', targetId: 'postgres' })) as unknown as (
        stack: unknown,
      ) => never,
    },
    extensions: [
      {
        kind: 'extension',
        id: 'acme',
        version: '0.0.1',
        familyId: 'sql',
        targetId: 'postgres',
        queryOperations: () => extensionOperations,
        create: () => ({ familyId: 'sql', targetId: 'postgres' }),
      } as ControlExtensionDescriptor<'sql', 'postgres'>,
    ],
  });
}

describe('the query operations of a SQL stack, when a command loads the configuration', () => {
  it('keep one name on two codecs', () => {
    expect(() =>
      createSqlFamilyInstance(
        stackWith(
          { distance: { self: { codecId: 'pg/float8@1' }, impl } },
          { distance: { self: { codecId: 'acme/point@1' }, impl } },
        ),
      ),
    ).not.toThrow();
  });

  it('refuse two packages with one name for one codec', () => {
    expect(() =>
      createSqlFamilyInstance(
        stackWith(
          { distance: { self: { codecId: 'acme/point@1' }, impl } },
          { distance: { self: { codecId: 'acme/point@1' }, impl } },
        ),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'distance', codecId: 'acme/point@1', packages: ['postgres', 'acme'] },
      }),
    );
  });

  it('refuse an operation named like a built-in function', () => {
    expect(() => createSqlFamilyInstance(stackWith({}, { and: { impl } }))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'and', packages: ['acme'] },
      }),
    );
  });
});
