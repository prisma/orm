import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { forwardingTables, staleReadmes, withTable } from './facade-readme-forwarding.mjs';

const shells = new Map([
  [
    '@prisma/orm-framework',
    { kind: 'platform', dir: 'f', packages: [{ name: '@internal/contract', entry: 'contract' }] },
  ],
  [
    '@prisma/orm-family-sql',
    { kind: 'platform', dir: 's', packages: [{ name: '@internal/sql-runtime', entry: 'runtime' }] },
  ],
  [
    '@prisma/orm-db',
    {
      kind: 'facade',
      dir: 'db',
      packages: [],
      reexports: [
        { package: '@internal/contract', entry: 'contract', subpaths: ['types', 'hashing'] },
        { package: '@internal/sql-runtime', entry: 'family-runtime', subpaths: ['.'] },
      ],
    },
  ],
]);

describe('forwardingTables', () => {
  it('groups the paths a facade forwards unchanged, and names each renamed one', () => {
    deepStrictEqual(
      forwardingTables(shells).get('db'),
      [
        '| Namespace | Forwards |',
        '| --- | --- |',
        '| `/contract/hashing`, `/contract/types` | the same paths of `@prisma/orm-framework` |',
        '| `/family-runtime` | `@prisma/orm-family-sql/runtime` |',
        '',
      ].join('\n'),
    );
  });

  it('replaces only the table in a README', () => {
    strictEqual(
      withTable(
        '# A\n\n| Namespace | Forwards |\n| --- | --- |\n| old | row |\n\nAfter.\n',
        'TABLE\n',
        'x',
      ),
      '# A\n\nTABLE\n\nAfter.\n',
    );
  });

  it('replaces a table that ends the README with no final newline', () => {
    strictEqual(
      withTable('# A\n\n| Namespace | Forwards |\n| --- | --- |\n| old | row |', 'TABLE\n', 'x'),
      '# A\n\nTABLE\n',
    );
  });

  it('finds every facade README in step with its forwarded paths', async () => {
    deepStrictEqual(await staleReadmes(resolve(fileURLToPath(import.meta.url), '../..')), []);
  });
});
