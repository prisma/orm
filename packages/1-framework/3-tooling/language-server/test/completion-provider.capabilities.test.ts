import { describe, expect, it } from 'vitest';
import { completeWithSource, pslBlockDescriptors } from './helpers/completion-provider';

const capabilityMixins = [
  {
    name: 'postgres17',
    keys: ['db.lateral', 'db.returning'],
    description: 'The capabilities PostgreSQL 17 provides',
  },
  {
    name: 'postgresDriver',
    keys: ['conn.interactiveTransactions'],
    description: 'The capabilities the connection of the PostgreSQL driver provides',
  },
];

function complete(lines: readonly string[], clientSupportsSnippets = false) {
  return completeWithSource({
    markedSource: lines.join('\n'),
    pslBlockDescriptors,
    capabilityMixins,
    clientSupportsSnippets,
  });
}

const labelsAndDetails = (lines: readonly string[]) =>
  complete(lines)
    .items.map(({ label, detail }) => [label, detail])
    .sort();

describe('providePslCompletionItems given a capabilities block', () => {
  it('offers the capabilities block and the capabilities mixin as top-level declarations', () => {
    const items = complete(['model User {', '  id Int', '}', '', '|'], true).items;

    expect(
      items
        .filter(({ label }) => label.startsWith('capabilities'))
        .map(({ label, textEdit }) => [label, textEdit?.newText]),
    ).toEqual([
      ['capabilities', 'capabilities {\n  $' + '{0:// Capability keys and +lists}\n}'],
      [
        'capabilities mixin',
        'capabilities mixin $' + '{1:Name} {\n  $' + '{0:// Capability keys}\n}',
      ],
    ]);
  });

  it('does not offer declaration keywords inside the block', () => {
    expect(complete(['capabilities {', '  |', '}']).items.map(({ label }) => label)).not.toContain(
      'model',
    );
  });

  it("offers the source's mixins and the schema's capabilities mixins after the plus", () => {
    expect(
      labelsAndDetails([
        'capabilities mixin Reporting {',
        '  db.returning',
        '}',
        'model mixin Stamps {',
        '}',
        'capabilities {',
        '  +|',
        '}',
      ]),
    ).toEqual(
      [
        ['Reporting', 'capabilities mixin'],
        ['postgres17', 'The capabilities PostgreSQL 17 provides'],
        ['postgresDriver', 'The capabilities the connection of the PostgreSQL driver provides'],
        ['public', 'Namespace'],
      ].sort(),
    );
  });

  it('leaves out the mixins the block already includes, and a supplied one the schema hides', () => {
    expect(
      labelsAndDetails([
        'model postgresDriver {',
        '  id Int',
        '}',
        'capabilities {',
        '  +postgres17',
        '  +|',
        '}',
      ]),
    ).toEqual([]);
  });

  it('offers a supplied mixin whose name a contributed type also has', () => {
    const labels = completeWithSource({
      markedSource: ['capabilities {', '  +|', '}'].join('\n'),
      pslBlockDescriptors,
      capabilityMixins,
      scalarTypes: ['Int', 'postgres17'],
    }).items.map(({ label }) => label);

    expect(labels).toContain('postgres17');
  });

  it("documents a supplied mixin's keys", () => {
    const item = complete(['capabilities {', '  +|', '}']).items.find(
      ({ label }) => label === 'postgres17',
    );

    expect(item?.documentation).toEqual({
      kind: 'markdown',
      value: '- `db.lateral`\n- `db.returning`',
    });
  });

  it.each([
    ['on an empty line', ['capabilities {', '  db.lateral', '  |', '}']],
    ['while a key is typed', ['capabilities {', '  db.re|', '}']],
    ['after the dot of a key', ['capabilities {', '  db.|', '}']],
    ['in a capabilities mixin', ['capabilities mixin Reporting {', '  |', '}']],
  ])('offers the keys the supplied mixins hold %s', (_label, lines) => {
    expect(labelsAndDetails(lines)).toEqual([
      ['conn.interactiveTransactions', 'postgresDriver'],
      ['db.lateral', 'postgres17'],
      ['db.returning', 'postgres17'],
    ]);
  });

  it.each([
    ['the block', 'capabilities {', 17],
    ['a capabilities mixin', 'capabilities mixin Reporting {', 33],
  ])('replaces the whole key when the cursor is inside it, in %s', (_label, header, start) => {
    const { items, sourceFile } = complete([header, '  db.re|turning', '}']);
    const item = items.find(({ label }) => label === 'db.returning');

    expect(item?.textEdit).toEqual({
      range: { start: sourceFile.positionAt(start), end: sourceFile.positionAt(start + 12) },
      newText: 'db.returning',
    });
  });

  it.each([
    ['at the end of the key, in the block', 'capabilities {', '  db.returning| +postgres17', 17],
    ['inside the key, in the block', 'capabilities {', '  db.re|turning +postgres17', 17],
    [
      'inside the key, in a capabilities mixin',
      'capabilities mixin Reporting {',
      '  db.re|turning +postgres17',
      33,
    ],
  ])(
    'keeps what the parser recovered after the key on its line, %s',
    (_label, header, line, start) => {
      const { items, sourceFile } = complete([header, line, '}']);
      const item = items.find(({ label }) => label === 'db.returning');

      expect(item?.textEdit).toEqual({
        range: { start: sourceFile.positionAt(start), end: sourceFile.positionAt(start + 12) },
        newText: 'db.returning',
      });
    },
  );

  it.each([
    ['the block', 'capabilities {', 17],
    ['a capabilities mixin', 'capabilities mixin Reporting {', 33],
  ])(
    'ends the edit at the key when what follows it on the line was recovered, in %s',
    (_label, header, start) => {
      const { items, sourceFile } = complete([header, '  db| +Reporting.foo', '}']);
      const item = items.find(({ label }) => label === 'db.returning');

      expect(item?.textEdit).toEqual({
        range: { start: sourceFile.positionAt(start), end: sourceFile.positionAt(start + 2) },
        newText: 'db.returning',
      });
    },
  );

  it.each([
    ['the block', 'capabilities {', 17],
    ['a capabilities mixin', 'capabilities mixin Reporting {', 33],
  ])('replaces every part of a key with too many parts, in %s', (_label, header, start) => {
    const { items, sourceFile } = complete([header, '  db.re|turning.extra', '}']);
    const item = items.find(({ label }) => label === 'db.returning');

    expect(item?.textEdit).toEqual({
      range: { start: sourceFile.positionAt(start), end: sourceFile.positionAt(start + 18) },
      newText: 'db.returning',
    });
  });

  it('replaces the whole key written so far', () => {
    const { items, sourceFile } = complete(['capabilities {', '  db.re|', '}']);
    const item = items.find(({ label }) => label === 'db.returning');

    expect(item?.textEdit).toEqual({
      range: { start: sourceFile.positionAt(17), end: sourceFile.positionAt(22) },
      newText: 'db.returning',
    });
  });
});
