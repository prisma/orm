import { assembleAuthoringContributions } from '@internal/framework-components/control';
import { printPsl } from '@internal/psl-printer';
import { createDevDatabase } from '@repo/test-utils';
import { expect, it } from 'vitest';
import {
  ALLOW_DESTRUCTIVE,
  buildContractFromPsl,
  planContract,
} from './fixtures/native-enum-lifecycle';
import {
  createDriver,
  familyInstance,
  frameworkComponents,
  testTimeout,
} from './fixtures/runner-fixtures';

it(
  'infers a named CASE check without dropping its predicate or changing literal whitespace',
  async () => {
    const database = await createDevDatabase();
    const driver = await createDriver(database.connectionString);
    try {
      await driver.query(`CREATE TABLE multiline_check (
      id int PRIMARY KEY,
      required boolean NOT NULL,
      label text NOT NULL,
      CONSTRAINT multiline_check_shape CHECK (
        CASE WHEN required THEN label = '  preserved  ' ELSE label = 'other' END
      )
    )`);
      const tree = await familyInstance.introspect({ driver });
      const printed = printPsl(await familyInstance.inferPslContract(tree), {
        pslBlockDescriptors:
          assembleAuthoringContributions(frameworkComponents).pslBlockDescriptors,
      });
      expect(printed).toContain('@@check(');
      expect(printed).toContain('multiline_check_shape');
      expect(printed).not.toContain('prisma: skipped check');
      expect(printed).toContain("'  preserved  '");
      const reread = buildContractFromPsl(printed, 'managed');
      const plan = await planContract(reread, tree, ALLOW_DESTRUCTIVE);
      expect(plan.operations).toEqual([]);
      await driver.query("INSERT INTO multiline_check VALUES (1, true, '  preserved  ')");
      await expect(
        driver.query("INSERT INTO multiline_check VALUES (2, true, 'preserved')"),
      ).rejects.toThrow();
    } finally {
      await driver.close();
      await database.close();
    }
  },
  testTimeout,
);
