/**
 * `contract infer` on a database a Prisma 7 project created: a cube column with a GiST index, made by hand as Prisma 7's migrations write them. The inferred schema names the column's type `cube.Cube` and keeps the index's name, and a contract with those lines plans nothing.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { capabilityMixins } from '@internal/postgres/config';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgresTarget from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cube } from '../src/exports/column-types';
import cubeControl from '../src/exports/control';
import cubePack from '../src/exports/pack';
import { controlClient } from './helpers/control';

const adopted = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { cube: cubePack },
    entities: [extension('cube')],
  },
  ({ field, model, type }) => ({
    models: {
      Place: model('Place', {
        fields: {
          id: field.column(type.Int()).id(),
          position: field.column(cube()).default({ from: [0, 0], to: [1, 1] }),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'Place',
        indexes: [
          constraints.index([cols.position], {
            map: 'Place_position_idx',
            type: 'gist',
            options: {},
          }),
        ],
      })),
    },
  }),
);

async function contractFromPsl(psl: string) {
  const directory = await mkdtemp(join(tmpdir(), 'cube-inferred-'));
  const path = join(directory, 'contract.prisma');
  await writeFile(path, psl);
  const stack = createControlStack({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriverDescriptor,
    extensions: [cubeControl],
  });
  const loaded = await prismaContract(path, {
    capabilityMixins,
    requiredCapabilities: [...postgres18, ...postgresDriver],
    target: postgresPack,
    createNamespace: postgresCreateNamespace,
  }).source.load({
    composedExtensions: [cubeControl.id],
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: new Map(),
    authoringContributions: stack.authoringContributions,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    resolvedInputs: [path],
  });
  await rm(directory, { recursive: true, force: true });
  if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
  return loaded.value as typeof adopted;
}

describe('contract infer over a cube column', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION cube');
      await client.query(
        `CREATE TABLE "Place" ("id" integer PRIMARY KEY, "position" cube NOT NULL DEFAULT '(0,0),(1,1)')`,
      );
      await client.query('CREATE INDEX "Place_position_idx" ON "Place" USING GIST ("position")');
    });
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('writes cube.Cube, the default and the GiST index under its own name, and the result plans nothing', async () => {
    const psl = await control.inferredPsl();

    expect(psl).toMatch(/position +cube\.Cube\(\) +@default\(sql`'\(0, 0\),\(1, 1\)'::cube`\)/);
    expect(psl).toContain('@@index([position], map: "Place_position_idx", type: "gist")');

    const update = await control.planUpdate(await contractFromPsl(psl));
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    expect(update.value.plan.operations).toEqual([]);
  });

  it('adopts the table, the default and the index as they are', async () => {
    const update = await control.planUpdate(adopted);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations).toEqual([]);
  });

  it('renames the index, without rebuilding it, when the contract names it with name:', async () => {
    const psl = (await control.inferredPsl()).replace(
      'map: "Place_position_idx"',
      'name: "place_position"',
    );
    const update = await control.planUpdate(await contractFromPsl(psl));
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations.map((operation) => operation.id)).toEqual([
      'index.public.Place.Place_position_idx.rename',
    ]);
  });
});
