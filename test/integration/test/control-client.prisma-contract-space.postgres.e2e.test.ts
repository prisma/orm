import { createPostgresControlClient } from '@internal/postgres/control';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import {
  planMigrationAndSelfEmit,
  runContractEmit,
  runMigrate,
  setupJourney,
} from './utils/journey-test-helpers';

withTempDir(({ createTempDir }) => {
  describe('the control client on a migrated PostgreSQL database', () => {
    it(
      "lists the project's spaces only, without the Prisma contract space",
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
          expect((await runMigrate(ctx)).exitCode).toBe(0);

          const client = createPostgresControlClient({ connection: connectionString });
          try {
            const signatures = await client.readAllSignatures();
            const ledger = await client.readLedger();
            expect({
              signatures: [...signatures.keys()],
              ledger: ledger.map((entry) => entry.space),
            }).toEqual({ signatures: ['app'], ledger: ['app'] });
          } finally {
            await client.close();
          }
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
