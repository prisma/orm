import type { Contract, JsonValue } from '@internal/contract/types';
import { enumType, member } from '@internal/contract-authoring';
import type { DataTypeAuthoringEntry } from '@internal/framework-components/authoring';
import {
  type Codec,
  type CodecLookupWithDescriptors,
  dataType,
  dataTypeId,
} from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import { field, model } from '@internal/sql-contract-ts/contract-builder';
import { defineContract } from '@internal/sql-contract-ts/test';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testSqlTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import type { InterpretPslDocumentToSqlContractInput } from '../src/interpreter';
import { fixtureTypeLookups } from './fixture-codec-descriptors';
import { fixtureDataTypeSupport } from './fixture-data-types';
import { fixtureGeneratorFunctions } from './fixture-generator-functions';
import {
  createBuiltinLikeControlMutationDefaults,
  interpretSqlContract,
  postgresCodecLookup,
  postgresEnumInferenceCodecs,
  postgresScalarTypeDescriptors,
  postgresTarget,
  postgresTargetRenderingChecks,
  sqliteEnumInferenceCodecs,
  sqliteScalarColumnDescriptors,
  sqliteTarget,
  testEnumEntityContributions,
  testEnumPslBlockDescriptor,
  testRenderCheckExpressions,
} from './fixtures';

// The PostgreSQL codecs come from the fixture descriptors; SQLite's are minimal stubs.

function stubCodec(id: string, jsonType: 'string' | 'number'): Codec {
  const type = dataType(id.replace(/@\d+$/, ''), { read: (json) => json });
  return {
    id,
    dataType: type,
    toWire: async (v: unknown) => v,
    fromWire: async (w: unknown) => w,
    toDataTypeValue: (value) => type.valueFrom(value as JsonValue, {}),
    fromDataTypeValue({ value }) {
      if (typeof value !== jsonType) throw new Error(`expected ${jsonType}, got ${typeof value}`);
      return value;
    },
  };
}

const sqliteCodecsById: Record<string, Codec> = {
  'sqlite/text@1': stubCodec('sqlite/text@1', 'string'),
  'sqlite/integer@1': stubCodec('sqlite/integer@1', 'string'),
};

const sqliteDataTypeEntries: Readonly<Record<string, DataTypeAuthoringEntry>> = {
  'sqlite/text': {
    written: { kind: 'plain', syntax: 'string', parse: (text) => text },
    print: (value) => String(value),
    documentation: 'Text.',
  },
  'sqlite/integer': {
    written: {
      kind: 'plain',
      syntax: 'number',
      types: [dataTypeId('sqlite/integer')],
      classify: (text) =>
        /^-?\d+$/.test(text) ? { type: dataTypeId('sqlite/integer'), value: text } : undefined,
    },
    print: (value) => String(value),
    documentation: 'A whole number, stored as digit text.',
  },
};

const testCodecLookup: CodecLookupWithDescriptors = testSqlTypeLookups(
  {},
  {
    get: (id) => postgresCodecLookup.get(id) ?? sqliteCodecsById[id],
    descriptorFor: (id) => postgresCodecLookup.descriptorFor(id),
    renderOutputTypeFor: () => undefined,
  },
).codecLookup;

const authoringContributions = {
  entityTypes: testEnumEntityContributions,
  type: {},
  pslBlockDescriptors: { enum: testEnumPslBlockDescriptor },
};

const builtinControlMutationDefaults = createBuiltinLikeControlMutationDefaults();

function interpret(schema: string, overrides?: Partial<InterpretPslDocumentToSqlContractInput>) {
  const contributions = overrides?.authoringContributions ?? authoringContributions;
  return interpretSqlContract(schema, {
    target: postgresTarget,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    composedExtensionContracts: new Map(),
    controlMutationDefaults: builtinControlMutationDefaults,
    generatorFunctions: fixtureGeneratorFunctions,
    authoringContributions: contributions,
    dataTypes: {
      entries:
        'dataTypes' in contributions ? contributions.dataTypes : fixtureDataTypeSupport.entries,
      lookup: fixtureTypeLookups.dataTypeLookup,
      dataTypeOfCodec: () => undefined,
    },
    codecLookup: testCodecLookup,
    createNamespace: createTestSqlNamespace,
    enumInferenceCodecs: postgresEnumInferenceCodecs,
    requiredCapabilities: ['db.scalarList'],
    ...overrides,
  });
}

describe('enum member attributes', () => {
  it('reports an attribute on an enum member, naming the attribute, because a Prisma 8 enum member carries none', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low" @map("LOW")
  High = "high"
}

model Post {
  id       Int      @id
  priority Priority
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_UNSUPPORTED_ENUM_MEMBER_ATTRIBUTE',
        message:
          'enum "Priority": member "Low" carries @map, but an enum member takes no attributes',
        span: expect.objectContaining({ start: expect.objectContaining({ line: 4 }) }),
      }),
    ]);
  });
});

// ---------------------------------------------------------------------------
// PSL ↔ TS parity: enum emits contract equal to TS enumType authoring
// ---------------------------------------------------------------------------

describe('enum PSL ↔ TS parity', () => {
  it('emits domain enum, storage valueSet, field/column valueSet refs, and table check equal to TS enumType authoring', () => {
    const pslResult = interpret(
      `
enum Priority {
  @@type("pg/text@1")
  Low    = "low"
  High   = "high"
  Urgent = "urgent"
}

model Post {
  id       Int    @id
  priority Priority
}
`,
      { target: postgresTargetRenderingChecks },
    );

    expect(pslResult.ok).toBe(true);
    if (!pslResult.ok) return;

    const pgText = { codecId: 'pg/text@1' as const };
    const PriorityHandle = enumType(
      'Priority',
      pgText,
      member('Low', 'low'),
      member('High', 'high'),
      member('Urgent', 'urgent'),
    );

    const sqlFamilyPack = {
      kind: 'family' as const,
      id: 'sql',
      familyId: 'sql' as const,
      version: '0.0.1',
    };
    // Same hook as the PSL side's target fixture: the parity claim is that one
    // emission site serves both surfaces, so both must actually render checks.
    const postgresTargetPack = {
      kind: 'target' as const,
      id: 'postgres',
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
      version: '0.0.1',
      defaultNamespaceId: 'public',
      authoring: { type: {}, renderCheckExpressions: testRenderCheckExpressions },
    };

    const tsContract = defineContract({
      ...fixtureTypeLookups,
      family: sqlFamilyPack,
      target: postgresTargetPack,
      enums: { Priority: PriorityHandle },
      createNamespace: createTestSqlNamespace,
      models: {
        Post: model('Post', {
          fields: {
            id: field.column({ codecId: 'pg/int4@1' }).id(),
            priority: field.namedType(PriorityHandle),
          },
        }).sql({ table: 'Post' }),
      },
    });

    const pslNs = (pslResult.value.storage as unknown as SqlStorage).namespaces['public'];
    const tsNs = (tsContract.storage as unknown as SqlStorage).namespaces['public'];
    const pslDomainNs = pslResult.value.domain.namespaces['public'];
    const tsDomainNs = (tsContract as unknown as Contract).domain.namespaces['public'];

    expect(pslDomainNs?.enum?.['Priority']).toEqual(tsDomainNs?.enum?.['Priority']);
    expect(pslNs !== undefined ? pslNs.entries.valueSet?.['Priority'] : undefined).toEqual(
      tsNs !== undefined ? tsNs.entries.valueSet?.['Priority'] : undefined,
    );
    expect(pslDomainNs?.models?.['Post']?.fields?.['priority']).toEqual(
      tsDomainNs?.models?.['Post']?.fields?.['priority'],
    );
    // Strict equality on the storage column catches extra properties.
    expect(
      pslNs !== undefined ? pslNs.entries.table?.['Post']?.columns?.['priority'] : undefined,
    ).toEqual(tsNs !== undefined ? tsNs.entries.table?.['Post']?.columns?.['priority'] : undefined);
    expect(pslNs !== undefined ? pslNs.entries.table?.['Post']?.checks : undefined).toEqual(
      tsNs !== undefined ? tsNs.entries.table?.['Post']?.checks : undefined,
    );
    // Both authoring paths must produce the same storageHash.
    expect((pslResult.value.storage as unknown as SqlStorage).storageHash).toEqual(
      (tsContract.storage as unknown as SqlStorage).storageHash,
    );
  });

  it('parity holds with a defaulted field: @default(Low) produces the same column as .default(members.Low)', () => {
    const pslResult = interpret(
      `
enum Priority {
  @@type("pg/text@1")
  Low    = "low"
  High   = "high"
  Urgent = "urgent"
}

model Post {
  id       Int      @id
  priority Priority @default(Low)
}
`,
      { target: postgresTargetRenderingChecks },
    );

    expect(pslResult.ok).toBe(true);
    if (!pslResult.ok) return;

    const pgText = { codecId: 'pg/text@1' as const };
    const PriorityHandle = enumType(
      'Priority',
      pgText,
      member('Low', 'low'),
      member('High', 'high'),
      member('Urgent', 'urgent'),
    );

    const sqlFamilyPack = {
      kind: 'family' as const,
      id: 'sql',
      familyId: 'sql' as const,
      version: '0.0.1',
    };
    // Same hook as the PSL side's target fixture: the parity claim is that one
    // emission site serves both surfaces, so both must actually render checks.
    const postgresTargetPack = {
      kind: 'target' as const,
      id: 'postgres',
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
      version: '0.0.1',
      defaultNamespaceId: 'public',
      authoring: { type: {}, renderCheckExpressions: testRenderCheckExpressions },
    };

    const tsContract = defineContract({
      ...fixtureTypeLookups,
      family: sqlFamilyPack,
      target: postgresTargetPack,
      enums: { Priority: PriorityHandle },
      createNamespace: createTestSqlNamespace,
      models: {
        Post: model('Post', {
          fields: {
            id: field.column({ codecId: 'pg/int4@1' }).id(),
            priority: field.namedType(PriorityHandle).default(PriorityHandle.members.Low),
          },
        }).sql({ table: 'Post' }),
      },
    });

    const pslNs = (pslResult.value.storage as unknown as SqlStorage).namespaces['public'];
    const tsNs = (tsContract.storage as unknown as SqlStorage).namespaces['public'];

    // Storage column must be strictly equal (including the default field).
    expect(pslNs?.entries.table?.['Post']?.columns?.['priority']).toEqual(
      tsNs?.entries.table?.['Post']?.columns?.['priority'],
    );
    // Both paths must produce the same storageHash.
    expect((pslResult.value.storage as unknown as SqlStorage).storageHash).toEqual(
      (tsContract.storage as unknown as SqlStorage).storageHash,
    );
  });
});

// ---------------------------------------------------------------------------
// Diagnostic tests
// ---------------------------------------------------------------------------

describe('enum diagnostics', () => {
  it('rejects a tagged literal default on an enum column: an enum column takes a member name', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}
model Post {
  id       Int      @id
  priority Priority @default(sql\`'low'\`)
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({ code: 'PSL_INVALID_ATTRIBUTE_SYNTAX', sourceId: 'schema.prisma' }),
    ]);
  });

  it('missing @@type with non-inferable members emits PSL_ENUM_CANNOT_INFER_TYPE', () => {
    const result = interpret(`
enum Priority {
  Low = 1.5
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_ENUM_CANNOT_INFER_TYPE' })]),
    );
  });

  it('unknown codec id emits diagnostic', () => {
    const result = interpret(`
enum Priority {
  @@type("unknown/codec@1")
  Low = "low"
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_EXTENSION_INVALID_VALUE' })]),
    );
  });

  it('a member value that is not a literal is rejected by the shared grammar, not by lowering', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low = notjson
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: 'Expected one of: string | number | boolean | tag`...` | [...]',
        }),
      ]),
    );
    expect(result.failure.diagnostics.some((d) => d.code === 'PSL_EXTENSION_INVALID_VALUE')).toBe(
      false,
    );
  });

  it("a member value its codec's data type has no cast from emits a diagnostic", () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low = 42
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_VALUE_TYPE_INCOMPATIBLE' })]),
    );
  });

  it('bare member under non-string codec emits diagnostic', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/int4@1")
  Low
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL_ENUM_BARE_MEMBER_NON_STRING_CODEC' }),
      ]),
    );
  });

  it('duplicate member names emit PSL_EXTENSION_DUPLICATE_PARAMETER from the interpreter that resolves the blocks', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  Low  = "low2"
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL_EXTENSION_DUPLICATE_PARAMETER' }),
      ]),
    );
  });

  it('multi-argument enum defaults are rejected as invalid attribute syntax', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}
model Post {
  id Int @id
  priority Priority @default(Low, High)
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_INVALID_ATTRIBUTE_SYNTAX' })]),
    );
  });

  it('named-argument enum defaults are rejected as invalid attribute syntax', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low = "low"
}
model Post {
  id Int @id
  priority Priority @default(value: Low)
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_INVALID_ATTRIBUTE_SYNTAX' })]),
    );
  });

  it('duplicate member values emits diagnostic', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "same"
  High = "same"
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL_ENUM_DUPLICATE_MEMBER_VALUE' }),
      ]),
    );
  });

  it('duplicate enum block names are flagged PSL_DUPLICATE_DECLARATION (first-wins)', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low = "low"
}
enum Priority {
  @@type("pg/text@1")
  High = "high"
}
model Post {
  id Int @id
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_DUPLICATE_DECLARATION' })]),
    );
  });

  it('namespaced enum emits not-supported diagnostic', () => {
    const result = interpret(`
namespace public {
  enum Priority {
    @@type("pg/text@1")
    Low = "low"
  }
  model Post {
  id Int @id
}
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL_ENUM_NAMESPACE_NOT_SUPPORTED' }),
      ]),
    );
  });

  it('names the namespace of a namespaced enum as it is written', () => {
    const result = interpret(
      '\nnamespace __unbound__ {\n  enum Priority {\n    @@type("pg/text@1")\n    Low = "low"\n  }\n}\n',
    );

    expect(result.ok ? [] : result.failure.diagnostics.map(({ message }) => message)).toEqual([
      'enum "Priority" inside namespace "__unbound__" is not supported; declare enum at the top level',
    ]);
  });

  it('missing enum entityType factory emits diagnostic for each enum block', () => {
    const entityTypesWithoutEnum = {};
    const result = interpret(
      `
enum Priority {
  @@type("pg/text@1")
  Low = "low"
}
model Post {
  id Int @id
}
`,
      {
        authoringContributions: {
          entityTypes: entityTypesWithoutEnum,
          type: {},
          pslBlockDescriptors: { enum: testEnumPslBlockDescriptor },
        },
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_ENUM_MISSING_FACTORY' })]),
    );
  });

  it('missing pslBlockDescriptors means enum is treated as unknown top-level block', () => {
    const result = interpret(
      `
enum Priority {
  @@type("pg/text@1")
  Low = "low"
}
model Post {
  id Int @id
}
`,
      {
        authoringContributions: {
          entityTypes: testEnumEntityContributions,
          type: {},
        },
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL_UNSUPPORTED_TOP_LEVEL_BLOCK' }),
      ]),
    );
  });
});

// ---------------------------------------------------------------------------
// Multiple enums in one document
// ---------------------------------------------------------------------------

describe('enum multiple document', () => {
  it('two domain enums lower correctly side by side', () => {
    const result = interpret(`
enum Role {
  @@type("pg/text@1")
  User  = "user"
  Admin = "admin"
}

enum Priority {
  @@type("pg/text@1")
  Low    = "low"
  High   = "high"
}

model User {
  id       Int      @id
  role     Role
  priority Priority
}
`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];

    expect(ns?.entries.valueSet?.['Role']).toMatchObject({
      kind: 'valueSet',
      values: ['user', 'admin'],
    });
    expect(ns?.entries.valueSet?.['Priority']).toMatchObject({
      kind: 'valueSet',
      values: ['low', 'high'],
    });
    const domainNs = result.value.domain.namespaces['public'];
    expect(domainNs?.enum?.['Role']).toBeDefined();
    expect(domainNs?.enum?.['Priority']).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// @@type inference from members (TML-2915)
// ---------------------------------------------------------------------------

describe.each([
  {
    targetName: 'postgres',
    target: postgresTarget,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    enumInferenceCodecs: postgresEnumInferenceCodecs,
    dataTypes: fixtureDataTypeSupport.entries,
    integerValues: [1, 2],
  },
  {
    targetName: 'sqlite',
    target: sqliteTarget,
    scalarColumnDescriptors: sqliteScalarColumnDescriptors,
    enumInferenceCodecs: sqliteEnumInferenceCodecs,
    dataTypes: sqliteDataTypeEntries,
    integerValues: ['1', '2'],
  },
])(
  'enum @@type inference ($targetName)',
  ({ target, scalarColumnDescriptors, enumInferenceCodecs, dataTypes, integerValues }) => {
    const authoringContributionsFor = { ...authoringContributions, dataTypes };
    const namespaceId = target.defaultNamespaceId;

    it('no @@type, all-bare members infers the target text codec', () => {
      const result = interpret(
        `
enum Role {
  Admin
  User
}
model Post {
  id   Int  @id
  role Role
}
`,
        {
          target,
          scalarColumnDescriptors,
          enumInferenceCodecs,
          authoringContributions: authoringContributionsFor,
        },
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const domainNs = result.value.domain.namespaces[namespaceId];
      expect(domainNs?.enum?.['Role']).toMatchObject({ codecId: enumInferenceCodecs.text });
      const ns = (result.value.storage as unknown as SqlStorage).namespaces[namespaceId];
      expect(ns?.entries.valueSet?.['Role']).toMatchObject({
        kind: 'valueSet',
        values: ['Admin', 'User'],
      });
    });

    it('no @@type, all-string-value members infers the target text codec', () => {
      const result = interpret(
        `
enum Role {
  Admin = "admin"
  User  = "user"
}
model Post {
  id   Int  @id
  role Role
}
`,
        {
          target,
          scalarColumnDescriptors,
          enumInferenceCodecs,
          authoringContributions: authoringContributionsFor,
        },
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const domainNs = result.value.domain.namespaces[namespaceId];
      expect(domainNs?.enum?.['Role']).toMatchObject({ codecId: enumInferenceCodecs.text });
      const ns = (result.value.storage as unknown as SqlStorage).namespaces[namespaceId];
      expect(ns?.entries.valueSet?.['Role']).toMatchObject({
        kind: 'valueSet',
        values: ['admin', 'user'],
      });
    });

    it('no @@type, all-integer-value members infers the target int codec', () => {
      const result = interpret(
        `
enum Priority {
  Low  = 1
  High = 2
}
model Post {
  id       Int      @id
  priority Priority
}
`,
        {
          target,
          scalarColumnDescriptors,
          enumInferenceCodecs,
          authoringContributions: authoringContributionsFor,
        },
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const domainNs = result.value.domain.namespaces[namespaceId];
      expect(domainNs?.enum?.['Priority']).toMatchObject({ codecId: enumInferenceCodecs.int });
      const ns = (result.value.storage as unknown as SqlStorage).namespaces[namespaceId];
      expect(ns?.entries.valueSet?.['Priority']).toMatchObject({
        kind: 'valueSet',
        values: integerValues,
      });
    });

    it('explicit @@type is unchanged: same codec and diagnostics as before this slice', () => {
      const result = interpret(
        `
enum Priority {
  @@type("${enumInferenceCodecs.text}")
  Low  = "low"
  High = "high"
}
model Post {
  id       Int      @id
  priority Priority
}
`,
        {
          target,
          scalarColumnDescriptors,
          enumInferenceCodecs,
          authoringContributions: authoringContributionsFor,
        },
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const domainNs = result.value.domain.namespaces[namespaceId];
      expect(domainNs?.enum?.['Priority']).toMatchObject({ codecId: enumInferenceCodecs.text });
    });

    it('no @@type, a mix of string and integer member values cannot be inferred', () => {
      const result = interpret(
        `
enum Mixed {
  Low  = "low"
  High = 2
}
model Post {
  id    Int   @id
  mixed Mixed
}
`,
        {
          target,
          scalarColumnDescriptors,
          enumInferenceCodecs,
          authoringContributions: authoringContributionsFor,
        },
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_ENUM_CANNOT_INFER_TYPE',
            message: expect.stringMatching(/Mixed/),
          }),
        ]),
      );
      expect(
        result.failure.diagnostics.find((d) => d.code === 'PSL_ENUM_CANNOT_INFER_TYPE')?.message,
      ).toMatch(/@@type/);
    });

    it('no @@type, a float member value cannot be inferred', () => {
      const result = interpret(
        `
enum Priority {
  Low = 1.5
}
model Post {
  id       Int      @id
  priority Priority
}
`,
        {
          target,
          scalarColumnDescriptors,
          enumInferenceCodecs,
          authoringContributions: authoringContributionsFor,
        },
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'PSL_ENUM_CANNOT_INFER_TYPE' })]),
      );
    });

    it('no @@type, a boolean member value cannot be inferred', () => {
      const result = interpret(
        `
enum Flag {
  On = true
}
model Post {
  id   Int  @id
  flag Flag
}
`,
        {
          target,
          scalarColumnDescriptors,
          enumInferenceCodecs,
          authoringContributions: authoringContributionsFor,
        },
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'PSL_ENUM_CANNOT_INFER_TYPE' })]),
      );
    });
  },
);

// ---------------------------------------------------------------------------
// Non-string codec happy path
// ---------------------------------------------------------------------------

describe('enum non-string codec', () => {
  it('an int-backed enum emits a numeric membership check', () => {
    const result = interpret(
      `
enum Priority {
  @@type("pg/int4@1")
  Low  = 1
  High = 10
}

model Post {
  id       Int @id
  priority Priority
}
`,
      { target: postgresTargetRenderingChecks },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];
    expect(ns?.entries.table?.['Post']?.checks).toEqual([
      expect.objectContaining({ expression: '"priority" IN (1, 10)' }),
    ]);
  });

  it('integer-backed enum lowers correctly', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/int4@1")
  Low  = 1
  High = 10
}

model Post {
  id       Int @id
  priority Priority
}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];
    expect(ns !== undefined ? ns.entries.valueSet?.['Priority'] : undefined).toMatchObject({
      kind: 'valueSet',
      values: [1, 10],
    });
    const domainNs = result.value.domain.namespaces['public'];
    expect(domainNs?.enum?.['Priority']).toMatchObject({
      codecId: 'pg/int4@1',
      members: [
        { name: 'Low', value: 1 },
        { name: 'High', value: 10 },
      ],
    });
  });
});

// ---------------------------------------------------------------------------
// enum field defaults: member-name resolution
// ---------------------------------------------------------------------------

describe('enum field defaults: @default(MemberName) lowering', () => {
  it('@default(Low) on an enum field emits "default": "low" on the storage column', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low    = "low"
  High   = "high"
  Urgent = "urgent"
}

model Post {
  id       Int      @id
  priority Priority @default(Low)
}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];
    expect(ns?.entries.table?.['Post']?.columns?.['priority']).toMatchObject({
      default: { kind: 'literal', value: 'low' },
    });
  });

  it('@default(High) resolves to "high"', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low    = "low"
  High   = "high"
}

model Post {
  id       Int      @id
  priority Priority @default(High)
}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];
    expect(ns?.entries.table?.['Post']?.columns?.['priority']).toMatchObject({
      default: { kind: 'literal', value: 'high' },
    });
  });

  it('@default(Low) on an int-backed enum field emits numeric literal default', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/int4@1")
  Low  = 1
  High = 10
}

model Post {
  id       Int      @id
  priority Priority @default(Low)
}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];
    expect(ns?.entries.table?.['Post']?.columns?.['priority']).toMatchObject({
      default: { kind: 'literal', value: 1 },
    });
  });

  it('non-member identifier is rejected as invalid attribute syntax', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}

model Post {
  id       Int      @id
  priority Priority @default(Critical)
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_INVALID_ATTRIBUTE_SYNTAX' })]),
    );
  });

  it('quoted raw value @default("low") on an enum field is rejected as invalid attribute syntax', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}

model Post {
  id       Int      @id
  priority Priority @default("low")
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PSL_INVALID_ATTRIBUTE_SYNTAX' })]),
    );
  });

  it('rejects @onCreate(uuid()) on an enum field, whose type no generator function applies to', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}

model Post {
  id       Int      @id
  priority Priority @onCreate(uuid())
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
      {
        code: 'PSL_GENERATOR_NOT_APPLICABLE',
        message:
          'Field "Post.priority": uuid() does not apply to the field\'s type. No generator function applies to it.',
      },
    ]);
  });

  it('lowers nullable enum-list defaults through member values and preserves value-set semantics', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}

model Post {
  id         Int         @id
  priorities Priority?[] @default([Low, null])
}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];
    expect(ns?.entries.table?.['Post']?.columns?.['priorities']).toEqual({
      dataType: 'pg/text',
      codecId: 'pg/text@1',
      nullable: false,
      many: { elementNullable: true },
      valueSet: {
        plane: 'storage',
        namespaceId: 'public',
        entityKind: 'valueSet',
        entityName: 'Priority',
      },
      default: { kind: 'literal', value: ['low', null] },
    });
    expect(ns?.entries.valueSet?.['Priority']).toEqual({
      kind: 'valueSet',
      values: ['low', 'high'],
    });
  });

  it('rejects null in a strict enum-list default at the null expression span', () => {
    const schema = `
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}

model Post {
  id         Int        @id
  priorities Priority[] @default([Low, null])
}
`;
    const result = interpret(schema);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.failure.diagnostics.find(
      (candidate) => candidate.code === 'PSL_INVALID_DEFAULT_APPLICABILITY',
    );
    const nullOffset = schema.indexOf('null');
    expect(diagnostic).toEqual(
      expect.objectContaining({
        span: {
          start: { offset: nullOffset, line: 10, column: 40 },
          end: { offset: nullOffset + 4, line: 10, column: 44 },
        },
      }),
    );
  });

  it('rejects an unknown enum member in a list with the enum-member diagnostic', () => {
    const result = interpret(`
enum Priority {
  @@type("pg/text@1")
  Low  = "low"
  High = "high"
}

model Post {
  id         Int        @id
  priorities Priority[] @default([Low, Critical])
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
          message: 'Expected one of: Low | High | null',
        }),
      ]),
    );
  });

  it('non-enum field with @default is unchanged (a plain text field still lowers correctly)', () => {
    const result = interpret(`
model Post {
  id    Int    @id
  title String @default("draft")
}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ns = (result.value.storage as unknown as SqlStorage).namespaces['public'];
    expect(ns?.entries.table?.['Post']?.columns?.['title']).toMatchObject({
      default: { kind: 'literal', value: 'draft' },
    });
  });
});
