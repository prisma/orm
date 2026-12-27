import type { ContractSourceContext } from '@internal/config/config-types';
import { canonicalizeContractToObject } from '@internal/contract/hashing';
import {
  type Contract,
  type ContractField,
  type ContractReferenceRelation,
  crossRef,
  type StorageHashBase,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import { enumType, member } from '@internal/contract-authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import {
  buildMongoNamespace,
  documentIdRefusalReason,
  MongoCollection,
  MongoIndex,
  MongoStorage,
  MongoValidator,
} from '@internal/mongo-contract';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { mongoCodecLookup } from '@internal/mongo-contract/test';
import {
  buildSymbolTable,
  createBinder,
  mapBlock,
  mapPslDiagnostics,
  type SymbolTable,
} from '@internal/psl-parser';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import type { DocumentAst, PslSources, SyntaxNode } from '@internal/psl-parser/syntax';
import { parse } from '@internal/psl-parser/syntax';
import { jsonValue } from '@internal/psl-parser/test';
import type { JsonObject } from '@internal/utils/json';
import { describe, expect, it, vi } from 'vitest';
import type { InterpretPslDocumentToMongoContractInput } from '../src/interpreter';
import { interpretPslDocumentToMongoContract } from '../src/interpreter';
import {
  describeUnsupportedMongoAttribute,
  mongoAttributeSpecs,
} from '../src/mongo-attribute-specs';
import { mongoTestStack } from '../src/test';
import {
  expectInvalidAttributeSyntax,
  expectUnresolvedReference,
  interpretMongoContract,
} from './interpreter-test-helpers';
import { mongoDataTypeSupport } from './mongo-type-lookups';

function buildSymbolTableInput(
  schema: string,
  filename = 'test.prisma',
): { documents: readonly DocumentAst[]; symbolTable: SymbolTable; sources: PslSources } {
  const { document, sources } = parse(schema, filename);
  const { symbolTable } = buildSymbolTable({
    defaultNamespaceId: 'unbound',
    documents: [document],
    sources,
  });
  return { documents: [document], symbolTable, sources };
}

const mongoScalarTypeDescriptors: ReadonlyMap<string, string> = new Map([
  ['String', 'mongo/string@1'],
  ['Int32', 'mongo/int32@1'],
  ['Bool', 'mongo/bool@1'],
  ['Date', 'mongo/date@1'],
  ['ObjectId', 'mongo/objectId@1'],
  ['Double', 'mongo/double@1'],
]);

function mongoCollectionsFromIr(ir: {
  readonly storage: unknown;
}): Record<string, Record<string, unknown>> {
  const storage = ir.storage as {
    namespaces: Record<
      string,
      { entries: { collection: Record<string, Record<string, unknown>> } }
    >;
  };
  return storage.namespaces[UNBOUND_NAMESPACE_ID]!.entries.collection;
}

interface MongoModel {
  readonly fields: Record<string, ContractField>;
  readonly relations: Record<string, ContractReferenceRelation>;
  readonly storage: { readonly fields: Record<string, { readonly field: string }> };
}

function modelsOf(ir: Contract): Record<string, unknown> {
  return ir.domain.namespaces[UNBOUND_NAMESPACE_ID]!.models;
}

function valueObjectsOf(ir: Contract): Record<string, unknown> | undefined {
  const slot = ir.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries['valueObject'];
  return slot === undefined ? undefined : JSON.parse(JSON.stringify(slot));
}

function model(ir: Contract, name: string): MongoModel {
  return modelsOf(ir)[name] as MongoModel;
}

function interpret(
  schema: string,
  overrides?: Partial<
    Omit<
      InterpretPslDocumentToMongoContractInput,
      'documents' | 'symbolTable' | 'sources' | 'codecLookup'
    >
  > & {
    readonly codecLookup?: CodecLookupWithDescriptors;
    readonly scalarTypes?: ReadonlyMap<string, string>;
  },
) {
  return interpretMongoContract(
    schema,
    {
      scalarTypes: mongoScalarTypeDescriptors,
      defaultFunctionRegistry: new Map(),
      codecLookup: mongoCodecLookup,
      dataTypes: mongoDataTypeSupport,
      ...overrides,
    },
    'test.prisma',
  );
}

function interpretOk(
  schema: string,
  overrides?: Partial<
    Omit<
      InterpretPslDocumentToMongoContractInput,
      'documents' | 'symbolTable' | 'sources' | 'codecLookup'
    >
  > & {
    readonly codecLookup?: CodecLookupWithDescriptors;
    readonly scalarTypes?: ReadonlyMap<string, string>;
  },
) {
  const result = interpret(schema, overrides);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('Expected ok result');
  return result.value;
}

function getIndexes(
  ir: unknown,
  collectionName: string,
): ReadonlyArray<Record<string, unknown>> | undefined {
  return mongoCollectionsFromIr(ir as { storage: unknown })[collectionName]?.['indexes'] as
    | ReadonlyArray<Record<string, unknown>>
    | undefined;
}

describe('interpretPslDocumentToMongoContract', () => {
  it('lowers a bound enum block with its codec and value set', () => {
    const ir = interpretOk(
      `enum Role {
  USER
}
model Item {
  id ObjectId @id @map("_id")
  roles Role[]
}`,
      {
        authoringContributions: {
          entityTypes: {
            enum: {
              kind: 'entity',
              discriminator: 'enum',
              output: {
                factory: () => enumType('Role', { codecId: 'mongo/string@1' }, member('USER')),
              },
            },
          },
          pslBlockDescriptors: {
            enum: {
              kind: 'pslBlock',
              keyword: 'enum',
              discriminator: 'enum',
              name: { required: true },
              spec: () =>
                mapBlock({
                  value: { type: jsonValue(), documentation: 'Member value' },
                  allowBare: true,
                }),
            },
          },
        },
      },
    );
    expect(model(ir, 'Item').fields).toEqual({
      id: { type: { kind: 'scalar', codecId: 'mongo/objectId@1' }, nullable: false, many: false },
      roles: {
        type: { kind: 'scalar', codecId: 'mongo/string@1' },
        nullable: false,
        many: { elementNullable: false },
        valueSet: {
          plane: 'domain',
          entityKind: 'enum',
          namespaceId: UNBOUND_NAMESPACE_ID,
          entityName: 'Role',
        },
      },
    });
  });

  it('resolves missing enum factory diagnostics from the enum block node', () => {
    const input = buildSymbolTableInput(
      `enum Role {
  USER
}
`,
      'enum-owned.prisma',
    );
    const enumBlock = input.symbolTable.defaultNamespace.blocks['Role'];
    expect(enumBlock).toBeDefined();
    if (enumBlock === undefined) return;

    const originalSourceFileFor = input.sources.sourceFileFor.bind(input.sources);
    const sourceFileFor = vi.fn((node: SyntaxNode) => originalSourceFileFor(node));
    input.sources.sourceFileFor = sourceFileFor;

    const authoringContributions = {
      pslBlockDescriptors: {
        enum: {
          kind: 'pslBlock' as const,
          keyword: 'enum',
          discriminator: 'enum',
          name: { required: true },
          spec: () =>
            mapBlock({
              value: { type: jsonValue(), documentation: 'The member value.' },
              allowBare: true,
            }),
        },
      },
    };
    const context: ContractSourceContext = {
      composedExtensions: [],
      defaultNamespaceId: 'unbound',
      composedExtensionContracts: new Map(),
      authoringContributions: {
        type: {},
        entityTypes: {},
        pslBlockDescriptors: authoringContributions.pslBlockDescriptors,
        modelAttributes: {},
        attributeSpecs: mongoAttributeSpecs,
        dataTypes: {},
      },
      pslDiagnostics: { describeUnsupportedAttribute: describeUnsupportedMongoAttribute },
      codecLookup: mongoCodecLookup,
      controlMutationDefaults: { defaultFunctionRegistry: new Map(), generatorDescriptors: [] },
      generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
      dataTypes: mongoDataTypeSupport,
      resolvedInputs: [],
    };
    const { symbolTable, diagnostics: symbolTableDiagnostics } = buildSymbolTable({
      defaultNamespaceId: 'unbound',
      documents: input.documents,
      sources: input.sources,
    });
    const { binder, diagnostics: binderDiagnostics } = createBinder({
      capabilityMixins: [],
      symbolTable,
      sources: input.sources,
      context,
    });
    const result = withSeedDiagnostics(
      interpretPslDocumentToMongoContract({
        documents: input.documents,
        sources: input.sources,
        symbolTable,
        binder,
        ...mongoTestStack,
        defaultFunctionRegistry: context.controlMutationDefaults.defaultFunctionRegistry,
        dataTypes: context.dataTypes,
        codecLookup: context.codecLookup,
        authoringContributions: context.authoringContributions,
        generatorFunctions: context.generatorFunctions,
      }),
      mapPslDiagnostics([...symbolTableDiagnostics, ...binderDiagnostics], input.sources),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_ENUM_MISSING_FACTORY',
        sourceId: 'enum-owned.prisma',
        span: enumBlock.span,
      }),
    ]);
    expect(sourceFileFor).toHaveBeenCalledWith(enumBlock.node.syntax);
  });

  describe('scalar type mapping', () => {
    it('maps standard PSL types to Mongo codec IDs', () => {
      const ir = interpretOk(`
        model Item {
          id     ObjectId @id @map("_id")
          name   String
          count  Int32
          active Bool
          at     Date
        }
      `);

      expect(modelsOf(ir)['Item']).toMatchObject({
        fields: {
          id: {
            type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
            nullable: false,
            many: false,
          },
          name: {
            type: { kind: 'scalar', codecId: 'mongo/string@1' },
            nullable: false,
            many: false,
          },
          count: {
            type: { kind: 'scalar', codecId: 'mongo/int32@1' },
            nullable: false,
            many: false,
          },
          active: {
            type: { kind: 'scalar', codecId: 'mongo/bool@1' },
            nullable: false,
            many: false,
          },
          at: { type: { kind: 'scalar', codecId: 'mongo/date@1' }, nullable: false, many: false },
        },
      });
    });

    it('produces diagnostics for PSL types without runtime codec support', () => {
      const result = interpret(`
        model Item {
          id    ObjectId @id @map("_id")
          big   BigInt
          data  Bytes
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_UNRESOLVED_REFERENCE',
          message:
            'Field "Item.big" has type "BigInt", which is not a scalar type, an enum, a composite type or a model. The Mongo scalar types are String, Int32, Bool, Date, ObjectId and Double.',
          sourceId: 'test.prisma',
        }),
        expect.objectContaining({
          code: 'PSL_UNRESOLVED_REFERENCE',
          message:
            'Field "Item.data" has type "Bytes", which is not a scalar type, an enum, a composite type or a model. The Mongo scalar types are String, Int32, Bool, Date, ObjectId and Double.',
          sourceId: 'test.prisma',
        }),
      ]);
    });

    it('uses custom scalar type descriptors when provided', () => {
      const ir = interpretOk(
        `
        model Item {
          id   ObjectId @id @map("_id")
          name String
        }
      `,
        {
          scalarTypes: new Map([
            ['ObjectId', 'custom/oid@2'],
            ['String', 'custom/text@2'],
          ]),
        },
      );

      expect(modelsOf(ir)['Item']).toMatchObject({
        fields: {
          id: { type: { kind: 'scalar', codecId: 'custom/oid@2' }, nullable: false, many: false },
          name: {
            type: { kind: 'scalar', codecId: 'custom/text@2' },
            nullable: false,
            many: false,
          },
        },
      });
    });

    it('emits many: { elementNullable: false } for scalar list fields', () => {
      const ir = interpretOk(`
        model Item {
          id   ObjectId @id @map("_id")
          tags String[]
        }
      `);

      expect(modelsOf(ir)['Item']).toMatchObject({
        fields: {
          tags: {
            type: { kind: 'scalar', codecId: 'mongo/string@1' },
            nullable: false,
            many: { elementNullable: false },
          },
        },
      });
    });

    it('produces a diagnostic for unsupported field types', () => {
      const result = interpret(`
        model Item {
          id   ObjectId @id @map("_id")
          data Unsupported
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_UNRESOLVED_REFERENCE',
          message:
            'Field "Item.data" has type "Unsupported", which is not a scalar type, an enum, a composite type or a model. The Mongo scalar types are String, Int32, Bool, Date, ObjectId and Double.',
          sourceId: 'test.prisma',
        }),
      ]);
    });

    it('expands a field typed with a types{} alias into the alias base', () => {
      const ir = interpretOk(`
        types {
          Money = String
        }

        model Item {
          id    ObjectId @id @map("_id")
          price Money
        }
      `);

      expect(model(ir, 'Item').fields['price']).toEqual({
        type: { kind: 'scalar', codecId: 'mongo/string@1' },
        nullable: false,
        many: false,
      });
    });
  });

  describe('collection naming', () => {
    it('uses the model name verbatim as the default collection name', () => {
      const ir = interpretOk(`
        model UserProfile {
          id ObjectId @id @map("_id")
        }
      `);

      expect(modelsOf(ir)['UserProfile']).toMatchObject({
        storage: { collection: 'UserProfile' },
      });
      expect(Object.keys(mongoCollectionsFromIr(ir))).toEqual(['UserProfile']);
    });

    it('keeps every storage name when a model and a field are renamed and mapped to their old names', () => {
      const before = interpretOk(`
        model User {
          id   ObjectId @id @map("_id")
          name String
        }
      `);
      const after = interpretOk(`
        model Account {
          id       ObjectId @id @map("_id")
          fullName String @map("name")

          @@map("User")
        }
      `);

      expect(after.storage).toEqual(before.storage);
      expect(Object.values(model(after, 'Account').storage.fields)).toEqual(
        Object.values(model(before, 'User').storage.fields),
      );
    });

    it('uses @@map() to override collection name', () => {
      const ir = interpretOk(`
        model User {
          id ObjectId @id @map("_id")
          @@map("users")
        }
      `);

      expect(modelsOf(ir)['User']).toMatchObject({
        storage: { collection: 'users' },
      });
      expect(ir.storage).toMatchObject({
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: {
            id: UNBOUND_NAMESPACE_ID,
            entries: { collection: { users: {} } },
          },
        },
      });
    });
  });

  describe('field naming', () => {
    it('uses PSL field name as default', () => {
      const ir = interpretOk(`
        model Item {
          id   ObjectId @id @map("_id")
          name String
        }
      `);

      expect(model(ir, 'Item').fields).toHaveProperty('name');
    });

    it('uses @map() to override field name', () => {
      const ir = interpretOk(`
        model Item {
          id        ObjectId @id @map("_id")
          firstName String @map("first_name")
        }
      `);

      expect({
        fields: Object.keys(model(ir, 'Item').fields),
        storage: model(ir, 'Item').storage,
      }).toEqual({
        fields: ['id', 'firstName'],
        storage: {
          collection: 'Item',
          fields: { id: { field: '_id' }, firstName: { field: 'first_name' } },
        },
      });
    });

    it('refuses two fields stored under one name', () => {
      const result = interpret(`
        model Item {
          id    ObjectId @id @map("_id")
          name  String
          title String @map("name")
        }
      `);
      expect(result.ok ? [] : result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_DUPLICATE_STORED_NAME',
          message:
            'Fields "Item.name" and "Item.title" are both stored as "name". Give each field its own stored name with @map.',
        }),
      ]);
    });

    it('refuses a field stored as __proto__', () => {
      const result = interpret(`
        model Item {
          id    ObjectId @id @map("_id")
          label String @map("__proto__")
        }
      `);
      expect(result.ok ? [] : result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_STORED_NAME_UNSUPPORTED',
          message:
            'Field "Item.label" is stored as "__proto__", which JavaScript reads as the prototype of an object rather than as a key. Give the field another stored name with @map.',
        }),
      ]);
    });

    it('refuses @map on a field of a composite type', () => {
      const result = interpret(`
        type Address {
          street String @map("st")
        }
        model Item {
          id      ObjectId @id @map("_id")
          address Address
        }
      `);
      expect(result.ok ? [] : result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_MONGO_TYPE_FIELD_MAP_UNSUPPORTED',
          message:
            'Field "Address.street" has @map, but a field of a composite type is stored under its own name. Remove @map, or rename the field to the name it is stored under.',
        }),
      ]);
    });
  });

  describe('nullable fields', () => {
    it('marks optional fields as nullable', () => {
      const ir = interpretOk(`
        model Item {
          id  ObjectId @id @map("_id")
          bio String?
        }
      `);

      expect(modelsOf(ir)['Item']).toMatchObject({
        fields: {
          bio: { nullable: true },
        },
      });
    });

    it('marks required fields as non-nullable', () => {
      const ir = interpretOk(`
        model Item {
          id   ObjectId @id @map("_id")
          name String
        }
      `);

      expect(modelsOf(ir)['Item']).toMatchObject({
        fields: {
          name: { nullable: false },
        },
      });
    });
  });

  describe('relations', () => {
    const blogSchema = `
      model User {
        id    ObjectId @id @map("_id")
        name  String
        posts Post[]
      }

      model Post {
        id       ObjectId @id @map("_id")
        title    String
        authorId ObjectId
        author   User @relation(fields: [authorId], references: [id])
      }
    `;

    it('reads unbound.User as the top-level User and emits the same contract', () => {
      expect(interpretOk(blogSchema.replace('author   User @', 'author   unbound.User @'))).toEqual(
        interpretOk(blogSchema),
      );
    });

    it('creates N:1 reference relation from @relation with fields/references', () => {
      const ir = interpretOk(blogSchema);

      expect(model(ir, 'Post').relations).toMatchObject({
        author: {
          to: crossRef('User'),
          cardinality: 'N:1',
          nullable: false,
          on: {
            localFields: ['authorId'],
            targetFields: ['id'],
          },
        },
      });
    });

    it('records nullable: true on an optional relation field backed by an optional FK field', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          posts Post[]
        }

        model Post {
          id       ObjectId @id @map("_id")
          authorId ObjectId?
          author   User? @relation(fields: [authorId], references: [id])
        }
      `);

      expect(model(ir, 'Post').relations).toMatchObject({
        author: { cardinality: 'N:1', nullable: true },
      });
      expect(model(ir, 'User').relations).toMatchObject({
        posts: expect.not.objectContaining({ nullable: expect.anything() }),
      });
    });

    it('reports an unnamed backrelation as orphaned when only a differently named FK side was rejected', () => {
      const result = interpret(`
        model A {
          id  ObjectId @id @map("_id")
          bId ObjectId?
          b   B @relation("named", fields: [bId], references: [id])
        }

        model B {
          id ObjectId @id @map("_id")
          as A[]
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics.map((diagnostic) => diagnostic.code).sort()).toEqual([
        'PSL_ORPHANED_BACKRELATION',
        'PSL_RELATION_NULLABILITY_MISMATCH',
      ]);
    });

    it.each([
      ['required relation field on an optional FK field', 'ObjectId?', 'User', 'is required'],
      ['optional relation field on a required FK field', 'ObjectId', 'User?', 'is optional'],
    ])('rejects a %s', (_label, fkType, relationType, expectedMessage) => {
      const result = interpret(`
        model User {
          id    ObjectId @id @map("_id")
          posts Post[]
        }

        model Post {
          id       ObjectId @id @map("_id")
          authorId ${fkType}
          author   ${relationType} @relation(fields: [authorId], references: [id])
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_RELATION_NULLABILITY_MISMATCH',
          message: expect.stringContaining(`Relation field "Post.author" ${expectedMessage}`),
        }),
      ]);
    });

    it('creates 1:N backrelation for list fields referencing other models', () => {
      const ir = interpretOk(blogSchema);

      expect(model(ir, 'User').relations).toMatchObject({
        posts: {
          to: crossRef('Post'),
          cardinality: '1:N',
          on: {
            localFields: ['id'],
            targetFields: ['authorId'],
          },
        },
      });
    });

    it('emits one syntax diagnostic for a malformed target field @map', () => {
      const result = interpret(`
        model Parent {
          id       ObjectId @id @map("_id")
          key      ObjectId @map(42)
          children Child[]
        }

        model Child {
          id       ObjectId @id @map("_id")
          parentId ObjectId
          parent   Parent @relation(fields: [parentId], references: [key])
        }
      `);

      const diagnostic = expectInvalidAttributeSyntax(result, /Expected a string literal/);
      if (result.ok) throw new Error('Expected interpretation to fail');
      expect(result.failure.diagnostics).toEqual([diagnostic]);
    });

    it('uses field names in relations and stored names in unique constraints and indexes', () => {
      const ir = interpretOk(`
        model Child {
          id       ObjectId @id @map("_id")
          parentId ObjectId @map("parent_id")
          parent   Parent @relation(fields: [parentId], references: [id])
          @@index([parentId])
        }

        model Parent {
          id       ObjectId @id @map("_id")
          code     String @unique @map("code_value")
          children Child[]
          @@map("parents")
        }
      `);

      expect(model(ir, 'Child').relations).toEqual({
        parent: {
          to: crossRef('Parent'),
          cardinality: 'N:1',
          nullable: false,
          on: {
            localFields: ['parentId'],
            targetFields: ['id'],
          },
        },
      });
      expect(model(ir, 'Parent').storage).toEqual({
        collection: 'parents',
        fields: { id: { field: '_id' }, code: { field: 'code_value' } },
      });
      expect(getIndexes(ir, 'Child')).toEqual([
        new MongoIndex({ name: 'parent_id_1', keys: [{ field: 'parent_id', direction: 1 }] }),
      ]);
      expect(getIndexes(ir, 'parents')).toEqual([
        new MongoIndex({
          name: 'code_value_1',
          keys: [{ field: 'code_value', direction: 1 }],
          unique: true,
        }),
      ]);
    });

    it('excludes FK-side relation fields from the fields record', () => {
      const ir = interpretOk(blogSchema);

      expect(model(ir, 'Post').fields).not.toHaveProperty('author');
    });

    it('excludes backrelation list fields from the fields record', () => {
      const ir = interpretOk(blogSchema);

      expect(model(ir, 'User').fields).not.toHaveProperty('posts');
    });

    it('disambiguates multiple FK relations to the same target using relation name', () => {
      const ir = interpretOk(`
        model User {
          id             ObjectId @id @map("_id")
          createdTasks   Task[] @relation("created")
          assignedTasks  Task[] @relation("assigned")
        }

        model Task {
          id           ObjectId @id @map("_id")
          title        String
          creatorId    ObjectId
          assigneeId   ObjectId
          creator      User @relation("created", fields: [creatorId], references: [id])
          assignee     User @relation("assigned", fields: [assigneeId], references: [id])
        }
      `);

      expect(model(ir, 'User').relations).toMatchObject({
        createdTasks: {
          to: crossRef('Task'),
          cardinality: '1:N',
          on: { localFields: ['id'], targetFields: ['creatorId'] },
        },
        assignedTasks: {
          to: crossRef('Task'),
          cardinality: '1:N',
          on: { localFields: ['id'], targetFields: ['assigneeId'] },
        },
      });
    });

    it('emits diagnostic for ambiguous backrelation with multiple FKs and no relation name', () => {
      const result = interpret(`
        model User {
          id    ObjectId @id @map("_id")
          tasks Task[]
        }

        model Task {
          id          ObjectId @id @map("_id")
          creatorId   ObjectId
          assigneeId  ObjectId
          creator     User @relation("created", fields: [creatorId], references: [id])
          assignee    User @relation("assigned", fields: [assigneeId], references: [id])
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_AMBIGUOUS_BACKRELATION',
          }),
        ]),
      );
    });

    it('rejects a required 1:1 inverse relation field and tells the user to make it optional', () => {
      const result = interpret(`
        model User {
          id      ObjectId @id @map("_id")
          profile Profile
        }

        model Profile {
          id     ObjectId @id @map("_id")
          userId ObjectId @unique
          user   User @relation(fields: [userId], references: [id])
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_REQUIRED_ONE_TO_ONE_BACKRELATION',
          message: expect.stringContaining(
            'Backrelation field "User.profile" is required, but "Profile" holds the relation fields',
          ),
        }),
      ]);
    });

    it('creates 1:1 inverse relation for singular non-FK relation field', () => {
      const ir = interpretOk(`
        model User {
          id      ObjectId @id @map("_id")
          profile Profile?
        }

        model Profile {
          id     ObjectId @id @map("_id")
          userId ObjectId
          user   User @relation(fields: [userId], references: [id])
        }
      `);

      expect(model(ir, 'User').relations).toMatchObject({
        profile: {
          to: crossRef('Profile'),
          cardinality: '1:1',
          nullable: true,
          on: {
            localFields: ['id'],
            targetFields: ['userId'],
          },
        },
      });
      expect(model(ir, 'Profile').relations).toMatchObject({
        user: {
          to: crossRef('User'),
          cardinality: 'N:1',
          nullable: false,
          on: {
            localFields: ['userId'],
            targetFields: ['id'],
          },
        },
      });
    });

    it('emits diagnostic for orphaned backrelation with no matching FK', () => {
      const result = interpret(`
        model User {
          id       ObjectId @id @map("_id")
          comments Comment[]
        }

        model Comment {
          id ObjectId @id @map("_id")
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_ORPHANED_BACKRELATION',
          }),
        ]),
      );
    });

    it('rejects @relation naming a field that does not exist on the model', () => {
      const result = interpret(`
        model User {
          id ObjectId @id @map("_id")
        }

        model Post {
          id       ObjectId @id @map("_id")
          authorId ObjectId
          author   User @relation(fields: [missing], references: [id])
        }
      `);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNRESOLVED_REFERENCE',
            message: expect.stringContaining('Cannot find field "missing"'),
          }),
        ]),
      );
    });
  });

  describe('@id validation', () => {
    it('accepts a model without @id, whose validator still requires an objectId _id', () => {
      const ir = interpretOk(`
        model Item {
          name String
        }
      `);

      expect(mongoCollectionsFromIr(ir)['Item']?.['validator']).toMatchObject({
        jsonSchema: {
          required: ['_id', 'name'],
          properties: { _id: { bsonType: 'objectId' }, name: { bsonType: 'string' } },
        },
      });
    });

    it('accepts model with @id field', () => {
      const ir = interpretOk(`
        model Item {
          id ObjectId @id @map("_id")
          name String
        }
      `);

      expect(modelsOf(ir)['Item']).toBeDefined();
    });
  });

  describe('the document id', () => {
    it('accepts an ObjectId @id mapped to _id', () => {
      const ir = interpretOk(`
        model Item {
          id ObjectId @id @map("_id")
          name String
        }
      `);

      expect(modelsOf(ir)['Item']).toBeDefined();
    });

    it('accepts a field literally named _id of type ObjectId', () => {
      const ir = interpretOk(`
        model Item {
          _id ObjectId @id
          name String
        }
      `);

      expect(modelsOf(ir)['Item']).toBeDefined();
    });

    it('rejects @id on a field not stored as _id, saying what to do', () => {
      const result = interpret(`
        model Item {
          id   ObjectId @id
          name String
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
        {
          code: 'PSL_MONGO_ID_ATTRIBUTE_INVALID',
          message:
            'Field "Item.id" has @id but is stored as "id". In MongoDB, @id marks the field stored as _id, the document id: add @map("_id") to it, or remove @id.',
        },
      ]);
    });

    it('rejects @id on two fields of one model', () => {
      const result = interpret(`
        model Item {
          id   ObjectId @id @map("_id")
          code String   @id
        }
      `);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
        {
          code: 'PSL_MONGO_ID_ATTRIBUTE_INVALID',
          message:
            'Field "Item.code" has @id but is stored as "code". In MongoDB, @id marks the field stored as _id, the document id: add @map("_id") to it, or remove @id.',
        },
        {
          code: 'PSL_MONGO_ID_ATTRIBUTE_INVALID',
          message:
            'Model "Item" has @id on 2 fields, "id" and "code". A document has one id: keep @id only on the field stored as _id.',
        },
      ]);
    });

    it.each([
      ['String', 'string'],
      ['Int32', 'int'],
    ])('accepts a %s _id, whose validator requires _id with that type', (type, bsonType) => {
      const ir = interpretOk(`
        model Item {
          id   ${type} @id @map("_id")
          name String
        }
      `);

      expect(mongoCollectionsFromIr(ir)['Item']?.['validator']).toMatchObject({
        jsonSchema: {
          required: ['_id', 'name'],
          properties: { _id: { bsonType }, name: { bsonType: 'string' } },
        },
      });
    });

    it.each([
      ['a list', 'ObjectId[]', 'mongo/objectId@1', ['array']],
      ['nullable', 'String?', 'mongo/string@1', ['null']],
      ['json', 'Json', 'mongo/json@1', ['array', 'null']],
      ['a vector', 'Vector', 'mongo/vector@1', ['array']],
    ])(
      'rejects an _id that is %s, at the field, naming its codec',
      (_case, type, codecId, forbidden) => {
        const result = interpret(
          `
        model Item {
          id   ${type} @id @map("_id")
          name String
        }
      `,
          {
            scalarTypes: new Map([
              ...mongoScalarTypeDescriptors,
              ['Json', 'mongo/json@1'],
              ['Vector', 'mongo/vector@1'],
            ]),
          },
        );

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.failure.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
          {
            code: 'PSL_MONGO_ID_INVALID',
            message: `Field "Item.id" ${documentIdRefusalReason(codecId, forbidden)}`,
          },
        ]);
      },
    );

    it('names the _id codec, at the field, when no pack provides it', () => {
      const result = interpret(
        `
        model Item {
          id   ObjectId @id @map("_id")
          name String
        }
      `,
        {
          codecLookup: {
            ...mongoCodecLookup,
            descriptorFor: (id) =>
              id === 'mongo/objectId@1' ? undefined : mongoCodecLookup.descriptorFor(id),
          },
        },
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
        {
          code: 'PSL_UNSUPPORTED_FIELD_TYPE',
          message:
            'Field "Item.id" uses codec "mongo/objectId@1", which no pack in the contract provides, so its BSON type is unknown and the contract cannot describe the field.',
        },
      ]);
    });

    it('does not flag variant models (they inherit the base id)', () => {
      const ir = interpretOk(`
        model Post {
          id   ObjectId @id @map("_id")
          kind String

          @@discriminator(kind)
          @@map("posts")
        }

        model Article {
          summary String

          @@base(Post, "article")
        }
      `);

      expect(modelsOf(ir)['Article']).toBeDefined();
    });

    it('keeps the emitted _id objectId property through canonicalization', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String

          @@map("users")
        }
      `);

      // The original injection bug slipped through emission: a permissive `_id`
      // was stripped by the canonicalizer. A real ObjectId `_id` must survive
      // the canonicalize → on-disk contract path.
      const canonical = canonicalizeContractToObject(ir as unknown as Contract, {
        serializeContract: (c) => JSON.parse(JSON.stringify(c)) as JsonObject,
        normalizeStorage: normalizeMongoStorage,
      });
      const namespaces = (canonical['storage'] as Record<string, Record<string, unknown>>)[
        'namespaces'
      ] as Record<string, Record<string, unknown>>;
      const collections = (
        namespaces[UNBOUND_NAMESPACE_ID]!['entries'] as { collection: Record<string, unknown> }
      ).collection as Record<string, Record<string, unknown>>;
      const validator = collections['users']!['validator'] as Record<string, unknown>;
      const jsonSchema = validator['jsonSchema'] as Record<string, Record<string, unknown>>;
      expect(jsonSchema['properties']!['_id']).toEqual({ bsonType: 'objectId' });
    });
  });

  describe('contract structure', () => {
    it('generates roots mapping collection names to model names', () => {
      const ir = interpretOk(`
        model User {
          id ObjectId @id @map("_id")
        }

        model Post {
          id ObjectId @id @map("_id")
          @@map("blog_posts")
        }
      `);

      expect(ir.roots).toEqual({
        User: crossRef('User'),
        blog_posts: crossRef('Post'),
      });
    });

    it('sets correct targetFamily and target', () => {
      const ir = interpretOk(`
        model Item {
          id ObjectId @id @map("_id")
        }
      `);

      expect(ir.targetFamily).toBe('mongo');
      expect(ir.target).toBe('mongo');
    });

    it('generates namespaced storage table entries with empty objects', () => {
      const ir = interpretOk(`
        model User {
          id ObjectId @id @map("_id")
        }

        model Post {
          id ObjectId @id @map("_id")
        }
      `);

      expect(ir.storage).toMatchObject({
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: {
            id: UNBOUND_NAMESPACE_ID,
            entries: {
              collection: {
                User: {},
                Post: {},
              },
            },
          },
        },
      });
      expect(ir.storage.storageHash).toMatch(/^[a-f0-9]{64}$/);
    });

    it('includes empty extensions, capabilities, and meta', () => {
      const ir = interpretOk(`
        model Item {
          id ObjectId @id @map("_id")
        }
      `);

      expect(ir.extensions).toEqual({});
      expect(ir.requiredCapabilities).toEqual([]);
      expect(ir.meta).toEqual({});
    });
  });

  describe('value objects', () => {
    it('emits composite types as valueObjects', () => {
      const ir = interpretOk(`
        type Address {
          street String
          city   String
          zip    String
        }

        model User {
          id   ObjectId @id @map("_id")
          name String
        }
      `);

      expect(valueObjectsOf(ir)).toEqual({
        Address: {
          fields: {
            street: {
              type: { kind: 'scalar', codecId: 'mongo/string@1' },
              nullable: false,
              many: false,
            },
            city: {
              type: { kind: 'scalar', codecId: 'mongo/string@1' },
              nullable: false,
              many: false,
            },
            zip: {
              type: { kind: 'scalar', codecId: 'mongo/string@1' },
              nullable: false,
              many: false,
            },
          },
        },
      });
    });

    it('emits valueObject type for model fields referencing composite types', () => {
      const ir = interpretOk(`
        type Address {
          street String
          city   String
        }

        model User {
          id          ObjectId @id @map("_id")
          homeAddress Address?
        }
      `);

      expect(modelsOf(ir)['User']).toMatchObject({
        fields: {
          homeAddress: {
            type: {
              kind: 'valueObject',
              plane: 'storage',
              namespaceId: 'unbound',
              entityKind: 'valueObject',
              entityName: 'Address',
            },
            nullable: true,
            many: false,
          },
        },
      });
    });

    it('emits many: { elementNullable: false } for value object array fields', () => {
      const ir = interpretOk(`
        type Address {
          street String
          city   String
        }

        model User {
          id        ObjectId  @id @map("_id")
          addresses Address[]
        }
      `);

      expect(modelsOf(ir)['User']).toMatchObject({
        fields: {
          addresses: {
            type: {
              kind: 'valueObject',
              plane: 'storage',
              namespaceId: 'unbound',
              entityKind: 'valueObject',
              entityName: 'Address',
            },
            nullable: false,
            many: { elementNullable: false },
          },
        },
      });
    });

    it('handles nested composite type references within composite types', () => {
      const ir = interpretOk(
        `
        type GeoPoint {
          lat Double
          lng Double
        }

        type Address {
          street   String
          city     String
          location GeoPoint
        }

        model User {
          id      ObjectId @id @map("_id")
          address Address?
        }
      `,
        {
          scalarTypes: mongoScalarTypeDescriptors,
        },
      );

      expect(valueObjectsOf(ir)).toEqual({
        GeoPoint: {
          fields: {
            lat: {
              type: { kind: 'scalar', codecId: 'mongo/double@1' },
              nullable: false,
              many: false,
            },
            lng: {
              type: { kind: 'scalar', codecId: 'mongo/double@1' },
              nullable: false,
              many: false,
            },
          },
        },
        Address: {
          fields: {
            street: {
              type: { kind: 'scalar', codecId: 'mongo/string@1' },
              nullable: false,
              many: false,
            },
            city: {
              type: { kind: 'scalar', codecId: 'mongo/string@1' },
              nullable: false,
              many: false,
            },
            location: {
              type: {
                kind: 'valueObject',
                plane: 'storage',
                namespaceId: 'unbound',
                entityKind: 'valueObject',
                entityName: 'GeoPoint',
              },
              nullable: false,
              many: false,
            },
          },
        },
      });
    });

    it('omits valueObjects from contract when no composite types exist', () => {
      const ir = interpretOk(`
        model Item {
          id ObjectId @id @map("_id")
        }
      `);

      expect(valueObjectsOf(ir)).toBeUndefined();
    });
  });

  describe('full blog schema', () => {
    it('produces the expected contract matching the demo contract', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          name  String
          email String
          bio   String?
          posts Post[]
          @@map("users")
        }

        model Post {
          id        ObjectId @id @map("_id")
          title     String
          content   String
          authorId  ObjectId
          createdAt Date
          author    User @relation(fields: [authorId], references: [id])
          @@map("posts")
        }
      `);

      expect(ir).toEqual({
        profileHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        targetFamily: 'mongo',
        target: 'mongo',
        roots: {
          users: crossRef('User'),
          posts: crossRef('Post'),
        },
        domain: {
          namespaces: {
            [UNBOUND_NAMESPACE_ID]: {
              models: {
                User: {
                  fields: {
                    id: {
                      type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
                      nullable: false,
                      many: false,
                    },
                    name: {
                      type: { kind: 'scalar', codecId: 'mongo/string@1' },
                      nullable: false,
                      many: false,
                    },
                    email: {
                      type: { kind: 'scalar', codecId: 'mongo/string@1' },
                      nullable: false,
                      many: false,
                    },
                    bio: {
                      type: { kind: 'scalar', codecId: 'mongo/string@1' },
                      nullable: true,
                      many: false,
                    },
                  },
                  relations: {
                    posts: {
                      to: crossRef('Post'),
                      cardinality: '1:N',
                      on: { localFields: ['id'], targetFields: ['authorId'] },
                    },
                  },
                  storage: {
                    collection: 'users',
                    fields: {
                      id: { field: '_id' },
                      name: { field: 'name' },
                      email: { field: 'email' },
                      bio: { field: 'bio' },
                    },
                  },
                },
                Post: {
                  fields: {
                    id: {
                      type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
                      nullable: false,
                      many: false,
                    },
                    title: {
                      type: { kind: 'scalar', codecId: 'mongo/string@1' },
                      nullable: false,
                      many: false,
                    },
                    content: {
                      type: { kind: 'scalar', codecId: 'mongo/string@1' },
                      nullable: false,
                      many: false,
                    },
                    authorId: {
                      type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
                      nullable: false,
                      many: false,
                    },
                    createdAt: {
                      type: { kind: 'scalar', codecId: 'mongo/date@1' },
                      nullable: false,
                      many: false,
                    },
                  },
                  relations: {
                    author: {
                      to: crossRef('User'),
                      cardinality: 'N:1',
                      nullable: false,
                      on: { localFields: ['authorId'], targetFields: ['id'] },
                    },
                  },
                  storage: {
                    collection: 'posts',
                    fields: {
                      id: { field: '_id' },
                      title: { field: 'title' },
                      content: { field: 'content' },
                      authorId: { field: 'authorId' },
                      createdAt: { field: 'createdAt' },
                    },
                  },
                },
              },
            },
          },
        },
        storage: new MongoStorage({
          storageHash: expect.stringMatching(
            /^[a-f0-9]{64}$/,
          ) as unknown as StorageHashBase<string>,
          namespaces: {
            [UNBOUND_NAMESPACE_ID]: buildMongoNamespace({
              id: UNBOUND_NAMESPACE_ID,
              entries: {
                collection: {
                  users: new MongoCollection({
                    documentShapes: [
                      {
                        fields: {
                          _id: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
                          },
                          name: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/string@1' },
                          },
                          email: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/string@1' },
                          },
                          bio: {
                            nullable: true,
                            type: { kind: 'scalar', codecId: 'mongo/string@1' },
                          },
                        },
                      },
                    ],
                    validator: new MongoValidator({
                      jsonSchema: {
                        bsonType: 'object',
                        required: ['_id', 'email', 'name'],
                        properties: {
                          _id: { bsonType: 'objectId' },
                          name: { bsonType: 'string' },
                          email: { bsonType: 'string' },
                          bio: { bsonType: ['null', 'string'] },
                        },
                        additionalProperties: false,
                      },
                      validationLevel: 'strict',
                      validationAction: 'error',
                    }),
                  }),
                  posts: new MongoCollection({
                    documentShapes: [
                      {
                        fields: {
                          _id: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
                          },
                          title: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/string@1' },
                          },
                          content: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/string@1' },
                          },
                          authorId: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
                          },
                          createdAt: {
                            nullable: false,
                            type: { kind: 'scalar', codecId: 'mongo/date@1' },
                          },
                        },
                      },
                    ],
                    validator: new MongoValidator({
                      jsonSchema: {
                        bsonType: 'object',
                        required: ['_id', 'authorId', 'content', 'createdAt', 'title'],
                        properties: {
                          _id: { bsonType: 'objectId' },
                          title: { bsonType: 'string' },
                          content: { bsonType: 'string' },
                          authorId: { bsonType: 'objectId' },
                          createdAt: { bsonType: 'date' },
                        },
                        additionalProperties: false,
                      },
                      validationLevel: 'strict',
                      validationAction: 'error',
                    }),
                  }),
                },
              },
            }),
          },
        }),
        extensions: {},
        requiredCapabilities: [],
        meta: {},
      });
    });
  });

  describe('index authoring', () => {
    it('defaults index direction to the ascending literal', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@index([email])
        }
      `);
      const indexes = mongoCollectionsFromIr(ir)['User']?.['indexes'] as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['keys']).toEqual([{ field: 'email', direction: 1 }]);
    });

    it('uses the exact descending index type literal', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@index([email], type: -1)
        }
      `);
      expect(getIndexes(ir, 'User')?.[0]?.['keys']).toEqual([{ field: 'email', direction: -1 }]);
    });

    it('creates unique index from @@unique', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@unique([email])
        }
      `);
      const indexes = mongoCollectionsFromIr(ir)['User']?.['indexes'] as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['unique']).toBe(true);
    });

    it('creates compound index', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          name  String
          @@index([email, name])
        }
      `);
      const indexes = mongoCollectionsFromIr(ir)['User']?.['indexes'] as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['keys']).toEqual([
        { field: 'email', direction: 1 },
        { field: 'name', direction: 1 },
      ]);
    });

    it('creates field-level @unique index', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String   @unique
        }
      `);
      const indexes = mongoCollectionsFromIr(ir)['User']?.['indexes'] as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['unique']).toBe(true);
      expect(indexes![0]!['keys']).toEqual([{ field: 'email', direction: 1 }]);
    });

    it('creates index with sparse and TTL options', () => {
      const ir = interpretOk(`
        model Session {
          id        ObjectId @id @map("_id")
          expiresAt Date
          @@index([expiresAt], sparse: true, expireAfterSeconds: 3600)
        }
      `);
      const indexes = mongoCollectionsFromIr(ir)['Session']?.['indexes'] as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['sparse']).toBe(true);
      expect(indexes![0]!['expireAfterSeconds']).toBe(3600);
    });

    it('respects @map on indexed fields', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String   @map("email_address")
          @@index([email])
        }
      `);
      const indexes = mongoCollectionsFromIr(ir)['User']?.['indexes'] as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      expect(indexes![0]!['keys']).toEqual([{ field: 'email_address', direction: 1 }]);
    });

    it('creates no indexes when none declared', () => {
      const ir = interpretOk(`
        model User {
          id ObjectId @id @map("_id")
        }
      `);
      const userColl = mongoCollectionsFromIr(ir)['User'];
      expect(userColl?.['indexes']).toBeUndefined();
    });

    it('creates wildcard index from wildcard()', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['keys']).toEqual([{ field: '$**', direction: 1 }]);
    });

    it('creates scoped wildcard index from wildcard(field)', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard(metadata)])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['keys']).toEqual([{ field: 'metadata.$**', direction: 1 }]);
    });

    it('creates compound wildcard index', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          tenantId String
          metadata String
          @@index([tenantId, wildcard(metadata)])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['keys']).toEqual([
        { field: 'tenantId', direction: 1 },
        { field: 'metadata.$**', direction: 1 },
      ]);
    });

    it('applies @map to scoped wildcard field', () => {
      const ir = interpretOk(`
        model Events {
          id   ObjectId @id @map("_id")
          meta String   @map("metadata")
          @@index([wildcard(meta)])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['keys']).toEqual([{ field: 'metadata.$**', direction: 1 }]);
    });

    it('treats a declared wildcard field with sort as a normal field', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          wildcard String
          @@index([sort(wildcard, Desc)])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['keys']).toEqual([{ field: 'wildcard', direction: -1 }]);
    });

    it('reports an invalid sort direction in @@index inside the sort function', () => {
      const result = interpret(`model Events {
  id    ObjectId @id @map("_id")
  email String
  @@index([sort(email, Up)])
}
`);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        {
          code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
          message: 'Expected one of: Asc | Desc',
          sourceId: 'test.prisma',
          span: {
            start: { offset: 86, line: 4, column: 24 },
            end: { offset: 88, line: 4, column: 26 },
          },
        },
      ]);
    });

    it('creates descending index from sort(field, Desc)', () => {
      const ir = interpretOk(`
        model Events {
          id        ObjectId @id @map("_id")
          createdAt Date
          @@index([sort(createdAt, Desc)])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['keys']).toEqual([{ field: 'createdAt', direction: -1 }]);
    });

    it('creates mixed-direction compound index', () => {
      const ir = interpretOk(`
        model Events {
          id        ObjectId @id @map("_id")
          status    String
          createdAt Date
          @@index([status, sort(createdAt, Desc)])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['keys']).toEqual([
        { field: 'status', direction: 1 },
        { field: 'createdAt', direction: -1 },
      ]);
    });

    it('creates hashed index from type: "hashed"', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          tenantId String
          @@index([tenantId], type: "hashed")
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['keys']).toEqual([{ field: 'tenantId', direction: 'hashed' }]);
    });

    it('creates 2dsphere index', () => {
      const ir = interpretOk(`
        model Places {
          id       ObjectId @id @map("_id")
          location String
          @@index([location], type: "2dsphere")
        }
      `);
      const indexes = getIndexes(ir, 'Places');
      expect(indexes![0]!['keys']).toEqual([{ field: 'location', direction: '2dsphere' }]);
    });

    it('parses filter as partialFilterExpression', () => {
      const ir = interpretOk(`
        model Events {
          id     ObjectId @id @map("_id")
          status String
          @@index([status], filter: "{\\"status\\": \\"active\\"}")
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['partialFilterExpression']).toEqual({ status: 'active' });
    });

    it('parses collation from named scalar arguments', () => {
      const ir = interpretOk(`
        model Events {
          id     ObjectId @id @map("_id")
          status String
          @@index([status], collationLocale: "fr", collationStrength: 2)
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['collation']).toEqual({ locale: 'fr', strength: 2 });
    });

    it('parses all collation arguments', () => {
      const ir = interpretOk(`
        model Events {
          id     ObjectId @id @map("_id")
          status String
          @@index([status], collationLocale: "en", collationStrength: 2, collationCaseLevel: true, collationCaseFirst: "upper", collationNumericOrdering: true, collationAlternate: "shifted", collationMaxVariable: "punct", collationBackwards: false, collationNormalization: true)
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['collation']).toEqual({
        locale: 'en',
        strength: 2,
        caseLevel: true,
        caseFirst: 'upper',
        numericOrdering: true,
        alternate: 'shifted',
        maxVariable: 'punct',
        backwards: false,
        normalization: true,
      });
    });

    it.each([
      ['index', 'en'],
      ['textIndex', 'simple'],
    ])('accepts every finite collation value for @@%s', (kind, locale) => {
      const options = [
        'collationStrength: 1',
        'collationStrength: 5',
        'collationCaseFirst: "upper"',
        'collationCaseFirst: "lower"',
        'collationCaseFirst: "off"',
        'collationAlternate: "non-ignorable"',
        'collationAlternate: "shifted"',
        'collationMaxVariable: "punct"',
        'collationMaxVariable: "space"',
      ];
      const models = options
        .map(
          (option, index) => `
            model Item${index} {
              id    ObjectId @id @map("_id")
              value String
              @@${kind}([value], collationLocale: "${locale}", ${option})
            }
          `,
        )
        .join('\n');

      expect(interpret(models).ok).toBe(true);
    });

    it.each([
      ['@@textIndex([value], collationLocale: "en")'],
      ['@@index([value], type: "2d", collationLocale: "en")'],
    ])('refuses %s, whose keys MongoDB indexes only with the simple collation', (attribute) => {
      const result = interpret(`
        model Item {
          id    ObjectId @id @map("_id")
          value String
          ${attribute}
        }
      `);

      expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
        {
          code: 'PSL_INVALID_INDEX',
          message:
            'MongoDB indexes text and 2d keys only with the simple collation, but this index names another collation or gets one from its collection. Set collationLocale: "simple" and remove the other collation arguments',
        },
      ]);
    });

    it.each(['index', 'textIndex'])('rejects invalid finite collation values for @@%s', (kind) => {
      const invalidOptions = [
        'collationStrength: 0',
        'collationStrength: 6',
        'collationCaseFirst: "invalid"',
        'collationAlternate: "invalid"',
        'collationMaxVariable: "invalid"',
      ];

      for (const option of invalidOptions) {
        const result = interpret(`
          model Item {
            id    ObjectId @id @map("_id")
            value String
            @@${kind}([value], collationLocale: "en", ${option})
          }
        `);

        expectInvalidAttributeSyntax(result, /Expected one of/);
      }
    });

    it('parses native include paths as wildcardProjection with 1 values', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()], include: ["metadata", "nested.path"])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['wildcardProjection']).toEqual({ metadata: 1, 'nested.path': 1 });
    });

    it.each([
      [
        '{\\"total\\": {\\"$gt\\": 9007199254740993}}',
        '9007199254740993, which would be rounded to 9007199254740992',
        'write {\\"$numberLong\\":\\"9007199254740993\\"} instead',
      ],
      [
        '{\\"total\\": {\\"$gt\\": 72057594037927940}}',
        '72057594037927940, which would be rounded to 72057594037927936',
        'write {\\"$numberLong\\":\\"72057594037927940\\"} instead',
      ],
      [
        '{\\"total\\": {\\"$gt\\": 1e400}}',
        '1e400, which would be rounded to Infinity',
        'write {\\"$numberDecimal\\":\\"1E+400\\"} instead',
      ],
    ])('refuses a number in a filter that would be rounded: %s', (filter, found, fix) => {
      const result = interpret(`
        model Events {
          id    ObjectId @id @map("_id")
          total Double
          @@index([total], filter: "${filter}")
        }
      `);
      const messages = result.ok ? [] : result.failure.diagnostics.map(({ message }) => message);
      expect(messages).toEqual([expect.stringContaining(found)]);
      expect(messages[0]).toContain(fix);
    });

    it('shows an example of the form when a filter names no value', () => {
      const result = interpret(`
        model Events {
          id ObjectId @id @map("_id")
          by ObjectId
          @@index([by], filter: "{\\"by\\": {\\"$oid\\": \\"ann\\"}}")
        }
      `);
      expect(result.ok ? [] : result.failure.diagnostics.map(({ message }) => message)).toEqual([
        'The filter of an index on model "Events" holds at by {"$oid":"ann"}, which is not Extended JSON in the form Prisma writes. In the filter, write {\\"$oid\\":\\"64b000000000000000000001\\"} instead, with your own value.',
      ]);
    });

    it('takes a number in a filter that a JavaScript number keeps', () => {
      const ir = interpretOk(`
        model Events {
          id    ObjectId @id @map("_id")
          total Double
          @@index([total], filter: "{\\"total\\": {\\"$gt\\": 0.10}}")
        }
      `);
      expect(getIndexes(ir, 'Events')![0]!['partialFilterExpression']).toEqual({
        total: { $gt: 0.1 },
      });
    });

    it.each(['include', 'exclude'])('refuses an %s path named __proto__', (option) => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()], ${option}: ["__proto__", "metadata"])
        }
      `);
      expect(
        result.ok ? [] : result.failure.diagnostics.map(({ code, message }) => ({ code, message })),
      ).toEqual([
        {
          code: 'PSL_INVALID_INDEX',
          message:
            'A wildcard index cannot include or exclude the path "__proto__", which JavaScript reads as the prototype of an object rather than as a key',
        },
      ]);
    });

    it('rejects a non-list projection at the attribute boundary', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()], include: "metadata")
        }
      `);

      expectInvalidAttributeSyntax(result, /Expected a list/);
    });

    it.each(['include', 'exclude'])(
      'rejects @@textIndex %s at the attribute boundary',
      (option) => {
        const result = interpret(`
          model Article {
            id    ObjectId @id @map("_id")
            title String
            @@textIndex([title], ${option}: ["title"])
          }
        `);

        expectInvalidAttributeSyntax(result, /received unknown argument/i);
      },
    );

    it('parses native exclude paths as wildcardProjection with 0 values', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          internal String
          @@index([wildcard()], exclude: ["internal", "_class"])
        }
      `);
      const indexes = getIndexes(ir, 'Events');
      expect(indexes![0]!['wildcardProjection']).toEqual({ internal: 0, _class: 0 });
    });

    it('creates @@textIndex with direction text', () => {
      const ir = interpretOk(`
        model Article {
          id    ObjectId @id @map("_id")
          title String
          body  String
          @@textIndex([title, body])
        }
      `);
      const indexes = getIndexes(ir, 'Article');
      expect(indexes).toHaveLength(1);
      expect(indexes![0]!['keys']).toEqual([
        { field: 'title', direction: 'text' },
        { field: 'body', direction: 'text' },
      ]);
    });

    it('creates @@textIndex with weights and language options', () => {
      const ir = interpretOk(`
        model Article {
          id    ObjectId @id @map("_id")
          title String
          body  String
          @@textIndex([title, body], weights: { title: 1, body: 99999 }, language: "english", languageOverride: "idioma")
        }
      `);
      const indexes = getIndexes(ir, 'Article');
      expect(indexes![0]!['weights']).toEqual({ title: 1, body: 99999 });
      expect(indexes![0]!['default_language']).toBe('english');
      expect(indexes![0]!['language_override']).toBe('idioma');
    });

    it('preserves an own __proto__ text-index weight', () => {
      const ir = interpretOk(`
        model Article {
          id    ObjectId @id @map("_id")
          title String
          @@textIndex([title], weights: { "__proto__": 10 })
        }
      `);
      const weights = getIndexes(ir, 'Article')?.[0]?.['weights'];

      expect(weights).not.toBeNull();
      expect(typeof weights).toBe('object');
      if (typeof weights !== 'object' || weights === null)
        throw new Error('Expected weights object');
      expect(Object.hasOwn(weights, '__proto__')).toBe(true);
      expect(Object.getOwnPropertyDescriptor(weights, '__proto__')?.value).toBe(10);
    });

    it.each([
      ['nonnumeric', '{ title: "high" }'],
      ['below range', '{ title: 0 }'],
      ['above range', '{ title: 100000 }'],
      ['non-integer', '{ title: 1.5 }'],
    ])('rejects %s native text-index weights at the attribute boundary', (_label, weights) => {
      const result = interpret(`
        model Article {
          id    ObjectId @id @map("_id")
          title String
          @@textIndex([title], weights: ${weights})
        }
      `);

      expectInvalidAttributeSyntax(result, /integer|between|99,?999/i);
    });

    it('creates @@unique with collation', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@unique([email], collationLocale: "en", collationStrength: 2)
        }
      `);
      const indexes = getIndexes(ir, 'User');
      expect(indexes![0]!['unique']).toBe(true);
      expect(indexes![0]!['collation']).toEqual({ locale: 'en', strength: 2 });
    });

    it('creates @@unique with filter', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@unique([email], filter: "{\\"active\\": true}")
        }
      `);
      const indexes = getIndexes(ir, 'User');
      expect(indexes![0]!['unique']).toBe(true);
      expect(indexes![0]!['partialFilterExpression']).toEqual({ active: true });
    });

    it('creates a distinct index per @@index on the same model', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          name  String
          @@index([email])
          @@index([name])
        }
      `);
      const indexes = getIndexes(ir, 'User');
      expect(indexes).toHaveLength(2);
      expect(indexes![0]!['keys']).toEqual([{ field: 'email', direction: 1 }]);
      expect(indexes![1]!['keys']).toEqual([{ field: 'name', direction: 1 }]);
    });
  });

  describe('index validation', () => {
    it('rejects multiple wildcard() fields in one index', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          tags     String
          @@index([wildcard(metadata), wildcard(tags)])
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) => d.message.includes('at most one wildcard()')),
        ).toBe(true);
      }
    });

    it('rejects wildcard() in @@unique', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@unique([wildcard(metadata)])
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) =>
            d.message.includes('Unique indexes cannot use wildcard()'),
          ),
        ).toBe(true);
      }
    });

    it('rejects include and exclude on the same index', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()], include: ["metadata"], exclude: ["_class"])
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) =>
            d.message.includes('Cannot specify both include and exclude'),
          ),
        ).toBe(true);
      }
    });

    it('rejects include/exclude without wildcard', () => {
      const result = interpret(`
        model Events {
          id     ObjectId @id @map("_id")
          status String
          @@index([status], include: ["status"])
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) =>
            d.message.includes('only valid when the index contains a wildcard()'),
          ),
        ).toBe(true);
      }
    });

    it('rejects TTL with wildcard', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()], expireAfterSeconds: 3600)
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) =>
            d.message.includes('expireAfterSeconds cannot be combined with wildcard()'),
          ),
        ).toBe(true);
      }
    });

    it('rejects wildcard with hashed type', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()], type: "hashed")
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) =>
            d.message.includes('wildcard() fields cannot be combined with type'),
          ),
        ).toBe(true);
      }
    });

    it('rejects multiple @@textIndex on same collection', () => {
      const result = interpret(`
        model Article {
          id    ObjectId @id @map("_id")
          title String
          body  String
          @@textIndex([title])
          @@textIndex([body])
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) =>
            d.message.includes('Only one @@textIndex is allowed'),
          ),
        ).toBe(true);
      }
    });

    it('rejects hashed index with multiple fields', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          tenantId String
          status   String
          @@index([tenantId, status], type: "hashed")
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) =>
            d.message.includes('Hashed indexes must have exactly one field'),
          ),
        ).toBe(true);
      }
    });

    it('rejects collation options without collationLocale', () => {
      const result = interpret(`
        model Events {
          id     ObjectId @id @map("_id")
          status String
          @@index([status], collationStrength: 2)
        }
      `);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.failure.diagnostics.some((d) => d.message.includes('collationLocale is required')),
        ).toBe(true);
      }
    });

    it('rejects @@index that references an undeclared field', () => {
      const result = interpret(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@index([nonexistent])
        }
      `);
      const diag = expectUnresolvedReference(result, /Cannot find field "nonexistent"/);
      expect(diag.span?.start.offset).toBeGreaterThan(0);
      expect(diag.span?.end.offset).toBeGreaterThan(diag.span?.start.offset ?? 0);
    });

    it('rejects @@unique that references an undeclared field', () => {
      const result = interpret(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@unique([nonexistent])
        }
      `);
      expectUnresolvedReference(result, /Cannot find field/);
    });

    it('rejects @@textIndex that references an undeclared field', () => {
      const result = interpret(`
        model Article {
          id    ObjectId @id @map("_id")
          title String
          @@textIndex([nonexistent])
        }
      `);
      expectUnresolvedReference(result, /Cannot find field "nonexistent"/);
    });

    it('rejects @@index wildcard scope referencing an undeclared field', () => {
      const result = interpret(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard(nonexistent)])
        }
      `);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_INDEX_FIELD_NOT_FOUND',
          message: expect.stringMatching(/nonexistent/),
        }),
      ]);
    });

    it('emits one diagnostic when one of multiple keys is undeclared', () => {
      const source = `
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@index([email, nonexistent])
        }
      `;
      const result = interpret(source);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const diags = result.failure.diagnostics.filter((d) => d.code === 'PSL_UNRESOLVED_REFERENCE');
      expect(diags).toHaveLength(1);
      expect(diags[0]?.span).toMatchObject({
        start: { offset: source.indexOf('nonexistent') },
        end: { offset: source.indexOf('nonexistent') + 'nonexistent'.length },
      });
    });

    it('accepts @@index([wildcard()]) (unscoped wildcard) without a field-existence diagnostic', () => {
      const ir = interpretOk(`
        model Events {
          id       ObjectId @id @map("_id")
          metadata String
          @@index([wildcard()])
        }
      `);
      expect(ir).toBeDefined();
    });

    it('rejects @@index that references a relation field', () => {
      const result = interpret(`
        model User {
          id    ObjectId @id @map("_id")
          posts Post[]
        }

        model Post {
          id       ObjectId @id @map("_id")
          authorId ObjectId
          author   User @relation(fields: [authorId], references: [id])

          @@index([author])
        }
      `);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const diag = result.failure.diagnostics.find((d) => d.code === 'PSL_INDEX_FIELD_NOT_FOUND');
      expect(diag).toBeDefined();
      expect(diag?.message).toMatch(/author/);
      expect(diag?.message).toMatch(/Post/);
    });

    it('rejects @@unique that references a relation field', () => {
      const result = interpret(`
        model User {
          id    ObjectId @id @map("_id")
          posts Post[]
        }

        model Post {
          id       ObjectId @id @map("_id")
          authorId ObjectId
          author   User @relation(fields: [authorId], references: [id])

          @@unique([author])
        }
      `);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const diag = result.failure.diagnostics.find((d) => d.code === 'PSL_INDEX_FIELD_NOT_FOUND');
      expect(diag).toBeDefined();
      expect(diag?.message).toMatch(/author/);
    });

    it('rejects @@textIndex that references a relation field', () => {
      const result = interpret(`
        model User {
          id    ObjectId @id @map("_id")
          posts Post[]
        }

        model Post {
          id       ObjectId @id @map("_id")
          authorId ObjectId
          author   User @relation(fields: [authorId], references: [id])

          @@textIndex([author])
        }
      `);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const diag = result.failure.diagnostics.find((d) => d.code === 'PSL_INDEX_FIELD_NOT_FOUND');
      expect(diag).toBeDefined();
      expect(diag?.message).toMatch(/author/);
    });
  });

  describe('validator derivation', () => {
    function getValidator(ir: unknown, collectionName: string) {
      return mongoCollectionsFromIr(ir as { storage: unknown })[collectionName]?.['validator'] as
        | Record<string, unknown>
        | undefined;
    }

    it('derives $jsonSchema from model fields', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          name  String
          age   Int32
        }
      `);
      const validator = getValidator(ir, 'User');
      expect(validator).toBeDefined();
      expect(validator!['validationLevel']).toBe('strict');
      expect(validator!['validationAction']).toBe('error');
      const schema = validator!['jsonSchema'] as Record<string, unknown>;
      expect(schema['bsonType']).toBe('object');
      const props = schema['properties'] as Record<string, Record<string, unknown>>;
      expect(props['_id']).toEqual({ bsonType: 'objectId' });
      expect(props['name']).toEqual({ bsonType: 'string' });
      expect(props['age']).toEqual({ bsonType: 'int' });
    });

    it('handles nullable fields with bsonType array', () => {
      const ir = interpretOk(`
        model User {
          id   ObjectId @id @map("_id")
          bio  String?
        }
      `);
      const validator = getValidator(ir, 'User');
      const schema = validator!['jsonSchema'] as Record<string, unknown>;
      const props = schema['properties'] as Record<string, Record<string, unknown>>;
      expect(props['bio']).toEqual({ bsonType: ['null', 'string'] });
    });

    it('lowers and validates the scalar-list nullability matrix', () => {
      const ir = interpretOk(`
        model User {
          id ObjectId @id @map("_id")
          strict String[]
          nullableElements String?[]
          nullableList String[]?
          fullyNullable String?[]?
        }
      `);
      expect(model(ir, 'User').fields).toMatchObject({
        strict: { nullable: false, many: { elementNullable: false } },
        nullableElements: { nullable: false, many: { elementNullable: true } },
        nullableList: { nullable: true, many: { elementNullable: false } },
        fullyNullable: { nullable: true, many: { elementNullable: true } },
      });
      const validator = getValidator(ir, 'User');
      const schema = validator!['jsonSchema'] as Record<string, unknown>;
      const props = schema['properties'] as Record<string, Record<string, unknown>>;
      expect(props['strict']).toEqual({ bsonType: 'array', items: { bsonType: 'string' } });
      expect(props['nullableElements']).toEqual({
        bsonType: 'array',
        items: { bsonType: ['null', 'string'] },
      });
      expect(props['nullableList']).toEqual({
        bsonType: ['null', 'array'],
        items: { bsonType: 'string' },
      });
      expect(props['fullyNullable']).toEqual({
        bsonType: ['null', 'array'],
        items: { bsonType: ['null', 'string'] },
      });
    });

    it('lowers nullable enum list elements into exact contract and BSON validator shapes', () => {
      const ir = interpretOk(
        `
          enum Role {
            User = "user"
            Admin = "admin"
          }

          model User {
            id ObjectId @id @map("_id")
            roles Role?[]
            optionalRoles Role?[]?
          }
        `,
        {
          authoringContributions: {
            type: {},
            entityTypes: {
              enum: {
                kind: 'entity',
                discriminator: 'enum',
                output: {
                  factory: () =>
                    enumType(
                      'Role',
                      { codecId: 'mongo/string@1' },
                      { name: 'User', value: 'user' },
                      { name: 'Admin', value: 'admin' },
                    ),
                },
              },
            },
            pslBlockDescriptors: {
              enum: {
                kind: 'pslBlock',
                keyword: 'enum',
                discriminator: 'enum',
                name: { required: true },
                spec: () =>
                  mapBlock({
                    value: { type: jsonValue(), documentation: 'The member value.' },
                    allowBare: true,
                  }),
              },
            },
            modelAttributes: {},
          },
        },
      );
      expect(model(ir, 'User').fields).toMatchObject({
        roles: {
          type: { kind: 'scalar', codecId: 'mongo/string@1' },
          nullable: false,
          many: { elementNullable: true },
          valueSet: {
            plane: 'domain',
            entityKind: 'enum',
            namespaceId: UNBOUND_NAMESPACE_ID,
            entityName: 'Role',
          },
        },
        optionalRoles: {
          type: { kind: 'scalar', codecId: 'mongo/string@1' },
          nullable: true,
          many: { elementNullable: true },
          valueSet: {
            plane: 'domain',
            entityKind: 'enum',
            namespaceId: UNBOUND_NAMESPACE_ID,
            entityName: 'Role',
          },
        },
      });
      const validator = getValidator(ir, 'User');
      expect(validator!['jsonSchema']).toEqual({
        bsonType: 'object',
        required: ['_id', 'roles'],
        properties: {
          _id: { bsonType: 'objectId' },
          roles: {
            bsonType: 'array',
            items: { bsonType: ['null', 'string'], enum: ['user', 'admin', null] },
          },
          optionalRoles: {
            bsonType: ['null', 'array'],
            items: { bsonType: ['null', 'string'], enum: ['user', 'admin', null] },
          },
        },
        additionalProperties: false,
      });
    });

    it('lowers nullable value-object list elements and both-null lists', () => {
      const ir = interpretOk(`
        type Address {
          city String
        }

        model User {
          id ObjectId @id @map("_id")
          nullableElements Address?[]
          fullyNullable Address?[]?
        }
      `);
      expect(model(ir, 'User').fields).toMatchObject({
        nullableElements: {
          type: {
            kind: 'valueObject',
            plane: 'storage',
            namespaceId: 'unbound',
            entityKind: 'valueObject',
            entityName: 'Address',
          },
          nullable: false,
          many: { elementNullable: true },
        },
        fullyNullable: {
          type: {
            kind: 'valueObject',
            plane: 'storage',
            namespaceId: 'unbound',
            entityKind: 'valueObject',
            entityName: 'Address',
          },
          nullable: true,
          many: { elementNullable: true },
        },
      });
    });

    it('uses @map names in jsonSchema properties', () => {
      const ir = interpretOk(`
        model User {
          id        ObjectId @id @map("_id")
          firstName String   @map("first_name")
        }
      `);
      const validator = getValidator(ir, 'User');
      const schema = validator!['jsonSchema'] as Record<string, unknown>;
      const props = schema['properties'] as Record<string, Record<string, unknown>>;
      expect(props['first_name']).toEqual({ bsonType: 'string' });
      expect(props['firstName']).toBeUndefined();
    });

    it('includes non-nullable fields in required array', () => {
      const ir = interpretOk(`
        model User {
          id   ObjectId @id @map("_id")
          name String
          bio  String?
        }
      `);
      const validator = getValidator(ir, 'User');
      const schema = validator!['jsonSchema'] as Record<string, unknown>;
      const required = schema['required'] as string[];
      expect(required).toContain('_id');
      expect(required).toContain('name');
      expect(required).not.toContain('bio');
    });

    it('includes validator alongside indexes', () => {
      const ir = interpretOk(`
        model User {
          id    ObjectId @id @map("_id")
          email String
          @@index([email])
        }
      `);
      const userColl = mongoCollectionsFromIr(ir as { storage: unknown })['User'];
      expect(userColl?.['indexes']).toBeDefined();
      expect(userColl?.['validator']).toBeDefined();
    });

    it('handles value object fields as nested objects', () => {
      const ir = interpretOk(`
        type Address {
          street String
          city   String
        }

        model User {
          id      ObjectId @id @map("_id")
          address Address
        }
      `);
      const validator = getValidator(ir, 'User');
      const schema = validator!['jsonSchema'] as Record<string, unknown>;
      const props = schema['properties'] as Record<string, Record<string, unknown>>;
      expect(props['address']).toEqual({
        bsonType: 'object',
        required: ['city', 'street'],
        properties: {
          street: { bsonType: 'string' },
          city: { bsonType: 'string' },
        },
        additionalProperties: false,
      });
    });

    it('handles nullable value object fields with oneOf null or object', () => {
      const ir = interpretOk(`
        type Address {
          street String
          city   String
        }

        model User {
          id      ObjectId @id @map("_id")
          address Address?
        }
      `);
      const validator = getValidator(ir, 'User');
      const schema = validator!['jsonSchema'] as Record<string, unknown>;
      const props = schema['properties'] as Record<string, Record<string, unknown>>;
      expect(props['address']).toEqual({
        oneOf: [
          { bsonType: 'null' },
          {
            bsonType: 'object',
            required: ['city', 'street'],
            properties: {
              street: { bsonType: 'string' },
              city: { bsonType: 'string' },
            },
            additionalProperties: false,
          },
        ],
      });
      const required = schema['required'] as string[];
      expect(required).not.toContain('address');
    });
  });

  describe('per-target namespace dispatch (FR16c)', () => {
    it('rejects explicit `namespace { … }` blocks with a Mongo-flavoured diagnostic', () => {
      const result = interpret(`namespace auth {
  model User {
    id ObjectId @id @map("_id")
  }
}
`);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNSUPPORTED_NAMESPACE_BLOCK',
            message: expect.stringMatching(/Mongo/),
          }),
        ]),
      );
      const offending = result.failure.diagnostics.find(
        (d) => d.code === 'PSL_UNSUPPORTED_NAMESPACE_BLOCK',
      );
      expect(offending?.message).toContain('auth');
    });

    it('rejects `namespace unbound { … }` too — Mongo has no late-binding namespace surface yet', () => {
      const result = interpret(`namespace unbound {
  model Tenant {
    id ObjectId @id @map("_id")
  }
}
`);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNSUPPORTED_NAMESPACE_BLOCK',
            message: expect.stringMatching(/Mongo/),
          }),
        ]),
      );
    });

    it('names a rejected namespace block as it is written', () => {
      const result = interpret(
        'namespace unbound {\n  model Tenant {\n    id ObjectId @id @map("_id")\n  }\n}\n',
      );

      expect(result.ok ? [] : result.failure.diagnostics.map(({ message }) => message)).toEqual([
        'Mongo does not support `namespace unbound { … }` blocks (the database is bound by the connection string; declare models at the document top level instead).',
      ]);
    });

    it('accepts top-level declarations (the implicit `__unspecified__` bucket) without diagnostics', () => {
      const ir = interpretOk(`
        model Item {
          id ObjectId @id @map("_id")
          name String
        }
      `);
      expect(modelsOf(ir)['Item']).toBeDefined();
    });
  });

  describe('namespace block rejection', () => {
    it('rejects explicit namespaces even when a top-level relation targets a namespaced model', () => {
      const result = interpretMongoContract(
        `namespace auth {
  model User {
    id ObjectId @id @map("_id")
  }
}
model Post {
  id ObjectId @id @map("_id")
  userId ObjectId
  user auth.User @relation(fields: [userId], references: [id])
}
`,
        {
          scalarTypes: mongoScalarTypeDescriptors,
          defaultFunctionRegistry: new Map(),
        },
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_UNSUPPORTED_NAMESPACE_BLOCK',
          message:
            'Mongo does not support `namespace auth { … }` blocks (the database is bound by the connection string; declare models at the document top level instead).',
          sourceId: 'schema.prisma',
        }),
      ]);
    });
  });
});
