import postgresAdapter from '@internal/adapter-postgres/runtime';
import { orm } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/discriminator-foreign-key/generated/contract';
import contractJson from './fixtures/discriminator-foreign-key/generated/contract.json' with {
  type: 'json',
};
import { timeouts, withPushedContractRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const context = createExecutionContext({
  contract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});

function clientOf(runtime: PgIntegrationRuntime) {
  return orm({ runtime, context }).public;
}

type Client = ReturnType<typeof clientOf>;

type EventsCallback = NonNullable<Parameters<Client['EventType']['create']>[0]['events']>;

async function withEvents(
  run: (db: Client, stored: () => Promise<unknown>) => Promise<void>,
): Promise<void> {
  await withPushedContractRuntime(contract, async (runtime) => {
    await runtime.query("insert into projects (id, name) values (7, 'Launch'), (8, 'Beta')");
    await runtime.query(
      "insert into event_types (name) values ('deploy'), ('rollback'), ('audit')",
    );
    await runtime.query(`
      insert into events (id, type, project_id, target, reason) overriding system value values
        (101, 'deploy', 7, 'eu', null),
        (102, 'rollback', 7, null, 'slow'),
        (103, 'audit', 7, null, null)
    `);
    await runtime.query("insert into audits (id, auditor) values (103, 'Ada')");
    await run(clientOf(runtime), async () => ({
      events: await runtime.query('select id, type, project_id, target from events order by id'),
      audits: await runtime.query('select id, auditor from audits order by id'),
      types: await runtime.query('select name from event_types order by name'),
      projects: await runtime.query('select id, name from projects order by id'),
    }));
  });
}

async function outcomeOf(call: () => PromiseLike<unknown>): Promise<unknown> {
  try {
    return { stored: await call() };
  } catch (error) {
    if (error instanceof Error && 'code' in error && 'meta' in error) {
      return { code: error.code, meta: error.meta };
    }
    throw error;
  }
}

function refused(relation: string, kind: 'connect' | 'create', variant?: string) {
  return {
    code: 'ORM.FIELD_IMMUTABLE',
    meta: {
      model: 'Event',
      field: 'type',
      relation,
      kind,
      ...(variant === undefined ? {} : { variant }),
    },
  };
}

describe('integration/discriminator-foreign-key', () => {
  it(
    'a create through a variant refuses a callback that gives another discriminator, and writes nothing',
    async () => {
      await withEvents(async (db, stored) => {
        const before = await stored();
        expect({
          connect: await outcomeOf(() =>
            db.Deploy.create({
              target: 'us',
              projectId: 7,
              eventType: (type) => type.connect({ name: 'rollback' }),
            }),
          ),
          create: await outcomeOf(() =>
            db.Event.variant('deploy').create({
              target: 'us',
              projectId: 7,
              eventType: (type) => type.create({ name: 'other' }),
            }),
          ),
          ownTable: await outcomeOf(() =>
            db.Audit.create({
              auditor: 'Grace',
              projectId: 7,
              eventType: (type) => type.connect({ name: 'rollback' }),
            }),
          ),
          missingRow: await outcomeOf(() =>
            db.Deploy.create({
              target: 'us',
              projectId: 7,
              eventType: (type) => type.connect({ name: 'nothing' }),
            }),
          ),
          nested: await outcomeOf(() =>
            db.Project.create({
              id: 9,
              name: 'Next',
              events: (events) =>
                events.variant('deploy').create({
                  target: 'us',
                  eventType: (type) => type.connect({ name: 'rollback' }),
                }),
            }),
          ),
        }).toEqual({
          connect: refused('eventType', 'connect', 'deploy'),
          create: refused('eventType', 'create', 'deploy'),
          ownTable: refused('eventType', 'connect', 'audit'),
          missingRow: {
            code: 'ORM.RELATION_ROW_MISSING',
            meta: { kind: 'connect', relation: 'eventType' },
          },
          nested: refused('eventType', 'connect', 'deploy'),
        });
        expect(await stored()).toEqual(before);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'an update refuses a callback that would change the variant of the row',
    async () => {
      await withEvents(async (db, stored) => {
        const before = await stored();
        expect({
          throughVariant: await outcomeOf(() =>
            db.Deploy.where({ id: 101 }).updateFirst({
              target: 'us',
              eventType: (type) => type.connect({ name: 'rollback' }),
            }),
          ),
          ownTable: await outcomeOf(() =>
            db.Audit.where({ id: 103 }).updateFirst({
              eventType: (type) => type.connect({ name: 'deploy' }),
            }),
          ),
          onTheBase: await outcomeOf(() =>
            db.Event.where({ id: 101 }).updateFirst({
              eventType: (type) => type.connect({ name: 'rollback' }),
            }),
          ),
        }).toEqual({
          throughVariant: refused('eventType', 'connect', 'deploy'),
          ownTable: refused('eventType', 'connect', 'audit'),
          onTheBase: refused('eventType', 'connect'),
        });
        expect(await stored()).toEqual(before);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a write from the row the discriminator points to refuses to give a row another variant',
    async () => {
      await withEvents(async (db, stored) => {
        const before = await stored();
        const rollback = db.EventType.where({ name: 'rollback' });
        expect({
          create: await outcomeOf(() =>
            rollback.updateFirst({
              events: (events) => events.variant('deploy').create({ target: 'us', projectId: 7 }),
            }),
          ),
          createOwnTable: await outcomeOf(() =>
            rollback.updateFirst({
              events: (events) => events.variant('audit').create({ auditor: 'Al', projectId: 7 }),
            }),
          ),
          createWithParent: await outcomeOf(() =>
            db.EventType.create({
              name: 'other',
              events: (events) => events.variant('deploy').create({ target: 'us', projectId: 7 }),
            }),
          ),
          connect: await outcomeOf(() =>
            rollback.updateFirst({
              events: (events) => events.variant('deploy').connect({ id: 101 }),
            }),
          ),
          connectWithoutVariant: await outcomeOf(() =>
            rollback.updateFirst({ events: (events) => events.connect({ id: 101 }) }),
          ),
        }).toEqual({
          create: refused('events', 'create', 'deploy'),
          createOwnTable: refused('events', 'create', 'audit'),
          createWithParent: refused('events', 'create', 'deploy'),
          connect: refused('events', 'connect', 'deploy'),
          connectWithoutVariant: refused('events', 'connect'),
        });
        expect(await stored()).toEqual(before);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'createAll and upsert write no relation, so a callback cast into their rows stores nothing',
    async () => {
      await withEvents(async (db, stored) => {
        const before = await stored();
        const row = {
          target: 'us',
          projectId: 7,
          eventType: (type: { connect(row: { name: string }): unknown }) =>
            type.connect({ name: 'rollback' }),
        } as { target: string; projectId: number };
        const unknownField = { code: 'ORM.FIELD_UNKNOWN', meta: expect.anything() };
        expect({
          createAll: await outcomeOf(() => db.Deploy.createAll([row])),
          upsert: await outcomeOf(() => db.Deploy.upsert({ create: row, update: {} })),
        }).toEqual({ createAll: unknownField, upsert: unknownField });
        expect(await stored()).toEqual(before);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it.each(['deploy', 'audit'] as const)(
    'a nested create that onConflict skips leaves out its %s event',
    async (name) => {
      await withEvents(async (db, stored) => {
        await db.Catalog.create({ id: 1 });
        const before = await stored();
        await db.Catalog.where({ id: 1 }).updateFirst({
          eventTypes: (types) =>
            types.create(
              [
                {
                  name,
                  events: (events) =>
                    name === 'deploy'
                      ? events.variant('deploy').create({ target: 'us', projectId: 7 })
                      : events.variant('audit').create({ auditor: 'Al', projectId: 7 }),
                },
              ],
              { onConflict: 'skip', conflictOn: ['name'] },
            ),
        });
        expect(await stored()).toEqual(before);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it.each<[string, EventsCallback]>([
    ['connect([])', (events) => events.connect([])],
    ['connect([]) on another variant', (events) => events.variant('deploy').connect([])],
    [
      'create([]) on another variant with its own table',
      (events) => events.variant('audit').create([]),
    ],
  ])(
    '%s from the row the discriminator points to changes nothing',
    async (_, events) => {
      await withEvents(async (db, stored) => {
        const before = await stored();
        await db.EventType.where({ name: 'rollback' }).updateFirst({ events });
        expect(await stored()).toEqual(before);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'the variant’s own value is accepted',
    async () => {
      await withEvents(async (db, stored) => {
        await db.Deploy.create({
          target: 'us',
          projectId: 8,
          eventType: (type) => type.connect({ name: 'deploy' }),
        });
        await db.Audit.create({
          auditor: 'Grace',
          projectId: 8,
          eventType: (type) => type.connect({ name: 'audit' }),
        });
        await db.Deploy.where({ id: 101 }).updateFirst({
          projectId: 8,
          eventType: (type) => type.connect({ name: 'deploy' }),
        });
        await db.EventType.where({ name: 'deploy' }).updateFirst({
          events: (events) => [
            events.variant('deploy').create({ target: 'ap', projectId: 8 }),
            events.variant('deploy').connect({ id: 101 }),
          ],
        });
        expect(await stored()).toEqual({
          events: [
            { id: 1, type: 'deploy', project_id: 8, target: 'us' },
            { id: 2, type: 'audit', project_id: 8, target: null },
            { id: 3, type: 'deploy', project_id: 8, target: 'ap' },
            { id: 101, type: 'deploy', project_id: 8, target: 'eu' },
            { id: 102, type: 'rollback', project_id: 7, target: null },
            { id: 103, type: 'audit', project_id: 7, target: null },
          ],
          audits: [
            { id: 2, auditor: 'Grace' },
            { id: 103, auditor: 'Ada' },
          ],
          types: [{ name: 'audit' }, { name: 'deploy' }, { name: 'rollback' }],
          projects: [
            { id: 7, name: 'Launch' },
            { id: 8, name: 'Beta' },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
