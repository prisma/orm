/**
 * A contract that declares `spatial_ref_sys`, the table PostGIS owns, as Prisma 7's `db pull` writes it.
 */

import { int4Column, varcharColumn } from '@internal/adapter-postgres/column-types';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import {
  defineContract,
  postgres15,
  postgresDriver as postgresDriverCapabilities,
} from '@internal/postgres/contract-builder';
import postgresTarget from '@internal/target-postgres/control';
import { timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPostgisDatabase,
  type PostgisTestDatabase,
  postgisServerUrl,
  requirePostgisServer,
} from './postgis-server';

const stack = createControlStack({
  family: sqlFamilyDescriptor,
  target: postgresTarget,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
});
const familyInstance = sqlFamilyDescriptor.create(stack);
const controlAdapter = postgresAdapter.create(stack);
const frameworkComponents = [postgresTarget, postgresAdapter, postgresDriver] as const;

const contract = defineContract(
  { requiredCapabilities: [...postgres15, ...postgresDriverCapabilities] },
  ({ field, model }) => ({
    models: {
      spatial_ref_sys: model('spatial_ref_sys', {
        fields: {
          srid: field.column(int4Column).id(),
          auth_name: field.column(varcharColumn(256)).optional(),
          auth_srid: field.column(int4Column).optional(),
          srtext: field.column(varcharColumn(2048)).optional(),
          proj4text: field.column(varcharColumn(2048)).optional(),
        },
      }).sql({ table: 'spatial_ref_sys' }),
    },
  }),
);

requirePostgisServer();

describe.runIf(postgisServerUrl)(
  'a contract that declares spatial_ref_sys, against a PostGIS server',
  () => {
    let database: PostgisTestDatabase | undefined;

    beforeAll(async () => {
      database = await createPostgisDatabase(postgisServerUrl!);
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      await database?.drop();
      database = undefined;
    }, timeouts.spinUpPpgDev);

    it('still drops the check constraint PostGIS puts on spatial_ref_sys when the contract declares the table', async () => {
      const driver = await postgresDriver.create(database!.url);
      try {
        const planned = postgresTarget.createPlanner(controlAdapter).plan({
          contract,
          schema: await familyInstance.introspect({ driver, contract }),
          policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
          fromContract: null,
          origin: null,
          statements: [],
          frameworkComponents,
          spaceId: APP_SPACE_ID,
          snapshotsImportPath: '../../snapshots',
        });
        if (planned.kind !== 'success') throw new Error(JSON.stringify(planned));
        expect(
          (await Promise.all(planned.plan.operations)).map((op) => ({
            id: op.id,
            operationClass: op.operationClass,
          })),
        ).toEqual([
          {
            id: 'dropCheckConstraint.spatial_ref_sys.spatial_ref_sys_srid_check',
            operationClass: 'widening',
          },
        ]);
      } finally {
        await driver.close();
      }
    });
  },
);
