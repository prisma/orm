import { notOk, ok } from '@internal/utils/result';
import { describe, expect, it } from 'vitest';
import { leafDiagnostic } from '../src/attribute-spec/combinators/diagnostic';
import { createBinder } from '../src/binder';
import type { ArgType, AttributeCtx, FieldAttributeCtx, ModelAttributeCtx } from '../src/exports';
import {
  bool,
  entityRef,
  fieldAttribute,
  fieldRef,
  funcCall,
  identifier,
  int,
  interpretAttribute,
  json,
  list,
  modelAttribute,
  nodePslSpan,
  num,
  numLiteral,
  oneOf,
  optional,
  record,
  referencedFieldRef,
  str,
} from '../src/exports';
import { Cursor, parse, parseAttribute } from '../src/parse';
import { PslSources } from '../src/source-file';
import { buildSymbolTable } from '../src/symbol-table';
import { FieldAttributeAst, ModelAttributeAst } from '../src/syntax/ast/attributes';
import { ArrayLiteralAst, type ExpressionAst } from '../src/syntax/ast/expressions';
import { createSyntaxTree } from '../src/syntax/red';
import { binderContext } from './support';

function makeCtx(sources: PslSources): FieldAttributeCtx {
  const { document, sources: modelSources } = parse('model M {\n  id Int @id\n}\n', 'test.psl');
  const { symbolTable } = buildSymbolTable({
    documents: [document],
    sources: modelSources,
    defaultNamespaceId: 'public',
  });
  const selfModel = symbolTable.defaultNamespace.models['M'];
  if (!selfModel) throw new Error('expected model M in the symbol table');
  const field = selfModel.fields['id'];
  if (!field) throw new Error('expected field id on model M');
  const { binder } = createBinder({
    capabilityMixins: [],
    sources: modelSources,
    symbolTable,
    context: binderContext(),
  });
  return { sources, symbols: symbolTable, selfModel, field, binder };
}

function schemaArg(schema: string, attribute: string, argName?: string) {
  const { document, sources } = parse(schema, 'schema.psl');
  const registry = new PslSources([[document.syntax, sources.sourceFileFor(document.syntax)]]);
  const { symbolTable } = buildSymbolTable({
    documents: [document],
    sources: registry,
    defaultNamespaceId: 'public',
  });
  const model = symbolTable.defaultNamespace.models['Post'];
  if (!model) throw new Error('expected model Post');
  const field = model.fields['author'];
  if (!field) throw new Error('expected field author');
  const { binder } = createBinder({
    capabilityMixins: [],
    sources: registry,
    symbolTable,
    context: binderContext({
      attributeSpecs: {
        model: {},
        field: {
          [attribute]: () =>
            fieldAttribute(attribute, {
              documentation: 'fixture',
              positional: [{ key: 'fields', type: list(fieldRef()), documentation: 'fixture' }],
              named: {
                fields: { type: list(fieldRef()), documentation: 'fixture' },
                references: { type: list(referencedFieldRef()), documentation: 'fixture' },
              },
            }),
        },
      },
    }),
  });
  for (const node of field.node.attributes()) {
    if (node.name()?.path().join('.') !== attribute) continue;
    for (const arg of node.argList()?.args() ?? []) {
      if (arg.name()?.name() !== argName) continue;
      const value = arg.value();
      const array = value === undefined ? undefined : ArrayLiteralAst.cast(value.syntax);
      const element = Array.from(array?.elements() ?? [])[0];
      if (element === undefined) throw new Error('expected a list element');
      return {
        expr: element,
        ctx: { sources: registry, symbols: symbolTable, selfModel: model, field, binder },
      };
    }
  }
  throw new Error('expected the attribute argument');
}

function argOf(exprSource: string): { expr: ExpressionAst; ctx: FieldAttributeCtx } {
  const cursor = new Cursor('schema.prisma', `@x(${exprSource})`);
  const root = createSyntaxTree(parseAttribute(cursor));
  const node = FieldAttributeAst.cast(root);
  if (!node) throw new Error('expected a field attribute');
  const first = [...(node.argList()?.args() ?? [])][0];
  const expr = first?.value();
  if (!expr) throw new Error('expected an argument expression');
  return { expr, ctx: makeCtx(new PslSources([[root, cursor.sourceFile]])) };
}

function modelAttrOf(source: string): { node: ModelAttributeAst; ctx: ModelAttributeCtx } {
  const cursor = new Cursor('schema.prisma', source);
  const root = createSyntaxTree(parseAttribute(cursor));
  const node = ModelAttributeAst.cast(root);
  if (!node) throw new Error('expected a model attribute');
  return { node, ctx: makeCtx(new PslSources([[root, cursor.sourceFile]])) };
}

describe('str', () => {
  it('parses a quoted string into its value', () => {
    const { expr, ctx } = argOf('"Posts"');

    const result = str().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('Posts');
  });

  it('rejects a non-string token with the threaded code', () => {
    const { expr, ctx } = argOf('42');

    const result = str().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('matches only the pinned string literal', () => {
    const { expr, ctx } = argOf('"hashed"');

    const result = str('hashed').parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('hashed');
  });

  it('rejects a string literal other than the pinned value', () => {
    const { expr, ctx } = argOf('"2dsphere"');

    const result = str('hashed').parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a bare identifier carrying the pinned characters', () => {
    const { expr, ctx } = argOf('hashed');

    const result = str('hashed').parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a number literal against the pinned value', () => {
    const { expr, ctx } = argOf('2');

    const result = str('hashed').parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });
});

describe('identifier', () => {
  it('retains value documentation without changing exact-case parsing', () => {
    const action = identifier('Cascade', {
      documentation: 'Propagates the change to referencing rows.',
    });
    expect(action).toMatchObject({
      name: 'Cascade',
      label: 'Cascade',
      documentation: 'Propagates the change to referencing rows.',
    });
    const { expr, ctx } = argOf('cascade');
    expect(action.parse(expr, ctx).ok).toBe(false);
  });
  it('matches a bare identifier equal to the pinned name', () => {
    const { expr, ctx } = argOf('Cascade');

    const result = identifier('Cascade', {
      documentation: 'An accepted identifier in this test grammar.',
    }).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('Cascade');
  });

  it('rejects a bare identifier with a different name', () => {
    const { expr, ctx } = argOf('Cascade');

    const result = identifier('NoAction', {
      documentation: 'An accepted identifier in this test grammar.',
    }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a quoted string with the same characters', () => {
    const { expr, ctx } = argOf('"Cascade"');

    const result = identifier('Cascade', {
      documentation: 'An accepted identifier in this test grammar.',
    }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('rejects a number token', () => {
    const { expr, ctx } = argOf('1');

    const result = identifier('Cascade', {
      documentation: 'An accepted identifier in this test grammar.',
    }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });
});

describe('int', () => {
  it('parses an integer literal into its number value', () => {
    const { expr, ctx } = argOf('42');

    const result = int().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(42);
  });

  it('rejects a non-integer number with the threaded code', () => {
    const { expr, ctx } = argOf('1.5');

    const result = int().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a non-number token', () => {
    const { expr, ctx } = argOf('"42"');

    const result = int().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('accepts integers at both inclusive bounds', () => {
    const minimum = argOf('2');
    const maximum = argOf('255');

    const minimumResult = int({ min: 2, max: 255 }).parse(minimum.expr, minimum.ctx);
    const maximumResult = int({ min: 2, max: 255 }).parse(maximum.expr, maximum.ctx);

    expect(minimumResult.ok).toBe(true);
    if (minimumResult.ok) expect(minimumResult.value).toBe(2);
    expect(maximumResult.ok).toBe(true);
    if (maximumResult.ok) expect(maximumResult.value).toBe(255);
  });

  it('rejects an integer below the minimum with a range message', () => {
    const { expr, ctx } = argOf('1');

    const result = int({ min: 2, max: 255 }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.message).toBe('Expected an integer between 2 and 255');
    }
  });

  it('rejects an integer above the maximum with a range message', () => {
    const { expr, ctx } = argOf('300');

    const result = int({ min: 2, max: 255 }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.message).toBe('Expected an integer between 2 and 255');
    }
  });

  it('still rejects a non-integer even within the bounds', () => {
    const { expr, ctx } = argOf('1.5');

    const result = int({ min: 0, max: 5 }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure[0]?.message).toBe('Expected an integer literal');
  });
});

describe('num', () => {
  it('parses an integer literal into its number value', () => {
    const { expr, ctx } = argOf('5');

    const result = num().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(5);
  });

  it('parses a fractional literal into its number value', () => {
    const { expr, ctx } = argOf('1.5');

    const result = num().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(1.5);
  });

  it('rejects a string literal with the threaded code', () => {
    const { expr, ctx } = argOf('"5"');

    const result = num().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a boolean literal', () => {
    const { expr, ctx } = argOf('true');

    const result = num().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('rejects a bare identifier', () => {
    const { expr, ctx } = argOf('Cascade');

    const result = num().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('matches only the pinned number literal', () => {
    const { expr, ctx } = argOf('4');

    const result = num(4).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(4);
  });

  it('rejects a number literal other than the pinned value', () => {
    const { expr, ctx } = argOf('7');

    const result = num(4).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a string literal carrying the pinned digits', () => {
    const { expr, ctx } = argOf('"4"');

    const result = num(4).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });
});

describe('a number written with a plus sign', () => {
  it('is its value for int', () => {
    const { expr, ctx } = argOf('+7');

    expect(int({ min: 1, max: 10 }).parse(expr, ctx)).toEqual(ok(7));
  });

  it('is its value for num, unrestricted and fixed', () => {
    const { expr, ctx } = argOf('+1.5');

    expect(num().parse(expr, ctx)).toEqual(ok(1.5));
    expect(num(1.5).parse(expr, ctx)).toEqual(ok(1.5));
  });

  it('is its text as written for numLiteral', () => {
    const { expr, ctx } = argOf('+9007199254740993');

    expect(numLiteral().parse(expr, ctx)).toEqual(ok({ text: '+9007199254740993' }));
  });
});

describe('numLiteral', () => {
  it.each([
    ['a decimal with more digits than a JS number holds', '12345678901234567890.123456789'],
    ['a decimal JS would print with an exponent', '0.000000000000000001'],
    ['trailing zeros', '1.50'],
    ['a negative decimal', '-1.25'],
    ['an integer beyond 2^53', '9007199254740993'],
    ['a keyword number', '-Infinity'],
  ])('keeps %s as written', (_name, source) => {
    const { expr, ctx } = argOf(source);

    const result = numLiteral().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ text: source });
  });

  it('rejects a string literal carrying digits', () => {
    const { expr, ctx } = argOf('"1.50"');

    const result = numLiteral().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.message).toBe('Expected a number literal');
    }
  });

  it('carries the kind and label of an unrestricted number', () => {
    expect(numLiteral()).toMatchObject({ kind: 'num', label: 'number', value: undefined });
  });
});

describe('json', () => {
  it('parses a quoted JSON object string into a record', () => {
    const { expr, ctx } = argOf('"{\\"a\\": 1}"');

    const result = json().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ a: 1 });
  });

  it('rejects a JSON array string', () => {
    const { expr, ctx } = argOf('"[1,2]"');

    const result = json().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a JSON scalar string', () => {
    const { expr, ctx } = argOf('"5"');

    const result = json().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects an invalid-JSON string', () => {
    const { expr, ctx } = argOf('"{not json}"');

    const result = json().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a bare identifier', () => {
    const { expr, ctx } = argOf('Cascade');

    const result = json().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a number literal', () => {
    const { expr, ctx } = argOf('5');

    const result = json().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });
});

describe('bool', () => {
  it('parses true into its boolean value', () => {
    const { expr, ctx } = argOf('true');

    const result = bool().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(true);
  });

  it('parses false into its boolean value', () => {
    const { expr, ctx } = argOf('false');

    const result = bool().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(false);
  });

  it('rejects a non-boolean token with the threaded code', () => {
    const { expr, ctx } = argOf('"true"');

    const result = bool().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });
});

describe('modelAttribute', () => {
  it('fixes the spec level to model', () => {
    const spec = modelAttribute('demo', {
      documentation: 'Declares a model attribute for argument binding.',
      positional: [
        { key: 'k', type: int(), documentation: 'The value bound to this positional slot.' },
      ],
    });

    expect(spec.level).toBe('model');
    expect(spec.name).toBe('demo');
  });

  it('binds a model-attribute node through interpretAttribute', () => {
    const { node, ctx } = modelAttrOf('@@demo(7)');
    const spec = modelAttribute('demo', {
      documentation: 'Declares a model attribute for argument binding.',
      positional: [
        { key: 'k', type: int(), documentation: 'The value bound to this positional slot.' },
      ],
    });

    const result = interpretAttribute(node, spec, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ k: 7 });
  });

  it('surfaces a leaf diagnostic when a model-attribute argument fails to parse', () => {
    const { node, ctx } = modelAttrOf('@@demo("nope")');
    const spec = modelAttribute('demo', {
      documentation: 'Declares a model attribute for argument binding.',
      positional: [
        { key: 'k', type: int(), documentation: 'The value bound to this positional slot.' },
      ],
    });

    const result = interpretAttribute(node, spec, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });
});

describe('oneOf', () => {
  it('returns the first alternative that succeeds', () => {
    const { expr, ctx } = argOf('Cascade');
    const first: ArgType<'first', AttributeCtx> = {
      kind: 'str',
      value: undefined,
      label: 'first',
      parse: () => ok('first'),
    };
    const second: ArgType<'second', AttributeCtx> = {
      kind: 'str',
      value: undefined,
      label: 'second',
      parse: () => ok('second'),
    };

    const result = oneOf(first, second).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('first');
  });

  it('returns the result of the one alternative that claims the argument, success or failure', () => {
    const { expr, ctx } = argOf('Cascade');
    const claiming: ArgType<'claimed', AttributeCtx> = {
      kind: 'str',
      value: undefined,
      label: 'claimed',
      claims: () => true,
      parse: () => notOk([leafDiagnostic(ctx, expr, 'claimed but malformed')]),
    };
    const accepting: ArgType<'accepted', AttributeCtx> = {
      kind: 'str',
      value: undefined,
      label: 'accepted',
      parse: () => ok('accepted'),
    };

    expect(oneOf(accepting, claiming).parse(expr, ctx)).toEqual(
      notOk([expect.objectContaining({ message: 'claimed but malformed' })]),
    );
    expect(oneOf(accepting, claiming, claiming).parse(expr, ctx)).toEqual(ok('accepted'));
  });

  it('matches whichever alternative accepts the argument', () => {
    const { expr, ctx } = argOf('SetNull');

    const result = oneOf(
      identifier('Cascade', { documentation: 'An accepted identifier in this test grammar.' }),
      identifier('SetNull', { documentation: 'An accepted identifier in this test grammar.' }),
    ).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('SetNull');
  });

  it('preserves grammar metadata through alternatives and wrappers', () => {
    const alternatives = oneOf(str(), fieldRef());
    const optionalAlternative = optional(oneOf(str(), fieldRef()));
    const alternativeList = list(oneOf(str(), fieldRef()), { allowEmpty: false });
    const alternativeRecord = record(optional(oneOf(fieldRef(), referencedFieldRef())));

    expect(alternatives).toMatchObject({ kind: 'oneOf' });
    expect(alternatives.alternatives.map((alt) => alt.kind)).toEqual(['str', 'fieldRef']);
    expect(optionalAlternative).toMatchObject({ kind: 'oneOf', optional: true });
    expect(alternativeList).toMatchObject({ kind: 'list', allowEmpty: false, unique: false });
    expect(alternativeList.of).toMatchObject({ kind: 'oneOf' });
    expect(alternativeRecord).toMatchObject({ kind: 'record' });
    expect(alternativeRecord.of).toMatchObject({ kind: 'oneOf', optional: true });
  });

  it('names each function when every function-call alternative fails', () => {
    const { expr, ctx } = argOf('unknown()');

    const result = oneOf(
      funcCall('now', { documentation: 'Calls the named value generator.' }),
      funcCall('uuid', { documentation: 'Calls the named value generator.' }),
    ).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.message).toContain('Expected one of: now() | uuid()');
    }
  });

  it('emits a single aggregate diagnostic anchored to the arg node when every alternative fails', () => {
    const { expr, ctx } = argOf('WeirdAction');

    const result = oneOf(
      identifier('Cascade', { documentation: 'An accepted identifier in this test grammar.' }),
      identifier('SetNull', { documentation: 'An accepted identifier in this test grammar.' }),
    ).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
      expect(result.failure[0]?.range).toEqual(
        ctx.sources
          .sourceFileFor(expr.syntax)
          .pslSpanToRange(nodePslSpan(expr.syntax, ctx.sources)),
      );
      expect(result.failure[0]?.message).toContain('Cascade');
      expect(result.failure[0]?.message).toContain('SetNull');
    }
  });
});

describe('fieldRef', () => {
  it('resolves a field the binder bound on the self model', () => {
    const { expr, ctx } = schemaArg(
      'model User {\n  id Int\n}\nmodel Post {\n  authorId Int\n  author User @relation(fields: [authorId])\n}',
      'relation',
      'fields',
    );

    const result = fieldRef().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('authorId');
  });

  it('fails without a diagnostic when the binder bound nothing', () => {
    const { expr, ctx } = schemaArg(
      'model User {\n  id Int\n}\nmodel Post {\n  authorId Int\n  author User @relation(fields: [ghostField])\n}',
      'relation',
      'fields',
    );

    const result = fieldRef().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toEqual([]);
  });

  it('resolves a referenced field the binder bound on the target model', () => {
    const { expr, ctx } = schemaArg(
      'model User {\n  id Int\n}\nmodel Post {\n  authorId Int\n  author User @relation(references: [id])\n}',
      'relation',
      'references',
    );

    const result = referencedFieldRef().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('id');
  });

  it('carries a cross-space referenced name through without a diagnostic', () => {
    const { expr, ctx } = schemaArg(
      'model Post {\n  authorId Int\n  author auth:User @relation(references: [id])\n}',
      'relation',
      'references',
    );

    const result = referencedFieldRef().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('id');
  });

  it('labels both scopes as a field name', () => {
    expect(fieldRef().label).toBe('field name');
    expect(referencedFieldRef().label).toBe('field name');
  });

  it('rejects a non-identifier token', () => {
    const { expr, ctx } = argOf('"title"');

    const result = fieldRef().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
  });
});

describe('entityRef', () => {
  function referenceArg(value: string) {
    const { document, sources } = parse(`model M {\n id Int @x(${value})\n}`, 'schema.prisma');
    const { symbolTable } = buildSymbolTable({
      documents: [document],
      sources,
      defaultNamespaceId: 'public',
    });
    const selfModel = symbolTable.defaultNamespace.models['M'];
    const field = selfModel?.fields['id'];
    const attribute = field?.node.attributes()[Symbol.iterator]().next().value;
    const expr = attribute?.argList()?.args()[Symbol.iterator]().next().value?.value();
    if (!selfModel || !expr) throw new Error('Missing reference argument');
    const { binder } = createBinder({
      capabilityMixins: [],
      sources,
      symbolTable,
      context: binderContext({
        attributeSpecs: {
          model: {},
          field: {
            x: () =>
              fieldAttribute('x', {
                documentation: 'fixture',
                positional: [
                  { key: 'model', type: entityRef({ kind: 'model' }), documentation: 'fixture' },
                ],
              }),
          },
        },
      }),
    });
    return { expr, ctx: { sources, symbols: symbolTable, selfModel, binder } };
  }

  it('parses a bare identifier into its resolved model', () => {
    const { expr, ctx } = referenceArg('M');
    const reference = { declaration: ctx.selfModel, namespace: ctx.symbols.defaultNamespace };
    const result = entityRef({ kind: 'model' }).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(reference);
  });

  it('rejects a quoted string literal', () => {
    const { expr, ctx } = referenceArg('"Task"');

    const result = entityRef({ kind: 'model' }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a number token', () => {
    const { expr, ctx } = referenceArg('42');

    const result = entityRef({ kind: 'model' }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('rejects an array literal', () => {
    const { expr, ctx } = referenceArg('[Task]');

    const result = entityRef({ kind: 'model' }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });
});

describe('list', () => {
  it('maps each element through the element combinator', () => {
    const { expr, ctx } = argOf('["a", "b"]');

    const result = list(str()).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(['a', 'b']);
  });

  it('defaults to allowing empty lists and non-unique entries in metadata and parsing', () => {
    const { expr, ctx } = argOf('[]');
    const type = list(str());

    const result = type.parse(expr, ctx);

    expect(type).toMatchObject({ allowEmpty: true, unique: false });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual([]);
  });

  it('rejects an empty list when allowEmpty is false', () => {
    const { expr, ctx } = argOf('[]');

    const result = list(str(), { allowEmpty: false }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('accepts a populated list when allowEmpty is false', () => {
    const { expr, ctx } = argOf('["a", "b"]');

    const result = list(str(), { allowEmpty: false }).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(['a', 'b']);
  });

  it('accepts an empty list when allowEmpty is explicitly true', () => {
    const { expr, ctx } = argOf('[]');

    const result = list(str(), { allowEmpty: true }).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual([]);
  });

  it('rejects duplicates when unique is true, anchored per offending element', () => {
    const { expr, ctx } = argOf('["a", "a"]');

    const result = list(str(), { unique: true }).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('accepts duplicates when unique is explicitly false', () => {
    const { expr, ctx } = argOf('["a", "a"]');

    const result = list(str(), { unique: false }).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(['a', 'a']);
  });

  it('propagates an element parse error', () => {
    const { expr, ctx } = argOf('["a", 1]');

    const result = list(str()).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
  });

  it('rejects a non-array argument', () => {
    const { expr, ctx } = argOf('"a"');

    const result = list(str()).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });
});

describe('optional', () => {
  it('marks default presence only when a default argument is passed', () => {
    const withoutDefault = optional(str());
    const withDefault = optional(str(), 'fallback');
    const withExplicitUndefinedDefault = optional(str(), undefined);

    expect(withoutDefault).toMatchObject({ kind: 'str', optional: true, hasDefault: false });
    expect(withoutDefault).not.toHaveProperty('defaultValue');
    expect(withDefault).toMatchObject({
      kind: 'str',
      optional: true,
      hasDefault: true,
      defaultValue: 'fallback',
    });
    expect(withExplicitUndefinedDefault).toMatchObject({
      kind: 'str',
      optional: true,
      hasDefault: true,
      defaultValue: undefined,
    });
  });
});

describe('record', () => {
  it('parses a single-key object into a record', () => {
    const { expr, ctx } = argOf('{ where: "active = true" }');

    const result = record(str()).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ where: 'active = true' });
  });

  it('parses a multi-key object into a record', () => {
    const { expr, ctx } = argOf('{ ops: "gin_trgm_ops", where: "deleted = false" }');

    const result = record(str()).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ ops: 'gin_trgm_ops', where: 'deleted = false' });
  });

  it('parses an empty object into an empty record', () => {
    const { expr, ctx } = argOf('{}');

    const result = record(str()).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({});
  });

  it('preserves __proto__ as an own data property', () => {
    const { expr, ctx } = argOf('{ __proto__: "value" }');

    const result = record(str()).parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.hasOwn(result.value, '__proto__')).toBe(true);
      expect(Object.getOwnPropertyDescriptor(result.value, '__proto__')).toEqual({
        value: 'value',
        writable: true,
        enumerable: true,
        configurable: true,
      });
      expect(Object.getPrototypeOf(result.value)).toBe(Object.prototype);
    }
  });

  it('rejects a duplicate key', () => {
    const { expr, ctx } = argOf('{ ops: "a", ops: "b" }');

    const result = record(str()).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a non-object argument', () => {
    const { expr, ctx } = argOf('"nope"');

    const result = record(str()).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('propagates a leaf parse error when a value does not match', () => {
    const { expr, ctx } = argOf('{ ops: 1 }');

    const result = record(str()).parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
  });
});

describe('funcCall', () => {
  it('claims a call to its name and nothing else', () => {
    const call = funcCall('now', { documentation: 'The current time.' });
    expect(call.claims(argOf('now()').expr)).toBe(true);
    expect(call.claims(argOf('now(1)').expr)).toBe(true);
    expect(call.claims(argOf('later()').expr)).toBe(false);
    expect(call.claims(argOf('pg.now()').expr)).toBe(false);
    expect(call.claims(argOf('now').expr)).toBe(false);
  });

  it('accepts a nullary call whose callee matches the pinned name', () => {
    const { expr, ctx } = argOf('now()');

    const result = funcCall('now', { documentation: 'Calls the named value generator.' }).parse(
      expr,
      ctx,
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toMatchObject({ fn: 'now', args: {} });
  });

  it('rejects a call whose callee differs from the pinned name', () => {
    const { expr, ctx } = argOf('uuid()');

    const result = funcCall('now', { documentation: 'Calls the named value generator.' }).parse(
      expr,
      ctx,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a bare identifier', () => {
    const { expr, ctx } = argOf('now');

    const result = funcCall('now', { documentation: 'Calls the named value generator.' }).parse(
      expr,
      ctx,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });

  it('rejects a string literal', () => {
    const { expr, ctx } = argOf('"now"');

    const result = funcCall('now', { documentation: 'Calls the named value generator.' }).parse(
      expr,
      ctx,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('rejects an array literal', () => {
    const { expr, ctx } = argOf('[1]');

    const result = funcCall('now', { documentation: 'Calls the named value generator.' }).parse(
      expr,
      ctx,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('rejects a namespaced callee', () => {
    const { expr, ctx } = argOf('foo.now()');

    const result = funcCall('now', { documentation: 'Calls the named value generator.' }).parse(
      expr,
      ctx,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });
});

describe('funcCall with a signature', () => {
  const nanoid = () =>
    funcCall('nanoid', {
      documentation: 'Calls the named value generator.',
      positional: [
        {
          key: 'size',
          type: optional(int({ min: 2, max: 255 })),
          documentation: 'The value bound to this positional slot.',
        },
      ],
    });

  it('binds a positional argument through the signature into the typed record', () => {
    const { expr, ctx } = argOf('nanoid(16)');

    const result = nanoid().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toMatchObject({ fn: 'nanoid', args: { size: 16 } });
  });

  it('omits an absent optional argument, keeping the fn discriminant', () => {
    const { expr, ctx } = argOf('nanoid()');

    const result = nanoid().parse(expr, ctx);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toMatchObject({ fn: 'nanoid', args: {} });
  });

  it('rejects an out-of-range argument', () => {
    const { expr, ctx } = argOf('nanoid(1)');

    const result = nanoid().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });

  it('rejects excess positional arguments', () => {
    const { expr, ctx } = argOf('nanoid(16, 2)');

    const result = nanoid().parse(expr, ctx);

    expect(result.ok).toBe(false);
  });

  it('names the callee by its label in a binding diagnostic', () => {
    const { expr, ctx } = argOf('cuid()');
    const cuid = funcCall(
      'cuid',
      {
        documentation: 'Calls the named value generator.',
        positional: [
          { key: 'version', type: int(), documentation: 'The value bound to this slot.' },
        ],
      },
      { label: 'Default function "cuid"' },
    );

    const result = cuid.parse(expr, ctx);

    expect(result.ok ? [] : result.failure.map((diagnostic) => diagnostic.message)).toEqual([
      'Default function "cuid" is missing required argument "version"',
    ]);
  });

  it('names the callee as an attribute when it has no label', () => {
    const { expr, ctx } = argOf('nanoid(16, 2)');

    const result = nanoid().parse(expr, ctx);

    expect(result.ok ? [] : result.failure.map((diagnostic) => diagnostic.message)).toEqual([
      'Attribute "nanoid" received too many positional arguments',
    ]);
  });

  it('still rejects a callee that differs from the pinned name', () => {
    const { expr, ctx } = argOf('cuid(16)');

    const result = nanoid().parse(expr, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toHaveLength(1);
  });
});

describe('combinator code through interpretAttribute', () => {
  it('emits a leaf diagnostic carrying the unified attribute code', () => {
    const cursor = new Cursor('schema.prisma', '@rel(1)');
    const root = createSyntaxTree(parseAttribute(cursor));
    const node = FieldAttributeAst.cast(root);
    if (!node) throw new Error('expected a field attribute');
    const ctx = makeCtx(new PslSources([[root, cursor.sourceFile]]));
    const spec = fieldAttribute('rel', {
      documentation: 'Declares a field attribute for argument binding.',
      positional: [
        { key: 'name', type: str(), documentation: 'The value bound to this positional slot.' },
      ],
    });

    const result = interpretAttribute(node, spec, ctx);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toHaveLength(1);
      expect(result.failure[0]?.code).toBe('PSL_INVALID_ATTRIBUTE_SYNTAX');
    }
  });
});
