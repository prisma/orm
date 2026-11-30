import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { violationsIn } from './lint-marker-word.mjs';

const WORD = ['mark', 'er'].join('');
const Word = ['Mark', 'er'].join('');

describe('the check that keeps the old word out', () => {
  it('fails on the word in a published name', () => {
    const line = `./components/control: function read${Word}(driver: Driver): Promise<Row>`;
    assert.equal(violationsIn('packages/9-public/@prisma/orm-framework/api.txt', line).length, 1);
  });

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

  it('allows the stored table names', () => {
    const source = `const table = '_prisma_${WORD}';\nconst rc = 'prisma_contract.${WORD}';\n`;
    assert.deepEqual(violationsIn('packages/3-targets/sqlite/2-adapter/src/core/a.ts', source), []);
  });

  it('allows release history', () => {
    assert.deepEqual(violationsIn('docs/releases/v8.0.0-rc.25.md', `The ${WORD} moved.\n`), []);
  });

  it('allows another meaning of the word', () => {
    const line = `// the config's version ${WORD} does not survive a spread\n`;
    assert.deepEqual(violationsIn('packages/1-framework/1-core/config/src/a.ts', line), []);
  });

  it('allows the client option whose name is not settled yet', () => {
    const line = `  verify${Word}: false,\n`;
    assert.deepEqual(violationsIn('examples/demo/src/db.ts', line), []);
  });

  it('allows the error reference to name the code a code was renamed from', () => {
    const line = `Another process changed it. Renamed from \`MIGRATION.${WORD.toUpperCase()}_CAS_FAILURE\`.\n`;
    assert.deepEqual(violationsIn('docs/reference/error-reference.md', line), []);
  });

  it('does not let one allowed occurrence excuse a disallowed one in another file', () => {
    const line = `Renamed from \`MIGRATION.${WORD.toUpperCase()}_CAS_FAILURE\`.\n`;
    assert.equal(violationsIn('docs/reference/other.md', line).length, 1);
  });

  it('fails on the word beside words another meaning uses elsewhere', () => {
    const source = [
      `// The control plane could not read the ${WORD}`,
      `...ifDefined('${WORD}', inputs.verified.${WORD}),`,
      `throw new Error('Contract ${WORD} not found (codec check)');`,
    ].join('\n');
    assert.deepEqual(
      violationsIn('packages/1-framework/3-tooling/cli/src/orm/db/verify.ts', source).map(
        (v) => v.line,
      ),
      [1, 2, 3],
    );
  });

  it('allows a name of another meaning only in the file it belongs to', () => {
    const line = `function check${Word}(method: string, value: string) {}\n`;
    assert.deepEqual(
      violationsIn('packages/3-targets/postgres/1-target/src/core/full-text-options.ts', line),
      [],
    );
    assert.equal(
      violationsIn('packages/3-targets/postgres/1-target/src/core/other.ts', line).length,
      1,
    );
  });
});
