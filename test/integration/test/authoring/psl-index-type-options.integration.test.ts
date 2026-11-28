import { ContractValidationError } from '@internal/contract/contract-validation-error';
import type { AuthoringTypeConstructorDescriptor } from '@internal/framework-components/authoring';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { bindPslSchema } from '@internal/psl-parser/test';
import { interpretPslDocumentToSqlContract } from '@internal/sql-contract-psl';
import {
  describeUnsupportedSqlAttribute,
  sqlAttributeSpecs,
} from '@internal/sql-contract-psl/attribute-specs';
import { sqlContextInput } from '@internal/sql-contract-psl/test';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codecs';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
// postgresPack is used directly in interpretPslDocumentToSqlContract (not in defineContract).
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import { fixtureIndexTypePack } from '../fixture-index-type-pack/pack';

const scalarColumnDescriptors = new Map<string, { codecId: string }>([
  ['Int', { codecId: 'pg/int4@1' }],
  ['String', { codecId: 'pg/text@1' }],
]);

const scalarTypeConstructors: Record<string, AuthoringTypeConstructorDescriptor> =
  Object.fromEntries(
    [...scalarColumnDescriptors].map(([name, output]) => [
      name,
      { kind: 'typeConstructor' as const, output },
    ]),
  );

const postgresDataTypeLookup = createDataTypeLookup(postgresDataTypes);

function interpret(schema: string) {
  const bound = bindPslSchema(schema, {
    sourceId: 'index-type-options.prisma',
    context: {
      composedExtensions: [fixtureIndexTypePack.id],
      defaultNamespaceId: 'public',
      composedExtensionContracts: new Map(),
      authoringContributions: {
        type: scalarTypeConstructors,
        entityTypes: {},
        pslBlockDescriptors: {},
        modelAttributes: {},
        attributeSpecs: sqlAttributeSpecs,
        dataTypes: {},
      },
      pslDiagnostics: { describeUnsupportedAttribute: describeUnsupportedSqlAttribute },
      codecLookup: createPostgresBuiltinCodecLookup(),
      controlMutationDefaults: { defaultFunctionRegistry: new Map(), generatorDescriptors: [] },
      generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
      dataTypes: { entries: {}, lookup: postgresDataTypeLookup, dataTypeOfCodec: () => undefined },
      resolvedInputs: [],
      capabilities: { sql: { scalarList: true } },
    },
  });
  return withSeedDiagnostics(
    interpretPslDocumentToSqlContract({
      documents: bound.documents,
      sources: bound.sources,
      symbolTable: bound.symbolTable,
      binder: bound.binder,
      ...sqlContextInput(bound.context),
      target: postgresPack,
      composedExtensionPackRefs: [fixtureIndexTypePack],
      createNamespace: postgresCreateNamespace,
    }),
    bound.seedDiagnostics,
  );
}

describe("PSL @@index type and options — integration with an extension pack's index type", () => {
  it('lowers the documented example to a Contract IR index node carrying type, options, and name', () => {
    const result = interpret(`model Doc {
  id Int @id
  body String
  @@index([body], type: "fixture_am", options: { key_column: "id" }, map: "doc_body_fixture_idx")
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.storage).toMatchObject({
      namespaces: {
        public: {
          entries: {
            table: {
              Doc: {
                indexes: [
                  {
                    columns: ['body'],
                    name: 'doc_body_fixture_idx',
                    type: 'fixture_am',
                    options: { key_column: 'id' },
                  },
                ],
              },
            },
          },
        },
      },
    });
  });

  it('the interpreter rejects a PSL-authored index whose options miss a required key', () => {
    let thrown: unknown;
    try {
      interpret(`model Doc {
  id Int @id
  body String
  @@index([body], type: "fixture_am", options: { wrong_field: "x" })
}`);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ContractValidationError);
    const message = (thrown as ContractValidationError).message;
    expect(message).toContain('fixture_am');
    expect(message).toContain('key_column');
  });

  it('the interpreter rejects a PSL-authored index whose type is not registered', () => {
    expect(() =>
      interpret(`model Doc {
  id Int @id
  body String
  @@index([body], type: "made-up")
}`),
    ).toThrow(/unregistered index type "made-up"/);
  });

  it('the interpreter rejects an empty options literal when a key is required', () => {
    expect(() =>
      interpret(`model Doc {
  id Int @id
  body String
  @@index([body], type: "fixture_am", options: {})
}`),
    ).toThrow(/key_column/);
  });
});
