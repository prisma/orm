import { assembleAuthoringContributions } from '@internal/framework-components/control';
import { printPsl } from '@internal/psl-printer';
import type { PostgresContract } from '@internal/target-postgres/types';
import { PostgresDatabaseSchemaNode } from '@internal/target-postgres/types';
import { createDevDatabase } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ALLOW_DESTRUCTIVE,
  applyPlan,
  buildContractFromPsl,
  planContract,
} from './fixtures/native-enum-lifecycle';
import {
  controlAdapter,
  createDriver,
  familyInstance,
  frameworkComponents,
  type PostgresControlDriver,
  testTimeout,
} from './fixtures/runner-fixtures';

const PSL = `
namespace public {
  model Parent {
    tenantId Int @map("tenant_id")
    parentId Int @map("parent_id")
    children Child[]
    @@id([tenantId, parentId])
    @@map("parent")
  }
  model Child {
    tenantId Int @map("tenant_id")
    childId Int @id @map("child_id")
    parentId Int? @map("parent_id")
    parent Parent? @relation(fields: [tenantId, parentId], references: [tenantId, parentId], constraint: false, index: false)
    @@map("child")
  }
  foreign_key childParent {
    source = Child
    target = Parent
    columns = ["tenant_id", "parent_id"]
    references = ["tenant_id", "parent_id"]
    onDelete = SetNull
    onDeleteColumns = ["parent_id"]
    @@map("child_parent_fk")
  }
}
`;

const printOptions = {
  pslBlockDescriptors: assembleAuthoringContributions(frameworkComponents).pslBlockDescriptors,
};

describe('foreign key delete action columns', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createDevDatabase();
    driver = await createDriver(database.connectionString);
    await driver.query(`CREATE TABLE parent (
      tenant_id int NOT NULL,
      parent_id int NOT NULL,
      PRIMARY KEY (tenant_id, parent_id)
    )`);
    await driver.query(`CREATE TABLE child (
      tenant_id int NOT NULL,
      child_id int PRIMARY KEY,
      parent_id int,
      CONSTRAINT child_parent_fk FOREIGN KEY (tenant_id, parent_id)
        REFERENCES parent (tenant_id, parent_id)
        ON DELETE SET NULL (parent_id)
    )`);
  }, testTimeout);

  afterAll(async () => {
    await driver?.close();
    await database?.close();
  }, testTimeout);

  it(
    'preserves the subset that can be nulled without removing tenant identity',
    async () => {
      await driver.query('INSERT INTO parent VALUES (7, 13)');
      await driver.query('INSERT INTO child VALUES (7, 1, 13)');
      await driver.query('DELETE FROM parent WHERE tenant_id = 7 AND parent_id = 13');
      expect((await driver.query('SELECT tenant_id, child_id, parent_id FROM child')).rows).toEqual(
        [{ tenant_id: 7, child_id: 1, parent_id: null }],
      );

      const schema = await controlAdapter.introspect(driver, undefined, 'public');
      expect(schema).toBeInstanceOf(PostgresDatabaseSchemaNode);
      if (!(schema instanceof PostgresDatabaseSchemaNode))
        throw new Error('Expected PostgreSQL schema');
      expect(schema.namespaces['public']?.tables['child']?.foreignKeys).toMatchObject([
        {
          columns: ['tenant_id', 'parent_id'],
          referencedColumns: ['tenant_id', 'parent_id'],
          onDelete: 'setNull',
          onDeleteColumns: ['parent_id'],
        },
      ]);
    },
    testTimeout,
  );

  it(
    'round-trips native PSL and JSON without changing mapped models or the physical constraint',
    async () => {
      const contract = buildContractFromPsl(PSL, 'managed');
      const printed = printPsl(familyInstance.buildPslContract(contract).document, printOptions);
      const reread = buildContractFromPsl(printed, 'managed');
      const hydrated = familyInstance.deserializeContract(
        JSON.parse(JSON.stringify(reread)),
      ) as PostgresContract;
      expect(
        Object.values(hydrated.storage.namespaces['public']?.entries['foreign_key'] ?? {})[0],
      ).toMatchObject({
        name: 'child_parent_fk',
        onDelete: 'setNull',
        onDeleteColumns: ['parent_id'],
      });
      expect(reread.domain).toEqual(contract.domain);
      expect(reread.storage).toEqual(contract.storage);
      const schema = await controlAdapter.introspect(driver, undefined, 'public');
      expect((await planContract(reread, schema, ALLOW_DESTRUCTIVE)).operations).toEqual([]);
    },
    testTimeout,
  );

  it(
    'infers a native foreign_key block and emits the same database schema',
    async () => {
      const schema = await controlAdapter.introspect(driver, undefined, 'public');
      const inferred = printPsl(await familyInstance.inferPslContract(schema), printOptions);
      expect(inferred).toContain('onDeleteColumns = ["parent_id"]');
      expect(inferred).toContain('constraint: false');
      const contract = buildContractFromPsl(inferred, 'managed');
      expect((await planContract(contract, schema, ALLOW_DESTRUCTIVE)).operations).toEqual([]);
    },
    testTimeout,
  );

  it(
    'repairs a constraint that incorrectly nulls the tenant column and verifies the repaired action',
    async () => {
      await driver.query('ALTER TABLE child DROP CONSTRAINT child_parent_fk');
      await driver.query(
        'ALTER TABLE child ADD CONSTRAINT child_parent_fk FOREIGN KEY (tenant_id, parent_id) REFERENCES parent (tenant_id, parent_id) ON DELETE SET NULL',
      );
      const contract = buildContractFromPsl(PSL, 'managed');
      const schema = await controlAdapter.introspect(driver, undefined, 'public');
      const plan = await planContract(contract, schema, ALLOW_DESTRUCTIVE);
      expect(
        familyInstance.verifySchema({ contract, schema, strict: true, frameworkComponents }).ok,
      ).toBe(false);
      expect(plan.operations).toHaveLength(2);
      await applyPlan(driver, plan, contract, ALLOW_DESTRUCTIVE);
      await driver.query('INSERT INTO parent VALUES (8, 14)');
      await driver.query('INSERT INTO child VALUES (8, 2, 14)');
      await driver.query('DELETE FROM parent WHERE tenant_id = 8 AND parent_id = 14');
      expect(
        (await driver.query('SELECT tenant_id, parent_id FROM child WHERE child_id = 2')).rows,
      ).toEqual([{ tenant_id: 8, parent_id: null }]);
      const repaired = await controlAdapter.introspect(driver, undefined, 'public');
      expect(
        familyInstance.verifySchema({
          contract,
          schema: repaired,
          strict: true,
          frameworkComponents,
        }).ok,
      ).toBe(true);
      expect((await planContract(contract, repaired, ALLOW_DESTRUCTIVE)).operations).toEqual([]);
    },
    testTimeout,
  );
  it(
    'applies SET DEFAULT only to the selected column through a native migration',
    async () => {
      const source = PSL.replace(
        'parentId Int? @map("parent_id")',
        'parentId Int? @default(0) @map("parent_id")',
      ).replace('onDelete = SetNull', 'onDelete = SetDefault');
      const contract = buildContractFromPsl(source, 'managed');
      const before = await controlAdapter.introspect(driver, undefined, 'public');
      await applyPlan(
        driver,
        await planContract(contract, before, ALLOW_DESTRUCTIVE),
        contract,
        ALLOW_DESTRUCTIVE,
      );
      await driver.query('INSERT INTO parent VALUES (9, 0), (9, 15)');
      await driver.query('INSERT INTO child VALUES (9, 3, 15)');
      await driver.query('DELETE FROM parent WHERE tenant_id = 9 AND parent_id = 15');
      expect(
        (await driver.query('SELECT tenant_id, parent_id FROM child WHERE child_id = 3')).rows,
      ).toEqual([{ tenant_id: 9, parent_id: 0 }]);
      const after = await controlAdapter.introspect(driver, contract, 'public');
      const verification = familyInstance.verifySchema({
        contract,
        schema: after,
        strict: true,
        frameworkComponents,
      });
      expect(verification.ok, JSON.stringify(verification)).toBe(true);
      expect((await planContract(contract, after, ALLOW_DESTRUCTIVE)).operations).toEqual([]);
    },
    testTimeout,
  );
});
