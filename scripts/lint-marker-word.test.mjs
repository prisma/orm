import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  NEVER_RELEASED,
  publishedFindings,
  publishedNames,
  unusedAllowances,
  violationsIn,
} from './lint-marker-word.mjs';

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
    const source = `import { postgres } from '@prisma/orm-postgres/runtime';\nexport const db = postgres({\n  verify${Word}: false,\n});\n`;
    assert.deepEqual(
      violationsIn('examples/demo/src/db.ts', source).map((v) => v.line),
      [3],
    );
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

describe('the published names it reads', () => {
  it('reads names from api.txt, error codes, CLI flags and modes, and the --json schemas', () => {
    const root = mkdtempSync(join(tmpdir(), 'lint-marker-word-'));
    const write = (path, text) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    const files = {
      'packages/9-public/@prisma/orm-x/api.txt': `./a: function read${Word}(): void\n./a: const SAFE = 1\n`,
      'packages/1-framework/3-tooling/cli/src/orm/db/verify.ts': `flags: { ${WORD}Only: flag.boolean({}) }, mode: '${WORD}-only',\n`,
      'packages/1-framework/3-tooling/cli/src/commands/json/schemas.ts': `const s = type({ ${WORD}Hash: 'string' });\n`,
      'packages/other/src/a.ts': `const ${WORD}Hash = 1;\n`,
    };
    try {
      for (const [path, text] of Object.entries(files)) write(path, text);
      const codes = [{ code: `CONTRACT.${WORD.toUpperCase()}_X`, files: ['packages/x/src/a.ts'] }];
      assert.deepEqual(
        publishedNames(root, Object.keys(files), codes)
          .map(({ name }) => name)
          .sort(),
        [
          `${WORD}-only`,
          `${WORD}Hash`,
          `${WORD}Only`,
          `CONTRACT.${WORD.toUpperCase()}_X`,
          `read${Word}`,
        ].sort(),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the old names', () => {
  it('fail as a meta field, a value and a log scope anywhere in source', () => {
    const source = [
      "import { verify } from '@internal/migration-tools/aggregate';",
      `meta: { ${WORD}StorageHash: found.storageHash },`,
      `if (failure.reason === '${WORD}Changed') return;`,
      `log.warn({ scope: '${WORD}-verification' });`,
      `const scope = 'contract-signature-verification';`,
    ].join('\n');
    assert.deepEqual(
      violationsIn('packages/2-sql-family/5-runtime/src/a.ts', source).map((v) => v.line),
      [2, 3, 4],
    );
  });

  it('fail when a name a later review renamed again comes back', () => {
    const line =
      'import type { SignatureDestination } from "@internal/framework-components/control";\n';
    assert.equal(violationsIn('packages/3-targets/x/src/a.ts', line).length, 1);
  });

  it('are names of the rename table while the table exists', {
    skip:
      !existsSync(
        new URL(
          '../projects/prismas-own-tables/tools/rename-marker-to-signature.json',
          import.meta.url,
        ),
      ) && 'the rename table is removed when the project closes',
  }, () => {
    const table = JSON.parse(
      readFileSync(
        new URL(
          '../projects/prismas-own-tables/tools/rename-marker-to-signature.json',
          import.meta.url,
        ),
        'utf-8',
      ),
    );
    const names = JSON.parse(
      readFileSync(new URL('./lint-marker-word.old-names.json', import.meta.url), 'utf-8'),
    );
    const known = new Set([
      ...Object.keys(table.identifiers),
      ...Object.keys(table.renamedAgain),
      ...Object.keys(table.errorCodes),
      ...table.removedErrorCodes,
      ...Object.keys(table.strings),
      'SpaceSignature',
      'markerChanged',
      'orphanMarker',
    ]);
    const listed = [
      ...names.exports,
      ...names.members,
      ...names.values,
      ...names.codes,
      ...names.neverReleased,
    ];
    assert.deepEqual(
      names.neverReleasedCodes.filter((code) => !Object.hasOwn(table.codesRenamedAgain, code)),
      [],
    );
    assert.deepEqual(
      listed.filter((name) => !known.has(name)),
      [],
    );
    assert.deepEqual(
      NEVER_RELEASED.filter((name) => !Object.hasOwn(table.renamedAgain, name)),
      [],
    );
  });

  it('let another meaning of a renamed local or of a never-released name through', () => {
    const map = `import { useRef } from 'react';\nlet current${Word} = map.center;\nconst ${WORD}Count = pins.length;\n`;
    assert.deepEqual(violationsIn('examples/postgis-demo/src/map.ts', map), []);
    const help = 'export interface SignatureReader { readonly label: string }\n';
    assert.deepEqual(
      violationsIn('packages/1-framework/3-tooling/language-server/src/a.ts', help),
      [],
    );
  });

  it('fail when a code never released appears anywhere, even in backticks', () => {
    const doc = 'It stops with `MIGRATION.SIGNATURE_CAS_FAILURE`.\n';
    assert.equal(
      violationsIn('upgrade-instructions/pending/some-change/app/instructions.md', doc).length,
      1,
    );
    const source = "if (code === 'MIGRATION.SIGNATURE_NOT_IN_HISTORY') return;\n";
    assert.equal(violationsIn('packages/x/src/a.ts', source).length, 1);
  });

  it('fail when a name never released appears in a pending upgrade guide, even in backticks', () => {
    const guide = 'The adapter takes a `SignatureOperations` now.\n';
    assert.equal(
      violationsIn('upgrade-instructions/pending/some-change/extension/instructions.md', guide)
        .length,
      1,
    );
  });
});

describe('allowances for another meaning', () => {
  const allowed = [{ file: 'docs/maps.md', text: 'marker rows', why: 'rows of pins on a map' }];

  it('let one line of one file use a banned phrase in another sense', () => {
    const used = new Set();
    assert.deepEqual(
      violationsIn('docs/maps.md', `The map draws ${WORD} rows.\n`, allowed, used),
      [],
    );
    assert.deepEqual(unusedAllowances(allowed, used), []);
  });

  it('do not reach another file', () => {
    assert.equal(violationsIn('docs/other.md', `The map draws ${WORD} rows.\n`, allowed).length, 1);
  });

  it('fail when they match no line', () => {
    assert.equal(unusedAllowances(allowed, new Set()).length, 1);
  });
});

/** The upgrade script for the rename, pending or already moved into a release's sources. */
function upgradeScript() {
  const root = fileURLToPath(new URL('../upgrade-instructions/', import.meta.url));
  const found = readdirSync(root, { recursive: true }).find((path) =>
    String(path).endsWith(
      join('app', 'scripts', 'contract-signature-names', 'contract-signature-names.ts'),
    ),
  );
  assert.ok(found, 'the upgrade script contract-signature-names.ts is under upgrade-instructions/');
  return pathToFileURL(join(root, String(found))).href;
}

describe('members of published interfaces', () => {
  const prisma = "import { postgres } from '@prisma/orm-postgres/runtime';";

  it('fail as a key of a call written on one line', () => {
    const source = `${prisma}\nexport const db = postgres({ contract, verify${Word}: false });\n`;
    assert.deepEqual(
      violationsIn('examples/demo/src/db.ts', source).map((v) => v.line),
      [2],
    );
  });

  it('fail as a property read of Prisma code', () => {
    const source = `${prisma}\nconst found = await adapter.read${Word}(driver, 'app');\n`;
    assert.deepEqual(
      violationsIn('examples/demo/src/sign.ts', source).map((v) => v.line),
      [2],
    );
  });

  it('pass as a typed local or a call of the project’s own function', () => {
    const source = [
      prisma,
      `const current${Word}: LatLng = map.center;`,
      `update${Word}(pin);`,
      `function show(map: Map, current${Word}: LatLng) {}`,
    ].join('\n');
    assert.deepEqual(violationsIn('examples/postgis-demo/src/map.ts', source), []);
  });

  it('fail in a doc only inside backticks or a code block', () => {
    const doc = [
      `The map keeps its current${Word} in state.`,
      `Call \`adapter.read${Word}()\` first.`,
      '```ts',
      `await adapter.read${Word}(driver, 'app');`,
      '```',
    ].join('\n');
    assert.deepEqual(
      violationsIn('docs/guides/maps.md', doc).map((v) => v.line),
      [2, 4],
    );
  });
});

describe('the ban list and the upgrade script', () => {
  it('bans every old name the upgrade script renames', async () => {
    const { EXPORTS, MEMBERS, VALUES } = await import(upgradeScript());
    const names = JSON.parse(
      readFileSync(new URL('./lint-marker-word.old-names.json', import.meta.url), 'utf-8'),
    );
    assert.deepEqual(
      Object.keys(EXPORTS).filter((name) => !names.exports.includes(name)),
      [],
    );
    assert.deepEqual(
      Object.keys(MEMBERS).filter((name) => !names.members.includes(name)),
      [],
    );
    assert.deepEqual(
      Object.keys(VALUES).filter((name) => !names.values.includes(name)),
      [],
    );
  });
});

describe('the keys a user or a tool reads', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const sources = execFileSync('git', ['ls-files', 'packages/**/src/**/*.ts'], {
    cwd: root,
    encoding: 'utf-8',
  })
    .split('\n')
    .filter(Boolean);
  const KEY = new RegExp(
    `(?<![\\w$])${WORD}(?:Hash)?\\??\\s*:|ifDefined\\(\\s*['"]${WORD}(?:Hash)?['"]`,
  );

  it('have no key named for the old word in the CLI’s --json schemas', () => {
    const schemas = readFileSync(
      join(root, 'packages/1-framework/3-tooling/cli/src/commands/json/schemas.ts'),
      'utf-8',
    );
    assert.equal(KEY.test(schemas), false);
  });

  it('have no key named for the old word in an error’s meta or a --json document', () => {
    const found = [];
    for (const file of sources) {
      const text = readFileSync(join(root, file), 'utf-8');
      for (const match of text.matchAll(/\bmeta\s*:\s*\{[^{}]*\}/g))
        if (KEY.test(match[0])) found.push(`${file}: ${match[0].slice(0, 80)}`);
      if (/ifDefined\(\s*['"]marker(?:Hash)?['"]/.test(text)) found.push(`${file}: ifDefined`);
    }
    assert.deepEqual(found, []);
  });
});
