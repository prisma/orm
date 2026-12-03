import { Buffer } from 'node:buffer';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { ContractSourceContext } from '@internal/config/config-types';
import type { JsonValue } from '@internal/contract/types';
import { enumType, member } from '@internal/contract-authoring';
import type { ParsedPslExtensionBlock } from '@internal/framework-components/authoring';
import {
  type AnyCodecDescriptor,
  type Codec,
  type CodecLookupWithDescriptors,
  dataType,
  readJsonString,
} from '@internal/framework-components/codec';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { mapBlock } from '@internal/psl-parser';
import { hasPslInterpreter } from '@internal/psl-parser/interpret';
import { jsonValue } from '@internal/psl-parser/test';
import { join } from 'pathe';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mongoContract } from '../src/exports/provider';
import {
  describeUnsupportedMongoAttribute,
  mongoAttributeSpecs,
} from '../src/mongo-attribute-specs';
import { mongoTestStack } from '../src/test';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const originalCwd = process.cwd();
const tempDirs: string[] = [];

const mongoScalarAuthoringTypes = {
  String: { kind: 'typeConstructor', output: { codecId: 'mongo/string@1' } },
  ObjectId: {
    kind: 'typeConstructor',
    output: { codecId: 'mongo/objectId@1' },
  },
} as const;

const stringType = dataType('mongo/string', {
  read: (json) => readJsonString('mongo/string', json),
});

const stringCodec: Codec = {
  id: 'mongo/string@1',
  dataType: stringType,
  toWire: async (value: unknown) => value,
  fromWire: async (wire: unknown) => wire,
  toDataTypeValue: (value) => stringType.valueFrom(value as JsonValue, {}),
  fromDataTypeValue: (value) => value.value,
};

function codecLookupOf(codec: Codec): CodecLookupWithDescriptors {
  return {
    ...mongoCodecLookup,
    get: (id) => (id === codec.id ? codec : mongoCodecLookup.get(id)),
    descriptorFor: (id) =>
      id === codec.id
        ? ({
            ...mongoCodecLookup.descriptorFor(id),
            codecId: id,
            traits: ['equality'],
            factory: () => () => codec,
          } as unknown as AnyCodecDescriptor)
        : mongoCodecLookup.descriptorFor(id),
  };
}

const enumEntityType = {
  kind: 'entity',
  discriminator: 'enum',
  output: {
    factory: (block: ParsedPslExtensionBlock) =>
      enumType(
        block.name,
        { codecId: stringCodec.id },
        ...Object.keys(block.values).map((name) => member(name)),
      ),
  },
} as const;

const enumBlockDescriptor = {
  kind: 'pslBlock',
  keyword: 'enum',
  discriminator: 'enum',
  name: { required: true },
  spec: () =>
    mapBlock({
      value: { type: jsonValue(), documentation: 'The member value.' },
      allowBare: true,
    }),
} as const;

function createMongoTestContext(overrides?: Partial<ContractSourceContext>): ContractSourceContext {
  return {
    composedExtensions: [],
    defaultNamespaceId: '__unbound__',
    composedExtensionContracts: new Map(),
    dataTypes: mongoDataTypeSupport,
    authoringContributions: {
      dataTypes: {},
      type: mongoScalarAuthoringTypes,
      entityTypes: {},
      pslBlockDescriptors: {},
      modelAttributes: {},
      attributeSpecs: mongoAttributeSpecs,
    },
    pslDiagnostics: { describeUnsupportedAttribute: describeUnsupportedMongoAttribute },
    codecLookup: mongoCodecLookup,
    controlMutationDefaults: {
      defaultFunctionRegistry: new Map(),
      generatorDescriptors: [],
    },
    generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
    resolvedInputs: [],
    capabilities: [],
    ...overrides,
  };
}

describe('mongoContract provider helper', () => {
  afterEach(async () => {
    process.chdir(originalCwd);
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('exposes watch inputs from schema path', () => {
    const config = mongoContract('./schema.prisma', {
      ...mongoTestStack,
      output: 'output/contract.json',
    });

    expect(config.output).toBe('output/contract.json');
    expect(config.source.inputs).toEqual(['./schema.prisma']);
  });

  it('tags the source as PSL', () => {
    const config = mongoContract('./schema.prisma', mongoTestStack);
    expect(config.source.format).toBe('psl');
  });

  it('errors naming the configured pattern when resolvedInputs is empty', async () => {
    const contract = mongoContract('./schema.prisma', mongoTestStack);
    const result = await contract.source.load(createMongoTestContext());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_NO_SCHEMA_FILES_MATCHED',
          message: expect.stringContaining('./schema.prisma'),
        }),
      ]),
    );
  });

  it('resolves relative schema paths from configDir when cwd differs', async () => {
    const configDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-config-'));
    const cwdDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-cwd-'));
    tempDirs.push(configDir, cwdDir);
    const schemaPath = join(configDir, 'schema.prisma');
    await writeFile(
      schemaPath,
      `// use prisma-8
model User {
  id ObjectId @id @map("_id")
  email String
}
`,
      'utf-8',
    );

    process.chdir(cwdDir);
    const contract = mongoContract('./schema.prisma', mongoTestStack);
    const result = await contract.source.load(
      createMongoTestContext({ resolvedInputs: [schemaPath] }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value).toMatchObject({
      targetFamily: 'mongo',
      target: 'mongo',
      domain: {
        namespaces: {
          __unbound__: {
            models: {
              User: expect.any(Object),
            },
          },
        },
      },
    });
  });

  it('returns read failure diagnostics with the resolved absolute schema path', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-'));
    tempDirs.push(tempDir);
    const missingSchemaPath = join(tempDir, 'missing.prisma');
    const contract = mongoContract('./missing.prisma', mongoTestStack);
    const result = await contract.source.load(
      createMongoTestContext({ resolvedInputs: [missingSchemaPath] }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.failure).toMatchObject({
      summary: 'Failed to read Prisma schema files',
      diagnostics: [
        expect.objectContaining({
          code: 'PSL_SCHEMA_READ_FAILED',
          sourceId: missingSchemaPath,
        }),
      ],
    });
  });

  it('returns PSL_SCHEMA_READ_FAILED naming the file when it is not valid UTF-8', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-utf8-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    await writeFile(
      schemaPath,
      Buffer.concat([
        Buffer.from(
          '// use prisma-8\nmodel User {\n  id ObjectId @id @map("_id") // invalid byte: ',
          'utf-8',
        ),
        Buffer.from([0x97]),
        Buffer.from('\n}\n', 'utf-8'),
      ]),
    );
    const contract = mongoContract('./schema.prisma', mongoTestStack);
    const result = await contract.source.load(
      createMongoTestContext({ resolvedInputs: [schemaPath] }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.failure).toMatchObject({
      summary: 'Failed to read Prisma schema files',
      diagnostics: [
        {
          code: 'PSL_SCHEMA_READ_FAILED',
          message: expect.stringContaining(schemaPath),
          sourceId: schemaPath,
        },
      ],
    });
  });

  it('reports only the read failure when the file carrying the directive is not valid UTF-8', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-utf8-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    const draftPath = join(tempDir, 'draft.prisma');
    await writeFile(
      schemaPath,
      Buffer.concat([
        Buffer.from('// use prisma-8\nmodel User {\n  id ObjectId @id @map("_id") // ', 'utf-8'),
        Buffer.from([0x97]),
        Buffer.from('\n}\n', 'utf-8'),
      ]),
    );
    await writeFile(draftPath, 'model Draft {\n  id ObjectId @id @map("_id")\n}\n', 'utf-8');
    const contract = mongoContract('./*.prisma', mongoTestStack);
    const result = await contract.source.load(
      createMongoTestContext({ resolvedInputs: [schemaPath, draftPath] }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics.map((d) => d.code)).toEqual(['PSL_SCHEMA_READ_FAILED']);
  });

  it('loads the opted-in file when a file without the directive has an invalid byte', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-utf8-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    const otherPath = join(tempDir, 'other.prisma');
    await writeFile(
      schemaPath,
      '// use prisma-8\nmodel User {\n  id ObjectId @id @map("_id")\n}\n',
      'utf-8',
    );
    await writeFile(
      otherPath,
      Buffer.concat([Buffer.from('// notes: ', 'utf-8'), Buffer.from([0x97])]),
    );
    const contract = mongoContract('./*.prisma', mongoTestStack);
    const result = await contract.source.load(
      createMongoTestContext({ resolvedInputs: [schemaPath, otherPath] }),
    );

    expect(result.ok).toBe(true);
  });

  it('keeps a leading byte-order mark in the text it reads', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-utf8-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    const text = '\uFEFF// use prisma-8\nmodel User {\n  id ObjectId @id @map("_id")\n}\n';
    await writeFile(schemaPath, text, 'utf-8');
    const contract = mongoContract('./schema.prisma', mongoTestStack);
    const { source } = contract;
    if (!hasPslInterpreter(source)) throw new Error('expected an interpret-capable source');
    const interpret = vi.spyOn(source, 'interpret');
    await source.load(createMongoTestContext({ resolvedInputs: [schemaPath] }));

    expect(interpret.mock.calls[0]?.[0].sources.sourceFileNamed(schemaPath).text).toBe(text);
  });

  it('reports the attribute on the enum member and produces no contract', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    await writeFile(
      schemaPath,
      `// use prisma-8
enum Role {
  USER  @map("user")
  ADMIN
}

model User {
  id   ObjectId @id @map("_id")
  role Role
}
`,
      'utf-8',
    );

    const baseContributions = createMongoTestContext().authoringContributions;
    const contract = mongoContract('./schema.prisma', mongoTestStack);
    const result = await contract.source.load(
      createMongoTestContext({
        resolvedInputs: [schemaPath],
        codecLookup: codecLookupOf(stringCodec),
        authoringContributions: {
          ...baseContributions,
          entityTypes: { enum: enumEntityType },
          pslBlockDescriptors: { enum: enumBlockDescriptor },
        },
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toEqual({
      summary: 'PSL to Mongo contract interpretation failed',
      diagnostics: [
        {
          code: 'PSL_UNSUPPORTED_ENUM_MEMBER_ATTRIBUTE',
          message:
            'enum "Role": member "USER" carries @map, but an enum member takes no attributes',
          sourceId: schemaPath,
          span: {
            start: { offset: 36, line: 3, column: 9 },
            end: { offset: 48, line: 3, column: 21 },
          },
        },
      ],
    });
  });

  it('reports each attributed field line of a view as an invalid entry, then the view as an unsupported block', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    await writeFile(
      schemaPath,
      `// use prisma-8
view ActiveUsers {
  id    ObjectId @id @map("_id")
  email String
}

model User {
  id ObjectId @id @map("_id")
}
`,
      'utf-8',
    );

    const result = await mongoContract('./schema.prisma', mongoTestStack).source.load(
      createMongoTestContext({ resolvedInputs: [schemaPath] }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toEqual({
      summary: 'Schema has 2 errors',
      diagnostics: [
        {
          code: 'PSL_INVALID_EXTENSION_BLOCK_MEMBER',
          message: 'Invalid block entry',
          sourceId: schemaPath,
          span: {
            start: { offset: 52, line: 3, column: 18 },
            end: { offset: 53, line: 3, column: 19 },
          },
        },
        {
          code: 'PSL_UNSUPPORTED_TOP_LEVEL_BLOCK',
          message: 'Unsupported top-level block "view"',
          sourceId: schemaPath,
          span: {
            start: { offset: 16, line: 2, column: 1 },
            end: { offset: 20, line: 2, column: 5 },
          },
        },
      ],
    });
  });

  describe('membership set', () => {
    async function writeMultiFileFixture(dir: string): Promise<{
      readonly user: string;
      readonly post: string;
      readonly excluded: string;
    }> {
      const user = join(dir, 'user.prisma');
      const post = join(dir, 'post.prisma');
      const excluded = join(dir, 'draft.prisma');
      await writeFile(
        user,
        '// use prisma-8\nmodel User {\n  id ObjectId @id @map("_id")\n}\n',
        'utf-8',
      );
      await writeFile(
        post,
        '// use prisma-8\nmodel Post {\n  id ObjectId @id @map("_id")\n  authorId ObjectId\n  author User @relation(fields: [authorId], references: [id])\n}\n',
        'utf-8',
      );
      await writeFile(excluded, 'model Draft {\n  id ObjectId @id @map("_id")\n}\n', 'utf-8');
      return { user, post, excluded };
    }

    it('emits one contract from every member and excludes a matched file without the directive', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-membership-'));
      tempDirs.push(dir);
      const { user, post, excluded } = await writeMultiFileFixture(dir);

      const contract = mongoContract('./schema.prisma', mongoTestStack);
      const result = await contract.source.load(
        createMongoTestContext({ resolvedInputs: [user, post, excluded] }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const models = result.value.domain.namespaces['__unbound__']?.models ?? {};
      expect(Object.keys(models).sort()).toEqual(['Post', 'User']);
    });

    it('emits a byte-identical contract regardless of resolvedInputs order', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-membership-'));
      tempDirs.push(dir);
      const { user, post } = await writeMultiFileFixture(dir);
      const contract = mongoContract('./schema.prisma', mongoTestStack);

      const forward = await contract.source.load(
        createMongoTestContext({ resolvedInputs: [user, post] }),
      );
      const reversed = await contract.source.load(
        createMongoTestContext({ resolvedInputs: [post, user] }),
      );

      expect(forward.ok).toBe(true);
      expect(reversed.ok).toBe(true);
      if (!forward.ok || !reversed.ok) return;
      expect(JSON.stringify(reversed.value)).toBe(JSON.stringify(forward.value));
    });

    it('errors listing the candidates when none carries the directive', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'mongo-psl-provider-membership-'));
      tempDirs.push(dir);
      const a = join(dir, 'a.prisma');
      await writeFile(a, 'model A {\n  id ObjectId @id @map("_id")\n}\n', 'utf-8');

      const contract = mongoContract('./schema.prisma', mongoTestStack);
      const result = await contract.source.load(createMongoTestContext({ resolvedInputs: [a] }));

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_NO_OPTED_IN_SCHEMA_FILES',
            message: expect.stringContaining(a),
          }),
        ]),
      );
    });
  });
});

describe('mongoContract without a target pack', () => {
  it.each([
    ['no options', undefined],
    ['options without target', { output: 'out/contract.json' }],
  ])('refuses %s with the pack to pass', (_, options) => {
    expect(() =>
      mongoContract('./schema.prisma', options as unknown as Parameters<typeof mongoContract>[1]),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message:
          'mongoContract("./schema.prisma") needs the MongoDB target pack, which the contract records.',
        meta: { schemaPath: './schema.prisma', reason: 'target-pack-missing' },
      }),
    );
  });
});
