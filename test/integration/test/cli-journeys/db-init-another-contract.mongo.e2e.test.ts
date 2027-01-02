/**
 * `db init` on a MongoDB database that is signed with another contract: a run that succeeds
 * warns about it, and a run that fails has only its error.
 */

import { readFileSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  engineDiagnosticCodes,
  engineError,
  runDbInit,
  runDbUpdate,
} from '../utils/journey-test-helpers';
import { writeMongoExtensionConfig } from '../utils/journey-workspace-helpers';
import { writeExtension } from '../utils/mongo-extension-project';
import {
  type MongoJourney,
  operationLabels,
  planAndMigrate,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

const userSchema = (field: string) => `// use prisma-8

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

async function initWithOneUser(journey: MongoJourney): Promise<void> {
  await useSchema(journey, userSchema('name String?'), 'first contract');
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
      await initWithOneUser(journey);
      await useSchema(journey, `${userSchema('name String?')}${POST}`, 'second contract');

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
    'does not warn when only an extension has another contract than its signature',
    async () => {
      const author = setup('init_extension_author');
      const app = setup('init_extension_app');
      const url = readFileSync(app.ctx.configPath, 'utf-8').match(/mongodb:\/\/[^'"`]+/)?.[0] ?? '';
      writeMongoExtensionConfig(app.ctx.testDir, url, 'audit');
      const added: string[][] = [];

      for (const [name, schema] of [
        ['first', '// use prisma-8\n'],
        ['second', `// use prisma-8\n${POST.replace('Post', 'Note').replace('"post"', '"note"')}`],
      ] as const) {
        await useSchema(author, `${schema}${POST}`, name);
        await planAndMigrate(author, [], name);
        writeExtension(app, author);
        await useSchema(app, userSchema('name String?'), 'contract of the application');

        const run = await runDbInit(app.ctx, ['--json']);
        expect(run.exitCode, run.stderr).toBe(0);
        expect(engineDiagnosticCodes(run)).toEqual([]);
        added.push([...operationLabels(run)]);
      }

      expect(added).toEqual([
        expect.arrayContaining(['Create collection user', 'Create collection post']),
        ['Create collection note'],
      ]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'refuses a renamed field without the warning, and db update renames it',
    async () => {
      const journey = setup('init_renamed_field');
      await initWithOneUser(journey);
      await useSchema(journey, userSchema('name String? @map("full_name")'), 'second contract');

      const run = await runDbInit(journey.ctx, ['--json']);
      expect(run.exitCode).toBe(2);
      expect(engineError(run)?.code).toBe('MIGRATION.PLANNING_FAILED');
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
