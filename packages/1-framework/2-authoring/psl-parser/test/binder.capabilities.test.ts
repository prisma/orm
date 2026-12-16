import type { CapabilityMixin } from '@internal/config/config-types';
import type {
  AuthoringTypeConstructorDescriptor,
  AuthoringTypeNamespace,
} from '@internal/framework-components/authoring';
import { describe, expect, it } from 'vitest';
import { assertBinderSuppliesCapabilityMixins, createBinder } from '../src/binder';
import { parse } from '../src/parse';
import { PslSources, type Range } from '../src/source-file';
import { buildSymbolTable } from '../src/symbol-table';
import { CapabilityKeyAst, type MixinInclusionAst } from '../src/syntax/ast/declarations';
import { binderContext } from './support';

const scalar: AuthoringTypeConstructorDescriptor = {
  kind: 'typeConstructor',
  output: { codecId: 'fixture/scalar@1' },
};

const contributedTypes: AuthoringTypeNamespace = { Int: scalar, String: scalar };

const postgres17: CapabilityMixin = {
  name: 'postgres17',
  keys: ['db.checkConstraint', 'db.jsonAgg', 'db.returning'],
  description: 'What PostgreSQL 17 provides',
};
const postgres18: CapabilityMixin = {
  name: 'postgres18',
  keys: ['db.checkConstraint', 'db.jsonAgg', 'db.returning', 'db.uuidv7'],
  description: 'What PostgreSQL 18 provides',
};
const postgresDriver: CapabilityMixin = {
  name: 'postgresDriver',
  keys: ['conn.interactiveTransactions'],
  description: 'What the PostgreSQL driver provides',
};
const supplied = [postgres17, postgres18, postgresDriver];

function bind(texts: string | readonly string[], capabilityMixins = supplied) {
  const parsed = (typeof texts === 'string' ? [texts] : texts).map((text, index) =>
    parse(text, `/project/${index}.prisma`),
  );
  const sources = new PslSources(
    parsed.map(
      ({ document, sources }) => [document.syntax, sources.sourceFileFor(document.syntax)] as const,
    ),
  );
  const table = buildSymbolTable({
    documents: parsed.map(({ document }) => document),
    sources,
    defaultNamespaceId: 'public',
  });
  const bound = createBinder({
    sources,
    symbolTable: table.symbolTable,
    context: binderContext({ contributedTypes }),
    capabilityMixins,
  });
  return {
    binder: bound.binder,
    symbolTable: table.symbolTable,
    sources,
    diagnostics: [...table.diagnostics, ...bound.diagnostics],
    parseDiagnostics: parsed.flatMap(({ diagnostics }) => diagnostics),
  };
}

function keysOf(result: ReturnType<typeof bind>): string[] {
  return (result.symbolTable.capabilities?.keys ?? []).map((key) => key.key);
}

function messages(result: ReturnType<typeof bind>): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.message);
}

function rangeOf(source: string, snippet: string, occurrence = 0): Range {
  let offset = -1;
  for (let found = 0; found <= occurrence; found++) offset = source.indexOf(snippet, offset + 1);
  if (offset < 0) throw new Error(`"${snippet}" is not in the source`);
  const before = source.slice(0, offset).split('\n');
  const line = before.length - 1;
  const character = before[line]?.length ?? 0;
  return { start: { line, character }, end: { line, character: character + snippet.length } };
}

function inclusions(result: ReturnType<typeof bind>): MixinInclusionAst[] {
  return Array.from(result.symbolTable.capabilities?.node.inclusions() ?? []);
}

describe('createBinder() given supplied capability mixins', () => {
  it('resolves an inclusion to the supplied mixin and places its keys at the inclusion', () => {
    const source = 'capabilities {\n  +postgres17\n  +postgresDriver\n}';
    const result = bind(source);
    const [first] = inclusions(result);

    expect(result.diagnostics).toEqual([]);
    expect(result.binder.suppliedMixinOf(first!.name()!.syntax)).toBe(postgres17);
    expect(result.binder.symbolForNode(first!.name()!.syntax)).toBeUndefined();
    expect(keysOf(result)).toEqual([
      'db.checkConstraint',
      'db.jsonAgg',
      'db.returning',
      'conn.interactiveTransactions',
    ]);
    const [placed] = result.symbolTable.capabilities!.keys;
    expect(placed?.node.syntax).toBe(first?.syntax);
    expect(result.sources.sourceFileFor(placed!.node.syntax).filename).toBe('/project/0.prisma');
    expect(placed?.span.start).toEqual({ offset: 17, line: 2, column: 3 });
  });

  it('places keys and inclusions in the order they are written', () => {
    const result = bind('capabilities {\n  db.lateral\n  +postgresDriver\n  db.scalarList\n}');

    expect(result.diagnostics).toEqual([]);
    expect(keysOf(result)).toEqual(['db.lateral', 'conn.interactiveTransactions', 'db.scalarList']);
    expect(result.symbolTable.capabilities!.keys.map((key) => key.node.syntax.kind)).toEqual([
      'CapabilityKey',
      'MixinInclusion',
      'CapabilityKey',
    ]);
  });

  it('records the mixins it was given, and the check passes for them', () => {
    const result = bind('model User {\n  id Int\n}');

    expect(result.binder.capabilityMixins).toBe(supplied);
    expect(() => assertBinderSuppliesCapabilityMixins(result.binder, supplied)).not.toThrow();
  });

  it('fails the check when the binder was built with other mixins', () => {
    const result = bind('model User {\n  id Int\n}', []);

    expect(() => assertBinderSuppliesCapabilityMixins(result.binder, supplied)).toThrow(
      'The binder was built without the capability mixins of the contract source it is interpreted for',
    );
  });

  it('passes the check for a copy of the mixins, as loading the config makes', () => {
    const result = bind('model User {\n  id Int\n}');
    const copy = supplied.map((mixin) => ({ ...mixin, keys: [...mixin.keys] }));

    expect(() => assertBinderSuppliesCapabilityMixins(result.binder, copy)).not.toThrow();
  });

  it('fails the check when a mixin has other keys', () => {
    const result = bind('model User {\n  id Int\n}');
    const changed = supplied.map((mixin) => ({ ...mixin, keys: [...mixin.keys, 'db.other'] }));

    expect(() => assertBinderSuppliesCapabilityMixins(result.binder, changed)).toThrow(
      'The binder was built without the capability mixins',
    );
  });

  it('treats a source with no mixins and a binder given none as the same', () => {
    const result = bind('model User {\n  id Int\n}', []);

    expect(() => assertBinderSuppliesCapabilityMixins(result.binder, undefined)).not.toThrow();
    expect(() => assertBinderSuppliesCapabilityMixins(result.binder, [])).not.toThrow();
  });
});

describe('createBinder() looking up an inclusion in a capabilities block', () => {
  it('prefers a mixin the schema declares, which hides the supplied one', () => {
    const result = bind(
      'capabilities mixin postgres17 {\n  db.lateral\n}\ncapabilities {\n  +postgres17\n}',
    );
    const own = result.symbolTable.defaultNamespace.mixins['postgres17']!;
    const [inclusion] = inclusions(result);

    expect(result.diagnostics).toEqual([]);
    expect(result.binder.symbolForNode(inclusion!.name()!.syntax)).toMatchObject({
      kind: 'mixin',
      symbol: own,
    });
    expect(keysOf(result)).toEqual(['db.lateral']);
    expect(result.symbolTable.capabilities!.keys[0]?.node).toBeInstanceOf(CapabilityKeyAst);
    expect(result.symbolTable.capabilities!.keys[0]).toBe(own.keys?.[0]);
  });

  it('says what hides a supplied mixin when the name is not a mixin', () => {
    const source = 'model postgres17 {\n  id Int\n}\ncapabilities {\n  +postgres17\n}';
    const result = bind(source);

    expect(result.diagnostics).toEqual([
      {
        code: 'PSL_UNRESOLVED_REFERENCE',
        message:
          '"postgres17" here is the model declared in 0.prisma, not a mixin. It hides the mixin Prisma supplies under that name.',
        filename: '/project/0.prisma',
        range: rangeOf(source, '+postgres17'),
      },
    ]);
  });

  it.each([
    ['an enum', 'enum postgres17 {\n  A\n}', 'the enum'],
    ['a composite type', 'type postgres17 {\n  id Int\n}', 'the composite type'],
    ['a namespace', 'namespace postgres17 {\n  model A {\n    id Int\n  }\n}', 'the namespace'],
  ])('names %s that hides a supplied mixin', (_label, declaration, what) => {
    const result = bind([declaration, 'capabilities {\n  +postgres17\n}']);

    expect(messages(result)).toEqual([
      `"postgres17" here is ${what} declared in 0.prisma, not a mixin. It hides the mixin Prisma supplies under that name.`,
    ]);
  });

  it('reports a name that is neither declared nor supplied as a mixin it cannot find', () => {
    expect(messages(bind('capabilities {\n  +postgres9\n}'))).toEqual([
      'Cannot find mixin "postgres9"; the mixins this schema\'s source supplies are postgres17, postgres18 and postgresDriver',
    ]);
  });

  it('does not find a contributed type as a mixin', () => {
    expect(messages(bind('capabilities {\n  +Int\n}'))).toEqual([
      'Cannot find mixin "Int"; the mixins this schema\'s source supplies are postgres17, postgres18 and postgresDriver',
    ]);
  });

  it('does not find a supplied mixin as a field type', () => {
    expect(messages(bind('model User {\n  id postgres17\n}'))).toEqual([
      'Cannot find type "postgres17"',
    ]);
  });

  it('refuses a supplied mixin in a block of another keyword', () => {
    const source = 'model User {\n  id Int\n  +postgres17\n}';
    const result = bind(source);

    expect(result.diagnostics).toEqual([
      {
        code: 'PSL_INVALID_MODEL_MEMBER',
        message: 'Mixin "postgres17" is for "capabilities" blocks, not "model" blocks',
        filename: '/project/0.prisma',
        range: rangeOf(source, '+postgres17'),
      },
    ]);
  });

  it('refuses a mixin of another keyword in a capabilities block', () => {
    expect(
      messages(bind('model mixin Timestamps {\n  id Int\n}\ncapabilities {\n  +Timestamps\n}')),
    ).toEqual(['Mixin "Timestamps" is for "model" blocks, not "capabilities" blocks']);
  });

  it('refuses an inclusion inside a capabilities mixin', () => {
    expect(messages(bind('capabilities mixin Mine {\n  db.lateral\n  +postgres17\n}'))).toEqual([
      'A mixin cannot include another mixin',
    ]);
  });

  it('reads a key as a key when a namespace has its prefix as its name', () => {
    const result = bind(
      'namespace db {\n  model A {\n    id Int\n  }\n}\ncapabilities {\n  db.returning\n}',
    );
    const [key] = result.symbolTable.capabilities!.node.keys();

    expect(result.diagnostics).toEqual([]);
    expect(keysOf(result)).toEqual(['db.returning']);
    expect(result.binder.symbolForNode(key!.prefix()!.syntax)).toBeUndefined();
  });
});

describe('createBinder() placing the keys of a capabilities block', () => {
  it('reports once, at the second inclusion, every key it repeats, and places the others', () => {
    const source = 'capabilities {\n  +postgres17\n  +postgres18\n}';
    const result = bind(source);

    expect(result.diagnostics).toEqual([
      {
        code: 'PSL_DUPLICATE_DECLARATION',
        message:
          'Mixin "postgres18" provides "db.checkConstraint", "db.jsonAgg" and "db.returning", which mixin "postgres17" already provides. Include only one of these lists',
        filename: '/project/0.prisma',
        range: rangeOf(source, '+postgres18'),
      },
    ]);
    expect(keysOf(result)).toEqual([
      'db.checkConstraint',
      'db.jsonAgg',
      'db.returning',
      'db.uuidv7',
    ]);
  });

  it('reports an inclusion that repeats a key written before it', () => {
    expect(messages(bind('capabilities {\n  db.returning\n  +postgres17\n}'))).toEqual([
      'Mixin "postgres17" provides "db.returning", which this capabilities block lists itself',
    ]);
  });

  it('reports a key written after an inclusion that provided it, at the key', () => {
    const source = 'capabilities {\n  +postgres17\n  db.returning\n}';
    const result = bind(source);

    expect(result.diagnostics).toEqual([
      {
        code: 'PSL_DUPLICATE_DECLARATION',
        message: 'Duplicate capability "db.returning": mixin "postgres17" already provides it',
        filename: '/project/0.prisma',
        range: rangeOf(source, 'db.returning'),
      },
    ]);
    expect(keysOf(result)).toEqual(['db.checkConstraint', 'db.jsonAgg', 'db.returning']);
  });

  it('reports a mixin included twice at the second inclusion', () => {
    expect(messages(bind('capabilities {\n  +postgresDriver\n  +postgresDriver\n}'))).toEqual([
      'Mixin "postgresDriver" is already included in this block',
    ]);
  });

  it('applies the same rule to a mixin the schema declares', () => {
    expect(
      messages(
        bind(
          'capabilities mixin Mine {\n  db.returning\n}\ncapabilities {\n  +postgres17\n  +Mine\n}',
        ),
      ),
    ).toEqual(['Mixin "Mine" provides "db.returning", which mixin "postgres17" already provides']);
  });
});

describe('createBinder() deciding whether a capabilities block is complete', () => {
  it.each([
    ['every inclusion placed', 'capabilities {\n  +postgres17\n  db.lateral\n}', true],
    ['an inclusion it cannot find', 'capabilities {\n  +postgres71\n  +postgresDriver\n}', false],
    [
      'an inclusion of the wrong keyword',
      'model mixin M {\n  id Int\n}\ncapabilities {\n  +M\n  db.lateral\n}',
      false,
    ],
    ['no keys', 'capabilities {\n}', false],
    ['a key the parser refused', 'capabilities {\n  returning\n  db.lateral\n}', false],
    [
      'a refused key in a mixin it includes',
      'capabilities mixin M {\n  db.a.b\n}\ncapabilities {\n  +M\n  db.lateral\n}',
      false,
    ],
    [
      'a member the parser refused without reading a key',
      'capabilities {\n  "db.scalarList"\n  db.lateral\n}',
      false,
    ],
    [
      'a member the parser refused in a mixin it includes',
      'capabilities mixin M {\n  "db.scalarList"\n  db.returning\n}\ncapabilities {\n  +M\n  db.lateral\n}',
      false,
    ],
  ])('with %s', (_label, source, complete) => {
    expect(bind(source).symbolTable.capabilities?.complete).toBe(complete);
  });
});

describe('createBinder() given a capabilities block with no keys', () => {
  it('refuses an empty block', () => {
    const source = 'capabilities {\n}';
    const result = bind(source);

    expect(result.diagnostics).toEqual([
      {
        code: 'PSL_INVALID_DECLARATION',
        message:
          'A capabilities block lists at least one capability: write a key such as "db.returning", or include a list with "+<name>", where <name> is one of postgres17, postgres18 and postgresDriver',
        filename: '/project/0.prisma',
        range: rangeOf(source, 'capabilities'),
      },
    ]);
  });

  it('refuses a block whose only inclusion provides no keys', () => {
    expect(
      messages(bind('capabilities mixin Nothing {\n}\ncapabilities {\n  +Nothing\n}')),
    ).toEqual([
      'A capabilities block lists at least one capability: write a key such as "db.returning", or include a list with "+<name>", where <name> is one of postgres17, postgres18 and postgresDriver',
    ]);
  });

  it('does not add the refusal to a key the parser refused', () => {
    expect(messages(bind('capabilities {\n  returning\n}'))).toEqual([]);
  });

  it('names no mixins when the source supplies none', () => {
    expect(messages(bind('capabilities {\n}', []))).toEqual([
      'A capabilities block lists at least one capability: write a key such as "db.returning"',
    ]);
  });

  it('does not add the refusal to an inclusion that failed', () => {
    expect(messages(bind('capabilities {\n  +postgres9\n}'))).toEqual([
      'Cannot find mixin "postgres9"; the mixins this schema\'s source supplies are postgres17, postgres18 and postgresDriver',
    ]);
  });
});
