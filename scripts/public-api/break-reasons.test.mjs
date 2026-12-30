import { deepStrictEqual } from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { publicPackages, reasonProblems, repositoryInputs } from './break-reasons.mjs';

const record = (path, reason) => ({ path, export: '*', test: 'path', reason });
const kept = {
  name: '@prisma/orm-kept',
  exports: { './a': './dist/a.mjs' },
  names: new Map([['./a', new Set(['one', 'TwoNew'])]]),
  records: [],
};
const facade = (...records) => ({
  name: '@prisma/orm-facade',
  exports: {},
  names: new Map(),
  records,
});

describe('reasonProblems', () => {
  it('finds a reason that names an unpublished path or a package that is not ours, and passes its own path and a published one', () => {
    deepStrictEqual(
      reasonProblems([
        kept,
        facade(
          record('./gone', 'Import `@prisma/orm-kept/b`, which publishes the same module.'),
          record('./moved', 'Import `@prisma/orm-kept/a`.'),
          record('./own', '`@prisma/orm-facade/own` is no longer published.'),
          record('./other', 'Import `@prisma/orm-unknown/x`.'),
        ),
      ]),
      [
        '@prisma/orm-facade: ./gone *: names @prisma/orm-kept/b, which is not published',
        '@prisma/orm-facade: ./other *: names @prisma/orm-unknown/x, of a package that is not ours',
      ],
    );
  });

  it('checks a claim of the same declarations against the names the removed path exported, renames included', () => {
    const removedNames = {
      '@prisma/orm-platform/x': ['one', 'Two'],
      '@prisma/orm-platform/y': ['three'],
    };
    const claim = 'import `@prisma/orm-kept/a`, which exports the same declarations';
    deepStrictEqual(
      reasonProblems(
        [
          kept,
          facade(
            record('./x', `${claim}, with \`Two\` renamed \`TwoNew\`.`),
            record('./x', `${claim}.`),
            record('./y', `${claim}.`),
            record('./z', `${claim}.`),
          ),
        ],
        { removedNames, renamed: { Two: 'TwoNew' } },
      ),
      [
        '@prisma/orm-facade: ./x *: does not say Two is now TwoNew',
        '@prisma/orm-facade: ./y *: @prisma/orm-kept/a does not export three',
        '@prisma/orm-facade: ./z *: claims the same declarations, but no single removed path matches it',
      ],
    );
  });

  it('checks a claim of the same module against the names that module lost, and its renames', () => {
    const removedNames = { '@prisma/orm-kept/a': ['one', 'lost'] };
    const claim = 'import `@prisma/orm-kept/a`, which publishes the same module';
    deepStrictEqual(
      reasonProblems(
        [
          kept,
          facade(
            record('./x', `${claim}.`),
            record('./y', `${claim}, with \`Two\` renamed \`TwoNew\`.`),
          ),
        ],
        { removedNames, renamed: { Two: 'TwoNew' } },
      ),
      [
        '@prisma/orm-facade: ./x *: @prisma/orm-kept/a no longer exports lost, which the reason does not name',
        '@prisma/orm-facade: ./x *: does not say @prisma/orm-kept/a renamed a name to TwoNew',
        '@prisma/orm-facade: ./y *: @prisma/orm-kept/a no longer exports lost, which the reason does not name',
      ],
    );
  });

  it('counts as lost a name the destination package records at that path and no longer lists', () => {
    const platform = {
      name: '@prisma/orm-platform',
      exports: { './c': './dist/c.mjs' },
      names: new Map([['./c', new Set(['kept'])]]),
      records: [
        { path: './c', export: 'gone', test: 'value', reason: 'Removed.' },
        { path: './c', export: 'kept', test: 'type', reason: 'Changed.' },
      ],
    };
    const claim = 'import `@prisma/orm-platform/c`, which publishes the same module';
    deepStrictEqual(
      reasonProblems([
        platform,
        facade(
          record('./a', `${claim}.`),
          record('./b', `${claim}, except \`gone\`, which is no longer published.`),
          record(
            './d',
            'Its module, `@prisma/orm-platform/c`, is still published but no longer exports 2 of its names.',
          ),
          record(
            './e',
            'Its module, `@prisma/orm-platform/c`, is still published but no longer exports 1 of its names.',
          ),
        ),
      ]),
      [
        '@prisma/orm-facade: ./a *: @prisma/orm-platform/c no longer exports gone, which the reason does not name',
        '@prisma/orm-facade: ./d *: says @prisma/orm-platform/c lost 2 names; it lost 1',
      ],
    );
  });

  it('finds no problem in the repository', async () => {
    const root = resolve(fileURLToPath(import.meta.url), '../../..');
    deepStrictEqual(reasonProblems(publicPackages(root), await repositoryInputs(root)), []);
  });
});
