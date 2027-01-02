/**
 * `db init` on a MongoDB database that is signed with another contract: it warns when it goes on,
 * and a run that it refuses has only its error.
 */

import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  engineDiagnosticCodes,
  engineError,
  runDbInit,
  runDbUpdate,
} from '../utils/journey-test-helpers';
import {
  type MongoJourney,
  operationLabels,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

const user = (field: string) => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  ${field}
  @@map("user")
}
`;

const POST = `
model Post {
  id ObjectId @id @map("_id")
  @@map("post")
}
`;

async function initialized(journey: MongoJourney): Promise<void> {
  await useSchema(journey, user('name String?'), 'first contract');
  const first = await runDbInit(journey.ctx, ['--json']);
  expect(first.exitCode, first.stderr).toBe(0);
  expect(engineDiagnosticCodes(first)).toEqual([]);
  await journey.db.collection('user').insertOne({ name: 'Ada' });
}

describe('MongoDB: db init on a database signed with another contract', () => {
  const setup = useMongoJourneys('mongo-init-another-contract');

  it(
    'warns when it adds a collection, in a dry run and in a run',
    async () => {
      const journey = setup('init_added_collection');
      await initialized(journey);
      await useSchema(journey, `${user('name String?')}${POST}`, 'second contract');

      for (const args of [['--dry-run', '--json'], ['--json']]) {
        const run = await runDbInit(journey.ctx, args);
        expect(run.exitCode, run.stderr).toBe(0);
        expect(operationLabels(run)).toEqual(['Create collection post']);
        expect(engineDiagnosticCodes(run)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);
      }

      const again = await runDbInit(journey.ctx, ['--json']);
      expect(again.exitCode, again.stderr).toBe(0);
      expect(engineDiagnosticCodes(again)).toEqual([]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'refuses a renamed field without the warning, and db update renames it',
    async () => {
      const journey = setup('init_renamed_field');
      await initialized(journey);
      await useSchema(journey, user('name String? @map("full_name")'), 'second contract');

      const run = await runDbInit(journey.ctx, ['--json']);
      expect(run.exitCode).toBe(2);
      expect(engineError(run).code).toBe('MIGRATION.PLANNING_FAILED');
      expect(run.stdout).not.toContain('CONTRACT.SIGNATURE_MISMATCH');

      const update = await runDbUpdate(journey.ctx, ['--no-interactive']);
      expect(update.exitCode, update.stderr).toBe(0);
      expect(await journey.db.collection('user').findOne({}, { projection: { _id: 0 } })).toEqual({
        full_name: 'Ada',
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
