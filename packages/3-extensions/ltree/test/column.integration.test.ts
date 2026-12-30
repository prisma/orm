/**
 * ltree columns a contract adds to a database that has rows, uses in an enum, or keeps beside a pattern column.
 */

import {
  defineContract,
  enumType,
  extension,
  member,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ltree } from '../src/exports/column-types';
import ltreePack from '../src/exports/pack';
import ltreeRuntime from '../src/exports/runtime';
import { categoryContract } from './fixtures/contract';
import { contract as withUniquePath } from './fixtures/readme-contract';
import { controlClient } from './helpers/control';

const definition = {
  requiredCapabilities: [...postgres18, ...postgresDriver],
  extensions: { ltree: ltreePack },
  entities: [extension('ltree')],
} as const;

const withoutPath = defineContract(definition, ({ field, model, type }) => ({
  models: {
    Category: model('Category', {
      fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
    }).sql({ table: 'category' }),
  },
}));

const withPath = categoryContract({ extension: true, index: true });

const withPathOf = (kind: 'raw' | 'ltree') =>
  defineContract(definition, ({ field, model, type }) => ({
    models: {
      Node: model('Node', {
        fields: {
          id: field.column(type.Int()).id(),
          path: kind === 'raw' ? field.column(type.Raw(sql`ltree`)) : field.column(ltree()),
        },
      }).sql({ table: 'node' }),
    },
  }));

const Area = enumType(
  'Area',
  ltree(),
  member('Science', 'Top.Science'),
  member('Hobbies', 'Top.Hobbies'),
);

const withEnum = defineContract({ ...definition, enums: { Area } }, ({ field, model, type }) => ({
  models: {
    Shelf: model('Shelf', {
      fields: { id: field.column(type.Int()).id(), area: field.namedType(Area) },
    }).sql({ table: 'shelf' }),
  },
}));

const withPattern = defineContract(definition, ({ field, model, type }) => ({
  models: {
    Rule: model('Rule', {
      fields: { id: field.column(type.Int()).id(), pattern: field.column(type.Raw(sql`lquery`)) },
    }).sql({ table: 'rule' }),
  },
}));

describe('ltree columns in a database', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('gives existing rows the empty path, an ancestor of every path, when a required column is added', async () => {
    const init = await control.dbInit(withoutPath);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    await withClient(database.connectionString, (client) =>
      client.query("INSERT INTO category (id, name) VALUES (1, 'Old')"),
    );
    const update = await control.applyUpdate(withPath);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    const db = postgres({
      contract: withPath,
      url: database.connectionString,
      extensions: [ltreeRuntime],
    });
    try {
      expect(
        await db.orm.public.Category.where((c) => c.path.isAncestorOf('Top.Science')).all(),
      ).toEqual([{ id: 1, name: 'Old', path: '', movedFrom: null }]);
    } finally {
      await db.close();
    }
  });

  it('refuses to add a required unique path to a table with rows', async () => {
    const init = await control.dbInit(withoutPath);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    await withClient(database.connectionString, (client) =>
      client.query("INSERT INTO category (id, name) VALUES (1, 'One'), (2, 'Two')"),
    );
    const update = await control.applyUpdate(withUniquePath);

    if (update.ok) expect.unreachable('rows took the same empty path');
    expect({ code: update.failure.code, meta: update.failure.meta }).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { databaseUnchanged: true },
    });
  });

  it('switches a raw ltree column to ltree.Ltree without changing the database', async () => {
    const init = await control.dbInit(withPathOf('raw'));
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const update = await control.planUpdate(withPathOf('ltree'));
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations).toEqual([]);
  });

  it('reads an enum member back as written', async () => {
    const init = await control.dbInit(withEnum);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const update = await control.planUpdate(withEnum);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    const db = postgres({
      contract: withEnum,
      url: database.connectionString,
      extensions: [ltreeRuntime],
    });
    try {
      await db.orm.public.Shelf.create({ id: 1, area: 'Top.Science' });
      expect({
        rows: await db.orm.public.Shelf.where((s) => s.area.eq('Top.Science')).all(),
        secondPlan: update.value.plan.operations,
      }).toEqual({ rows: [{ id: 1, area: 'Top.Science' }], secondPlan: [] });
    } finally {
      await db.close();
    }
  });

  it('keeps an lquery column declared as a raw column', async () => {
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION ltree');
      await client.query('CREATE TABLE rule (id integer PRIMARY KEY, pattern lquery NOT NULL)');
    });
    const update = await control.planUpdate(withPattern);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations).toEqual([]);
  });
});
