import { createDataTypeLookup } from '@internal/framework-components/codec';
import { assembleAuthoringContributions } from '@internal/framework-components/control';
import { printPsl } from '@internal/psl-printer';
import { buildSqlContractFromDefinition } from '@internal/sql-contract-ts/contract-builder';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codecs';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { createDevDatabase } from '@repo/test-utils';
import { expect, it } from 'vitest';
import {
  ALLOW_DESTRUCTIVE,
  buildContractFromPsl,
  planContract,
} from './fixtures/native-enum-lifecycle';
import {
  controlAdapter,
  createDriver,
  familyInstance,
  frameworkComponents,
  testTimeout,
} from './fixtures/runner-fixtures';

it(
  'prints a physical foreign key without a client relation, preserving the database and canonical PSL',
  async () => {
    const database = await createDevDatabase();
    const driver = await createDriver(database.connectionString);
    try {
      await driver.query('CREATE TABLE parent (id int PRIMARY KEY)');
      await driver.query(
        'CREATE TABLE child (id int PRIMARY KEY, parent_id int NOT NULL, CONSTRAINT child_parent_fk FOREIGN KEY (parent_id) REFERENCES parent (id) ON DELETE CASCADE ON UPDATE RESTRICT)',
      );
      const int = { codecId: 'pg/int4@1' } as const;
      const original = buildSqlContractFromDefinition(
        {
          warnings: undefined,
          target: postgresPack,
          createNamespace: postgresCreateNamespace,
          models: [
            {
              modelName: 'Parent',
              tableName: 'parent',
              fields: [{ fieldName: 'id', columnName: 'id', descriptor: int, nullable: false }],
              id: { columns: ['id'] },
            },
            {
              modelName: 'Child',
              tableName: 'child',
              fields: [
                { fieldName: 'id', columnName: 'id', descriptor: int, nullable: false },
                {
                  fieldName: 'parentId',
                  columnName: 'parent_id',
                  descriptor: int,
                  nullable: false,
                },
              ],
              id: { columns: ['id'] },
              foreignKeys: [
                {
                  columns: ['parent_id'],
                  references: { model: 'Parent', table: 'parent', columns: ['id'] },
                  name: 'child_parent_fk',
                  index: false,
                  onDelete: 'cascade',
                  onUpdate: 'restrict',
                },
              ],
            },
          ],
        },
        createPostgresBuiltinCodecLookup(),
        createDataTypeLookup(postgresDataTypes),
      );
      const printOptions = {
        pslBlockDescriptors:
          assembleAuthoringContributions(frameworkComponents).pslBlockDescriptors,
      };
      const printed = printPsl(familyInstance.buildPslContract(original).document, printOptions);
      expect(printed).toContain('foreign_key ');
      expect(printed).toContain('onDelete = Cascade');
      expect(printed).not.toContain('@relation');
      const reread = buildContractFromPsl(printed, 'managed');
      expect(reread.domain).toEqual(original.domain);
      expect(printPsl(familyInstance.buildPslContract(reread).document, printOptions)).toBe(
        printed,
      );
      const schema = await controlAdapter.introspect(driver, undefined, 'public');
      expect((await planContract(reread, schema, ALLOW_DESTRUCTIVE)).operations).toEqual([]);
      await driver.query('INSERT INTO parent VALUES (1)');
      await driver.query('INSERT INTO child VALUES (2, 1)');
      await driver.query('DELETE FROM parent WHERE id = 1');
      expect((await driver.query('SELECT * FROM child')).rows).toEqual([]);
    } finally {
      await driver.close();
      await database.close();
    }
  },
  testTimeout,
);
