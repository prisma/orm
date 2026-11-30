import { deepStrictEqual } from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { publicPackages, unpublishedDestinations } from './break-reasons.mjs';

const record = (path, reason) => ({ path, export: '*', test: 'path', reason });

describe('unpublishedDestinations', () => {
  it('finds a reason that sends the user to a path no package publishes, and passes its own path and a published one', () => {
    deepStrictEqual(
      unpublishedDestinations([
        { name: '@prisma/orm-kept', exports: { './a': './dist/a.mjs' }, records: [] },
        {
          name: '@prisma/orm-facade',
          exports: {},
          records: [
            record('./gone', 'Import `@prisma/orm-kept/b`, which publishes the same module.'),
            record('./moved', 'Import `@prisma/orm-kept/a`.'),
            record('./own', '`@prisma/orm-facade/own` is no longer published.'),
            record('./other', 'Import `@prisma/orm-unknown/x`, which is not ours.'),
          ],
        },
      ]),
      ['@prisma/orm-facade: ./gone * -> @prisma/orm-kept/b'],
    );
  });

  it('finds no such reason in the repository', () => {
    const root = resolve(fileURLToPath(import.meta.url), '../../..');
    deepStrictEqual(unpublishedDestinations(publicPackages(root)), []);
  });
});
