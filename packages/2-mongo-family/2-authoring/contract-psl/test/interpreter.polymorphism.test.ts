import type { Contract } from '@internal/contract/types';
import { crossRef, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { MongoIndex } from '@internal/mongo-contract';

function modelsOf(ir: Contract): Record<string, unknown> {
  return ir.domain.namespaces[UNBOUND_NAMESPACE_ID]!.models;
}

import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { describe, expect, it } from 'vitest';
import {
  expectInvalidAttributeSyntax,
  expectUnresolvedReference,
  interpretMongoContract,
} from './interpreter-test-helpers';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const mongoScalarTypeDescriptors: ReadonlyMap<string, string> = new Map([
  ['String', 'mongo/string@1'],
  ['Int32', 'mongo/int32@1'],
  ['Bool', 'mongo/bool@1'],
  ['Date', 'mongo/date@1'],
  ['ObjectId', 'mongo/objectId@1'],
  ['Double', 'mongo/double@1'],
]);

function mongoCollectionsOf(ir: { readonly storage: unknown }): Record<string, unknown> {
  const storage = ir.storage as {
    namespaces: Record<string, { entries: { collection: Record<string, unknown> } }>;
  };
  return storage.namespaces[UNBOUND_NAMESPACE_ID]!.entries.collection;
}

function interpret(schema: string) {
  return interpretMongoContract(
    schema,
    {
      scalarTypes: mongoScalarTypeDescriptors,
      defaultFunctionRegistry: new Map(),
      codecLookup: mongoCodecLookup,
      dataTypes: mongoDataTypeSupport,
    },
    'test.prisma',
  );
}

function interpretOk(schema: string) {
  const result = interpret(schema);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('Expected ok result');
  return result.value;
}

describe('interpretPslDocumentToMongoContract — polymorphism', () => {
  it('orders variants by discriminator value, so their order in the schema does not reach the storage hash', () => {
    const base = `model Task {
      id ObjectId @id @map("_id")
      kind String
      @@discriminator(kind)
      @@map("tasks")
    }`;
    const variants = ['10', '9', 'b'].map(
      (value) => `model Task${value} {
      of${value} String
      @@base(Task, "${value}")
    }`,
    );
    const inOrder = interpretOk([base, ...variants].join('\n'));
    const swapped = interpretOk([...variants.toReversed(), base].join('\n'));

    expect(mongoCollectionsOf(swapped)['tasks']).toMatchObject({
      validator: {
        jsonSchema: {
          oneOf: ['10', '9', 'b'].map((value) => ({ properties: { kind: { enum: [value] } } })),
        },
      },
    });
    expect(swapped.storage.storageHash).toBe(inOrder.storage.storageHash);
  });

  it('preserves the whole supported contract when a mapped base is declared after its variant', () => {
    const base = `model Task {
      id ObjectId @id @map("_id")
      kind String @map("task_kind")
      @@discriminator(kind)
      @@map("tasks")
    }`;
    const variant = `model Bug {
      id ObjectId @id @map("_id")
      severity String @map("level")
      @@base(Task, "bug")
      @@index([severity])
    }`;
    const forward = interpretOk(`${variant}\n${base}`);
    expect(forward).toEqual(interpretOk(`${base}\n${variant}`));
    expect(modelsOf(forward)['Bug']).toEqual({
      fields: {
        id: {
          type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
          nullable: false,
          many: false,
        },
        severity: {
          type: { kind: 'scalar', codecId: 'mongo/string@1' },
          nullable: false,
          many: false,
        },
      },
      relations: {},
      base: crossRef('Task', UNBOUND_NAMESPACE_ID),
      storage: {
        collection: 'tasks',
        fields: { id: { field: '_id' }, severity: { field: 'level' } },
      },
    });
    expect(modelsOf(forward)['Task']).toEqual({
      fields: {
        id: {
          type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
          nullable: false,
          many: false,
        },
        kind: {
          type: { kind: 'scalar', codecId: 'mongo/string@1' },
          nullable: false,
          many: false,
        },
      },
      relations: {},
      storage: {
        collection: 'tasks',
        fields: { id: { field: '_id' }, kind: { field: 'task_kind' } },
      },
      discriminator: { field: 'kind' },
      variants: { bug: crossRef('Bug', UNBOUND_NAMESPACE_ID) },
    });
    expect(forward.roots).toEqual({ tasks: crossRef('Task', UNBOUND_NAMESPACE_ID) });
    expect((mongoCollectionsOf(forward)['tasks'] as { indexes: unknown }).indexes).toEqual([
      new MongoIndex({
        name: 'level_1',
        keys: [{ field: 'level', direction: 1 }],
        partialFilterExpression: { task_kind: 'bug' },
      }),
    ]);
  });

  it('reports a wrong-kind base at the reference expression', () => {
    const schema = `type Base { value String }
model Variant {
 id ObjectId @id @map("_id")
 @@base(Base, "v")
}`;
    const result = interpret(schema);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
          message: 'Expected model reference "Base", found compositeType',
          span: expect.objectContaining({
            start: expect.objectContaining({ offset: schema.indexOf('@@base(Base') + 7 }),
          }),
        }),
      ]);
  });

  it('keeps namespace rejection even when a same-named top-level base exists', () => {
    const result = interpret(`model Base { id ObjectId @id @map("_id") }
namespace scoped {
 model Base { id ObjectId @id @map("_id") }
 model Variant { id ObjectId @id @map("_id")\n @@base(Base, "v") }
}`);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'PSL_UNSUPPORTED_NAMESPACE_BLOCK' }),
        ]),
      );
  });
  describe('@@discriminator and @@base — happy paths', () => {
    it('emits discriminator on base model', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      expect(modelsOf(ir)['Task']).toMatchObject({
        discriminator: { field: 'type' },
        variants: { bug: crossRef('Bug', UNBOUND_NAMESPACE_ID) },
      });
    });

    it('emits base on variant model', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      expect(modelsOf(ir)['Bug']).toMatchObject({ base: crossRef('Task') });
    });

    it('variant inherits base collection (single-collection)', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      expect(modelsOf(ir)['Bug']).toMatchObject({ storage: { collection: 'tasks' } });
    });

    it('assembles multiple variants on the base', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }

        model Feature {
          id       ObjectId @id @map("_id")
          priority Int32

          @@base(Task, "feature")
        }
      `);

      expect(modelsOf(ir)['Task']).toMatchObject({
        discriminator: { field: 'type' },
        variants: {
          bug: crossRef('Bug', UNBOUND_NAMESPACE_ID),
          feature: crossRef('Feature', UNBOUND_NAMESPACE_ID),
        },
      });
      expect(modelsOf(ir)['Bug']).toMatchObject({ base: crossRef('Task') });
      expect(modelsOf(ir)['Feature']).toMatchObject({ base: crossRef('Task') });
    });

    it('variants are not included in roots', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      expect(ir.roots).toHaveProperty('tasks', crossRef('Task'));
      expect(Object.values(ir.roots)).not.toContainEqual(crossRef('Bug'));
    });

    it('restores base as root when variant explicitly @@map()s to same collection', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@map("tasks")
        }
      `);

      expect(ir.roots).toHaveProperty('tasks', crossRef('Task'));
      expect(Object.values(ir.roots)).not.toContainEqual(crossRef('Bug'));
    });
  });

  describe('@@discriminator and @@base — diagnostics', () => {
    it('diagnoses duplicate discriminator values', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }

        model OtherBug {
          id          ObjectId @id @map("_id")
          description String

          @@base(Task, "bug")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_DUPLICATE_DISCRIMINATOR_VALUE',
            message:
              'Discriminator value "bug" is used by both "Bug" and "OtherBug" on base model "Task"',
          }),
        ]),
      );
    });

    it('diagnoses orphaned @@discriminator (no @@base declarations)', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'PSL_ORPHANED_DISCRIMINATOR' })]),
      );
    });

    it('diagnoses orphaned @@base (target model has no @@discriminator)', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'PSL_ORPHANED_BASE' })]),
      );
    });

    it.each([
      {
        base: 'a variant',
        bug: '',
        crashBase: 'Bug',
        diagnostic: {
          code: 'PSL_ORPHANED_BASE',
          message: 'Model "Crash" declares @@base(Bug, ...) but "Bug" has no @@discriminator',
        },
      },
      {
        base: 'a variant with a discriminator',
        bug: 'level String\n@@discriminator(level)',
        crashBase: 'Bug',
        diagnostic: {
          code: 'PSL_DISCRIMINATOR_AND_BASE',
          message: 'Model "Bug" cannot have both @@discriminator and @@base',
        },
      },
      {
        base: 'itself',
        bug: '',
        crashBase: 'Crash',
        diagnostic: {
          code: 'PSL_ORPHANED_BASE',
          message: 'Model "Crash" declares @@base(Crash, ...) but "Crash" has no @@discriminator',
        },
      },
    ])('diagnoses only the base of a variant of $base that a relation refers to', (scenario) => {
      const result = interpret(`
        model Task {
          id   ObjectId @id @map("_id")
          type String
          @@discriminator(type)
        }
        model Bug {
          id ObjectId @id @map("_id")
          ${scenario.bug}
          @@base(Task, "bug")
        }
        model Crash {
          id ObjectId @id @map("_id")
          @@base(${scenario.crashBase}, "crash")
        }
        model Report {
          id      ObjectId @id @map("_id")
          crashId ObjectId
          crash   Crash @relation(fields: [crashId], references: [id])
        }
      `);

      expect(result.ok ? [] : result.failure.diagnostics).toEqual([
        expect.objectContaining(scenario.diagnostic),
      ]);
    });

    it('diagnoses missing discriminator field on base model', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String

          @@discriminator(kind)
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNRESOLVED_REFERENCE',
            message: expect.stringContaining('Cannot find field'),
          }),
        ]),
      );
    });

    it('diagnoses non-String discriminator field', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  Int32

          @@discriminator(type)
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
            message: expect.stringContaining('must be text, such as String'),
          }),
        ]),
      );
    });

    it('diagnoses a discriminator field typed by a user composite type named String', () => {
      const result = interpret(`
        type String {
          value Int32
        }

        model Task {
          id   ObjectId @id @map("_id")
          type String

          @@discriminator(type)
        }

        model Bug {
          severity Int32

          @@base(Task, "bug")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        {
          code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
          message:
            'Discriminator field "type" on model "Task" must be text, such as String, but is "String"',
          sourceId: 'test.prisma',
          span: {
            start: { line: 10, column: 11, offset: 150 },
            end: { line: 10, column: 32, offset: 171 },
          },
        },
      ]);
    });

    it('diagnoses model with both @@discriminator and @@base', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String
          kind     String

          @@base(Task, "bug")
          @@discriminator(kind)
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'PSL_DISCRIMINATOR_AND_BASE' })]),
      );
    });

    it('diagnoses @@base targeting non-existent model', () => {
      const result = interpret(`
        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(NonExistent, "bug")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNRESOLVED_REFERENCE',
            message: expect.stringContaining('Cannot find entity'),
          }),
        ]),
      );
    });

    it('emits one syntax diagnostic for a malformed variant @@map', () => {
      const result = interpret(`
        model Task {
          id   ObjectId @id @map("_id")
          type String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          severity String

          @@base(Task, "bug")
          @@map(42)
        }
      `);

      const diagnostic = expectInvalidAttributeSyntax(result, /Expected a string literal/);
      if (result.ok) throw new Error('Expected interpretation to fail');
      expect(result.failure.diagnostics).toEqual([
        diagnostic,
        expect.objectContaining({ code: 'PSL_MONGO_VARIANT_SEPARATE_COLLECTION' }),
      ]);
    });

    it('diagnoses variant with @@map to different collection', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@map("bugs")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'PSL_MONGO_VARIANT_SEPARATE_COLLECTION' }),
        ]),
      );
    });
  });

  describe('variant collection suppression', () => {
    it('does not create separate storage collection entries for variant models', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }

        model Feature {
          id       ObjectId @id @map("_id")
          priority Int32

          @@base(Task, "feature")
        }
      `);

      expect(Object.keys(mongoCollectionsOf(ir))).toEqual(['tasks']);
    });

    it('merges variant indexes into base collection', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
          @@index([title])
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@index([severity])
        }
      `);

      const collections = mongoCollectionsOf(ir) as Record<
        string,
        {
          indexes?: Array<{
            keys: Array<{ field: string; direction: number }>;
            partialFilterExpression?: Record<string, unknown>;
          }>;
        }
      >;
      const tasksColl = collections['tasks'];
      expect(tasksColl?.indexes).toBeDefined();
      const titleIdx = tasksColl?.indexes?.find((idx) => idx.keys.some((k) => k.field === 'title'));
      const severityIdx = tasksColl?.indexes?.find((idx) =>
        idx.keys.some((k) => k.field === 'severity'),
      );
      expect(titleIdx).toBeDefined();
      expect(severityIdx).toBeDefined();
      expect(titleIdx?.partialFilterExpression).toBeUndefined();
      expect(severityIdx?.partialFilterExpression).toEqual({ type: 'bug' });
    });

    it('merges variant indexes when variant maps to same collection as base', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
          @@index([title])
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@map("tasks")
          @@index([severity])
        }
      `);

      const collections = mongoCollectionsOf(ir) as Record<
        string,
        {
          indexes?: Array<{
            keys: Array<{ field: string; direction: number }>;
            partialFilterExpression?: Record<string, unknown>;
          }>;
        }
      >;
      const tasksColl = collections['tasks'];
      expect(tasksColl?.indexes).toBeDefined();
      const titleIdx = tasksColl?.indexes?.find((idx) => idx.keys.some((k) => k.field === 'title'));
      const severityIdx = tasksColl?.indexes?.find((idx) =>
        idx.keys.some((k) => k.field === 'severity'),
      );
      expect(titleIdx?.partialFilterExpression).toBeUndefined();
      expect(severityIdx?.partialFilterExpression).toEqual({ type: 'bug' });
    });
  });

  describe('polymorphic index scoping', () => {
    it('AND-merges a user-supplied filter on other keys with the discriminator scope', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@index([severity], filter: "{\\"active\\": true}")
        }
      `);

      const collections = mongoCollectionsOf(ir) as Record<
        string,
        {
          indexes?: Array<{
            keys: Array<{ field: string; direction: number }>;
            partialFilterExpression?: Record<string, unknown>;
          }>;
        }
      >;
      const severityIdx = collections['tasks']?.indexes?.find((idx) =>
        idx.keys.some((k) => k.field === 'severity'),
      );
      expect(severityIdx?.partialFilterExpression).toEqual({ active: true, type: 'bug' });
    });

    it('is idempotent when user filter already sets the discriminator to the matching value', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@index([severity], filter: "{\\"type\\": \\"bug\\"}")
        }
      `);

      const collections = mongoCollectionsOf(ir) as Record<
        string,
        {
          indexes?: Array<{
            keys: Array<{ field: string; direction: number }>;
            partialFilterExpression?: Record<string, unknown>;
          }>;
        }
      >;
      const severityIdx = collections['tasks']?.indexes?.find((idx) =>
        idx.keys.some((k) => k.field === 'severity'),
      );
      expect(severityIdx?.partialFilterExpression).toEqual({ type: 'bug' });
    });

    it('emits PSL_INVALID_INDEX with the index attribute span when user filter conflicts with the discriminator value', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@index([severity], filter: "{\\"type\\": \\"feature\\"}")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;

      const conflict = result.failure.diagnostics.find(
        (d) => d.code === 'PSL_INVALID_INDEX' && d.message.includes('discriminator'),
      );
      expect(conflict).toBeDefined();
      expect(conflict?.message).toMatch(/type/);
      expect(conflict?.message).toMatch(/feature/);
      expect(conflict?.message).toMatch(/bug/);
      expect(conflict?.span).toBeDefined();
      expect(conflict?.span?.start.offset).toBeGreaterThan(0);
      expect(conflict?.span?.end.offset).toBeGreaterThan(conflict?.span?.start.offset ?? 0);
    });

    it('rejects a variant indexing a base-inherited field', () => {
      const result = interpret(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
          @@index([title])
        }
      `);

      const diag = expectUnresolvedReference(result, /Cannot find field "title"/);
      expect(diag.span?.start.offset).toBeGreaterThan(0);
    });
  });

  describe('polymorphic validators', () => {
    it('generates validator with oneOf for variant-specific fields', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }

        model Feature {
          id       ObjectId @id @map("_id")
          priority Int32

          @@base(Task, "feature")
        }
      `);

      const collections = mongoCollectionsOf(ir) as Record<
        string,
        { validator?: { jsonSchema: Record<string, unknown> } }
      >;
      const validator = collections['tasks']?.validator;
      expect(validator).toBeDefined();
      const schema = validator?.jsonSchema;
      expect(schema).toHaveProperty('properties._id');
      expect(schema).toHaveProperty('properties.title');
      expect(schema).toHaveProperty('properties.type');
      expect(schema).toHaveProperty('oneOf');
      const oneOf = schema?.['oneOf'] as Array<Record<string, unknown>>;
      expect(oneOf).toHaveLength(2);
    });

    it('emits oneOf with discriminator constraint even when no variant has extra fields', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id    ObjectId @id @map("_id")

          @@base(Task, "bug")
        }
      `);

      const collections = mongoCollectionsOf(ir) as Record<
        string,
        { validator?: { jsonSchema: Record<string, unknown> } }
      >;
      const validator = collections['tasks']?.validator;
      expect(validator).toBeDefined();
      const schema = validator?.jsonSchema;
      expect(schema).toHaveProperty('oneOf');
      const oneOf = schema?.['oneOf'] as Array<Record<string, unknown>>;
      expect(oneOf).toHaveLength(1);
      expect(oneOf[0]).toMatchObject({
        properties: { type: { enum: ['bug'] } },
        required: ['type'],
      });
    });

    it('uses storage-mapped discriminator field name in validator', () => {
      const ir = interpretOk(`
        model Task {
          id    ObjectId @id @map("_id")
          title String
          type  String   @map("_type")

          @@discriminator(type)
          @@map("tasks")
        }

        model Bug {
          id       ObjectId @id @map("_id")
          severity String

          @@base(Task, "bug")
        }
      `);

      const collections = mongoCollectionsOf(ir) as Record<
        string,
        { validator?: { jsonSchema: Record<string, unknown> } }
      >;
      const validator = collections['tasks']?.validator;
      expect(validator).toBeDefined();
      const schema = validator?.jsonSchema;
      expect(schema).toHaveProperty('properties._type');
      expect(schema).not.toHaveProperty('properties.type');
      expect(schema).toHaveProperty('oneOf');
      const oneOf = schema?.['oneOf'] as Array<Record<string, unknown>> | undefined;
      expect(oneOf).toBeDefined();
      expect(oneOf![0]).toMatchObject({
        properties: { _type: { enum: ['bug'] } },
      });
      expect(oneOf![0]!['required']).toContain('_type');
    });
  });
});
