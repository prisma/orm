import { markTypeOnlyStarExports } from '@repo/tsdown/shell-build';
import { describe, expect, it } from 'vitest';

describe('the shell build marks a declared star export type-only when its built module has no such star', () => {
  it('marks a star the built module does not make', () => {
    expect(
      markTypeOnlyStarExports(
        [
          'export * from "@prisma/orm-framework/contract/types";',
          "export * from '@prisma/orm-family-sql/contract/types'",
        ].join('\n'),
        'export {};\n',
      ),
    ).toBe(
      [
        'export type * from "@prisma/orm-framework/contract/types";',
        "export type * from '@prisma/orm-family-sql/contract/types'",
      ].join('\n'),
    );
  });

  it('keeps a star the built module also makes, whatever its quotes', () => {
    const declarations = 'export * from "@prisma/orm-family-sql/runtime";\n';
    expect(
      markTypeOnlyStarExports(declarations, "export * from '@prisma/orm-family-sql/runtime'\n"),
    ).toBe(declarations);
  });

  it('leaves a namespace star, an existing type star and a named export alone', () => {
    const declarations = [
      'export * as codecs from "@prisma/orm-family-sql/codecs";',
      'export type * from "@prisma/orm-framework/contract/types";',
      'export { a } from "@prisma/orm-framework/x";',
    ].join('\n');
    expect(markTypeOnlyStarExports(declarations, 'export {};\n')).toBe(declarations);
  });
});
