import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { publishedFindings, violationsIn } from './lint-marker-word.mjs';

const WORD = ['mark', 'er'].join('');
const Word = ['Mark', 'er'].join('');

describe('the check on published names', () => {
  it('fails on the word in a published name', () => {
    const found = [
      { name: `read${Word}`, file: 'packages/9-public/@prisma/orm-framework/api.txt', line: 7 },
    ];
    assert.equal(publishedFindings(found, new Map()).length, 1);
  });

  it('allows a listed name of another meaning', () => {
    const found = [
      {
        name: `Subquery${Word}`,
        file: 'packages/9-public/@prisma/orm-family-sql/api.txt',
        line: 1,
      },
    ];
    assert.deepEqual(publishedFindings(found, new Map([[`Subquery${Word}`, 'a type brand']])), []);
  });

  it('fails on a listed name that is no longer published', () => {
    const findings = publishedFindings([], new Map([[`Subquery${Word}`, 'a type brand']]));
    assert.equal(findings.length, 1);
    assert.match(findings[0].text, /no longer published/);
  });
});

describe('the check on words of the old meaning', () => {
  it('fails on the word in a message', () => {
    const source = `throw structuredError('CONTRACT.X', 'The database has no ${WORD}');\n`;
    assert.deepEqual(
      violationsIn('packages/1-framework/1-core/errors/src/execution.ts', source).map(
        (v) => v.line,
      ),
      [1],
    );
  });

  it('fails on the word in a live doc', () => {
    const doc = `# Signing\n\n\`db sign\` writes the ${WORD} of each space.\n`;
    assert.deepEqual(
      violationsIn('docs/reference/signing.md', doc).map((v) => v.line),
      [3],
    );
  });

  it('fails on the old name of the client option', () => {
    const line = `  verify${Word}: false,\n`;
    assert.equal(violationsIn('examples/demo/src/db.ts', line).length, 1);
  });

  it('fails on phrases of the old meaning in comments and messages', () => {
    const source = [
      `// The control plane could not read the ${WORD}`,
      `throw new Error('Contract ${WORD} not found (codec check)');`,
      `const advice = 'run db verify --${WORD}-only';`,
    ].join('\n');
    assert.deepEqual(
      violationsIn('packages/1-framework/3-tooling/cli/src/orm/db/verify.ts', source).map(
        (v) => v.line,
      ),
      [1, 2, 3],
    );
  });

  it('lets a new file use another meaning without touching any list', () => {
    const source = [
      `// the row-level security ${WORD} on the table`,
      `const START = 'start ${WORD}';`,
      `export type Subquery${Word} = { readonly brand: true };`,
    ].join('\n');
    assert.deepEqual(
      violationsIn('packages/3-targets/postgres/1-target/src/core/new-file.ts', source),
      [],
    );
  });

  it('allows release history', () => {
    assert.deepEqual(
      violationsIn('docs/releases/v8.0.0-rc.25.md', `The contract ${WORD} moved.\n`),
      [],
    );
  });

  it('allows the error reference to name the code a code was renamed from', () => {
    const line = `Another process changed it. Renamed from \`MIGRATION.${WORD.toUpperCase()}_CAS_FAILURE\`.\n`;
    assert.deepEqual(violationsIn('docs/reference/error-reference.md', line), []);
  });

  it('fails on an old code named anywhere else', () => {
    const line = `Match \`MIGRATION.${WORD.toUpperCase()}_CAS_FAILURE\` here.\n`;
    assert.equal(violationsIn('docs/reference/other.md', line).length, 1);
  });

  it('fails on prose of the old meaning in a pending upgrade guide, and allows old names in backticks and code', () => {
    const guide = [
      '---',
      'changes:',
      '  - id: a',
      '    detection:',
      '      matches:',
      `        - '--${WORD}-only'`,
      '---',
      '',
      `Rename \`verify${Word}\` in your client.`,
      '```ts',
      `postgres({ verify${Word}: false });`,
      '```',
      `Then sign the database's ${WORD} again.`,
    ].join('\n');
    assert.deepEqual(
      violationsIn('upgrade-instructions/pending/some-change/app/instructions.md', guide).map(
        (v) => v.line,
      ),
      [13],
    );
  });

  it('fails on the readings of the new word it must not take', () => {
    const source = "const message = 'Another process held the migration signature lock';\n";
    assert.equal(
      violationsIn('packages/3-targets/mysql/1-mysql/1-target/src/core/a.ts', source).length,
      1,
    );
  });
});
