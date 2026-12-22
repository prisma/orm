import type { AuthoringPslBlockDescriptorNamespace } from '@internal/framework-components/authoring';
import { assembleAuthoringContributions } from '@internal/framework-components/control';
import {
  type Binder,
  buildSymbolTable,
  entityRef,
  fieldAttribute,
  fieldRef,
  identifier,
  list,
  referencedFieldRef,
  type SymbolTable,
  structBlock,
} from '@internal/psl-parser';
import { type DocumentAst, PslSources, parse, SourceFile } from '@internal/psl-parser/syntax';
import { describe, expect, it } from 'vitest';
import {
  buildSemanticTokens,
  collectSemanticTokenEvents,
  type PendingSemanticToken,
  type SemanticTokenModifier,
  SemanticTokensBuilder,
  type SemanticTokenType,
  semanticTokenModifierBits,
  semanticTokenModifierIndexes,
  semanticTokenModifiers,
  semanticTokensLegend,
  semanticTokenTypes,
} from '../src/semantic-tokens';
import { testBinder } from './helpers/binder';

const scalarTypes = ['String', 'Int', 'Boolean', 'DateTime', 'Float', 'Json'] as const;

interface ParsedSemanticTokenSource {
  readonly binder: Binder;
  readonly document: DocumentAst;
  readonly sourceFile: SourceFile;
  readonly symbolTable: SymbolTable;
  readonly scalarTypes: readonly string[];
}

interface TokenDetails {
  readonly text: string;
  readonly tokenType: SemanticTokenType;
  readonly modifiers: readonly SemanticTokenModifier[];
  readonly line: number;
  readonly character: number;
}

function parseSemanticTokenSource(
  source: string,
  pslBlockDescriptors: AuthoringPslBlockDescriptorNamespace = {},
): ParsedSemanticTokenSource {
  const { document, sources } = parse(source, 'language-server-test.psl');
  const sourceFile = sources.sourceFileFor(document.syntax);
  const { symbolTable } = buildSymbolTable({
    documents: [document],
    sources,
    defaultNamespaceId: 'public',
  });
  return {
    document,
    sourceFile,
    symbolTable,
    scalarTypes,
    binder: testBinder({ sources, symbolTable, scalarTypes, pslBlockDescriptors }),
  };
}

function collectDetails(source: ParsedSemanticTokenSource): readonly TokenDetails[] {
  return decodeSemanticTokens(source.sourceFile, buildSemanticTokens(source).data);
}

function decodeSemanticTokens(
  sourceFile: SourceFile,
  data: readonly number[],
): readonly TokenDetails[] {
  const details: TokenDetails[] = [];
  let line = 0;
  let character = 0;

  for (let index = 0; index < data.length; index += 5) {
    const deltaLine = data[index] ?? 0;
    const deltaStart = data[index + 1] ?? 0;
    const length = data[index + 2] ?? 0;
    const tokenTypeIndex = data[index + 3] ?? 0;
    const modifierBitset = data[index + 4] ?? 0;

    line += deltaLine;
    character = deltaLine === 0 ? character + deltaStart : deltaStart;
    const startOffset = sourceFile.offsetAt({ line, character });
    details.push({
      text: sourceFile.text.slice(startOffset, startOffset + length),
      tokenType: semanticTokenTypeAt(tokenTypeIndex),
      modifiers: tokenModifiersFromBitset(modifierBitset),
      line,
      character,
    });
  }

  return details;
}

function semanticTokenTypeAt(index: number): SemanticTokenType {
  const tokenType = semanticTokenTypes[index];
  if (tokenType === undefined) {
    throw new Error(`Unknown semantic token type index ${index}`);
  }
  return tokenType;
}

function pendingToken(
  startOffset: number,
  endOffset: number,
  tokenType: SemanticTokenType,
  modifierBitset = 0,
  splitMultiline = false,
): PendingSemanticToken {
  return {
    startOffset,
    endOffset,
    tokenTypeIndex: semanticTokenTypes.indexOf(tokenType),
    modifierBitset,
    splitMultiline,
  };
}

function encodeWithBuilder(
  sourceFile: SourceFile,
  tokens: readonly PendingSemanticToken[],
  range?: {
    readonly start: { readonly line: number; readonly character: number };
    readonly end: { readonly line: number; readonly character: number };
  },
): { readonly data: readonly number[] } {
  const builder = new SemanticTokensBuilder(sourceFile, range);
  for (const token of tokens) {
    builder.add(token);
  }
  return builder.build();
}

function tokenModifiersFromBitset(modifierBitset: number): readonly SemanticTokenModifier[] {
  const modifiers: SemanticTokenModifier[] = [];
  if ((modifierBitset & semanticTokenModifierBits.declaration) !== 0) {
    modifiers.push(semanticTokenModifiers[semanticTokenModifierIndexes.declaration]);
  }
  if ((modifierBitset & semanticTokenModifierBits.defaultLibrary) !== 0) {
    modifiers.push(semanticTokenModifiers[semanticTokenModifierIndexes.defaultLibrary]);
  }
  return modifiers;
}

function findToken(
  details: readonly TokenDetails[],
  expected: Pick<TokenDetails, 'text' | 'tokenType'> & {
    readonly modifiers?: readonly SemanticTokenModifier[];
  },
): TokenDetails | undefined {
  return details.find(
    (token) =>
      token.text === expected.text &&
      token.tokenType === expected.tokenType &&
      (expected.modifiers === undefined || sameModifiers(token.modifiers, expected.modifiers)),
  );
}

function sameModifiers(
  actual: readonly SemanticTokenModifier[],
  expected: readonly SemanticTokenModifier[],
): boolean {
  if (actual.length !== expected.length) return false;
  return expected.every((modifier) => actual.includes(modifier));
}

describe('semantic token substrate', () => {
  it('highlights every parsed segment of an overqualified decorator', () => {
    const source = parseSemanticTokenSource('model User { id Int @foo.bar.baz }');
    expect(collectDetails(source).filter(({ tokenType }) => tokenType === 'decorator')).toEqual([
      { text: '@foo', tokenType: 'decorator', modifiers: [], line: 0, character: 20 },
      { text: 'bar', tokenType: 'decorator', modifiers: [], line: 0, character: 25 },
      { text: 'baz', tokenType: 'decorator', modifiers: [], line: 0, character: 29 },
    ]);
  });

  it('retains syntactic property highlighting for unresolved and cross-space field references', () => {
    const source = parseSemanticTokenSource(
      'model Owner { id Int @relation(fields: [missing])\n  external elsewhere:Other @relation(references: [remote])\n}',
    );
    const binder = testBinder({
      sources: new PslSources([[source.document.syntax, source.sourceFile]]),
      symbolTable: source.symbolTable,
      scalarTypes,
      authoringContributions: assembleAuthoringContributions([
        {
          id: 'relations',
          authoring: {
            attributeSpecs: {
              model: {},
              field: {
                relation: () =>
                  fieldAttribute('relation', {
                    documentation: '',
                    named: {
                      fields: { type: list(fieldRef()), documentation: '' },
                      references: { type: list(referencedFieldRef()), documentation: '' },
                    },
                  }),
              },
            },
          },
        },
      ]),
    });
    expect(
      collectDetails({ ...source, binder }).filter(({ text }) =>
        ['missing', 'remote'].includes(text),
      ),
    ).toEqual([
      { text: 'missing', tokenType: 'property', modifiers: [], line: 0, character: 40 },
      { text: 'remote', tokenType: 'property', modifiers: [], line: 1, character: 50 },
    ]);
  });

  it('distinguishes descriptor-bound entity references from unrestricted identifiers', () => {
    const source = parseSemanticTokenSource(
      `model Invoice { id Int }
policy Probe { on = Invoice\n unrestricted = Invoice\n scalar = Int }`,
      {
        policy: {
          kind: 'pslBlock',
          keyword: 'policy',
          discriminator: 'policy',
          name: { required: true },
          spec: () =>
            structBlock({
              parameters: {
                on: { type: entityRef({ kind: 'model' }), documentation: '' },
                unrestricted: { type: identifier(), documentation: '' },
                scalar: { type: identifier(), documentation: '' },
              },
            }),
        },
      },
    );
    expect(
      collectDetails(source)
        .filter(({ line, text }) => line > 0 && ['Invoice', 'Int'].includes(text))
        .map(({ text, tokenType, modifiers }) => ({ text, tokenType, modifiers })),
    ).toEqual([
      { text: 'Invoice', tokenType: 'class', modifiers: [] },
      { text: 'Invoice', tokenType: 'type', modifiers: [] },
      { text: 'Int', tokenType: 'type', modifiers: [] },
    ]);
  });

  it('uses the alias definition binding without recursively interpreting aliases', () => {
    const source =
      parseSemanticTokenSource(`types { Scalar = Int\n Indirect = Scalar\n Missing = Unknown }
namespace app {
  model Int { id String }
  model Owner { scalar Scalar\n indirect Indirect\n missing Missing }
}`);
    expect(
      collectDetails(source)
        .filter(({ line, text }) => line >= 5 && ['Scalar', 'Indirect', 'Missing'].includes(text))
        .map(({ text, tokenType, modifiers }) => ({ text, tokenType, modifiers })),
    ).toEqual([
      { text: 'Scalar', tokenType: 'type', modifiers: ['defaultLibrary'] },
      { text: 'Indirect', tokenType: 'type', modifiers: [] },
      { text: 'Missing', tokenType: 'type', modifiers: [] },
    ]);
  });

  it('does not infer unbound expressions or missing qualified members from spelling', () => {
    const source = parseSemanticTokenSource(`model Invoice { id Int }
namespace app { model Other { id Int } }
model Owner { missing app.Invoice }
policy Probe { target = Invoice\n value = Int }`);
    expect(
      collectDetails(source)
        .filter(
          ({ line, text }) =>
            (line === 2 && text === 'Invoice') || (line >= 3 && ['Invoice', 'Int'].includes(text)),
        )
        .map(({ text, tokenType, modifiers }) => ({ text, tokenType, modifiers })),
    ).toEqual([
      { text: 'Invoice', tokenType: 'type', modifiers: [] },
      { text: 'Invoice', tokenType: 'type', modifiers: [] },
      { text: 'Int', tokenType: 'type', modifiers: [] },
    ]);
  });

  it('classifies a qualifier from its binder resolution', () => {
    const source = `namespace pgvector { model Vector { id Int } }
model Doc { declared pgvector.Vector\n contributed postgis.Geometry\n model Doc.Vector\n remote other:pgvector.Vector }`;
    const { document, sources } = parse(source, 'language-server-test.psl');
    const { symbolTable } = buildSymbolTable({
      documents: [document],
      sources,
      defaultNamespaceId: 'public',
    });
    const typeConstructor = {
      kind: 'typeConstructor',
      output: { codecId: 'fixture/scalar' },
    } as const;
    const binder = testBinder({
      sources,
      symbolTable,
      authoringContributions: {
        type: {
          pgvector: { Vector: typeConstructor },
          postgis: { Geometry: typeConstructor },
        },
        entityTypes: {},
        pslBlockDescriptors: {},
        modelAttributes: {},
        attributeSpecs: { model: {}, field: {} },
        dataTypes: {},
      },
    });
    const details = collectDetails({
      binder,
      document,
      sourceFile: sources.sourceFileFor(document.syntax),
      symbolTable,
      scalarTypes,
    });

    expect(
      details
        .filter(({ line }) => line > 0)
        .filter(({ text }) => ['pgvector', 'Vector', 'postgis', 'Geometry', 'Doc'].includes(text))
        .map(({ text, tokenType, modifiers }) => ({ text, tokenType, modifiers })),
    ).toEqual([
      { text: 'Doc', tokenType: 'class', modifiers: ['declaration'] },
      { text: 'pgvector', tokenType: 'namespace', modifiers: [] },
      { text: 'Vector', tokenType: 'class', modifiers: [] },
      { text: 'postgis', tokenType: 'namespace', modifiers: [] },
      { text: 'Geometry', tokenType: 'type', modifiers: ['defaultLibrary'] },
      { text: 'Vector', tokenType: 'type', modifiers: [] },
      { text: 'Vector', tokenType: 'type', modifiers: [] },
    ]);
  });

  it('classifies the qualifier of a qualified entity reference as a namespace', () => {
    const source = parseSemanticTokenSource(
      `namespace auth { model User { id Int } }
model Top { id Int }
policy Probe { on = auth.User\n other = Top.User }`,
      {
        policy: {
          kind: 'pslBlock',
          keyword: 'policy',
          discriminator: 'policy',
          name: { required: true },
          spec: () =>
            structBlock({
              parameters: {
                on: { type: entityRef({ kind: 'model' }), documentation: '' },
                other: { type: entityRef({ kind: 'model' }), documentation: '' },
              },
            }),
        },
      },
    );
    expect(
      collectDetails(source)
        .filter(({ line, text }) => line >= 2 && ['auth', 'Top'].includes(text))
        .map(({ text, tokenType, modifiers }) => ({ text, tokenType, modifiers })),
    ).toEqual([
      { text: 'auth', tokenType: 'namespace', modifiers: [] },
      { text: 'Top', tokenType: 'property', modifiers: [] },
    ]);
  });

  it('keeps the semantic token legend stable', () => {
    expect(semanticTokenTypes).toEqual([
      'keyword',
      'namespace',
      'class',
      'struct',
      'type',
      'property',
      'decorator',
      'string',
      'number',
      'comment',
      'enumMember',
    ]);
    expect(semanticTokenModifiers).toEqual(['declaration', 'defaultLibrary']);
    expect(semanticTokensLegend).toEqual({
      tokenTypes: [...semanticTokenTypes],
      tokenModifiers: [...semanticTokenModifiers],
    });
  });

  it('classifies a representative document from parser artifacts', () => {
    const source = parseSemanticTokenSource(
      [
        '// leading comment',
        'namespace billing {',
        '  model Invoice {',
        '    id Int @id',
        '    customer User? @relation(name: "invoice_user", fields: [id])',
        '    amount Decimal @default(12.5)',
        '    active Boolean @default(true)',
        '    metadata Json',
        '    shipping Address',
        '    @@map("invoices")',
        '  }',
        '',
        '  type Address {',
        '    street String',
        '  }',
        '',
        '  policy InvoiceAccess {',
        '    target = Invoice',
        '    active = true',
        '    retries = 3',
        '    label = "default"',
        '    nested = { mode: read, ttl: 30 }',
        '  }',
        '}',
        '',
        'model User {',
        '  id Int @id',
        '}',
        '',
        'types {',
        '  Decimal = Float',
        '  Identifier = String @map("id")',
        '}',
      ].join('\n'),
    );

    const details = collectDetails(source);

    expect(findToken(details, { text: '// leading comment', tokenType: 'comment' })).toBeDefined();
    expect(findToken(details, { text: 'namespace', tokenType: 'keyword' })).toBeDefined();
    expect(
      findToken(details, {
        text: 'billing',
        tokenType: 'namespace',
        modifiers: ['declaration'],
      }),
    ).toBeDefined();
    expect(
      findToken(details, { text: 'Invoice', tokenType: 'class', modifiers: ['declaration'] }),
    ).toBeDefined();
    expect(
      findToken(details, { text: 'User', tokenType: 'class', modifiers: ['declaration'] }),
    ).toBeDefined();
    expect(findToken(details, { text: 'User', tokenType: 'class' })).toBeDefined();
    expect(
      findToken(details, { text: 'Address', tokenType: 'struct', modifiers: ['declaration'] }),
    ).toBeDefined();
    expect(findToken(details, { text: 'Address', tokenType: 'struct' })).toBeDefined();
    expect(
      findToken(details, { text: 'InvoiceAccess', tokenType: 'type', modifiers: ['declaration'] }),
    ).toBeDefined();
    expect(
      findToken(details, { text: 'Decimal', tokenType: 'type', modifiers: ['declaration'] }),
    ).toBeDefined();
    expect(
      findToken(details, { text: 'Decimal', tokenType: 'type', modifiers: ['defaultLibrary'] }),
    ).toBeDefined();
    expect(
      findToken(details, { text: 'String', tokenType: 'type', modifiers: ['defaultLibrary'] }),
    ).toBeDefined();
    expect(
      findToken(details, { text: 'Int', tokenType: 'type', modifiers: ['defaultLibrary'] }),
    ).toBeDefined();
    expect(
      findToken(details, { text: 'Boolean', tokenType: 'type', modifiers: ['defaultLibrary'] }),
    ).toBeDefined();
    expect(findToken(details, { text: 'id', tokenType: 'property' })).toBeDefined();
    expect(findToken(details, { text: 'customer', tokenType: 'property' })).toBeDefined();
    expect(findToken(details, { text: 'target', tokenType: 'property' })).toBeDefined();
    expect(findToken(details, { text: 'mode', tokenType: 'property' })).toBeDefined();
    expect(findToken(details, { text: 'ttl', tokenType: 'property' })).toBeDefined();
    expect(findToken(details, { text: '@relation', tokenType: 'decorator' })).toBeDefined();
    expect(findToken(details, { text: '@@map', tokenType: 'decorator' })).toBeDefined();
    expect(findToken(details, { text: '"invoice_user"', tokenType: 'string' })).toBeDefined();
    expect(findToken(details, { text: '"default"', tokenType: 'string' })).toBeDefined();
    expect(findToken(details, { text: '12.5', tokenType: 'number' })).toBeDefined();
    expect(findToken(details, { text: '30', tokenType: 'number' })).toBeDefined();
    expect(findToken(details, { text: 'true', tokenType: 'keyword' })).toBeDefined();
    expect(details.filter((token) => token.text === '"invoice_user"')).toHaveLength(1);
    expect(details.filter((token) => token.text === '12.5')).toHaveLength(1);
  });

  it('classifies relation field-list identifiers as properties', () => {
    const source = parseSemanticTokenSource(
      [
        'model Post {',
        '  authorId Int',
        '  author User @relation(fields: [authorId], references: [id])',
        '}',
        '',
        'model User {',
        '  id Int @id',
        '}',
      ].join('\n'),
    );

    const details = collectDetails(source);

    expect(
      details.filter((token) => token.text === 'authorId' && token.tokenType === 'property'),
    ).toHaveLength(2);
    expect(
      details.filter((token) => token.text === 'id' && token.tokenType === 'property'),
    ).toHaveLength(2);
    expect(
      details.find((token) => token.text === 'authorId' && token.tokenType === 'type'),
    ).toBeUndefined();
    expect(
      details.find((token) => token.text === 'id' && token.tokenType === 'type'),
    ).toBeUndefined();
  });

  it('classifies a sql literal as a keyword tag and a string per line of its literal', () => {
    const source = parseSemanticTokenSource(
      [
        'model Post {',
        '  id Int',
        '  @@check(expression: sql`',
        '    id > 0',
        '    AND id < 10',
        '  `, name: "post_id_range")',
        '}',
      ].join('\n'),
    );

    const details = collectDetails(source).filter((token) => token.line >= 2 && token.line <= 5);

    expect(details.map(({ text, tokenType }) => ({ text, tokenType }))).toEqual([
      { text: '@@check', tokenType: 'decorator' },
      { text: 'expression', tokenType: 'property' },
      { text: 'sql', tokenType: 'keyword' },
      { text: '`', tokenType: 'string' },
      { text: '    id > 0', tokenType: 'string' },
      { text: '    AND id < 10', tokenType: 'string' },
      { text: '  `', tokenType: 'string' },
      { text: 'name', tokenType: 'property' },
      { text: '"post_id_range"', tokenType: 'string' },
    ]);
  });

  it('classifies the namespace of a namespaced tag', () => {
    const source = parseSemanticTokenSource(
      ['model Post {', '  id Int @default(ext.money`1`)', '}'].join('\n'),
    );

    const details = collectDetails(source).filter((token) => token.line === 1);

    expect(details.map(({ text, tokenType }) => ({ text, tokenType }))).toEqual([
      { text: 'id', tokenType: 'property' },
      { text: 'Int', tokenType: 'type' },
      { text: '@default', tokenType: 'decorator' },
      { text: 'ext', tokenType: 'namespace' },
      { text: 'money', tokenType: 'keyword' },
      { text: '`1`', tokenType: 'string' },
    ]);
  });

  it('classifies each segment of a dotted index path as a property', () => {
    const source = parseSemanticTokenSource(
      [
        'model Post {',
        '  title   String',
        '  address Address',
        '  @@index([title, address.city])',
        '  @@index([address.city(sort: Asc)])',
        '  @@unique([address.geo.lat(sort: Desc)])',
        '}',
      ].join('\n'),
    );

    const details = collectDetails(source);

    expect(
      details
        .filter(
          (token) => token.line >= 3 && ['address', 'city', 'geo', 'lat'].includes(token.text),
        )
        .map((token) => `${token.line}:${token.text}:${token.tokenType}`),
    ).toEqual([
      '3:address:property',
      '3:city:property',
      '4:address:property',
      '4:city:property',
      '5:address:property',
      '5:geo:property',
      '5:lat:property',
    ]);
  });

  it('preserves source order when block attributes precede fields', () => {
    const source = parseSemanticTokenSource(
      ['model User {', '  @@map("users")', '  id Int @id', '}'].join('\n'),
    );

    const encoded = buildSemanticTokens(source);
    const details = decodeSemanticTokens(source.sourceFile, encoded.data);

    expect(details.map((token) => token.text)).toEqual([
      'model',
      'User',
      '@@map',
      '"users"',
      'id',
      'Int',
      '@id',
    ]);
    for (let index = 0; index < encoded.data.length; index += 5) {
      expect(encoded.data[index]).toBeGreaterThanOrEqual(0);
      expect(encoded.data[index + 1]).toBeGreaterThanOrEqual(0);
    }
  });

  it('filters encoded tokens to an intersecting source range', () => {
    const source = parseSemanticTokenSource(
      ['model User {', '  id Int @id', '}', '', 'type Address {', '  street String', '}'].join(
        '\n',
      ),
    );

    const encoded = buildSemanticTokens(source, {
      start: { line: 0, character: 0 },
      end: { line: 3, character: 0 },
    });
    const details = decodeSemanticTokens(source.sourceFile, encoded.data);

    expect(details.map((token) => token.text)).toEqual(['model', 'User', 'id', 'Int', '@id']);
    expect(encoded.data.length % 5).toBe(0);
    for (let index = 0; index < encoded.data.length; index += 5) {
      expect(encoded.data[index]).toBeGreaterThanOrEqual(0);
      expect(encoded.data[index + 1]).toBeGreaterThanOrEqual(0);
      expect(encoded.data[index + 2]).toBeGreaterThan(0);
    }
  });

  it('encodes ordered LSP five-integer token data', () => {
    const sourceFile = new SourceFile('language-server-test.psl', 'aaa bbb\ncc');
    const tokens: readonly PendingSemanticToken[] = [
      pendingToken(0, 3, 'keyword'),
      pendingToken(4, 7, 'class', semanticTokenModifierBits.declaration),
      pendingToken(8, 10, 'type', semanticTokenModifierBits.defaultLibrary),
    ];

    expect(encodeWithBuilder(sourceFile, tokens)).toEqual({
      data: [0, 0, 3, 0, 0, 0, 4, 3, 2, 1, 1, 0, 2, 4, 2],
    });
  });

  it('splits multiline text token events before encoding', () => {
    const sourceFile = new SourceFile('language-server-test.psl', 'aa\nbbb\ncc');
    const tokens: readonly PendingSemanticToken[] = [
      pendingToken(0, sourceFile.length, 'string', 0, true),
    ];

    expect(encodeWithBuilder(sourceFile, tokens)).toEqual({
      data: [0, 0, 2, 7, 0, 1, 0, 3, 7, 0, 1, 0, 2, 7, 0],
    });
  });

  it('filters split multiline text token segments to the requested range', () => {
    const sourceFile = new SourceFile('language-server-test.psl', 'aa\nbbb\ncc');
    const tokens: readonly PendingSemanticToken[] = [
      pendingToken(0, sourceFile.length, 'string', 0, true),
    ];

    expect(
      encodeWithBuilder(sourceFile, tokens, {
        start: { line: 1, character: 0 },
        end: { line: 2, character: 0 },
      }),
    ).toEqual({ data: [1, 0, 3, 7, 0] });
  });

  it('does not split multiline structural token events before encoding', () => {
    const sourceFile = new SourceFile('language-server-test.psl', 'aa\nbbb\ncc');
    const tokens: readonly PendingSemanticToken[] = [pendingToken(0, sourceFile.length, 'class')];

    expect(encodeWithBuilder(sourceFile, tokens)).toEqual({ data: [0, 0, 9, 2, 0] });
  });

  it('combines modifier bitsets deterministically', () => {
    const sourceFile = new SourceFile('language-server-test.psl', 'Scalar');
    const tokens: readonly PendingSemanticToken[] = [
      pendingToken(
        0,
        6,
        'type',
        semanticTokenModifierBits.declaration | semanticTokenModifierBits.defaultLibrary,
      ),
    ];

    expect(encodeWithBuilder(sourceFile, tokens)).toEqual({ data: [0, 0, 6, 4, 3] });
  });

  it('returns deterministic output for identical artifacts', () => {
    const sourceText = ['model User {', '  id Int @id', '  name String', '}'].join('\n');
    const first = parseSemanticTokenSource(sourceText);
    const second = parseSemanticTokenSource(sourceText);

    expect(collectSemanticTokenEvents(first)).toEqual(collectSemanticTokenEvents(second));
    expect(buildSemanticTokens(first)).toEqual(buildSemanticTokens(second));
  });

  it('recovers semantic tokens from malformed input', () => {
    const source = parseSemanticTokenSource(
      [
        '// recoverable comment',
        'model User {',
        '  id Int @id',
        '  name String @default("anonymous"',
        '  active Boolean @default(true)',
      ].join('\n'),
    );

    expect(() => buildSemanticTokens(source)).not.toThrow();
    const details = collectDetails(source);

    expect(
      findToken(details, { text: '// recoverable comment', tokenType: 'comment' }),
    ).toBeDefined();
    expect(findToken(details, { text: 'model', tokenType: 'keyword' })).toBeDefined();
    expect(
      findToken(details, { text: 'User', tokenType: 'class', modifiers: ['declaration'] }),
    ).toBeDefined();
    expect(findToken(details, { text: '@id', tokenType: 'decorator' })).toBeDefined();
    expect(findToken(details, { text: '"anonymous"', tokenType: 'string' })).toBeDefined();
    expect(findToken(details, { text: 'true', tokenType: 'keyword' })).toBeDefined();
  });

  it('leaves the tokens of the rest of a document unchanged around a mixin and an inclusion', () => {
    const lines = [
      'model User {',
      '  id Int @id',
      '  +auth.Timestamps',
      '  name String @default("anonymous")',
      '}',
      'model mixin Timestamps {',
      '  createdAt DateTime',
      '}',
    ];
    const withMixins = collectDetails(parseSemanticTokenSource(lines.join('\n')));
    const withoutMixins = collectDetails(
      parseSemanticTokenSource([lines[0], lines[1], '', lines[3], lines[4]].join('\n')),
    );

    expect(withMixins.filter((token) => token.line < 5 && token.line !== 2)).toEqual(withoutMixins);
  });

  it('tokenises a model body with an inclusion that has a namespace qualifier, in source order', () => {
    const source = parseSemanticTokenSource(
      [
        'model User {',
        '  id Int @id',
        '  +auth.Timestamps',
        '}',
        'namespace auth {',
        '  model mixin Timestamps {',
        '  }',
        '}',
      ].join('\n'),
    );

    expect(collectDetails(source).filter((token) => token.line < 4)).toEqual([
      { text: 'model', tokenType: 'keyword', modifiers: [], line: 0, character: 0 },
      { text: 'User', tokenType: 'class', modifiers: ['declaration'], line: 0, character: 6 },
      { text: 'id', tokenType: 'property', modifiers: ['declaration'], line: 1, character: 2 },
      { text: 'Int', tokenType: 'type', modifiers: ['defaultLibrary'], line: 1, character: 5 },
      { text: '@id', tokenType: 'decorator', modifiers: [], line: 1, character: 9 },
      { text: '+auth', tokenType: 'namespace', modifiers: [], line: 2, character: 2 },
      { text: 'Timestamps', tokenType: 'type', modifiers: [], line: 2, character: 8 },
    ]);
  });

  it('tokenises an inclusion without a qualifier as one type token that starts at the plus', () => {
    const source = parseSemanticTokenSource(
      ['model mixin Timestamps {', '}', 'model User {', '  +Timestamps', '  id Int', '}'].join(
        '\n',
      ),
    );

    expect(collectDetails(source).filter((token) => token.line === 3)).toEqual([
      { text: '+Timestamps', tokenType: 'type', modifiers: [], line: 3, character: 2 },
    ]);
  });

  it('tokenises an enum mixin: the header, then each member', () => {
    const source = parseSemanticTokenSource(
      ['enum mixin BaseRoles {', '  ADMIN', '  USER = "user"', '}'].join('\n'),
    );

    expect(collectDetails(source)).toEqual([
      { text: 'enum', tokenType: 'keyword', modifiers: [], line: 0, character: 0 },
      { text: 'mixin', tokenType: 'keyword', modifiers: [], line: 0, character: 5 },
      { text: 'BaseRoles', tokenType: 'type', modifiers: ['declaration'], line: 0, character: 11 },
      { text: 'ADMIN', tokenType: 'property', modifiers: [], line: 1, character: 2 },
      { text: 'USER', tokenType: 'property', modifiers: [], line: 2, character: 2 },
      { text: '"user"', tokenType: 'string', modifiers: [], line: 2, character: 9 },
    ]);
  });

  it.each([
    [
      'a model mixin like a model body',
      'model mixin Stamped {',
      'model Stamped {',
      [
        '  createdAt DateTime @default(now())',
        '  owner User @relation(fields: [ownerId], references: [id])',
        '  ownerId Int',
        '',
        '  @@index([createdAt])',
      ],
    ],
    [
      'a type mixin like a composite type body',
      'type mixin Geo {',
      'type Geo {',
      ['  lat Float', '  label String?'],
    ],
    [
      'an enum mixin like an enum body',
      'enum mixin Roles {',
      'enum Roles {',
      ['  ADMIN', '  USER = "user"', '  @@type("pg/text@1")'],
    ],
    [
      'a key = value mixin like a generic block body',
      'policy mixin Owner {',
      'policy Owner {',
      ['  roles = [authenticated]', '  using = "true"', '  @@map("owner")'],
    ],
  ])('tokenises the body of %s', (_name, mixinHeader, blockHeader, body) => {
    const rest = ['}', 'model User {', '  id Int @id', '}'];
    const bodyTokens = (header: string) =>
      collectDetails(parseSemanticTokenSource([header, ...body, ...rest].join('\n'))).filter(
        (token) => token.line > 0,
      );

    expect(bodyTokens(mixinHeader)).toEqual(bodyTokens(blockHeader));
    expect(bodyTokens(mixinHeader).some((token) => token.line <= body.length)).toBe(true);
  });

  it('tokenises inclusions in a composite type, an enum, a key = value block and a mixin body, between their members', () => {
    const source = parseSemanticTokenSource(
      [
        'namespace shared {',
        '  type mixin Geo {',
        '  }',
        '}',
        'type Address {',
        '  street String',
        '  +shared.Geo',
        '}',
        'enum Role {',
        '  +BaseRoles',
        '  GUEST',
        '}',
        'policy P {',
        '  k = 1',
        '  +shared.Owner',
        '}',
        'model mixin Audited {',
        '  +Timestamps',
        '  actor String',
        '}',
      ].join('\n'),
    );
    const onLines = (...lines: number[]) =>
      collectDetails(source)
        .filter((token) => lines.includes(token.line))
        .map((token) => [token.text, token.tokenType, token.modifiers.join(',')]);

    expect(onLines(5, 6)).toEqual([
      ['street', 'property', 'declaration'],
      ['String', 'type', 'defaultLibrary'],
      ['+shared', 'namespace', ''],
      ['Geo', 'type', ''],
    ]);
    expect(onLines(9, 10)).toEqual([
      ['+BaseRoles', 'type', ''],
      ['GUEST', 'property', ''],
    ]);
    expect(onLines(13, 14)).toEqual([
      ['k', 'property', ''],
      ['1', 'number', ''],
      ['+shared', 'namespace', ''],
      ['Owner', 'type', ''],
    ]);
    expect(onLines(17, 18)).toEqual([
      ['+Timestamps', 'type', ''],
      ['actor', 'property', 'declaration'],
      ['String', 'type', 'defaultLibrary'],
    ]);
  });

  it('gives a qualifier that is not a namespace no token, and the name a type token', () => {
    const source = parseSemanticTokenSource(['model User {', '  +nowhere.Thing', '}'].join('\n'));

    expect(collectDetails(source).filter((token) => token.line === 1)).toEqual([
      { text: 'Thing', tokenType: 'type', modifiers: [], line: 1, character: 11 },
    ]);
  });

  it('builds tokens for a mixin with no name and for an inclusion with no name', () => {
    const source = parseSemanticTokenSource(
      ['type mixin {', '  lat Int', '}', 'model User {', '  +', '  id Int', '}'].join('\n'),
    );

    expect(collectDetails(source).map((token) => [token.text, token.tokenType])).toEqual([
      ['type', 'keyword'],
      ['mixin', 'keyword'],
      ['lat', 'property'],
      ['Int', 'type'],
      ['model', 'keyword'],
      ['User', 'class'],
      ['id', 'property'],
      ['Int', 'type'],
    ]);
  });
});

describe('collectSemanticTokenEvents given capabilities', () => {
  it('tokenises the block keyword, its inclusions and its keys, and the keys of a capabilities mixin, in source order', () => {
    const source = parseSemanticTokenSource(
      [
        'capabilities {',
        '  +postgres17',
        '  db.lateral // why',
        '}',
        'capabilities mixin Reporting {',
        '  db.returning',
        '}',
        'model User {',
        '  id Int',
        '}',
      ].join('\n'),
    );

    expect(collectDetails(source).filter((token) => token.line < 7)).toEqual([
      { text: 'capabilities', tokenType: 'keyword', modifiers: [], line: 0, character: 0 },
      { text: '+postgres17', tokenType: 'type', modifiers: [], line: 1, character: 2 },
      { text: 'db', tokenType: 'enumMember', modifiers: [], line: 2, character: 2 },
      { text: 'lateral', tokenType: 'enumMember', modifiers: [], line: 2, character: 5 },
      { text: '// why', tokenType: 'comment', modifiers: [], line: 2, character: 13 },
      { text: 'capabilities', tokenType: 'keyword', modifiers: [], line: 4, character: 0 },
      { text: 'mixin', tokenType: 'keyword', modifiers: [], line: 4, character: 13 },
      { text: 'Reporting', tokenType: 'type', modifiers: ['declaration'], line: 4, character: 19 },
      { text: 'db', tokenType: 'enumMember', modifiers: [], line: 5, character: 2 },
      { text: 'returning', tokenType: 'enumMember', modifiers: [], line: 5, character: 5 },
    ]);
  });
});
