import { deepStrictEqual } from 'node:assert/strict';
import { describe, it } from 'node:test';
import { internalNamesOf } from './internal-names.mjs';

const api = (...lines) => `# header\n${lines.join('\n')}\n`;

describe('internalNamesOf', () => {
  it('finds an import path, an exported name and a member named internal', () => {
    deepStrictEqual(
      internalNamesOf({
        packageName: '@prisma/orm-example',
        exports: { './utils/internal-error': './dist/a.mjs', './runtime': './dist/b.mjs' },
        apiText: api(
          './runtime: class InternalError extends Error',
          './runtime: class Kept, readonly required property isPrismaInternalError = true',
          './runtime: interface Runtime, required method internalState(): void',
          "./runtime: interface Features, readonly required property 'x/internal': boolean",
        ),
      }),
      [
        '@prisma/orm-example: import path ./utils/internal-error',
        '@prisma/orm-example: ./runtime exports InternalError',
        '@prisma/orm-example: ./runtime Kept has the member isPrismaInternalError',
        '@prisma/orm-example: ./runtime Runtime has the member internalState',
        "@prisma/orm-example: ./runtime Features has the member 'x/internal'",
      ],
    );
  });

  it('reads past the word in a type, a parameter, a string or a declaration that is not exported', () => {
    deepStrictEqual(
      internalNamesOf({
        packageName: '@prisma/orm-example',
        exports: { './contract': './dist/a.mjs' },
        apiText: api(
          "./contract: type PhantomKey = '__@internal/sql-contract/typeMaps@__'",
          './contract: class Statement, constructor(internals: Parts)',
          './contract: everything from @prisma/orm-other/internal',
          '(not exported) interface InternalHelper',
        ),
      }),
      [],
    );
  });
});
