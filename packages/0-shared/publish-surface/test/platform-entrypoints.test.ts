import { describe, expect, it } from 'vitest';
import {
  buildOwnerIndex,
  platformEntrypointOf,
  ShellMappingError,
} from '../src/platform-entrypoints';
import type { ShellDefinition, ShellName } from '../src/shells';

describe('platformEntrypointOf', () => {
  it('reports the owning shell alongside the entrypoint', () => {
    expect(platformEntrypointOf('@internal/sql-contract/types')).toEqual({
      shell: '@prisma/orm-family-sql',
      id: '@prisma/orm-family-sql/contract/types',
      published: true,
    });
  });

  it('drops the entry namespace for a package that occupies the shell itself', () => {
    expect(platformEntrypointOf('@internal/postgres/migration')).toEqual({
      shell: '@prisma/orm-postgres',
      id: '@prisma/orm-postgres/migration',
      published: true,
    });
  });

  it('names the shell itself for a package that occupies it, with no subpath', () => {
    expect(platformEntrypointOf('@internal/postgres')).toEqual({
      shell: '@prisma/orm-postgres',
      id: '@prisma/orm-postgres',
      published: true,
    });
  });

  it('says whether the owning shell publishes the subpath', () => {
    expect(
      [
        '@internal/cli/control-api',
        '@internal/cli/standalone',
        '@internal/psl-parser/type-alias-base',
        '@internal/psl-parser/test',
        '@internal/language-server',
        '@internal/cli',
        '@internal/sql-contract-prisma7',
      ].map((specifier) => platformEntrypointOf(specifier).published),
    ).toEqual([true, false, true, false, false, true, false]);
  });

  it('refuses a specifier no shell maps', () => {
    expect(() => platformEntrypointOf('@internal/not-a-package')).toThrow(ShellMappingError);
    expect(() => platformEntrypointOf('@internal/not-a-package')).toThrow(
      /is not mapped to any published shell/,
    );
  });
});

describe('buildOwnerIndex', () => {
  const shell = (packages: ShellDefinition['packages']): ShellDefinition => ({
    dir: 'packages/9-public/@prisma/orm-framework',
    kind: 'platform',
    packages,
  });

  it('indexes each package against the shell that publishes it', () => {
    const index = buildOwnerIndex(
      new Map<ShellName, ShellDefinition>([
        ['@prisma/orm-framework', shell([{ dir: 'a', name: '@internal/a', entry: 'a' }])],
        [
          '@prisma/orm-family-sql',
          shell([
            { dir: 'b', name: '@internal/b', entry: '' },
            { dir: 'c', name: '@internal/c', entry: 'c', published: false },
          ]),
        ],
      ]),
    );

    expect([index.get('@internal/a'), index.get('@internal/b'), index.get('@internal/c')]).toEqual([
      { shell: '@prisma/orm-framework', entry: 'a', subpaths: undefined, published: true },
      { shell: '@prisma/orm-family-sql', entry: '', subpaths: undefined, published: true },
      { shell: '@prisma/orm-family-sql', entry: 'c', subpaths: undefined, published: false },
    ]);
  });

  it('refuses a package claimed by two shells, which would publish it twice', () => {
    const duplicated = new Map<ShellName, ShellDefinition>([
      ['@prisma/orm-framework', shell([{ dir: 'a', name: '@internal/a', entry: 'a' }])],
      ['@prisma/orm-family-sql', shell([{ dir: 'a2', name: '@internal/a', entry: 'a' }])],
    ]);

    expect(() => buildOwnerIndex(duplicated)).toThrow(ShellMappingError);
    expect(() => buildOwnerIndex(duplicated)).toThrow(
      /@internal\/a is mapped to both @prisma\/orm-framework and @prisma\/orm-family-sql/,
    );
  });
});
