/**
 * Journey (MongoDB): `db update` when the contract no longer states a collation setting whose default depends on the locale.
 *
 * `db update` knows that the user removed it from the contract the database was signed with, and refuses. Without that contract it cannot tell the value from MongoDB's default, and plans nothing.
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const SHIFTED = `{ locale: 'en', alternate: 'shifted' }`;

/** Emits the fixture's contract with `collation` in place of its own. */
async function useCollation(journey: MongoJourney, collation: string, label: string) {
  await useFixture(journey, 'contract-with-collation.ts', `${label} fixture`);
  const path = join(journey.ctx.testDir, 'contract.ts');
  const source = readFileSync(path, 'utf-8');
  expect(source, 'the fixture states the collation').toContain(SHIFTED);
  writeFileSync(path, source.replace(SHIFTED, collation));
  const emitted = await runContractEmit(journey.ctx);
  expect(emitted.exitCode, `${label}: emit: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
}

describe('Journeys (MongoDB): db update after a collation setting is removed from the contract', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const project = useMongoJourneys('mongo-removed-collation-settings');

  async function begun(dbName: string, collation: string) {
    const journey = project(dbName);
    await useCollation(journey, collation, `${dbName} start`);
    await update(journey, [], `${dbName} start`);
    return journey;
  }

  it('refuses a setting that the signed contract states, and accepts it put back', async () => {
    const journey = await begun('removed_setting', SHIFTED);
    await useCollation(journey, `{ locale: 'en' }`, 'removed');

    expect(await refused(journey, 'db update', [], 'removed')).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      meta: {
        conflicts: [
          {
            kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
            summary:
              'Cannot change collection option \'collation\' on words: alternate from "shifted" to unset',
            why: "Prisma cannot plan a change to the 'collation' option of a collection that exists. Give the option its old value in the contract again.",
          },
        ],
      },
    });

    await useCollation(journey, SHIFTED, 'put back');
    await expectSettled(journey, 'put back');
  });

  it('plans nothing without the signed contract', async () => {
    const journey = await begun('unknown_origin', SHIFTED);
    rmSync(join(journey.ctx.testDir, 'migrations/snapshots'), { recursive: true });
    await useCollation(journey, `{ locale: 'en' }`, 'removed');

    await expectSettled(journey, 'removed');
  });

  it('plans nothing for a setting that MongoDB filled in for the locale', async () => {
    const journey = await begun('filled_in', `{ locale: 'fr_CA' }`);

    await expectSettled(journey, 'unchanged');
  });
});
