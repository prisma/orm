import { readFileSync } from 'node:fs';
import { resolve } from 'pathe';
import { expect, it } from 'vitest';

const PACKAGES = resolve(import.meta.dirname, '../../../..');

/** Each family keeps its own copy of the loader; a fix to one must reach the other. */
it('is the same in the SQL and Mongo families', () => {
  const copyIn = (family: string) =>
    readFileSync(
      resolve(PACKAGES, family, '2-authoring/contract-ts/src/import-typescript-module.ts'),
      'utf-8',
    );

  expect(copyIn('2-mongo-family')).toBe(copyIn('2-sql-family'));
});
