import {
  crossShellImportOf,
  rewriteInternalModuleNames,
  ShellConfigError,
} from '@repo/tsdown/shell-build';
import { describe, expect, it } from 'vitest';

describe('the shell build rewrites internal module names in declarations', () => {
  it('rewrites a module augmentation and an inline import to their published specifiers', () => {
    const declarations = [
      "declare module '@internal/sql-relational-core/collection-methods' {",
      '  interface CollectionMethodRegistry {}',
      '}',
      'type Reference = import("@internal/sql-relational-core/index-reference").IndexReference;',
    ].join('\n');

    expect(rewriteInternalModuleNames(declarations, '@prisma/orm-target-postgres')).toBe(
      [
        "declare module '@prisma/orm-family-sql/relational-core/collection-methods' {",
        '  interface CollectionMethodRegistry {}',
        '}',
        'type Reference = import("@prisma/orm-family-sql/relational-core/index-reference").IndexReference;',
      ].join('\n'),
    );
  });

  it('throws for an augmentation of an internal module with no published mapping', () => {
    expect(() =>
      rewriteInternalModuleNames(
        "declare module '@internal/no-such-package' {}",
        '@prisma/orm-target-postgres',
      ),
    ).toThrow(ShellConfigError);
  });

  it('throws for a reference to a path another shell does not publish', () => {
    expect(() =>
      rewriteInternalModuleNames(
        'type Server = import("@internal/language-server").Server;',
        '@prisma/orm-target-postgres',
      ),
    ).toThrow(/@prisma\/orm-toolchain does not publish/);
  });
});

describe('the shell build imports another shell by its published path', () => {
  it('names the published path of a module another shell owns, and nothing for its own', () => {
    expect([
      crossShellImportOf('@internal/sql-relational-core/ast', '@prisma/orm-target-postgres'),
      crossShellImportOf('@internal/target-postgres', '@prisma/orm-target-postgres'),
    ]).toEqual(['@prisma/orm-family-sql/relational-core/ast', undefined]);
  });

  it.each(['@internal/language-server', '@internal/psl-parser/test'])(
    'throws for an import of %s, which its shell does not publish',
    (source) => {
      expect(() => crossShellImportOf(source, '@prisma/orm-target-postgres')).toThrow(
        /does not publish/,
      );
    },
  );
});
