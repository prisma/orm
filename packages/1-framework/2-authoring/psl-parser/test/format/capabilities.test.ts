import { describe, expect, it } from 'vitest';
import { format } from '../../src/exports/format';
import { parse } from '../../src/parse';
import { CapabilitiesBlockAst } from '../../src/syntax/ast/declarations';

function formatsTo(source: string, expected: string): void {
  const formatted = format(source);
  expect(formatted).toBe(expected);
  expect(format(formatted)).toBe(expected);
}

function keysOf(source: string): (string | undefined)[] {
  const [block] = parse(source, 'schema.prisma').document.declarations();
  if (!(block instanceof CapabilitiesBlockAst)) throw new Error('expected a capabilities block');
  return Array.from(block.keys(), (key) => key.key());
}

describe('format given a capabilities block', () => {
  it('indents its keys and inclusions, one per line, keeping their order', () => {
    formatsTo(
      '// use prisma-8\ncapabilities   {\n+postgres17\n   db.lateral\nconn . interactiveTransactions\n}\nmodel User {\nid Int\n}\n',
      [
        '// use prisma-8',
        'capabilities {',
        '  +postgres17',
        '  db.lateral',
        '  conn.interactiveTransactions',
        '}',
        '',
        'model User {',
        '  id Int',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('keeps comments and blank lines between members', () => {
    formatsTo(
      'capabilities { // what we need\n  // the version\n  +postgres17\n\n\n  db.lateral // added\n}\n',
      [
        'capabilities { // what we need',
        '  // the version',
        '  +postgres17',
        '',
        '  db.lateral // added',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('parses the formatted block to the same keys', () => {
    const source = 'capabilities{\ndb.checkConstraint\n  db.returning\n}\n';

    expect(keysOf(format(source))).toEqual(keysOf(source));
  });
});

describe('format given a capabilities mixin', () => {
  it('prints it like a capabilities block', () => {
    formatsTo(
      'capabilities   mixin  Mine {\ndb.checkConstraint\n    db.lateral\n}\n',
      'capabilities mixin Mine {\n  db.checkConstraint\n  db.lateral\n}\n',
    );
  });
});
