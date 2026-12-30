import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgresAdapter from '@internal/adapter-postgres/control';
import { createControlClient } from '@internal/cli/control-api';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import postgresTarget from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import unaccent from '../../src/exports/control';

const invocation = { cwd: process.cwd(), configPath: undefined, dbGiven: false };
const serializer = new PostgresContractSerializer();
type Contract = Parameters<typeof serializer.serializeContract>[0];

/** A control client composed with unaccent, connected to the database, and a migrations directory for it. */
export async function controlClient(
  connectionString: string,
  others: readonly (typeof unaccent)[] = [],
) {
  const migrationsDir = await mkdtemp(join(tmpdir(), 'unaccent-migrations-'));
  const client = createControlClient({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [unaccent, ...others],
  });
  await client.connect(connectionString);
  return {
    dbInit: (contract: Contract) =>
      client.dbInit({
        invocation,
        contract: serializer.serializeContract(contract),
        mode: 'apply',
        migrationsDir,
      }),
    planUpdate: (contract: Contract) =>
      client.dbUpdate({
        invocation,
        contract: serializer.serializeContract(contract),
        mode: 'plan',
        migrationsDir,
        answerQuestions: async () => [],
      }),
    applyUpdate: (contract: Contract) =>
      client.dbUpdate({
        invocation,
        contract: serializer.serializeContract(contract),
        mode: 'apply',
        migrationsDir,
        answerQuestions: async () => [],
      }),
    verify: (contract: Contract) =>
      client.dbVerify({
        contract: serializer.deserializeContract(serializer.serializeContract(contract)),
        migrationsDir,
        strict: true,
        skipSchema: false,
        skipSignature: false,
      }),
    async close() {
      await client.close();
      await rm(migrationsDir, { recursive: true, force: true });
    },
  };
}
