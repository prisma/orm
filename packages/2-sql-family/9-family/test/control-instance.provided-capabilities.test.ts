import type {
  ControlDriverDescriptor,
  ControlTargetDescriptor,
} from '@internal/framework-components/control';
import type { SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { createSqlFamilyInstance } from '../src/core/control-instance';
import { makeStack } from './control-instance-stack.helpers';

const SCHEMA = { serverVersion: 16 } as unknown as SqlSchemaIRNode;

function stackWith(options: {
  readonly databaseCapabilitiesProvided?: (schema: SqlSchemaIRNode) => readonly string[];
  readonly driverCapabilities?: readonly string[];
}) {
  const stack = makeStack();
  const target = {
    ...stack.target,
    ...(options.databaseCapabilitiesProvided === undefined
      ? {}
      : { databaseCapabilitiesProvided: options.databaseCapabilitiesProvided }),
  } as ControlTargetDescriptor<'sql', 'postgres'>;
  const driver = {
    kind: 'driver',
    id: 'postgres',
    version: '0.0.1',
    familyId: 'sql',
    targetId: 'postgres',
    ...(options.driverCapabilities === undefined
      ? {}
      : { capabilities: options.driverCapabilities }),
    create: async () => {
      throw new Error('not connected in this test');
    },
  } as ControlDriverDescriptor<'sql', 'postgres'>;
  return { ...stack, target, driver };
}

describe('the capabilities the sql family says an introspected database provides', () => {
  it("are the target's for the database's version and the driver's, sorted", () => {
    const seen: unknown[] = [];
    const instance = createSqlFamilyInstance(
      stackWith({
        databaseCapabilitiesProvided: (schema) => {
          seen.push(schema);
          return ['db.returning', 'db.lateral'];
        },
        driverCapabilities: ['conn.interactiveTransactions'],
      }),
    );

    expect(instance.providedCapabilities(SCHEMA)).toEqual([
      'conn.interactiveTransactions',
      'db.lateral',
      'db.returning',
    ]);
    expect(seen).toEqual([SCHEMA]);
  });

  it("are the target's alone when the driver declares none", () => {
    const instance = createSqlFamilyInstance(
      stackWith({ databaseCapabilitiesProvided: () => ['db.returning'] }),
    );

    expect(instance.providedCapabilities(SCHEMA)).toEqual(['db.returning']);
  });

  it('are unknown when the target cannot say what its database provides', () => {
    const instance = createSqlFamilyInstance(
      stackWith({ driverCapabilities: ['conn.interactiveTransactions'] }),
    );

    expect(instance.providedCapabilities(SCHEMA)).toBeUndefined();
  });
});
