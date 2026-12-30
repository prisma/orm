import type {
  ControlDriverDescriptor,
  ControlDriverInstance,
} from '@internal/framework-components/control';
import { blindCast } from '@internal/utils/casts';
import { createContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createControlClient } from '../../src/control-api/client';
import { createMockComponents } from './client-fixtures';

const CONNECTION = 'postgres://test';

/** A client over a family that keeps no contract store, whose driver records every connection it is asked to open. */
function clientRecordingConnections() {
  const { mockFamily, mockTarget, mockAdapter, mockDriver } = createMockComponents();
  const connections: unknown[] = [];
  const driver = blindCast<
    ControlDriverDescriptor<string, string, ControlDriverInstance<string, string>, unknown>,
    'the client calls only create on the driver descriptor'
  >({
    kind: 'driver',
    familyId: 'sql',
    targetId: 'postgres',
    create: async (connection: unknown) => {
      connections.push(connection);
      return mockDriver;
    },
  });
  const client = createControlClient({
    family: mockFamily,
    target: mockTarget,
    adapter: mockAdapter,
    driver,
    connection: CONNECTION,
  });
  return { client, connections };
}

const runOptions = {
  ledgerContracts: true,
  contract: createContract(),
  migrationsDir: '/tmp/__test-client-migrations',
  invocation: { cwd: '/work/app', configPath: undefined, dbGiven: false },
  connection: CONNECTION,
};

describe('ledgerContracts: true where the family keeps no contract store', () => {
  it.each([
    ['dbInit', 'apply'],
    ['dbInit', 'plan'],
    ['dbUpdate', 'apply'],
    ['dbUpdate', 'plan'],
  ] as const)('%s in %s mode refuses before it connects', async (method, mode) => {
    const { client, connections } = clientRecordingConnections();

    const result =
      method === 'dbInit'
        ? await client.dbInit({ ...runOptions, mode })
        : await client.dbUpdate({ ...runOptions, mode, answerQuestions: async () => [] });

    expect({ code: result.ok ? undefined : result.failure.code, connections }).toEqual({
      code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED',
      connections: [],
    });
  });

  it('migrate refuses before it connects', async () => {
    const { client, connections } = clientRecordingConnections();

    const result = await client.migrate(runOptions);

    expect({ code: result.ok ? undefined : result.failure.code, connections }).toEqual({
      code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED',
      connections: [],
    });
  });

  it('bringPrismaContractSpaceUpToDate refuses before it connects to the default connection', async () => {
    const { client, connections } = clientRecordingConnections();

    await expect(
      client.bringPrismaContractSpaceUpToDate({ ledgerContracts: true }),
    ).rejects.toMatchObject({ code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED' });
    expect(connections).toEqual([]);
  });
});
