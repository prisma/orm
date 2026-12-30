/**
 * `contract infer` over geometry columns that a PostGIS server reports, not column texts written by hand.
 */

import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { flatPslModels } from '@internal/framework-components/psl-ast';
import postgresTarget from '@internal/target-postgres/control';
import { PostgresDatabaseSchemaNode } from '@internal/target-postgres/types';
import { timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgisControl from '../src/exports/control';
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
  extensions: [postgisControl],
});
const familyInstance = sqlFamilyDescriptor.create(stack);

requirePostgisServer();

describe.runIf(postgisServerUrl)('contract infer against a PostGIS server', () => {
  let database: PostgisTestDatabase | undefined;

  beforeAll(async () => {
    database = await createPostgisDatabase(postgisServerUrl!);
    await withClient(database.url, (client) =>
      client.query(
        'CREATE TABLE place (id int4 PRIMARY KEY, area geometry NOT NULL, located geometry(Geometry,4326) NOT NULL)',
      ),
    );
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await database?.drop();
    database = undefined;
  }, timeouts.spinUpPpgDev);

  it('leaves out spatial_ref_sys, the table PostGIS owns', async () => {
    const driver = await postgresDriver.create(database!.url);
    try {
      const schema = await familyInstance.introspect({ driver });
      PostgresDatabaseSchemaNode.assert(schema);
      expect(Object.keys(schema.namespaces['public']?.tables ?? {})).toEqual(['place']);
    } finally {
      await driver.close();
    }
  });

  it('prints postgis.Geometry, with its srid, for the geometry columns', async () => {
    const driver = await postgresDriver.create(database!.url);
    try {
      const schema = await familyInstance.introspect({ driver });
      const models = flatPslModels(await familyInstance.inferPslContract(schema));
      const place = models.find((model) => model.name === 'Place');
      expect(
        place?.fields.map((field) => ({
          name: field.name,
          path: field.typeConstructor?.path ?? [field.typeName],
          args: field.typeConstructor?.args.map((arg) => arg.value) ?? [],
        })),
      ).toEqual([
        { name: 'id', path: ['Int'], args: [] },
        { name: 'area', path: ['postgis', 'Geometry'], args: [] },
        { name: 'located', path: ['postgis', 'Geometry'], args: ['4326'] },
      ]);
    } finally {
      await driver.close();
    }
  });
});
