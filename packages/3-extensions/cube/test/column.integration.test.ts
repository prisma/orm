/**
 * A cube column a database already has, declared first as a raw column.
 */

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cube } from '../src/exports/column-types';
import cubePack from '../src/exports/pack';
import { controlClient } from './helpers/control';

const withPositionOf = (kind: 'raw' | 'cube') =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { cube: cubePack },
      entities: [extension('cube')],
    },
    ({ field, model, type }) => ({
      models: {
        Node: model('Node', {
          fields: {
            id: field.column(type.Int()).id(),
            position: kind === 'raw' ? field.column(type.Raw(sql`cube`)) : field.column(cube()),
          },
        }).sql({ table: 'node' }),
      },
    }),
  );

describe('cube columns in a database', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('switches a raw cube column to cube.Cube without changing the database', async () => {
    const init = await control.dbInit(withPositionOf('raw'));
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const update = await control.planUpdate(withPositionOf('cube'));
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations).toEqual([]);
  });
});
