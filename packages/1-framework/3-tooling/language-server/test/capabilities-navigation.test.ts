import { PslSources } from '@internal/psl-parser/syntax';
import { describe, expect, it } from 'vitest';
import { provideDefinition } from '../src/definition';
import { providePslHover } from '../src/hover';
import { provideReferences } from '../src/references';
import { providePrepareRename, provideRename } from '../src/rename';
import { cursorInput, type Files, type FixtureStack } from './helpers/reference-fixtures';

const schema = [
  '/// Reports need these.',
  'capabilities mixin Reporting {',
  '  db.returning',
  '}',
  '',
  'capabilities {',
  '  +postgres17',
  '  +Reporting',
  '  db.lateral',
  '}',
  '',
].join('\n');

const files: Files = { 'schema.prisma': schema };

const stack: FixtureStack = {
  ...(() => {
    const { authoringContributions, pslBlockDescriptors } = cursorInput(
      files,
      'schema.prisma',
      '+postgres|17',
    );
    return { authoringContributions, pslBlockDescriptors };
  })(),
  capabilityMixins: [
    {
      name: 'postgres17',
      keys: ['db.lateral', 'db.returning'],
      description: 'The capabilities PostgreSQL 17 provides',
    },
  ],
};

function inputAt(cursor: string) {
  return cursorInput(files, 'schema.prisma', cursor, stack);
}

function hoverAt(cursor: string): string | undefined {
  const result = providePslHover(inputAt(cursor));
  if (result === null) return undefined;
  return typeof result.contents === 'object' && 'value' in result.contents
    ? result.contents.value
    : undefined;
}

function definitionAt(cursor: string) {
  const input = inputAt(cursor);
  return provideDefinition({
    ...input,
    sources: new PslSources(
      input.documents.map(({ document, sourceFile }) => [document.syntax, sourceFile] as const),
    ),
    linkSupport: true,
  });
}

describe('hover in a capabilities block', () => {
  it('describes the block at its keyword', () => {
    expect(hoverAt('capabil|ities {')).toBe(
      'Lists the capabilities this contract requires: capability keys such as `db.returning`, one per line, and lists the database package supplies, included as `+<name>`.',
    );
  });

  it('describes a capabilities mixin at its keyword', () => {
    expect(hoverAt('capabil|ities mixin Reporting')).toBe(
      'Declares a named list of capability keys that a `capabilities` block includes as `+<name>`.',
    );
  });

  it("shows a supplied mixin's description and keys at its inclusion", () => {
    expect(hoverAt('+postgres|17')).toBe(
      [
        '```prisma',
        'capabilities mixin postgres17',
        '```',
        '',
        'The capabilities PostgreSQL 17 provides',
        '',
        '- `db.lateral`',
        '- `db.returning`',
      ].join('\n'),
    );
  });

  it('shows a mixin the schema declares as it shows any mixin', () => {
    expect(hoverAt('+Report|ing')).toBe(
      '```prisma\ncapabilities mixin Reporting\n```\n\nReports need these.',
    );
  });
});

describe('navigation on a mixin a capabilities block includes', () => {
  it('finds no definition, usages or rename for a supplied mixin', () => {
    const input = inputAt('+postgres|17');

    expect({
      definition: definitionAt('+postgres|17'),
      references: provideReferences({ ...input, includeDeclaration: true }),
      prepareRename: providePrepareRename(input),
      rename: provideRename({ ...input, newName: 'postgres18' }),
    }).toEqual({ definition: null, references: [], prepareRename: null, rename: null });
  });

  it('goes to, lists and renames a mixin the schema declares', () => {
    const input = inputAt('+Report|ing');

    expect({
      definition: (definitionAt('+Report|ing') ?? []).length,
      references: provideReferences({ ...input, includeDeclaration: true }).length,
      rename: Object.values(provideRename({ ...input, newName: 'Reports' })?.changes ?? {}).flat()
        .length,
    }).toEqual({ definition: 1, references: 2, rename: 2 });
  });
});
