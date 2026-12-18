import type { PslDocumentAst, PslModel } from '@internal/framework-components/psl-ast';
import { UNSPECIFIED_PSL_NAMESPACE_ID } from '@internal/framework-components/psl-ast';
import { capabilitiesBlocksOf, parse } from '@internal/psl-parser/syntax';
import { describe, expect, it } from 'vitest';
import { printPslFromAst } from '../src/print-psl';
import { attr, makeNs, span } from './print-psl-from-ast.helpers';

const user: PslModel = {
  kind: 'model',
  name: 'User',
  fields: [
    {
      kind: 'field',
      name: 'id',
      typeName: 'Int',
      optional: false,
      list: false,
      attributes: [attr('field', 'id', [], 0)],
      span: span(0),
    },
  ],
  attributes: [],
  span: span(0),
};

const document: PslDocumentAst = {
  kind: 'document',
  sourceId: 't',
  namespaces: [makeNs(UNSPECIFIED_PSL_NAMESPACE_ID, [user], [], 0)],
  types: {
    kind: 'types',
    declarations: [
      { kind: 'namedType', name: 'Email', baseType: 'String', attributes: [], span: span(0) },
    ],
    span: span(0),
  },
  span: span(0),
};

describe('printPslFromAst given required capabilities', () => {
  it('prints them in a capabilities block after the marker and before the types block', () => {
    const out = printPslFromAst(document, {
      description: 'printed from contract.json',
      requiredCapabilities: ['conn.interactiveTransactions', 'db.checkConstraint', 'db.lateral'],
    });

    expect(out).toBe(
      [
        '// use prisma-8',
        '// printed from contract.json',
        '',
        'capabilities {',
        '  conn.interactiveTransactions',
        '  db.checkConstraint',
        '  db.lateral',
        '}',
        '',
        'types {',
        '  Email = String',
        '}',
        '',
        'model User {',
        '  id Int @id',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('prints a block that parses back to the same keys', () => {
    const requiredCapabilities = ['conn.interactiveTransactions', 'db.returning'];
    const parsed = parse(printPslFromAst(document, { requiredCapabilities }), 'schema.prisma');
    const [block] = capabilitiesBlocksOf(parsed.document);

    expect(parsed.diagnostics).toEqual([]);
    expect(block === undefined ? [] : Array.from(block.keys(), (key) => key.key())).toEqual(
      requiredCapabilities,
    );
  });

  it.each([
    ['no list', undefined],
    ['an empty list', []],
  ])('prints no block for %s', (_label, requiredCapabilities) => {
    const out = printPslFromAst(
      document,
      requiredCapabilities === undefined ? {} : { requiredCapabilities },
    );

    expect(out).not.toContain('capabilities');
  });

  it.each([
    ['no dot', 'returning'],
    ['two dots', 'db.returning.now'],
    ['a name that is not an identifier', 'db.json-agg!'],
    ['a number word', 'db.NaN'],
  ])('refuses a key with %s, naming it', (_label, key) => {
    expect(() => printPslFromAst(document, { requiredCapabilities: ['db.lateral', key] })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        message: `The contract requires the capability "${key}", which a capabilities block cannot write: a key there is a prefix and a name joined by a dot, as in "db.returning"`,
      }),
    );
  });
});

describe('printPslFromAst given a document with a capabilities block of included lists', () => {
  const withLists: PslDocumentAst = {
    ...document,
    capabilities: { includes: ['postgres15', 'postgresDriver'] },
  };

  it('prints each list as an inclusion, after the marker', () => {
    const out = printPslFromAst(withLists, { description: 'inferred' });

    expect(out.split('\n').slice(0, 7)).toEqual([
      '// use prisma-8',
      '// inferred',
      '',
      'capabilities {',
      '  +postgres15',
      '  +postgresDriver',
      '}',
    ]);
  });

  it('prints a block that parses back to the same inclusions', () => {
    const parsed = parse(printPslFromAst(withLists), 'schema.prisma');
    const [block] = capabilitiesBlocksOf(parsed.document);

    expect(parsed.diagnostics).toEqual([]);
    expect(Array.from(block?.inclusions() ?? [], (inclusion) => inclusion.name()?.path())).toEqual([
      ['postgres15'],
      ['postgresDriver'],
    ]);
  });

  it.each(['NaN', 'Infinity', 'postgres.15', '15postgres'])(
    'refuses the list name %s, which the tokenizer does not read as an identifier',
    (name) => {
      expect(() => printPslFromAst({ ...document, capabilities: { includes: [name] } })).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.PRINT_UNSUPPORTED',
          message: `The capabilities block includes the list "${name}", which a capabilities block cannot write: an included list is named by an identifier, as in "+version15"`,
        }),
      );
    },
  );

  it('prints a list name with a hyphen, which is an identifier', () => {
    expect(
      printPslFromAst({ ...document, capabilities: { includes: ['postgres-driver'] } }),
    ).toContain('  +postgres-driver');
  });
});
