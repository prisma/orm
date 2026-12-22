import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgresAdapter from '@internal/adapter-postgres/control';
import { createControlClient } from '@internal/cli/control-api';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { printPsl } from '@internal/psl-printer';
import postgresTarget from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import pgTrgm from '../../src/exports/control';

const invocation = { cwd: process.cwd(), configPath: undefined, dbGiven: false };
const serializer = new PostgresContractSerializer();

/** A control client composed with pg_trgm, connected to the database, and a migrations directory for it. */
export async function controlClient(
  connectionString: string,
  others: readonly (typeof pgTrgm)[] = [],
) {
  const migrationsDir = await mkdtemp(join(tmpdir(), 'pg-trgm-migrations-'));
  const client = createControlClient({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [pgTrgm, ...others],
  });
  await client.connect(connectionString);
  return {
    dbInit: (contract: Parameters<typeof serializer.serializeContract>[0]) =>
      client.dbInit({
        invocation,
        contract: serializer.serializeContract(contract),
        mode: 'apply',
        migrationsDir,
      }),
    planUpdate: (contract: Parameters<typeof serializer.serializeContract>[0]) =>
      client.dbUpdate({
        invocation,
        contract: serializer.serializeContract(contract),
        mode: 'plan',
        migrationsDir,
        answerQuestions: async () => [],
      }),
    verify: (contract: Parameters<typeof serializer.serializeContract>[0]) =>
      client.dbVerify({
        contract: serializer.deserializeContract(serializer.serializeContract(contract)),
        migrationsDir,
        strict: true,
        skipSchema: false,
        skipSignature: false,
      }),
    applyUpdate: (contract: Parameters<typeof serializer.serializeContract>[0]) =>
      client.dbUpdate({
        invocation,
        contract: serializer.serializeContract(contract),
        mode: 'apply',
        migrationsDir,
        answerQuestions: async () => [],
      }),
    async inferredPsl() {
      const document = await client.inferPslContract(await client.introspect({}));
      if (document === undefined) throw new Error('the Postgres family infers a PSL contract');
      return printPsl(document, { pslBlockDescriptors: client.getPslBlockDescriptors() });
    },
    async close() {
      await client.close();
      await rm(migrationsDir, { recursive: true, force: true });
    },
  };
}
