import type { CapabilityMixin, ContractSourceDiagnostic } from '@internal/config/config-types';
import { buildSymbolTable, createBinder } from '@internal/psl-parser';
import { hasPslInterpreter } from '@internal/psl-parser/interpret';
import { parse } from '@internal/psl-parser/syntax';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import {
  type MissingRequiredCapabilities,
  type PrismaContractOptions,
  prismaContract,
} from '../src/exports/provider';
import { createPostgresTestContext, postgresTarget } from './fixtures';

const postgres17: CapabilityMixin = {
  name: 'postgres17',
  keys: ['db.lateral', 'db.checkConstraint', 'db.returning'],
  description: 'What PostgreSQL 17 provides',
};
const postgresDriver: CapabilityMixin = {
  name: 'postgresDriver',
  keys: ['conn.interactiveTransactions'],
  description: 'What the PostgreSQL driver provides',
};
const capabilityMixins = [postgres17, postgresDriver];
const listedRoute = [...postgres17.keys, ...postgresDriver.keys];

const noBlock = `// use prisma-8
model User {
  id Int @id
}
`;

const usualBlock = `// use prisma-8
capabilities {
  +postgres17
  +postgresDriver
}

model User {
  id Int @id
}
`;

const normalBlock = `// use prisma-8
capabilities {
  db.lateral
  db.checkConstraint
  db.returning
  conn.interactiveTransactions
}

model User {
  id Int @id
}
`;

function contractWith(options: Partial<PrismaContractOptions> = {}) {
  return prismaContract('./schema.prisma', {
    target: postgresTarget,
    createNamespace: createTestSqlNamespace,
    ...options,
  });
}

function interpret(
  schemas: string | Readonly<Record<string, string>>,
  options: Partial<PrismaContractOptions> = {},
  binderMixins: readonly CapabilityMixin[] = options.capabilityMixins ?? [],
) {
  const source = contractWith(options).source;
  if (!hasPslInterpreter(source)) throw new Error('expected an interpret-capable source');
  const context = createPostgresTestContext();
  const files = typeof schemas === 'string' ? { './schema.prisma': schemas } : schemas;
  const parsed = Object.entries(files).map(([path, text]) => parse(text, path));
  const documents = parsed.map(({ document }) => document);
  const [first, ...rest] = parsed.map(({ sources }) => sources);
  if (first === undefined) throw new Error('expected a schema');
  const sources = first.merge(...rest);
  const { symbolTable } = buildSymbolTable({ documents, sources, defaultNamespaceId: 'public' });
  const { binder } = createBinder({
    capabilityMixins: binderMixins,
    symbolTable,
    sources,
    context,
  });
  return source.interpret({ documents, sources, symbolTable, binder }, context);
}

function requiredCapabilities(
  schemas: string | Readonly<Record<string, string>>,
  options: Partial<PrismaContractOptions> = {},
): readonly string[] {
  const result = interpret(schemas, options);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return result.value.requiredCapabilities;
}

function diagnostics(
  schemas: string | Readonly<Record<string, string>>,
  options: Partial<PrismaContractOptions> = {},
): readonly ContractSourceDiagnostic[] {
  const result = interpret(schemas, options);
  return result.ok ? [] : result.failure.diagnostics;
}

const refusal: MissingRequiredCapabilities = {
  message: 'Add a capabilities block',
};

describe('prismaContract capabilities', () => {
  it('refuses a schema with no block when the source is given no list and no rule, saying where to list them', () => {
    expect(diagnostics(noBlock)).toEqual([
      {
        code: 'CONTRACT.ARGUMENT_INVALID',
        message:
          "State the capabilities your contract requires in a capabilities block in your schema, or in requiredCapabilities in the options of prismaContract('./schema.prisma'). The schema has no block, and the options have no list. The database package's `/config`, such as `@prisma/orm-postgres/config`, exports the lists to use. To include them in a block as `+<name>`, pass its `capabilityMixins` to prismaContract.",
        sourceId: './schema.prisma',
        span: {
          start: { offset: 0, line: 1, column: 1 },
          end: { offset: 0, line: 1, column: 1 },
        },
      },
    ]);
  });

  it('accepts an explicit empty list, which says that the contract requires nothing', () => {
    expect(requiredCapabilities(noBlock, { requiredCapabilities: [] })).toEqual([]);
  });

  it("shows the schema's other errors beside the refusal, but none that needs the list", () => {
    const schema =
      '// use prisma-8\nmodel Order {\n  id Int @id\n  count Int @default("many")\n  @@check(expression: sql`id > 0`, name: "order_id_positive")\n}\n';

    expect(diagnostics(schema).map(({ code }) => code)).toEqual([
      'CONTRACT.ARGUMENT_INVALID',
      'PSL_VALUE_TYPE_INCOMPATIBLE',
    ]);
  });

  it('writes the capabilities the config lists, and none of the stack, sorted', () => {
    expect(
      requiredCapabilities(noBlock, {
        requiredCapabilities: ['db.returning', 'conn.interactiveTransactions', 'conn.batch'],
      }),
    ).toEqual(['conn.batch', 'conn.interactiveTransactions', 'db.returning']);
  });

  it('writes the keys of the block, the usual form and the normal form alike, as the config list does', () => {
    const viaConfig = requiredCapabilities(noBlock, { requiredCapabilities: listedRoute });

    expect({
      usual: requiredCapabilities(usualBlock, { capabilityMixins }),
      normal: requiredCapabilities(normalBlock),
    }).toEqual({ usual: viaConfig, normal: viaConfig });
  });

  it('refuses a list in both the block and the config, at the block, naming the file and the config entry', () => {
    expect(
      diagnostics(normalBlock, {
        requiredCapabilities: listedRoute,
        missingRequiredCapabilities: refusal,
      }),
    ).toEqual([
      {
        code: 'CONTRACT.ARGUMENT_INVALID',
        message:
          "Your contract lists the capabilities it requires twice: in the capabilities block of schema.prisma, and in requiredCapabilities beside the contract path './schema.prisma' in the config. List them in one place: to keep the block, delete that requiredCapabilities line from the config.",
        sourceId: './schema.prisma',
        span: {
          start: { offset: 16, line: 2, column: 1 },
          end: { offset: 112, line: 7, column: 2 },
        },
      },
    ]);
  });

  it("interprets with the block beside a list in the config, so the schema's other errors show too", () => {
    const schema = `// use prisma-8\ncapabilities {\n  db.returning\n}\nmodel Order {\n  id Int @id\n  @@check(expression: sql\`id > 0\`, name: "order_id_positive")\n}\n`;

    expect(
      diagnostics(schema, { requiredCapabilities: ['db.checkConstraint'] }).map(({ code }) => code),
    ).toEqual(['CONTRACT.ARGUMENT_INVALID', 'PSL_CHECK_UNSUPPORTED_TARGET']);
  });

  it.each([
    ['an inclusion it cannot find', 'capabilities {\n  +postgres71\n  +postgresDriver\n}'],
    ['no keys', 'capabilities {\n}'],
    ['a key the parser refused', 'capabilities {\n  checkConstraint\n  db.returning\n}'],
    ['a member the parser refused', 'capabilities {\n  "db.checkConstraint"\n  db.returning\n}'],
  ])(
    'interprets the schema without the checks that need the list for a block with %s, whose list is incomplete',
    (_label, block) => {
      const schema = `// use prisma-8\n${block}\nmodel Order {\n  id Int @id\n  count Int @default("many")\n  @@check(expression: sql\`id > 0\`, name: "order_id_positive")\n}\n`;
      const result = interpret(schema, { capabilityMixins });

      expect(result.ok ? 'ok' : result.failure.diagnostics.map(({ code }) => code).sort()).toEqual([
        'PSL_CAPABILITIES_UNKNOWN',
        'PSL_VALUE_TYPE_INCOMPATIBLE',
      ]);
    },
  );

  it('says at the block that the list is not known', () => {
    const result = interpret('// use prisma-8\ncapabilities {\n  +postgres71\n}\n', {
      capabilityMixins,
    });

    expect(result.ok ? [] : result.failure.diagnostics).toEqual([
      {
        code: 'PSL_CAPABILITIES_UNKNOWN',
        message:
          'The capabilities block has errors, so the capabilities this contract requires are not known. Fix them; until then, the checks that need the list are skipped.',
        sourceId: './schema.prisma',
        span: {
          start: { offset: 16, line: 2, column: 1 },
          end: { offset: 46, line: 4, column: 2 },
        },
      },
    ]);
  });

  it('says to pass capabilityMixins when a source given none has a block that includes a mixin it cannot find', () => {
    expect(diagnostics(usualBlock).map(({ message }) => message)).toEqual([
      'The capabilities block has errors, so the capabilities this contract requires are not known. Fix them; until then, the checks that need the list are skipped. prismaContract was given no capabilityMixins, so it cannot find +postgres17 or +postgresDriver. To include the lists Prisma supplies, pass it `capabilityMixins` from the `/config` of your database package, such as `@prisma/orm-postgres/config`.',
    ]);
  });

  it.each([
    [
      'the block includes a mixin the schema declares',
      'capabilities mixin Mine {\n  db.returning\n}\ncapabilities {\n  +Mine\n  checkConstraint\n}\n',
    ],
    ['the block includes nothing', 'capabilities {\n}\n'],
  ])('does not mention capabilityMixins when %s', (_, block) => {
    const messages = diagnostics(`// use prisma-8\n${block}`).map(({ message }) => message);

    expect(messages).toEqual([
      'The capabilities block has errors, so the capabilities this contract requires are not known. Fix them; until then, the checks that need the list are skipped.',
    ]);
  });

  it('refuses even an equal list in both places', () => {
    expect(
      diagnostics(usualBlock, { capabilityMixins, requiredCapabilities: listedRoute }).map(
        ({ code }) => code,
      ),
    ).toEqual(['CONTRACT.ARGUMENT_INVALID']);
  });

  it('refuses with the message of the rule at the start of the first schema file in path order', () => {
    expect(
      diagnostics(
        { './b.prisma': noBlock, './a.prisma': '// use prisma-8\n' },
        { missingRequiredCapabilities: refusal },
      ),
    ).toEqual([
      {
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: 'Add a capabilities block',
        sourceId: './a.prisma',
        span: {
          start: { offset: 0, line: 1, column: 1 },
          end: { offset: 0, line: 1, column: 1 },
        },
      },
    ]);
  });

  it('accepts @@check when the block lists db.checkConstraint, and refuses it when the block leaves it out', () => {
    const model =
      'model Order {\n  id Int @id\n  @@check(expression: sql`id > 0`, name: "order_id_positive")\n}\n';
    const withCheck = `// use prisma-8\ncapabilities {\n  db.checkConstraint\n}\n${model}`;
    const withoutCheck = `// use prisma-8\ncapabilities {\n  db.returning\n}\n${model}`;

    expect({
      listed: interpret(withCheck).ok,
      leftOut: diagnostics(withoutCheck).map(({ code }) => code),
    }).toEqual({ listed: true, leftOut: ['PSL_CHECK_UNSUPPORTED_TARGET'] });
  });

  it('exposes its mixins, and refuses a binder built without them', () => {
    expect(contractWith({ capabilityMixins }).source).toHaveProperty(
      'capabilityMixins',
      capabilityMixins,
    );
    expect(() => interpret(usualBlock, { capabilityMixins }, [])).toThrow(
      'The binder was built without the capability mixins',
    );
  });

  it('says whether the config lists the capabilities beside the schema path', () => {
    expect({
      listed: contractWith({ requiredCapabilities: ['db.returning'] }).source,
      notListed: contractWith({ capabilityMixins }).source,
    }).toMatchObject({
      listed: { requiredCapabilitiesInConfig: true },
      notListed: { requiredCapabilitiesInConfig: false },
    });
  });
});

describe('prismaContract loading a schema with the rule for a missing list', () => {
  const fixtures = join(import.meta.dirname, 'capabilities-fixtures');

  function load(file: string) {
    const path = join(fixtures, file);
    return contractWith({
      capabilityMixins,
      missingRequiredCapabilities: refusal,
      defaultControlPolicy: 'external',
    }).source.load(createPostgresTestContext({ resolvedInputs: [path] }));
  }

  it('refuses a schema with no block', async () => {
    const loaded = await load('no-block.prisma');

    expect(loaded.ok ? [] : loaded.failure.diagnostics.map(({ message }) => message)).toEqual([
      'Add a capabilities block',
    ]);
  });

  it('requires what the block lists when the schema has one', async () => {
    const loaded = await load('with-block.prisma');
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.failure.diagnostics));

    expect(loaded.value.requiredCapabilities).toEqual([...listedRoute].sort());
  });
});
