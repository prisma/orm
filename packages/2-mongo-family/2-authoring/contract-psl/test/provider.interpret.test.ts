import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type {
  ContractSourceContext,
  ContractSourceDiagnostic,
} from '@internal/config/config-types';
import type { AuthoringEntityContext } from '@internal/framework-components/authoring';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { buildSymbolTable, createBinder, mapBlock, mapPslDiagnostics } from '@internal/psl-parser';
import {
  hasPslInterpreter,
  type PslInterpretCapable,
  type PslInterpretInput,
  withSeedDiagnostics,
} from '@internal/psl-parser/interpret';
import { PslSources, parse } from '@internal/psl-parser/syntax';
import { jsonValue } from '@internal/psl-parser/test';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { describeUnresolvedMongoType } from '../src/describe-unresolved-type';
import { mongoContract } from '../src/exports/provider';
import {
  describeUnsupportedMongoAttribute,
  mongoAttributeSpecs,
} from '../src/mongo-attribute-specs';
import { mongoTestStack } from '../src/test';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const SOURCE_ID = './schema.prisma';

const mongoScalarAuthoringTypes = {
  String: { kind: 'typeConstructor', output: { codecId: 'mongo/string@1' } },
  ObjectId: {
    kind: 'typeConstructor',
    output: { codecId: 'mongo/objectId@1' },
  },
} as const;

function createMongoTestContext(overrides?: Partial<ContractSourceContext>): ContractSourceContext {
  return {
    composedExtensions: [],
    defaultNamespaceId: 'unbound',
    composedExtensionContracts: new Map(),
    authoringContributions: {
      dataTypes: {},
      type: mongoScalarAuthoringTypes,
      entityTypes: {},
      pslBlockDescriptors: {},
      modelAttributes: {},
      attributeSpecs: mongoAttributeSpecs,
    },
    pslDiagnostics: {
      describeUnsupportedAttribute: describeUnsupportedMongoAttribute,
      describeUnresolvedType: describeUnresolvedMongoType,
    },
    dataTypes: mongoDataTypeSupport,
    codecLookup: mongoCodecLookup,
    controlMutationDefaults: {
      defaultFunctionRegistry: new Map(),
      generatorDescriptors: [],
    },
    generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
    resolvedInputs: [],
    ...overrides,
  };
}

function buildInterpretInput(
  schema: string,
  context: ContractSourceContext,
  filename = SOURCE_ID,
): PslInterpretInput & { readonly binderDiagnostics: ReturnType<typeof mapPslDiagnostics> } {
  const { document, sources } = parse(schema, filename);
  const { symbolTable } = buildSymbolTable({
    documents: [document],
    sources,
    defaultNamespaceId: 'unbound',
  });
  const { binder, diagnostics } = createBinder({
    capabilityMixins: [],
    symbolTable,
    sources,
    context,
  });
  return {
    documents: [document],
    sources,
    symbolTable,
    binder,
    binderDiagnostics: mapPslDiagnostics(diagnostics, sources),
  };
}

function interpretViaSource(
  source: PslInterpretCapable,
  input: ReturnType<typeof buildInterpretInput>,
  context: ContractSourceContext,
) {
  return withSeedDiagnostics(source.interpret(input, context), input.binderDiagnostics);
}

function interpretCapableSource(schemaPath: string) {
  const contract = mongoContract(schemaPath, mongoTestStack);
  if (!hasPslInterpreter(contract.source)) {
    throw new Error('expected mongoContract source to carry the interpret capability');
  }
  return contract.source;
}

describe('mongoContract interpret capability', () => {
  const originalCwd = process.cwd();
  const tempDirs: string[] = [];

  afterEach(async () => {
    process.chdir(originalCwd);
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('narrows a real mongoContract source via hasPslInterpreter', () => {
    const contract = mongoContract(SOURCE_ID, mongoTestStack);

    expect(hasPslInterpreter(contract.source)).toBe(true);
    if (!hasPslInterpreter(contract.source)) return;
    expect(typeof contract.source.interpret).toBe('function');
  });

  it('returns the same failure diagnostics as load when parse and symbol table are clean', async () => {
    const schema = `// use prisma-8
model User {
  id ObjectId @id @map("_id")
  bad Mystery
}
`;
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-interpret-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    await writeFile(schemaPath, schema, 'utf-8');

    process.chdir(tempDir);
    const source = interpretCapableSource(SOURCE_ID);
    const loadResult = await source.load(createMongoTestContext({ resolvedInputs: [schemaPath] }));
    expect(loadResult.ok).toBe(false);
    if (loadResult.ok) return;

    const context = createMongoTestContext();
    const interpretResult = interpretViaSource(
      source,
      buildInterpretInput(schema, context, schemaPath),
      context,
    );

    expect(interpretResult.ok).toBe(false);
    if (interpretResult.ok) return;
    expect(interpretResult.failure.diagnostics).toEqual(loadResult.failure.diagnostics);
    expect(interpretResult.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_UNRESOLVED_REFERENCE',
        message:
          'Field "User.bad" has type "Mystery", which is not a scalar type, an enum, a composite type or a model. The Mongo scalar types are String and ObjectId.',
        sourceId: schemaPath,
        span: expect.objectContaining({
          start: expect.objectContaining({ line: 4 }),
        }),
      }),
    ]);
  });

  it('returns the same contract load returns for a clean schema', async () => {
    const schema = `// use prisma-8
model User {
  id ObjectId @id @map("_id")
  email String
}
`;
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-interpret-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    await writeFile(schemaPath, schema, 'utf-8');

    process.chdir(tempDir);
    const source = interpretCapableSource(SOURCE_ID);
    const loadResult = await source.load(createMongoTestContext({ resolvedInputs: [schemaPath] }));
    expect(loadResult.ok).toBe(true);
    if (!loadResult.ok) return;

    const context = createMongoTestContext();
    const interpretResult = interpretViaSource(
      source,
      buildInterpretInput(schema, context, schemaPath),
      context,
    );

    expect(interpretResult.ok).toBe(true);
    if (!interpretResult.ok) return;
    // mongo load applies no post-processing, so the contracts are structurally identical.
    expect(interpretResult.value).toEqual(loadResult.value);
  });

  it('does not throw on malformed-but-parseable input and still reports interpreter diagnostics', () => {
    const schema = `model Dup {
  id ObjectId @id @map("_id")
}
model Dup {
  id ObjectId @id @map("_id")
}
model Other {
  id ObjectId @id @map("_id")
  bad Mystery
}
`;
    const source = interpretCapableSource(SOURCE_ID);
    const context = createMongoTestContext();
    const input = buildInterpretInput(schema, context);

    let result: ReturnType<typeof interpretViaSource> | undefined;
    expect(() => {
      result = interpretViaSource(source, input, context);
    }).not.toThrow();

    expect(result).toBeDefined();
    if (result === undefined || result.ok) {
      throw new Error('expected interpret to report diagnostics');
    }
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_UNRESOLVED_REFERENCE',
        message:
          'Field "Other.bad" has type "Mystery", which is not a scalar type, an enum, a composite type or a model. The Mongo scalar types are String and ObjectId.',
        sourceId: SOURCE_ID,
      }),
    ]);
  });

  it('does not throw on a recovered CST from a syntax-broken schema', () => {
    const schema = `model User {
  id ObjectId @id @map("_id")
`;
    const source = interpretCapableSource(SOURCE_ID);
    const context = createMongoTestContext();
    const input = buildInterpretInput(schema, context);

    let result: ReturnType<typeof source.interpret> | undefined;
    expect(() => {
      result = source.interpret(input, context);
    }).not.toThrow();

    expect(result).toBeDefined();
    expect(typeof result?.ok).toBe('boolean');
  });

  it('derives cached field, default, and relation diagnostic source IDs from the parsed source name', () => {
    const source = interpretCapableSource('./external-context.prisma');
    const context = createMongoTestContext();
    const cases = [
      {
        code: 'PSL_UNRESOLVED_REFERENCE',
        line: 3,
        schema: `model User {
  id ObjectId @id @map("_id")
  bad Mystery
}
`,
      },
      {
        code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
        line: 3,
        schema: `model User {
  id ObjectId @id @map("_id")
  createdAt String @default("now")
}
`,
      },
      {
        code: 'PSL_ORPHANED_BACKRELATION',
        line: 3,
        schema: `model User {
  id ObjectId @id @map("_id")
  posts Post[]
}

model Post {
  id ObjectId @id @map("_id")
}
`,
      },
    ];

    for (const testCase of cases) {
      const result = interpretViaSource(
        source,
        buildInterpretInput(testCase.schema, context, 'memory-schema.prisma'),
        context,
      );

      expect(result.ok, testCase.code).toBe(false);
      if (result.ok) continue;
      const matching = result.failure.diagnostics.filter(
        (diagnostic): diagnostic is ContractSourceDiagnostic => diagnostic.code === testCase.code,
      );
      expect(matching, testCase.code).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            sourceId: 'memory-schema.prisma',
            span: expect.objectContaining({
              start: expect.objectContaining({ line: testCase.line }),
            }),
          }),
        ]),
      );
      expect(matching, testCase.code).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceId: './external-context.prisma' }),
        ]),
      );
    }
  });

  it('load merges parse and symbol-table seeds ahead of interpreter findings', async () => {
    const schema = `// use prisma-8
model Dup {
  id ObjectId @id @map("_id")
}
model Dup {
  id ObjectId @id @map("_id")
}
model Other {
  id ObjectId @id @map("_id")
  bad Mystery
}
`;
    const tempDir = await mkdtemp(join(tmpdir(), 'mongo-interpret-'));
    tempDirs.push(tempDir);
    const schemaPath = join(tempDir, 'schema.prisma');
    await writeFile(schemaPath, schema, 'utf-8');

    process.chdir(tempDir);
    const source = interpretCapableSource(SOURCE_ID);
    const loadResult = await source.load(createMongoTestContext({ resolvedInputs: [schemaPath] }));
    expect(loadResult.ok).toBe(false);
    if (loadResult.ok) return;

    const context = createMongoTestContext();
    const interpretResult = interpretViaSource(
      source,
      buildInterpretInput(schema, context, schemaPath),
      context,
    );
    expect(interpretResult.ok).toBe(false);
    if (interpretResult.ok) return;

    const merged = loadResult.failure.diagnostics;
    const interpreterFindings = interpretResult.failure.diagnostics;
    expect(merged[0]).toMatchObject({ code: 'PSL_DUPLICATE_DECLARATION' });
    expect(merged.length).toBeGreaterThan(interpreterFindings.length);
    expect(merged.slice(merged.length - interpreterFindings.length)).toEqual(interpreterFindings);
    expect(loadResult.failure.summary).toBe(`Schema has ${merged.length} errors`);
  });
});

it('attributes multi-document semantic failures to the owning file, not the entry or provider path', () => {
  const context = createMongoTestContext();
  const entry = parse('', 'entry.prisma');
  const owned = parse(
    'model User { id ObjectId @id @map("_id") }\nmodel Broken { id ObjectId @id(1) }',
    'owned.prisma',
  );
  const sources = new PslSources([
    [entry.document.syntax, entry.sources.sourceFileFor(entry.document.syntax)],
    [owned.document.syntax, owned.sources.sourceFileFor(owned.document.syntax)],
  ]);
  const { symbolTable } = buildSymbolTable({
    defaultNamespaceId: 'unbound',
    documents: [entry.document, owned.document],
    sources,
  });
  const { binder } = createBinder({ capabilityMixins: [], symbolTable, sources, context });
  const result = interpretCapableSource('provider.prisma').interpret(
    { documents: [entry.document], sources, symbolTable, binder },
    context,
  );
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.failure.diagnostics.length).toBeGreaterThan(0);
  expect(
    result.failure.diagnostics.every((diagnostic) => diagnostic.sourceId === 'owned.prisma'),
  ).toBe(true);
  expect(result.failure.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'PSL_INVALID_ATTRIBUTE_SYNTAX', span: expect.any(Object) }),
    ]),
  );
});

it('preserves unlocated and foreign-file contribution diagnostics at the public boundary', () => {
  const context = createMongoTestContext();
  const unlocated = {
    code: 'EXTERNAL_UNLOCATED',
    message: 'Unlocated callback error',
    sourceId: 'foreign.prisma',
  };
  const located = {
    code: 'EXTERNAL_LOCATED',
    message: 'Located callback error',
    sourceId: 'foreign.prisma',
    span: { start: { offset: 9, line: 3, column: 2 }, end: { offset: 10, line: 3, column: 3 } },
  };
  const customContext = {
    ...context,
    authoringContributions: {
      ...context.authoringContributions,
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
      entityTypes: {
        ...context.authoringContributions.entityTypes,
        enum: {
          kind: 'entity' as const,
          discriminator: 'enum',
          output: {
            factory: (_value: unknown, factoryContext: AuthoringEntityContext) => {
              expect(factoryContext.sourceId).toBe('owned.prisma');
              factoryContext.diagnostics?.push(unlocated);
              factoryContext.diagnostics?.push(located);
              return undefined;
            },
          },
        },
      },
    },
  };
  const input = buildInterpretInput(
    'enum Role { User }\nmodel User { id ObjectId @id @map("_id") }',
    customContext,
    'owned.prisma',
  );
  const entry = parse('', 'entry.prisma');
  const sources = new PslSources([
    [entry.document.syntax, entry.sources.sourceFileFor(entry.document.syntax)],
    [input.documents[0]!.syntax, input.sources.sourceFileFor(input.documents[0]!.syntax)],
  ]);
  const result = interpretCapableSource('provider.prisma').interpret(
    { ...input, documents: [entry.document], sources },
    customContext,
  );
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.failure.diagnostics).toEqual([unlocated, located]);
});
