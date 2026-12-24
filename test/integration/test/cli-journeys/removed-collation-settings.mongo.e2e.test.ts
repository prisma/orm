/**
 * Journey (MongoDB): `db update` when the contract no longer states a collation setting whose default depends on the locale.
 *
 * `db update` knows that the user removed it from the contract the database was signed with, and refuses. Without that contract it cannot tell the value from MongoDB's default, and plans nothing.
 */

import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { runContractEmit } from '../utils/journey-test-helpers';
import {
  expectSettled,
  type MongoJourney,
  refused,
  update,
  useFixture,
  useMongoJourneys,
} from '../utils/mongo-stored-name-journeys';

async function useCollation(journey: MongoJourney, collation: string, label: string) {
  writeFileSync(
    join(journey.ctx.testDir, 'contract.ts'),
    `import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

const Word = model('Word', {
  collection: 'words',
  fields: { _id: field.scalar(type.ObjectId()), text: field.scalar(type.String()) },
  collectionOptions: { collation: ${collation} },
});

export const contract = defineContract({ models: { Word } });
`,
  );
  const emitted = await runContractEmit(journey.ctx);
  expect(emitted.exitCode, `${label}: emit: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
}

describe('Journeys (MongoDB): db update after a collation setting is removed from the contract', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const project = useMongoJourneys('mongo-removed-collation-settings');

  async function begun(dbName: string, collation: string) {
    const journey = project(dbName);
    await useFixture(journey, 'contract-with-events.ts', `${dbName} fixture`);
    await useCollation(journey, collation, `${dbName} start`);
    await update(journey, [], `${dbName} start`);
    return journey;
  }

  it('refuses a setting that the signed contract states, and accepts it put back', async () => {
    const shifted = `{ locale: 'en', alternate: 'shifted' }`;
    const journey = await begun('removed_setting', shifted);
    await useCollation(journey, `{ locale: 'en' }`, 'removed');

    expect(await refused(journey, 'db update', [], 'removed')).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      meta: {
        conflicts: [
          {
            kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
            summary: "Cannot change collection option 'collation' on words",
            why: `Prisma cannot plan a change to the 'collation' option of a collection that exists: alternate from "shifted" to unset. Give the option its old value in the contract again.`,
          },
        ],
      },
    });

    await useCollation(journey, shifted, 'put back');
    await expectSettled(journey, 'put back');
  });

  it('plans nothing without the signed contract', async () => {
    const journey = await begun('unknown_origin', `{ locale: 'en', alternate: 'shifted' }`);
    rmSync(join(journey.ctx.testDir, 'migrations/snapshots'), { recursive: true });
    await useCollation(journey, `{ locale: 'en' }`, 'removed');

    await expectSettled(journey, 'removed');
  });

  it('plans nothing for a setting that MongoDB filled in for the locale', async () => {
    const journey = await begun('filled_in', `{ locale: 'fr_CA' }`);

    await expectSettled(journey, 'unchanged');
  });
});
