import { describe, expect, it } from 'vitest';
import { type ParseResult, parse } from '../src/parse';
import {
  type CapabilitiesBlockAst,
  CapabilityKeyAst,
  capabilitiesBlocksOf,
  capabilityKeysOf,
  MixinDeclarationAst,
  MixinInclusionAst,
  NamespaceDeclarationAst,
} from '../src/syntax/ast/declarations';
import { type AstNode, printSyntax } from '../src/syntax/ast-helpers';
import { SyntaxNode, SyntaxToken } from '../src/syntax/red';
import { printTree } from './support';

function parseSchema(source: string, options: Parameters<typeof parse>[2] = {}): ParseResult {
  return parse(source, 'test.psl', options);
}

function messages(result: ParseResult): string[] {
  return result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`);
}

function diagnosedText(result: ParseResult, source: string): string[] {
  const lines = source.split('\n');
  return result.diagnostics.map(({ range }) => {
    expect(range.start.line).toBe(range.end.line);
    return (lines[range.start.line] ?? '').slice(range.start.character, range.end.character);
  });
}

function onlyBlock(result: ParseResult): CapabilitiesBlockAst {
  expect(Array.from(result.document.declarations())).toEqual([]);
  const blocks = Array.from(capabilitiesBlocksOf(result.document));
  expect(blocks).toHaveLength(1);
  const [block] = blocks;
  if (block === undefined) throw new Error('expected a capabilities block');
  return block;
}

function members(holder: CapabilitiesBlockAst | MixinDeclarationAst): string[] {
  const written: Iterable<AstNode> = holder.members();
  return Array.from(written, (member) =>
    member instanceof CapabilityKeyAst
      ? `key ${member.key()}`
      : member instanceof MixinInclusionAst
        ? `include ${member.name()?.path().join('.')}`
        : member.syntax.kind,
  );
}

describe('a capabilities block', () => {
  it('parses keys and inclusions into their own node kinds', () => {
    const result = parseSchema('capabilities {\n  db.returning\n  +postgres17\n}');

    expect(result.diagnostics).toEqual([]);
    expect(printTree(result.document.syntax.green)).toMatchInlineSnapshot(`
      "Document
        CapabilitiesBlock
          Ident "capabilities"
          Whitespace " "
          LBrace "{"
          Newline "\\n"
          Whitespace "  "
          CapabilityKey
            Identifier
              Ident "db"
            Dot "."
            Identifier
              Ident "returning"
          Newline "\\n"
          Whitespace "  "
          MixinInclusion
            Plus "+"
            QualifiedName
              Identifier
                Ident "postgres17"
          Newline "\\n"
          RBrace "}""
    `);
  });

  it('exposes its keys, with prefix and name, and its inclusions in written order', () => {
    const block = onlyBlock(
      parseSchema('capabilities {\n  +postgres17\n  conn.interactiveTransactions\n  db.lateral\n}'),
    );

    expect(block.keyword()?.text).toBe('capabilities');
    expect(block.name()).toBeUndefined();
    expect(members(block)).toEqual([
      'include postgres17',
      'key conn.interactiveTransactions',
      'key db.lateral',
    ]);
    const [first] = block.keys();
    expect(first?.prefix()?.name()).toBe('conn');
    expect(first?.name()?.name()).toBe('interactiveTransactions');
  });

  it('round-trips its text losslessly', () => {
    const source = 'capabilities   { // listed\n  db.returning // why\n\n  +postgres17\n}\n';

    expect(printSyntax(parseSchema(source).document.syntax)).toBe(source);
  });

  it('reads a key whose names are keywords elsewhere', () => {
    const block = onlyBlock(parseSchema('capabilities {\n  model.true\n}'));

    expect(members(block)).toEqual(['key model.true']);
  });

  it('refuses a name', () => {
    const source = 'capabilities Required {\n  db.returning\n}';
    const result = parseSchema(source);

    expect(messages(result)).toEqual([
      'PSL_INVALID_DECLARATION: A capabilities block has no name; remove "Required"',
    ]);
    expect(diagnosedText(result, source)).toEqual(['Required']);
    expect(members(onlyBlock(result))).toEqual(['key db.returning']);
  });

  it('reports a missing brace', () => {
    const result = parseSchema('capabilities\nmodel User {\n  id Int\n}');

    expect(messages(result)).toEqual([
      'PSL_INVALID_DECLARATION: Expected "{" to open the "capabilities" block',
    ]);
  });

  it('refuses an entry with a value and tells the author to write the key alone', () => {
    const source = 'capabilities {\n  db.returning = true\n  db.lateral\n}';
    const result = parseSchema(source);

    expect(messages(result)).toEqual([
      'PSL_INVALID_CAPABILITIES_MEMBER: Write the capability key alone, as "db.returning", with no "=" and value',
    ]);
    expect(diagnosedText(result, source)).toEqual(['=']);
    expect(members(onlyBlock(result))).toEqual(['key db.returning', 'key db.lateral']);
  });

  it.each([
    ['no dot', 'returning', 'returning'],
    ['two dots', 'db.returning.now', 'db.returning.now'],
    ['a missing name', 'db.', 'db.'],
  ])('refuses a key with %s', (_label, written, diagnosed) => {
    const source = `capabilities {\n  ${written}\n  db.lateral\n}`;
    const result = parseSchema(source);

    expect(messages(result)).toEqual([
      `PSL_INVALID_CAPABILITIES_MEMBER: "${written}" is not a capability key; write a prefix and a name joined by a dot, as in "db.returning"`,
    ]);
    expect(diagnosedText(result, source)).toEqual([diagnosed]);
    const block = onlyBlock(result);
    expect(Array.from(block.keys(), (key) => key.key())).toEqual([undefined, 'db.lateral']);
  });

  it('does not join a key across lines', () => {
    const result = parseSchema('capabilities {\n  db\n  .returning\n}');

    expect(messages(result)).toEqual([
      'PSL_INVALID_CAPABILITIES_MEMBER: "db" is not a capability key; write a prefix and a name joined by a dot, as in "db.returning"',
      'PSL_INVALID_CAPABILITIES_MEMBER: Invalid capabilities member "."; write a capability key such as "db.returning", or include a mixin with "+Name"',
    ]);
  });

  it('refuses a key that shares its line with the member before it', () => {
    const source = 'capabilities {\n  +postgres17 db.returning\n  db.lateral\n}';
    const result = parseSchema(source);

    expect(messages(result)).toEqual([
      'PSL_INVALID_CAPABILITIES_MEMBER: A capability key stands alone on its line; put "db.returning" on a line of its own',
    ]);
    expect(diagnosedText(result, source)).toEqual(['db.returning']);
    expect(members(onlyBlock(result))).toEqual([
      'include postgres17',
      'key db.returning',
      'key db.lateral',
    ]);
  });

  it('takes a key on the line of the opening brace, and inclusions that share a line', () => {
    const result = parseSchema('capabilities { db.returning\n  +postgres17 +postgresDriver\n}');

    expect(result.diagnostics).toEqual([]);
  });

  it('refuses any other member', () => {
    const result = parseSchema('capabilities {\n  @@map("x")\n  db.lateral\n}');

    expect(messages(result)).toEqual([
      'PSL_INVALID_CAPABILITIES_MEMBER: Invalid capabilities member "@@"; write a capability key such as "db.returning", or include a mixin with "+Name"',
    ]);
    expect(members(onlyBlock(result))).toEqual(['key db.lateral']);
  });

  it('reports an inclusion with no name', () => {
    const result = parseSchema('capabilities {\n  +\n}');

    expect(messages(result)).toEqual([
      'PSL_INVALID_CAPABILITIES_MEMBER: Expected a mixin name after "+"',
    ]);
  });

  it('is not one of the document declarations, which keep their published types', () => {
    const result = parseSchema('capabilities {\n  db.returning\n}\nmodel User {\n  id Int @id\n}');

    expect(
      Array.from(result.document.declarations(), (declaration) => declaration.syntax.kind),
    ).toEqual(['ModelDeclaration']);
  });

  it('is refused inside a namespace, and is not one of its declarations', () => {
    const source = 'namespace auth {\n  capabilities {\n    db.returning\n  }\n}';
    const result = parseSchema(source);

    expect(messages(result)).toEqual([
      'PSL_INVALID_NAMESPACE_BLOCK: A capabilities block lists what the whole contract requires, so it is written at the top level, not inside a namespace',
    ]);
    expect(diagnosedText(result, source)).toEqual(['capabilities']);
    const [namespace] = result.document.declarations();
    if (!(namespace instanceof NamespaceDeclarationAst)) throw new Error('expected a namespace');
    expect(Array.from(namespace.declarations())).toEqual([]);
  });

  it('is read under the prisma-7 grammar too', () => {
    const result = parseSchema('capabilities {\n  db.returning\n}', { grammar: 'prisma-7' });

    expect(result.diagnostics).toEqual([]);
    expect(members(onlyBlock(result))).toEqual(['key db.returning']);
  });
});

describe('a capabilities mixin', () => {
  it('reads its body as a capabilities block body', () => {
    const result = parseSchema(
      'capabilities mixin Postgres17WithoutJsonAgg {\n  db.checkConstraint\n  db.lateral\n}',
    );
    const [mixin] = result.document.declarations();
    if (!(mixin instanceof MixinDeclarationAst)) throw new Error('expected a mixin');

    expect(result.diagnostics).toEqual([]);
    expect(mixin.keyword()?.text).toBe('capabilities');
    expect(mixin.name()?.name()).toBe('Postgres17WithoutJsonAgg');
    expect(members(mixin)).toEqual([]);
    expect(Array.from(capabilityKeysOf(mixin), (key) => key.key())).toEqual([
      'db.checkConstraint',
      'db.lateral',
    ]);
  });

  it('refuses an entry with a value as the block does', () => {
    const result = parseSchema('capabilities mixin Mine {\n  db.returning = true\n}');

    expect(messages(result)).toEqual([
      'PSL_INVALID_CAPABILITIES_MEMBER: Write the capability key alone, as "db.returning", with no "=" and value',
    ]);
  });
});

describe('the layout the symbol table relies on to find a refused capabilities member', () => {
  function looseBodyTokens(block: SyntaxNode): string[] {
    const loose: string[] = [];
    let inBody = false;
    for (const child of block.children()) {
      if (!(child instanceof SyntaxToken)) continue;
      if (child.kind === 'LBrace') inBody = true;
      else if (child.kind === 'RBrace') break;
      else if (inBody && !['Whitespace', 'Newline', 'Comment'].includes(child.kind)) {
        loose.push(child.text);
      }
    }
    return loose;
  }

  it('leaves the tokens of a refused member directly in the block body, outside any member node', () => {
    const [block] = capabilitiesBlocksOf(
      parseSchema('capabilities {\n  "db.scalarList"\n  db.lateral\n}').document,
    );

    expect(looseBodyTokens(block!.syntax)).toEqual(['"db.scalarList"']);
  });

  it('leaves the tokens of a refused member directly in the body of a capabilities mixin', () => {
    const { document } = parseSchema('capabilities mixin M {\n  "db.scalarList"\n  db.lateral\n}');
    const mixin = Array.from(document.syntax.descendants())
      .flatMap((element) =>
        element instanceof SyntaxNode ? [MixinDeclarationAst.cast(element)] : [],
      )
      .find((found) => found !== undefined);

    expect(looseBodyTokens(mixin!.syntax)).toEqual(['"db.scalarList"']);
  });
});
