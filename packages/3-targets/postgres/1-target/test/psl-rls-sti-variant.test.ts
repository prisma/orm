import type { AuthoringTypeConstructorDescriptor } from '@internal/framework-components/authoring';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import { assembleAuthoringContributions } from '@internal/framework-components/control';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { type BoundPslSchema, bindPslSchema } from '@internal/psl-parser/test';
import { interpretPslDocumentToSqlContract } from '@internal/sql-contract-psl';
import {
  describeUnsupportedSqlAttribute,
  sqlAttributeSpecs,
} from '@internal/sql-contract-psl/attribute-specs';
import { sqlContextInput } from '@internal/sql-contract-psl/test';
import { describe, expect, it } from 'vitest';
import {
  postgresAuthoringEntityTypes,
  postgresAuthoringModelAttributes,
  postgresAuthoringPslBlockDescriptors,
} from '../src/core/authoring';
import { createPostgresBuiltinCodecLookup } from '../src/core/codec-registry';
import { postgresTextDataTypes } from '../src/core/data-types';
import type { PostgresSchema } from '../src/core/postgres-schema';
import { postgresCreateNamespace } from '../src/core/postgres-schema';
import { postgresDataTypeSupport } from './fixtures/postgres-data-type-support';

const assembled = assembleAuthoringContributions([
  {
    authoring: {
      entityTypes: postgresAuthoringEntityTypes,
      pslBlockDescriptors: postgresAuthoringPslBlockDescriptors,
      modelAttributes: postgresAuthoringModelAttributes,
    },
  },
]);

const scalarTypeConstructors: Record<string, AuthoringTypeConstructorDescriptor> = {
  String: { kind: 'typeConstructor', output: { codecId: 'pg/text@1' } },
  Int: { kind: 'typeConstructor', output: { codecId: 'pg/int4@1' } },
};

const context: BoundPslSchema['context'] = {
  composedExtensions: [],
  defaultNamespaceId: 'public',
  composedExtensionContracts: new Map(),
  authoringContributions: {
    ...assembled,
    type: { ...scalarTypeConstructors, ...assembled.type },
    attributeSpecs: sqlAttributeSpecs,
  },
  pslDiagnostics: { describeUnsupportedAttribute: describeUnsupportedSqlAttribute },
  codecLookup: createPostgresBuiltinCodecLookup(),
  controlMutationDefaults: { defaultFunctionRegistry: new Map(), generatorDescriptors: [] },
  generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
  dataTypes: { ...postgresDataTypeSupport, textDataTypes: postgresTextDataTypes },
  resolvedInputs: [],
  capabilities: { sql: { scalarList: true } },
};

function interpret(source: string) {
  const bound = bindPslSchema(source, { sourceId: 'psl-rls-sti-variant.test.psl', context });
  return withSeedDiagnostics(
    interpretPslDocumentToSqlContract({
      documents: bound.documents,
      sources: bound.sources,
      symbolTable: bound.symbolTable,
      binder: bound.binder,
      ...sqlContextInput(bound.context),
      target: {
        kind: 'target',
        familyId: 'sql',
        targetId: 'postgres',
        id: 'postgres',
        version: '0.0.1',
        capabilities: {},
        defaultNamespaceId: 'public',
      },
      createNamespace: postgresCreateNamespace,
    }),
    bound.seedDiagnostics,
  );
}

const personWith = (attributes: string) => `model Person {
  id   Int    @id
  kind String

  @@discriminator(kind)
  @@map("person")
${attributes}
}`;

const staffWith = (attributes: string) => `model Staff {
  badge String?

  @@base(Person, "staff")
${attributes}
}`;

const readPolicyOn = (target: string) => `policy_select read_staff {
  target = ${target}
  roles  = [app_user]
  using  = sql\`kind = 'staff'\`
}`;

function codesOf(source: string) {
  const result = interpret(source);
  return result.ok ? [] : result.failure.diagnostics.map((diagnostic) => diagnostic.code);
}

function publicSchemaOf(source: string): PostgresSchema {
  const result = interpret(source);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return result.value.storage.namespaces['public'] as PostgresSchema;
}

describe('row-level security on a single-table variant', () => {
  it('refuses @@rls on the variant, which would enable it on the table of every variant', () => {
    expect(codesOf([personWith(''), staffWith('  @@rls')].join('\n\n'))).toEqual([
      'PSL_TABLE_ENTITY_ON_STI_VARIANT',
    ]);
  });

  it('refuses a policy that targets the variant, without also asking for @@rls on it', () => {
    expect(codesOf([personWith(''), staffWith(''), readPolicyOn('Staff')].join('\n\n'))).toEqual([
      'PSL_TABLE_ENTITY_ON_STI_VARIANT',
    ]);
  });

  it('keeps @@rls and a policy on the base table, with the policy limited to the variant by its predicate', () => {
    const schema = publicSchemaOf(
      [personWith('  @@rls'), staffWith(''), readPolicyOn('Person')].join('\n\n'),
    );

    expect(Object.keys(schema.rls)).toEqual(['person']);
    expect(Object.values(schema.policy)).toMatchObject([
      { tableName: 'person', using: "kind = 'staff'" },
    ]);
  });

  it('lowers no entity for a refused policy, so it cannot collide with a valid policy of the same name', () => {
    const people = `namespace people {
${personWith('  @@rls')}

${staffWith('')}
}`;
    const audit = `namespace audit {
${readPolicyOn('people.Person')}
}`;

    expect(codesOf([people, audit].join('\n\n'))).toEqual([]);
    expect(codesOf([people, audit, readPolicyOn('people.Staff')].join('\n\n'))).toEqual([
      'PSL_TABLE_ENTITY_ON_STI_VARIANT',
    ]);
  });

  it('keeps @@rls and a policy on a multi-table variant, which has a table of its own', () => {
    const schema = publicSchemaOf(
      [personWith(''), staffWith('  @@map("staff")\n  @@rls'), readPolicyOn('Staff')].join('\n\n'),
    );

    expect(Object.keys(schema.rls)).toEqual(['staff']);
    expect(Object.values(schema.policy)).toMatchObject([{ tableName: 'staff' }]);
  });
});
