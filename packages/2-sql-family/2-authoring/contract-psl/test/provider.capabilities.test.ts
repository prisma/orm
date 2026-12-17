import type { CapabilityMixin, ContractSourceDiagnostic } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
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
  rebuildOfSourceGivenNoCapabilities,
  sourceGivenCapabilities,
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
  kind: 'refuse',
  message: 'Add a capabilities block',
};

describe('prismaContract capabilities', () => {
  it('writes no capabilities when given none and no rule', () => {
    expect(requiredCapabilities(noBlock)).toEqual([]);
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

  it('refuses even an equal list in both places', () => {
    expect(
      diagnostics(usualBlock, { capabilityMixins, requiredCapabilities: listedRoute }).map(
        ({ code }) => code,
      ),
    ).toEqual(['CONTRACT.ARGUMENT_INVALID']);
  });

  it('applies the default of the rule when the contract lists nothing', () => {
    const missing: MissingRequiredCapabilities = {
      kind: 'default',
      requiredCapabilities: ['db.returning'],
      onDefaulted: () => {},
    };

    expect({
      none: requiredCapabilities(noBlock, { missingRequiredCapabilities: missing }),
      block: requiredCapabilities(normalBlock, { missingRequiredCapabilities: missing }),
    }).toEqual({ none: ['db.returning'], block: [...listedRoute].sort() });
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
});

describe('prismaContract loading a schema with the rule for a missing list', () => {
  const fixtures = join(import.meta.dirname, 'capabilities-fixtures');

  async function load(file: string, missing: MissingRequiredCapabilities) {
    const path = join(fixtures, file);
    const loaded = await contractWith({
      capabilityMixins,
      missingRequiredCapabilities: missing,
      defaultControlPolicy: 'external',
    }).source.load(createPostgresTestContext({ resolvedInputs: [path] }));
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.failure.diagnostics));
    return loaded.value;
  }

  it('calls back with the contract load returns, after the control policy, when it takes the default', async () => {
    const defaulted: Contract[] = [];
    const contract = await load('no-block.prisma', {
      kind: 'default',
      requiredCapabilities: ['db.returning'],
      onDefaulted: (value) => defaulted.push(value),
    });

    expect(contract.defaultControlPolicy).toBe('external');
    expect(defaulted).toHaveLength(1);
    expect(defaulted[0]).toBe(contract);
  });

  it('does not call back when the schema has a block', async () => {
    const defaulted: Contract[] = [];
    const contract = await load('with-block.prisma', {
      kind: 'default',
      requiredCapabilities: ['db.returning'],
      onDefaulted: (value) => defaulted.push(value),
    });

    expect({ defaulted, required: contract.requiredCapabilities }).toEqual({
      defaulted: [],
      required: [...listedRoute].sort(),
    });
  });
});

describe('the record of sources given capabilities', () => {
  it.each([
    ['no requiredCapabilities option', {}, false],
    ['a rule for a missing list', { missingRequiredCapabilities: refusal }, false],
    ['a list', { requiredCapabilities: listedRoute }, true],
    ['an empty list', { requiredCapabilities: [] }, true],
  ])(
    'records whether a source was given %s',
    (_, options: Partial<PrismaContractOptions>, recorded) => {
      expect(sourceGivenCapabilities(contractWith(options).source)).toBe(recorded);
    },
  );
});

describe('the record of sources given no capabilities', () => {
  it.each([
    ['no requiredCapabilities option and no rule', {}, true],
    ['an empty list', { requiredCapabilities: [] }, false],
    ['a rule for a missing list', { missingRequiredCapabilities: refusal }, false],
  ])('records a source given %s', (_, options: Partial<PrismaContractOptions>, recorded) => {
    expect(rebuildOfSourceGivenNoCapabilities(contractWith(options).source) !== undefined).toBe(
      recorded,
    );
  });

  it("builds the source again with a target's mixins and rule, never with a list of the author's", () => {
    const rebuild = rebuildOfSourceGivenNoCapabilities(contractWith().source);
    if (rebuild?.kind !== 'schema') throw new Error('expected a Prisma schema source');
    const rebuilt = rebuild.rebuild({
      capabilityMixins,
      missingRequiredCapabilities: {
        kind: 'default',
        requiredCapabilities: ['db.returning'],
        onDefaulted: () => {},
      },
    });

    expect({
      mixins: rebuilt.source,
      recorded: rebuildOfSourceGivenNoCapabilities(rebuilt.source) !== undefined,
    }).toMatchObject({ mixins: { capabilityMixins }, recorded: false });
  });

  it("keeps the source's own mixins when built again, adding the target's other ones", () => {
    const own = { name: 'postgres17', keys: ['db.lateral'], description: 'Our own list' };
    const extra = { name: 'reporting', keys: ['db.returning'], description: 'Our reporting list' };
    const rebuild = rebuildOfSourceGivenNoCapabilities(
      contractWith({ capabilityMixins: [own, extra] }).source,
    );
    if (rebuild?.kind !== 'schema') throw new Error('expected a Prisma schema source');
    const rebuilt = rebuild.rebuild({ capabilityMixins, missingRequiredCapabilities: refusal });

    expect(rebuilt.source).toMatchObject({ capabilityMixins: [own, extra, postgresDriver] });
  });
});
