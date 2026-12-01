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

const printOptions = {
  pslBlockDescriptors: assembleAuthoringContributions(frameworkComponents).pslBlockDescriptors,
};

it('round-trips native ignored columns and tables without changing storage or client models', () => {
  const original = buildContractFromPsl(
    `namespace public {
    model Visible {
      id Int @id
      hidden Int @default(0) @map("physical_revision") @ignore
      @@index([hidden], map: "revision_index")
      @@map("visible")
    }
    model Archive {
      id Int @id
      sourceId Int @map("source_id")
      @@ignore
      @@map("archive")
    }
    foreign_key archiveSource {
      source = Archive
      target = Visible
      columns = ["source_id"]
      references = ["id"]
      onDelete = Cascade
      @@map("archive_source_fk")
    }
  }`,
    'managed',
  );
  const printed = printPsl(familyInstance.buildPslContract(original).document, printOptions);
  expect(printed).toContain('@@ignore');
  expect(printed).toContain('@ignore');
  const reread = buildContractFromPsl(printed, 'managed');
  expect(reread.domain).toEqual(original.domain);
  expect(reread.storage).toEqual(original.storage);
  expect(reread.roots).toEqual(original.roots);
  expect(printPsl(familyInstance.buildPslContract(reread).document, printOptions)).toBe(printed);
});

it('keeps storage-only namespaces out of the domain and avoids cross-namespace name collisions', () => {
  const original = buildContractFromPsl(
    `namespace public {
    model Hidden {
      id Int @id
      @@ignore
    }
  }
  namespace archive {
    model Hidden {
      id Int @id
      @@ignore
    }
    foreign_key hiddenParent {
      source = Hidden
      target = public.Hidden
      columns = ["id"]
      references = ["id"]
      onDelete = Cascade
      @@map("archive_parent_fk")
    }
  }`,
    'managed',
  );
  const printed = printPsl(familyInstance.buildPslContract(original).document, printOptions);
  const reread = buildContractFromPsl(printed, 'managed');
  expect(reread.storage).toEqual(original.storage);
  expect(reread.domain).toEqual(original.domain);
  expect(Object.keys(reread.domain.namespaces)).toEqual(['public']);
  expect(reread.roots).toEqual({});
  expect(printPsl(familyInstance.buildPslContract(reread).document, printOptions)).toBe(printed);
});

it(
  'prints pre-existing storage-only declarations with collision-safe names and no database drift',
  async () => {
    const database = await createDevDatabase();
    const driver = await createDriver(database.connectionString);
    try {
      await driver.query(
        'CREATE TABLE visible (id int PRIMARY KEY, label_revision int NOT NULL, revision int NOT NULL DEFAULT 0)',
      );
      await driver.query('CREATE INDEX revision_index ON visible (revision)');
      await driver.query(
        'CREATE TABLE "audit-log" (id int PRIMARY KEY, source_id int NOT NULL, CONSTRAINT archive_source_fk FOREIGN KEY (source_id) REFERENCES visible (id) ON DELETE CASCADE)',
      );
      const int = { codecId: 'pg/int4@1' } as const;
      const original = buildSqlContractFromDefinition(
        {
          warnings: undefined,
          target: postgresPack,
          defaultControlPolicy: 'managed',
          createNamespace: postgresCreateNamespace,
          models: [
            {
              modelName: 'storage_audit_log',
              tableName: 'visible',
              fields: [
                { fieldName: 'id', columnName: 'id', descriptor: int, nullable: false },
                {
                  fieldName: 'storage_revision',
                  columnName: 'label_revision',
                  descriptor: int,
                  nullable: false,
                },
              ],
              id: { columns: ['id'] },
              indexes: [
                {
                  columns: ['revision'],
                  map: 'revision_index',
                  name: undefined,
                  unique: undefined,
                  where: undefined,
                  type: undefined,
                  options: undefined,
                },
              ],
            },
          ],
          tables: [
            {
              tableName: 'visible',
              columns: [
                {
                  columnName: 'revision',
                  descriptor: int,
                  nullable: false,
                  default: { kind: 'literal', value: 0 },
                },
              ],
            },
            {
              tableName: 'audit-log',
              columns: [
                { columnName: 'id', descriptor: int, nullable: false },
                { columnName: 'source_id', descriptor: int, nullable: false },
              ],
              id: { columns: ['id'] },
              foreignKeys: [
                {
                  columns: ['source_id'],
                  references: { model: 'storage_audit_log', table: 'visible', columns: ['id'] },
                  name: 'archive_source_fk',
                  onDelete: 'cascade',
                  index: false,
                },
              ],
            },
          ],
        },
        createPostgresBuiltinCodecLookup(),
        createDataTypeLookup(postgresDataTypes),
      );
      const printed = printPsl(familyInstance.buildPslContract(original).document, printOptions);
      expect(printed).toContain('model storage_audit_log2');
      expect(printed).toContain('storage_revision2');
      expect(printed).toContain('@@ignore');
      expect(printed).toContain('foreign_key ');
      const reread = buildContractFromPsl(printed, 'managed');
      expect(reread.domain).toEqual(original.domain);
      expect(reread.roots).toEqual(original.roots);
      expect(Object.keys(reread.domain.namespaces['public']?.models ?? {})).toEqual([
        'storage_audit_log',
      ]);
      expect(printPsl(familyInstance.buildPslContract(reread).document, printOptions)).toBe(
        printed,
      );
      const schema = await controlAdapter.introspect(driver, reread, 'public');
      const plan = await planContract(reread, schema, ALLOW_DESTRUCTIVE);
      expect(await Promise.all(plan.operations)).toEqual([]);
      await driver.query('INSERT INTO visible (id, label_revision) VALUES (1, 2)');
      await driver.query('INSERT INTO "audit-log" VALUES (3, 1)');
      expect((await driver.query('SELECT revision FROM visible')).rows).toEqual([{ revision: 0 }]);
      await driver.query('DELETE FROM visible WHERE id = 1');
      expect((await driver.query('SELECT * FROM "audit-log"')).rows).toEqual([]);
    } finally {
      await driver.close();
      await database.close();
    }
  },
  testTimeout,
);
