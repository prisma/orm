import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import {
  createBuiltinLikeControlMutationDefaults,
  interpretSqlContract,
  postgresNativeScalarTypeDescriptors,
  postgresTarget,
  sqliteScalarColumnDescriptors,
  sqliteTarget,
} from './fixtures';

/**
 * `prisma contract emit` builds every SQL target through this interpreter.
 * Two fields of one model that name one column must be refused the same way
 * two models that name one table are: `CONTRACT.NAME_DUPLICATE`, naming both
 * fields and the column.
 */
const targets = [
  {
    name: 'PostgreSQL',
    target: postgresTarget,
    scalarColumnDescriptors: postgresNativeScalarTypeDescriptors,
  },
  {
    name: 'SQLite',
    target: sqliteTarget,
    scalarColumnDescriptors: sqliteScalarColumnDescriptors,
  },
] as const;

const cases = [
  {
    name: 'two @map attributes name one column',
    schema: `model User {
  id Int @id
  nickname String @map("display")
  fullName String @map("display")
}
`,
    message: 'Model "User" maps both "nickname" and "fullName" to column "display".',
    meta: { kind: 'column', name: 'display', first: 'nickname', second: 'fullName' },
  },
  {
    name: "an @map names another field's column",
    schema: `model User {
  id Int @id
  a Int
  b Int @map("a")
}
`,
    message: 'Model "User" maps both "a" and "b" to column "a".',
    meta: { kind: 'column', name: 'a', first: 'a', second: 'b' },
  },
] as const;

function interpret(
  schema: string,
  target: (typeof targets)[number],
): ReturnType<typeof interpretSqlContract> {
  return interpretSqlContract(schema, {
    target: target.target,
    scalarColumnDescriptors: target.scalarColumnDescriptors,
    composedExtensionContracts: new Map(),
    controlMutationDefaults: createBuiltinLikeControlMutationDefaults(),
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities: [],
  });
}

describe('duplicate mapped columns', () => {
  describe.each(targets)('$name', (target) => {
    it.each(cases)('refuses $name', ({ schema, message, meta }) => {
      expect(() => interpret(schema, target)).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.NAME_DUPLICATE',
          message,
          meta,
        }),
      );
    });
  });
});
