import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import {
  createBuiltinLikeControlMutationDefaults,
  interpretSqlContract,
  modelsOf,
  postgresScalarTypeDescriptors,
  postgresTarget,
  sqliteScalarColumnDescriptors,
  sqliteTarget,
} from './fixtures';

const builtinControlMutationDefaults = createBuiltinLikeControlMutationDefaults();

const postgresCapabilities = { db: { scalarList: true } } as const;
const sqliteCapabilities = { db: {} } as const;

const listSchema = `model User {
  id Int @id
  tags String[]
}`;

describe('interpretPslDocumentToSqlContract scalar-list capability gating', () => {
  it('rejects a scalar list field against a target whose adapter lacks the scalarList capability', () => {
    const result = interpretSqlContract(listSchema, {
      target: sqliteTarget,
      scalarColumnDescriptors: sqliteScalarColumnDescriptors,
      composedExtensionContracts: new Map(),
      createNamespace: createTestSqlNamespace,
      ...fixtureInterpreterTypes,
      requiredCapabilities: sqliteCapabilities,
      controlMutationDefaults: builtinControlMutationDefaults,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_SCALAR_LIST_UNSUPPORTED_TARGET',
          message:
            'The scalar list field "User.tags" is unavailable: your contract declares no dependency on `db.scalarList`. To enable it, add `db.scalarList` to your contract\'s required capabilities.',
        }),
      ]),
    );
  });

  it('authors a scalar list field cleanly against a target whose adapter reports the scalarList capability', () => {
    const result = interpretSqlContract(listSchema, {
      target: postgresTarget,
      scalarColumnDescriptors: postgresScalarTypeDescriptors,
      composedExtensionContracts: new Map(),
      createNamespace: createTestSqlNamespace,
      ...fixtureInterpreterTypes,
      requiredCapabilities: postgresCapabilities,
      controlMutationDefaults: builtinControlMutationDefaults,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(modelsOf(result.value)).toMatchObject({
      User: {
        fields: {
          tags: {
            nullable: false,
            type: { kind: 'scalar', codecId: 'pg/text@1' },
            many: { elementNullable: false },
          },
        },
      },
    });
  });

  it('rejects a scalar list against an empty capability matrix (fail-closed)', () => {
    const result = interpretSqlContract(listSchema, {
      target: postgresTarget,
      scalarColumnDescriptors: postgresScalarTypeDescriptors,
      composedExtensionContracts: new Map(),
      createNamespace: createTestSqlNamespace,
      ...fixtureInterpreterTypes,
      requiredCapabilities: {},
      controlMutationDefaults: builtinControlMutationDefaults,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL_SCALAR_LIST_UNSUPPORTED_TARGET' }),
      ]),
    );
  });
});
