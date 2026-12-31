import type {
  AuthoringContributions,
  AuthoringEntityTypeFactoryOutput,
} from '@internal/framework-components/authoring';
import type { PslBlockSpecDescriptor } from '@internal/psl-parser';
import { entityRef, modelAttribute, structBlock } from '@internal/psl-parser';
import type { SqlModelTableEntityOutput } from '@internal/sql-contract/entity-handle-lowering-hook';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import { interpretSqlContract, postgresScalarTypeDescriptors, postgresTarget } from './fixtures';

const modelParameter = (key: string) =>
  structBlock({
    parameters: {
      [key]: { type: entityRef({ kind: 'model' }), documentation: 'The model of the block.' },
    },
  });

const guardBlock = {
  kind: 'pslBlock',
  keyword: 'guard_rule',
  discriminator: 'guard',
  name: { required: true },
  spec: () => modelParameter('target'),
  requiresModelAttribute: { parameter: 'target', attribute: 'guarded' },
} satisfies PslBlockSpecDescriptor;

const metadataBlock = {
  kind: 'pslBlock',
  keyword: 'model_metadata',
  discriminator: 'metadata',
  name: { required: true },
  spec: () => modelParameter('model'),
} satisfies PslBlockSpecDescriptor;

const passThrough = { factory: (raw: unknown) => raw };

const modelTableOutput = {
  ...passThrough,
  onModelTable: true,
} as const satisfies AuthoringEntityTypeFactoryOutput<unknown, unknown> & SqlModelTableEntityOutput;

const contributions: AuthoringContributions = {
  entityTypes: {
    guard: {
      kind: 'entity',
      discriminator: 'guard',
      output: modelTableOutput,
    },
    guarded: {
      kind: 'entity',
      discriminator: 'guarded',
      output: modelTableOutput,
    },
    metadata: { kind: 'entity', discriminator: 'metadata', output: passThrough },
    stamp: { kind: 'entity', discriminator: 'stamp', output: passThrough },
  },
  pslBlockDescriptors: { guard_rule: guardBlock, model_metadata: metadataBlock },
  modelAttributes: {
    guarded: {
      kind: 'modelAttribute',
      attribute: 'guarded',
      spec: () => modelAttribute('guarded', { documentation: 'Guards the table of this model.' }),
      lower: (_parsed: Record<never, never>, ctx) => ({
        key: ctx.storageName,
        entity: { kind: 'guarded', tableName: ctx.storageName },
      }),
    },
    stamp: {
      kind: 'modelAttribute',
      attribute: 'stamp',
      spec: () => modelAttribute('stamp', { documentation: 'Records the model in a catalog.' }),
      lower: (_parsed: Record<never, never>, ctx) => ({
        key: ctx.modelName,
        entity: { modelName: ctx.modelName },
      }),
    },
  },
};

function interpret(schema: string) {
  return interpretSqlContract(schema, {
    target: postgresTarget,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    composedExtensionContracts: new Map(),
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities: ['db.scalarList'],
    authoringContributions: contributions,
  });
}

const personWith = (attributes: string) => `model Person {
  id   Int    @id
  kind String

  @@discriminator(kind)
  @@map("person")
${attributes}
}`;

const person = personWith('');

const staffWith = (attributes: string) => `model Staff {
  badge String?

  @@base(Person, "staff")
${attributes}
}`;

const guardOn = (model: string) => `guard_rule guard_staff {
  target = ${model}
}`;

function entriesOf(schema: string, namespaceId = 'public') {
  const result = interpret(schema);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return result.value.storage.namespaces[namespaceId]?.entries;
}

function diagnosticsOf(schema: string) {
  const result = interpret(schema);
  if (result.ok) throw new Error('expected the schema to be refused');
  return result.failure.diagnostics.map(({ code, message, span }) => ({
    code,
    message,
    offset: span?.start.offset,
  }));
}

describe('what a single-table variant would put on the table it shares', () => {
  it('refuses a model attribute whose entity belongs to the table', () => {
    const schema = [person, staffWith('  @@guarded')].join('\n\n');

    expect(diagnosticsOf(schema)).toEqual([
      {
        code: 'PSL_TABLE_ENTITY_ON_STI_VARIANT',
        message:
          'Model "Staff" declares "@@guarded", but it shares its base model "Person"\'s storage table (single-table inheritance via @@base), so "@@guarded" would apply to the rows of every variant of "Person". Declare it on "Person" instead.',
        offset: schema.indexOf('@@guarded'),
      },
    ]);
  });

  it('refuses an extension block whose entity belongs to the table of the variant it targets, and nothing else', () => {
    const schema = [person, staffWith(''), guardOn('Staff')].join('\n\n');

    expect(diagnosticsOf(schema)).toEqual([
      {
        code: 'PSL_TABLE_ENTITY_ON_STI_VARIANT',
        message:
          '`guard_rule` block "guard_staff" targets model "Staff", but it shares its base model "Person"\'s storage table (single-table inheritance via @@base), so the block would apply to the rows of every variant of "Person". Target "Person" instead.',
        offset: schema.indexOf('target = Staff'),
      },
    ]);
  });

  it.each([
    ['outside the namespace', '', 'people.Staff', 'people.Person'],
    ['inside the namespace', 'people', 'Staff', 'Person'],
  ])(
    'names the base so that it resolves from a block %s, when another namespace has a model of the same name',
    (_case, blockNamespace, target, suggested) => {
      const schemaTargeting = (written: string) => {
        const block = guardOn(written);
        return [
          'model Person {\n  id Int @id\n\n  @@map("public_person")\n  @@guarded\n}',
          `namespace people {\n${personWith('  @@guarded')}\n\n${staffWith('')}\n${blockNamespace === 'people' ? `\n${block}\n` : ''}}`,
          blockNamespace === '' ? block : '',
        ].join('\n\n');
      };

      expect(diagnosticsOf(schemaTargeting(target))).toEqual([
        expect.objectContaining({
          code: 'PSL_TABLE_ENTITY_ON_STI_VARIANT',
          message: expect.stringContaining(`Target "${suggested}" instead.`),
        }),
      ]);
      expect(
        entriesOf(schemaTargeting(suggested), blockNamespace === '' ? 'public' : 'people'),
      ).toMatchObject({
        guard: {
          guard_staff: {
            resolvedModelRefs: { target: { namespaceId: 'people', tableName: 'person' } },
          },
        },
      });
    },
  );

  it('leaves a variant whose base is in another namespace to the refusal that asks for @@map', () => {
    const schema = [
      `namespace people {\n${person}\n}`,
      staffWith('  @@guarded').replace('Person', 'people.Person'),
      guardOn('Staff'),
    ].join('\n\n');

    expect(diagnosticsOf(schema).map(({ code }) => code)).toEqual([
      'PSL_BASE_IN_OTHER_NAMESPACE_WITHOUT_MAP',
    ]);
  });

  it('keeps a model attribute and an extension block that only name the variant', () => {
    const schema = [
      person,
      staffWith('  @@stamp'),
      'model_metadata staff_metadata {\n  model = Staff\n}',
    ].join('\n\n');

    expect(entriesOf(schema)).toMatchObject({
      stamp: { Staff: { modelName: 'Staff' } },
      metadata: { staff_metadata: { resolvedModelRefs: { model: { tableName: 'person' } } } },
    });
  });

  it('keeps a model attribute and an extension block on the base model', () => {
    const schema = [personWith('  @@guarded'), staffWith(''), guardOn('Person')].join('\n\n');

    expect(entriesOf(schema)).toMatchObject({
      guarded: { person: { tableName: 'person' } },
      guard: { guard_staff: { resolvedModelRefs: { target: { tableName: 'person' } } } },
    });
  });

  it('keeps a model attribute and an extension block on a multi-table variant', () => {
    const schema = [person, staffWith('  @@map("staff")\n  @@guarded'), guardOn('Staff')].join(
      '\n\n',
    );

    expect(entriesOf(schema)).toMatchObject({
      guarded: { staff: { tableName: 'staff' } },
      guard: { guard_staff: { resolvedModelRefs: { target: { tableName: 'staff' } } } },
    });
  });
});
