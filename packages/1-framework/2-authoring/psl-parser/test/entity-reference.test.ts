import { ok } from '@internal/utils/result';
import { describe, expect, it } from 'vitest';
import { EMPTY_DATA_TYPES } from '../src/attribute-spec/spec-context';
import { interpretExtensionBlockAttributes } from '../src/block-spec/interpret';
import type { EntitySelector, PslBlockSpecDescriptor } from '../src/exports';
import {
  blockAttribute,
  createBinder,
  entityRef,
  identifier,
  list,
  modelAttribute,
  oneOf,
  structBlock,
} from '../src/exports';
import { parse } from '../src/parse';
import { buildSymbolTable } from '../src/symbol-table';
import { ModelAttributeAst } from '../src/syntax/ast/attributes';
import { IdentifierAst } from '../src/syntax/ast/identifier';
import { SyntaxNode } from '../src/syntax/red';
import { binderContext } from './support';

function fixture(value: string, local = true) {
  const members = [
    ...(local ? [`model Owner {\n @@test(${value})\n}`] : []),
    'model Shared {}',
    'type Global {}',
    'permission Writer {}',
  ];
  const declarations = [
    'model Shared {}',
    'model Global {}',
    'model Fallback {}',
    'type Address {}',
    'types { Email = String }',
    'permission Reader {}',
    `namespace Local {\n${members.join('\n')}\n}`,
    'namespace Sibling {\n model Hidden {}\n model Shared {}\n}',
    ...(local ? [] : [`model Owner {\n @@test(${value})\n}`]),
  ];
  const { document, sources } = parse(declarations.join('\n'), 'references.prisma');
  const { symbolTable, diagnostics } = buildSymbolTable({
    documents: [document],
    sources,
    defaultNamespaceId: 'public',
  });
  expect(diagnostics).toEqual([]);
  const namespace = symbolTable.namespaces['Local'];
  if (!namespace) throw new Error('Missing namespace');
  const owner = namespace.models['Owner'] ?? symbolTable.defaultNamespace.models['Owner'];
  if (!owner) throw new Error('Missing owner');
  const { binder, diagnostics: binderDiagnostics } = createBinder({
    capabilityMixins: [],
    sources,
    symbolTable,
    context: binderContext({
      attributeSpecs: {
        model: {
          test: () =>
            modelAttribute('test', {
              documentation: 'fixture',
              positional: [
                {
                  key: 'model',
                  type: oneOf(entityRef({ kind: 'model' }), list(entityRef({ kind: 'model' }))),
                  documentation: 'fixture',
                },
              ],
            }),
        },
        field: {},
      },
    }),
  });
  for (const syntax of document.syntax.descendants()) {
    if (!(syntax instanceof SyntaxNode)) continue;
    const attribute = ModelAttributeAst.cast(syntax);
    const expression = attribute?.argList()?.args()[Symbol.iterator]().next().value?.value();
    if (expression)
      return {
        expression,
        ctx: { sources, symbols: symbolTable, binder, selfModel: owner },
        binderDiagnostics,
        sources,
        table: symbolTable,
        namespace,
      };
  }
  throw new Error('Missing expression');
}

describe('syntax-scoped entity resolution', () => {
  it('supplies the completed table and binder to existing block attribute rules', () => {
    const { document, sources } = parse(
      'namespace Local {\n permission Reader {\n @@target(Later)\n }\n model Later {}\n}',
      'references.prisma',
    );
    const target = blockAttribute('target', {
      documentation: 'Names a model.',
      positional: [
        { key: 'model', type: entityRef({ kind: 'model' }), documentation: 'The selected model.' },
      ],
    });
    const descriptor = {
      name: { required: true },
      kind: 'pslBlock',
      keyword: 'permission',
      discriminator: 'permission',
      spec: () => structBlock({ parameters: {} }),
      attributes: { target: () => target },
    } satisfies PslBlockSpecDescriptor;
    const result = buildSymbolTable({
      documents: [document],
      sources,
      defaultNamespaceId: 'public',
    });
    expect(result.diagnostics).toEqual([]);
    const { binder, diagnostics: binderDiagnostics } = createBinder({
      capabilityMixins: [],
      sources,
      symbolTable: result.symbolTable,
      context: binderContext({
        pslBlockDescriptors: { permission: descriptor },
      }),
    });
    expect(binderDiagnostics).toEqual([]);
    const namespace = result.symbolTable.namespaces['Local'];
    const block = namespace?.blocks['Reader'];
    if (block === undefined) throw new Error('Missing block');
    const parsed = interpretExtensionBlockAttributes({
      block,
      descriptor,
      symbols: result.symbolTable,
      sources,
      binder,
      dataTypes: EMPTY_DATA_TYPES,
    });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.attributes['target']?.args).toEqual({
      model: { declaration: namespace?.models['Later'], namespace },
    });
  });

  it('selects the local declaration, including forward references', () => {
    const { expression, ctx, namespace } = fixture('Shared');
    expect(entityRef({ kind: 'model' }).parse(expression, ctx)).toEqual(
      ok({
        declaration: namespace.models['Shared'],
        namespace,
      }),
    );
  });

  it.each<[EntitySelector, string]>([
    [{ kind: 'model' }, 'Fallback'],
    [{ kind: 'compositeType' }, 'Address'],
    [{ kind: 'namedType' }, 'Email'],
    [{ kind: 'block', keyword: 'permission' }, 'Reader'],
  ])('falls back to top-level %j', (selector, name) => {
    const { expression, ctx, table } = fixture(name);
    const rule = entityRef(selector);
    expect(rule.expected).toEqual(selector);
    const result = rule.parse(expression, ctx);
    expect(result).toMatchObject({
      ok: true,
      value: { declaration: { name, kind: selector.kind } },
    });
    expect(result.ok ? result.value.namespace : null).toBe(
      selector.kind === 'namedType' ? undefined : table.defaultNamespace,
    );
  });

  it('selects only top-level declarations outside namespaces', () => {
    const { expression, ctx, table } = fixture('Shared', false);
    expect(entityRef({ kind: 'model' }).parse(expression, ctx)).toEqual(
      ok({
        declaration: table.defaultNamespace.models['Shared'],
        namespace: table.defaultNamespace,
      }),
    );
  });

  it.each(['Hidden', 'Missing', 'toString', 'constructor', '__proto__'])(
    'rejects unavailable and inherited names, leaving the voice to the binder: %s',
    (name) => {
      const { expression, ctx, binderDiagnostics } = fixture(name);
      expect(entityRef({ kind: 'model' }).parse(expression, ctx)).toMatchObject({
        ok: false,
        failure: [],
      });
      expect(binderDiagnostics.map(({ code, message }) => [code, message])).toEqual([
        ['PSL_UNRESOLVED_REFERENCE', `Cannot find entity "${name}"`],
      ]);
    },
  );

  it('resolves a declared __proto__ model as an own map entry', () => {
    const { document, sources } = parse(
      'model __proto__ {}\nmodel Owner {\n @@test(__proto__)\n}',
      'references.prisma',
    );
    const { symbolTable, diagnostics } = buildSymbolTable({
      documents: [document],
      sources,
      defaultNamespaceId: 'public',
    });
    expect(diagnostics).toEqual([]);
    expect(Object.hasOwn(symbolTable.defaultNamespace.models, '__proto__')).toBe(true);
    const declaration = Object.entries(symbolTable.defaultNamespace.models).find(
      ([name]) => name === '__proto__',
    )?.[1];
    expect(declaration).toBeDefined();
    for (const syntax of document.syntax.descendants()) {
      if (!(syntax instanceof SyntaxNode)) continue;
      const attribute = ModelAttributeAst.cast(syntax);
      const expression = attribute?.argList()?.args()[Symbol.iterator]().next().value?.value();
      if (!expression) continue;
      const { binder } = createBinder({
        capabilityMixins: [],
        sources,
        symbolTable,
        context: binderContext({
          attributeSpecs: {
            model: {
              test: () =>
                modelAttribute('test', {
                  documentation: 'fixture',
                  positional: [
                    { key: 'model', type: entityRef({ kind: 'model' }), documentation: 'fixture' },
                  ],
                }),
            },
            field: {},
          },
        }),
      });
      const selfModel = symbolTable.defaultNamespace.models['Owner'];
      if (!selfModel) throw new Error('Missing owner');
      const ctx = { sources, symbols: symbolTable, binder, selfModel };
      expect(entityRef({ kind: 'model' }).parse(expression, ctx)).toEqual(
        ok({ declaration, namespace: symbolTable.defaultNamespace }),
      );
      return;
    }
    throw new Error('Missing expression');
  });

  it('does not search child namespaces from top-level', () => {
    const { expression, ctx } = fixture('Writer', false);
    expect(entityRef({ kind: 'block', keyword: 'permission' }).parse(expression, ctx).ok).toBe(
      false,
    );
  });

  it('checks kind after selecting the local binding', () => {
    const { expression, ctx } = fixture('Global');
    expect(entityRef({ kind: 'model' }).parse(expression, ctx)).toMatchObject({
      ok: false,
      failure: [{ message: 'Expected model reference "Global", found compositeType' }],
    });
  });

  it.each<EntitySelector>([
    { kind: 'model' },
    { kind: 'compositeType' },
    { kind: 'namedType' },
    { kind: 'block', keyword: 'permission' },
  ])('rejects a different declaration kind for %j', (selector) => {
    const { expression, ctx } = fixture(selector.kind === 'model' ? 'Address' : 'Shared');
    const result = entityRef(selector).parse(expression, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('reuses one grammar across documents without retaining another scope', () => {
    const rule = entityRef({ kind: 'model' });
    const local = fixture('Shared');
    const top = fixture('Shared', false);
    expect(rule.parse(local.expression, local.ctx)).toEqual(
      ok({
        declaration: local.namespace.models['Shared'],
        namespace: local.namespace,
      }),
    );
    expect(rule.parse(top.expression, top.ctx)).toEqual(
      ok({
        declaration: top.table.defaultNamespace.models['Shared'],
        namespace: top.table.defaultNamespace,
      }),
    );
  });

  it('checks contributed block keywords', () => {
    const { expression, ctx } = fixture('Reader');
    expect(entityRef({ kind: 'block', keyword: 'other' }).parse(expression, ctx)).toMatchObject({
      ok: false,
      failure: [{ message: 'Expected other reference "Reader", found permission' }],
    });
  });

  it('shares wrapper identity across rules and repeated expressions', () => {
    const { expression, ctx } = fixture('[Shared, Shared]');
    expect(
      list(entityRef({ kind: 'model' }), { unique: true }).parse(expression, ctx),
    ).toMatchObject({
      ok: false,
      failure: [{ message: 'Duplicate list entry' }],
    });
    const single = fixture('Shared');
    const first = entityRef({ kind: 'model' }).parse(single.expression, single.ctx);
    const second = entityRef({ kind: 'model' }).parse(single.expression, single.ctx);
    if (!first.ok || !second.ok) throw new Error('Missing reference');
    expect(first.value).toBe(second.value);
  });

  it('accepts structural expressions from another AST copy', () => {
    const { expression, ctx, namespace } = fixture('Shared');
    const identifier = IdentifierAst.cast(expression.syntax);
    if (!identifier) throw new Error('Missing identifier');
    const foreign = {
      syntax: identifier.syntax,
      name: () => identifier.name(),
      token: () => identifier.token(),
    };
    expect(foreign).not.toBeInstanceOf(IdentifierAst);
    expect(entityRef({ kind: 'model' }).parse(foreign, ctx)).toEqual(
      ok({
        declaration: namespace.models['Shared'],
        namespace,
      }),
    );
  });
});

describe('checked references and unchecked identifiers', () => {
  it.each(['Shared', 'Missing', 'Global'])('keeps alternatives diagnostic-pure for %s', (name) => {
    const { expression, ctx, namespace } = fixture(name);
    expect(oneOf(entityRef({ kind: 'model' }), identifier()).parse(expression, ctx)).toEqual(
      ok(name === 'Shared' ? { declaration: namespace.models['Shared'], namespace } : name),
    );
  });

  it('aggregates all-failure alternatives at their source', () => {
    const { expression, ctx } = fixture('42');
    expect(oneOf(entityRef({ kind: 'model' }), identifier()).parse(expression, ctx)).toMatchObject({
      ok: false,
      failure: [
        { message: 'Expected one of: model reference | identifier', filename: 'references.prisma' },
      ],
    });
  });

  it('preserves unrestricted identifier metadata and names', () => {
    const { expression, ctx } = fixture('External');
    expect(identifier()).toMatchObject({
      kind: 'identifier',
      name: undefined,
      label: 'identifier',
    });
    expect(identifier().parse(expression, ctx)).toEqual(ok('External'));
  });

  it.each(['"Shared"', '42', '[Shared]', 'Shared()', 'true'])(
    'rejects non-identifiers: %s',
    (value) => {
      const { expression, ctx } = fixture(value);
      expect(entityRef({ kind: 'model' }).parse(expression, ctx).ok).toBe(false);
      expect(identifier().parse(expression, ctx).ok).toBe(false);
    },
  );
});
