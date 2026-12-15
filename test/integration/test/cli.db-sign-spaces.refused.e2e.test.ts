import { existsSync, readdirSync } from 'node:fs';
import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { TEST_SPACE_ID } from './contract-space-fixture/constants';
import testContractSpaceExtension from './contract-space-fixture/control';
import { runOnEngine, setupTestDirectoryFromFixtures, withTempDir } from './utils/cli-test-helpers';
import {
  dbRefPath,
  JOURNEY_TIMEOUT,
  postgresSignatures,
  prepareProject,
  signedSpaces,
} from './utils/db-sign-spaces-helpers';

/**
 * A `db sign` that signs no space writes no signature of a space it was asked to sign: the app space fails verification and the test extension's space lacks the invariant its head ref requires. It has still brought Prisma's own tables up to date, which every command that changes the database does before anything else.
 */
async function prismaContractSpaceRow(connectionString: string) {
  return withClient(connectionString, async (client) => {
    const result = await client.query('SELECT space FROM prisma.signatures WHERE space = $1', [
      PRISMA_CONTRACT_SPACE_ID,
    ]);
    return result.rows;
  });
}

withTempDir(({ createTempDir }) => {
  describe('db sign when no space can be signed', () => {
    it(
      "writes no signature of its spaces, no ref and no snapshot, and exits 4, having still brought Prisma's own tables up to date",
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = setupTestDirectoryFromFixtures(
            createTempDir,
            'db-sign-spaces',
            'prisma.config.with-db.ts',
            { '{{DB_URL}}': connectionString },
          );
          const { appHash, extHash } = await prepareProject(project, testContractSpaceExtension);
          const snapshotsDir = join(project.testDir, 'migrations', 'snapshots');
          const snapshotsBefore = readdirSync(snapshotsDir).sort();

          const sign = await runOnEngine(project, ['db', 'sign', '--json']);

          expect(sign.exitCode, `db sign: ${sign.stderr}`).toBe(4);
          expect(signedSpaces(sign)).toEqual([
            { spaceId: 'app', outcome: 'failed', storageHash: appHash, previous: undefined },
            {
              spaceId: TEST_SPACE_ID,
              outcome: 'missing-invariants',
              storageHash: extHash,
              previous: undefined,
            },
          ]);
          expect(await postgresSignatures(connectionString)).toEqual({});
          expect(await prismaContractSpaceRow(connectionString)).toEqual([
            { space: PRISMA_CONTRACT_SPACE_ID },
          ]);
          expect([
            existsSync(dbRefPath(project, 'app')),
            existsSync(dbRefPath(project, TEST_SPACE_ID)),
          ]).toEqual([false, false]);
          expect(readdirSync(snapshotsDir).sort()).toEqual(snapshotsBefore);
        });
      },
      JOURNEY_TIMEOUT,
    );
  });
});
