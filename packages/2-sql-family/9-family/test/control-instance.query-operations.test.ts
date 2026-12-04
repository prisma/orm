import type {
  ControlExtensionDescriptor,
  ControlFamilyDescriptor,
  ControlStack,
  ControlTargetDescriptor,
} from '@internal/framework-components/control';
import { createControlStack } from '@internal/framework-components/control';
import type { SqlOperationDescriptors } from '@internal/sql-operations';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { createSqlFamilyInstance } from '../src/core/control-instance';

const impl = () => ({ returnType: { codecId: 'pg/float8@1', nullable: false } });

function stackWith(
  targetOperations: SqlOperationDescriptors,
  extensionOperations: SqlOperationDescriptors,
  extensionAggregates: readonly unknown[] = [],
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
        types: { aggregateDescriptors: extensionAggregates },
        create: () => ({ familyId: 'sql', targetId: 'postgres' }),
      } as unknown as ControlExtensionDescriptor<'sql', 'postgres'>,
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
        meta: { operation: 'distance', codecId: 'acme/point@1', packIds: ['postgres', 'acme'] },
      }),
    );
  });

  it('refuse an operation named like a built-in function', () => {
    expect(() => createSqlFamilyInstance(stackWith({}, { and: { impl } }))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'and', packIds: ['acme'] },
      }),
    );
  });

  it("refuse an extension's aggregate beside the target's operation of its name", () => {
    expect(() =>
      createSqlFamilyInstance(
        stackWith({ median: { impl } }, {}, [
          {
            operation: 'median',
            input: { kind: 'any' },
            output: { kind: 'codec', codecId: 'pg/float8@1' },
            nullable: true,
          },
        ]),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'median', packIds: ['acme', 'postgres'] },
      }),
    );
  });

  it('refuse aggregate overloads of one operation from two packages that reach one codec', () => {
    const stack = stackWith({}, {}, [
      {
        operation: 'sum',
        input: { kind: 'codec', codecId: 'pg/int4@1' },
        output: { kind: 'self' },
        nullable: true,
      },
    ]);
    const withTargetSum: ControlStack<'sql', 'postgres'> = {
      ...stack,
      target: {
        ...stack.target,
        types: {
          aggregateDescriptors: [
            {
              operation: 'sum',
              input: { kind: 'trait', trait: 'numeric' },
              output: { kind: 'self' },
              nullable: true,
            },
          ],
        },
      },
      codecDescriptors: [
        blindCast<
          ControlStack<'sql', 'postgres'>['codecDescriptors'][number],
          'settling reads only the codec id and traits'
        >({ codecId: 'pg/int4@1', traits: ['numeric'], dataType: 'test/int4' }),
      ],
    };

    expect(() => createSqlFamilyInstance(withTargetSum)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'sum', codecId: 'pg/int4@1', packIds: ['postgres', 'acme'] },
      }),
    );
  });
});
