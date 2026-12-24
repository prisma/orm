/**
 * Journey (MongoDB): a collection with a default collation, whose indexes inherit it, write it out,
 * name another one or are `simple`. Each command that creates or checks them passes and has nothing
 * left to do on a second run, and an index with another collation than the contract means is replaced.
 */

import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  type EngineCommandResult,
  parseJsonOutput,
  runDbInit,
  runDbVerify,
  runMigrate,
} from '../utils/journey-test-helpers';
import {
  expectSettled,
  type MongoJourney,
  operationLabels,
  planAndMigrate,
  update,
  useFixture,
  useMongoJourneys,
} from '../utils/mongo-stored-name-journeys';

const FIXTURE = 'contract-default-collation.ts';

function expectPassed(result: EngineCommandResult, label: string): void {
  expect(result.exitCode, `${label}: ${result.stdout}\n${result.stderr}`).toBe(0);
}

async function expectVerified(journey: MongoJourney, label: string): Promise<void> {
  expectPassed(await runDbVerify(journey.ctx, ['--strict', '--json']), `${label}: db verify`);
}

/** The collation MongoDB reports for each index of `people`, by its locale and strength. */
async function liveCollations({ db }: MongoJourney): Promise<Record<string, string>> {
  const indexes = await db.collection('people').listIndexes().toArray();
  return Object.fromEntries(
    indexes
      .filter(({ name }) => name !== '_id_')
      .map(({ name, collation }) => [
        name,
        collation === undefined ? 'none' : `${collation.locale} ${collation.strength}`,
      ])
      .sort(),
  );
}

const CREATED = {
  bio_text: 'none',
  city_1: 'en 2',
  code_inherited: 'en 2',
  code_simple: 'none',
  email_1: 'en 2',
  name_1: 'fr 3',
  team_hashed: 'en 2',
};

describe('Journey (MongoDB): indexes of a collection with a default collation', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const project = useMongoJourneys('mongo-default-collation');

  it('D1: db init creates them, db verify --strict accepts them, and a second run plans nothing', async () => {
    const journey = project('d1_init');
    await useFixture(journey, FIXTURE, 'D1.01');

    expectPassed(await runDbInit(journey.ctx, ['--json']), 'D1.02: db init');
    expect(await liveCollations(journey)).toEqual(CREATED);
    await expectVerified(journey, 'D1.03');

    const again = await runDbInit(journey.ctx, ['--json']);
    expectPassed(again, 'D1.04: db init again');
    expect(operationLabels(again)).toEqual([]);
    await expectSettled(journey, 'D1.05');
  });

  it('D2: db migrate applies them, db verify --strict accepts them, and a second run applies nothing', async () => {
    const journey = project('d2_migrate');
    await useFixture(journey, FIXTURE, 'D2.01');

    await planAndMigrate(journey, [], 'D2.02');
    expect(await liveCollations(journey)).toEqual(CREATED);
    await expectVerified(journey, 'D2.03');

    const again = await runMigrate(journey.ctx, ['--json']);
    expectPassed(again, 'D2.04: db migrate again');
    expect(parseJsonOutput<{ readonly migrations: readonly unknown[] }>(again).migrations).toEqual(
      [],
    );
    await expectSettled(journey, 'D2.05');
  });

  it('D3: db update creates them and plans nothing the second time', async () => {
    const journey = project('d3_update');
    await useFixture(journey, FIXTURE, 'D3.01');

    await update(journey, [], 'D3.02');
    expect(await update(journey, [], 'D3.03: second db update')).toEqual([]);
  });

  it('D4: an index with another collation than the contract means is reported, and db update replaces it', async () => {
    const journey = project('d4_drift');
    await useFixture(journey, FIXTURE, 'D4.01');
    await update(journey, [], 'D4.02');

    const people = journey.db.collection('people');
    const replaced = ['email_1', 'city_1', 'code_simple', 'name_1'];
    for (const name of replaced) await people.dropIndex(name);
    await people.createIndex(
      { email: 1 },
      { name: 'email_1', unique: true, collation: { locale: 'simple' } },
    );
    await people.createIndex({ city: 1 }, { name: 'city_1', collation: { locale: 'fr' } });
    await people.createIndex({ name: 1 }, { name: 'name_1' });

    const drifted = await runDbVerify(journey.ctx, ['--json']);
    expect(drifted.exitCode, 'D4.03: db verify').not.toBe(0);
    for (const name of replaced) {
      expect(drifted.stdout + drifted.stderr).toContain(`index:${name}`);
    }

    await update(journey, [], 'D4.04');
    expect(await liveCollations(journey)).toEqual(CREATED);
    await expectVerified(journey, 'D4.05');
  });
});
