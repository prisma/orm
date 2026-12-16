import { describe, expect, it } from 'vitest';
import { parse } from '../src/parse';
import { PslSources } from '../src/source-file';
import { buildSymbolTable, type CapabilityKeySymbol } from '../src/symbol-table';
import { CapabilityKeyAst } from '../src/syntax/ast/declarations';

function build(...texts: string[]) {
  const parsed = texts.map((text, index) => parse(text, `/project/schema/${index}.prisma`));
  const documents = parsed.map(({ document }) => document);
  const sources = new PslSources(
    parsed.map(
      ({ document, sources }) => [document.syntax, sources.sourceFileFor(document.syntax)] as const,
    ),
  );
  return {
    ...buildSymbolTable({ documents, sources, defaultNamespaceId: 'public' }),
    documents,
    parseDiagnostics: parsed.flatMap(({ diagnostics }) => diagnostics),
  };
}

function keysOf(keys: readonly CapabilityKeySymbol[] | undefined): string[] {
  return (keys ?? []).map((key) => key.key);
}

describe('buildSymbolTable() given a capabilities block', () => {
  it('holds the block with the keys written in it, each at its own key', () => {
    const { symbolTable, diagnostics } = build(
      'capabilities {\n  db.returning\n  +postgres17\n  conn.interactiveTransactions\n}',
    );
    const block = symbolTable.capabilities;

    expect(diagnostics).toEqual([]);
    expect(block?.kind).toBe('capabilities');
    expect(keysOf(block?.keys)).toEqual(['db.returning', 'conn.interactiveTransactions']);
    const [first] = block?.keys ?? [];
    expect(first?.node).toBeInstanceOf(CapabilityKeyAst);
    expect(first?.span.start).toEqual({ offset: 17, line: 2, column: 3 });
  });

  it('holds no block when none is written', () => {
    expect(build('model User {\n  id Int\n}').symbolTable.capabilities).toBeUndefined();
  });

  it('reports a key written twice at the second, and keeps the first', () => {
    const { symbolTable, diagnostics } = build(
      'capabilities {\n  db.returning\n  db.lateral\n  db.returning\n}',
    );

    expect(keysOf(symbolTable.capabilities?.keys)).toEqual(['db.returning', 'db.lateral']);
    expect(diagnostics).toEqual([
      {
        code: 'PSL_DUPLICATE_DECLARATION',
        message: 'Duplicate capability "db.returning"',
        filename: '/project/schema/0.prisma',
        range: { start: { line: 3, character: 2 }, end: { line: 3, character: 14 } },
      },
    ]);
  });

  it('leaves out a key the parser refused', () => {
    const { symbolTable } = build('capabilities {\n  returning\n  db.lateral\n}');

    expect(keysOf(symbolTable.capabilities?.keys)).toEqual(['db.lateral']);
  });

  it('reports every block when a contract has more than one, naming the files of the others', () => {
    const { symbolTable, diagnostics, documents } = build(
      'capabilities {\n  db.returning\n}',
      'model User {\n  id Int\n}\ncapabilities {\n  db.lateral\n}',
      'capabilities {\n  db.jsonAgg\n}',
    );

    expect(symbolTable.capabilities?.node.syntax.root()).toBe(documents[0]?.syntax);
    expect(
      diagnostics.map(({ filename, message, range }) => ({ filename, message, range })),
    ).toEqual([
      {
        filename: '/project/schema/0.prisma',
        message:
          'A contract has one capabilities block, but there are others in 1.prisma and 2.prisma',
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 12 } },
      },
      {
        filename: '/project/schema/1.prisma',
        message:
          'A contract has one capabilities block, but there are others in 0.prisma and 2.prisma',
        range: { start: { line: 3, character: 0 }, end: { line: 3, character: 12 } },
      },
      {
        filename: '/project/schema/2.prisma',
        message:
          'A contract has one capabilities block, but there are others in 0.prisma and 1.prisma',
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 12 } },
      },
    ]);
  });

  it('names its own file when two blocks are in one file', () => {
    const { diagnostics } = build(
      'capabilities {\n  db.returning\n}\ncapabilities {\n  db.lateral\n}',
    );

    expect(diagnostics.map(({ message }) => message)).toEqual([
      'A contract has one capabilities block, but there is another in 0.prisma',
      'A contract has one capabilities block, but there is another in 0.prisma',
    ]);
  });

  it('does not collect a block written inside a namespace', () => {
    const { symbolTable, parseDiagnostics } = build(
      'namespace auth {\n  capabilities {\n    db.returning\n  }\n}',
    );

    expect(parseDiagnostics.map(({ code }) => code)).toEqual(['PSL_INVALID_NAMESPACE_BLOCK']);
    expect(symbolTable.capabilities).toBeUndefined();
  });
});

describe('buildSymbolTable() given a capabilities mixin', () => {
  it('holds the keys written in it', () => {
    const { symbolTable, diagnostics } = build(
      'capabilities mixin Postgres17WithoutJsonAgg {\n  db.checkConstraint\n  db.lateral\n  db.lateral\n}',
    );
    const mixin = symbolTable.defaultNamespace.mixins['Postgres17WithoutJsonAgg'];

    expect(mixin?.keyword).toBe('capabilities');
    expect(keysOf(mixin?.keys)).toEqual(['db.checkConstraint', 'db.lateral']);
    expect(diagnostics.map(({ message }) => message)).toEqual([
      'Duplicate capability "db.lateral"',
    ]);
  });

  it('holds no keys for a mixin of another keyword', () => {
    const { symbolTable } = build('enum mixin Roles {\n  ADMIN\n}');

    expect(symbolTable.defaultNamespace.mixins['Roles']?.keys).toBeUndefined();
  });
});
