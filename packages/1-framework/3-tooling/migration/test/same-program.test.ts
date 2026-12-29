import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { timeouts } from '@repo/test-utils';
import { join, resolve } from 'pathe';
import { format, type Options, version as prettierVersion } from 'prettier';
import { describe, expect, it, vi } from 'vitest';
import { isSameProgram } from '../src/same-program';

const same = (stored: string, current: string) => isSameProgram({ stored, current });

describe('two versions of a migration.ts with the same program', () => {
  it.each([
    ['white space and line ends', 'f(a, [\n  b,\n]);\n', 'f(a,[b])\r\n'],
    ['comments', '/** What it does. */\nf(a); // later\n', 'f(a);\n'],
    ['quotes', 'f("it\'s", { "a": 1 });', "f('it\\'s', { a: 1 });"],
    ['quotes around an enum member', "enum E { 'a' = 1 }", 'enum E { a = 1 }'],
    ['redundant parentheses', 'const f = (a) => (a * b) + c;', 'const f = a => a * b + c;'],
    ['redundant semicolons', 'class M { a = 1; };\nf();;', 'class M { a = 1 }\nf()'],
    ['the spelling of a number', 'f(0XFF, 1.50, 1E3);', 'f(0xff, 1.5, 1e3);'],
    ['a byte order mark', '\uFEFFf();', 'f();'],
    [
      'the order and grouping of imports',
      "import { b } from 'b';\nimport { a, type T } from 'a';\nf(a, b);",
      "import type { T } from 'a';\nimport { a } from 'a';\nimport { b } from 'b';\nf(a, b);",
    ],
    ['a CRLF inside a template', 'f(`UPDATE a\nSET b`);', 'f(`UPDATE a\r\nSET b`);'],
  ])('differ in %s', async (_, stored, current) => {
    expect(await same(stored, current)).toBe(true);
  });
});

it('is judged for users by the exact prettier version that these tests ran with, because another one could report formatting as a change', () => {
  const published = readFileSync(
    join(import.meta.dirname, '../../../../9-public/@prisma/orm-toolchain/package.json'),
    'utf-8',
  );
  expect(JSON.parse(published).dependencies.prettier).toBe(prettierVersion);
});

describe('two versions of a migration.ts with different programs', () => {
  it.each([
    ['a string', "f('a')", "f('b')"],
    ['a space in a string', "f('UPDATE a')", "f('UPDATE  a')"],
    ['an escape in a string', "f('\\n')", "f('n')"],
    ['a template', "f(`split(' ', 1)`)", "f(`split(',', 1)`)"],
    ['a space in a template', 'f(`UPDATE a`)', 'f(`UPDATE  a`)'],
    ['a line end in a template', 'f(`a\nb`)', 'f(`a b`)'],
    [
      'a template after a regular expression that holds a quote',
      "s.replace(/'/g, \"''\"); f(`a ' ' b`)",
      "s.replace(/'/g, \"''\"); f(`a '  ' b`)",
    ],
    ['a regular expression', 'f(/a/g)', 'f(/a/)'],
    ['a number', 'f(1)', 'f(2)'],
    ['a large number', 'f(9007199254740993n)', 'f(9007199254740992n)'],
    ['a number too large for a number, and null', 'f(1e999)', 'f(null)'],
    ['a name', 'f(a)', 'f(b)'],
    ['a property name', 'f({ a: 1 })', 'f({ b: 1 })'],
    ['a computed property', 'f({ a: 1 })', 'f({ [a]: 1 })'],
    ['an operator', 'f(a < b)', 'f(a <= b)'],
    ['the grouping of operators', 'f((a + b) * c)', 'f(a + b * c)'],
    ['where an increment binds', 'a++ + b', 'a + ++b'],
    ['a line end after return', 'function f() { return a }', 'function f() { return\na }'],
    ['an added operation', 'f([a()])', 'f([a(), b()])'],
    ['a removed operation', 'f([a(), b()])', 'f([a()])'],
    ['the order of operations', 'f([a(), b()])', 'f([b(), a()])'],
    ['an operation in a comment', 'f([a(), b()])', 'f([a(), /* b() */])'],
    ['what an import binds', "import { a } from 'a'", "import { b as a } from 'a'"],
    ['where an import comes from', "import { a } from 'a'", "import { a } from 'b'"],
    ['a type import', "import { a } from 'a'", "import type { a } from 'a'"],
    ['the order of bare imports', "import './a';\nimport './b';", "import './b';\nimport './a';"],
    ['a removed bare import', "import './a';\nimport './b';", "import './a';"],
    ['a text that no longer parses', 'f(a)', 'f(a'],
  ])('differ in %s', async (_, stored, current) => {
    expect(await same(stored, current)).toBe(false);
  });
});

it('loads no parser when the two texts are equal', async () => {
  vi.doMock('prettier/plugins/typescript', () => {
    throw new Error('the parser was loaded');
  });
  try {
    expect(await same('f(', 'f(')).toBe(true);
    await expect(same('f(1)', 'f(2)')).rejects.toThrow();
  } finally {
    vi.doUnmock('prettier/plugins/typescript');
  }
});

const root = resolve(import.meta.dirname, '../../../../..');
const migrations = execFileSync('git', ['ls-files', '*/migration.ts'], {
  cwd: root,
  encoding: 'utf-8',
})
  .trim()
  .split('\n')
  .map((file) => ({ file, text: readFileSync(join(root, file), 'utf-8') }));

/** The files whose program changes when `rewrite` is applied to them, and how many it changed at all. */
async function falseAlarms(rewrite: (text: string) => Promise<string> | string) {
  const results = await Promise.all(
    migrations.map(async ({ file, text }) => {
      const written = await rewrite(text);
      return { file, changed: written !== text, alarm: !(await same(text, written)) };
    }),
  );
  return {
    alarms: results.filter(({ alarm }) => alarm).map(({ file }) => file),
    changed: results.filter(({ changed }) => changed).length,
  };
}

/** Sorts the lines of the import block, and splits each import of several names into one per name. */
function rearrangedImports(text: string): string {
  const importLine = /^import (type )?\{([^}]*)\} from ([^;]*);\n/gm;
  const imports = [...text.matchAll(importLine)].flatMap(([, type = '', names = '', module]) =>
    names
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '')
      .map((name) => `import ${type}{ ${name} } from ${module};`),
  );
  return text.replace(importLine, '').concat(imports.sort().reverse().join('\n'));
}

/** What Biome with `config` makes of each file, in the order of `migrations`. */
function withBiome(config: object): readonly string[] {
  const dir = mkdtempSync(join(tmpdir(), 'same-program-biome-'));
  try {
    writeFileSync(join(dir, 'biome.json'), JSON.stringify(config));
    migrations.forEach(({ text }, index) => {
      mkdirSync(join(dir, String(index)));
      writeFileSync(join(dir, String(index), 'migration.ts'), text);
    });
    // Biome exits with an error for what it cannot fix, which is not what this tests.
    spawnSync(join(root, 'node_modules/.bin/biome'), ['check', '--write', '.'], { cwd: dir });
    return migrations.map((_, index) =>
      readFileSync(join(dir, String(index), 'migration.ts'), 'utf-8'),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('every migration.ts in the repository has the same program', {
  timeout: timeouts.repeatedScriptRuns,
}, () => {
  it.each<[string, Options]>([
    ['the default options', {}],
    [
      'other quotes and commas',
      { singleQuote: true, semi: false, trailingComma: 'none', printWidth: 60 },
    ],
    [
      'tabs and CRLF',
      {
        tabWidth: 4,
        useTabs: true,
        arrowParens: 'avoid',
        bracketSpacing: false,
        quoteProps: 'consistent',
        endOfLine: 'crlf',
      },
    ],
    [
      'long lines',
      { printWidth: 200, objectWrap: 'collapse', experimentalOperatorPosition: 'start' },
    ],
  ])('after prettier with %s', async (_, options) => {
    const { alarms, changed } = await falseAlarms((text) =>
      format(text, { parser: 'typescript', ...options }),
    );
    expect(alarms).toEqual([]);
    expect(changed).toBeGreaterThan(migrations.length / 2);
  });

  it.each([
    [
      'other formatting and sorted imports',
      {
        formatter: { lineWidth: 70, indentStyle: 'tab' },
        linter: { enabled: false },
        assist: { enabled: true, actions: { source: { organizeImports: 'on' } } },
      },
    ],
    ['its safe lint fixes', { linter: { enabled: true }, assist: { enabled: true } }],
  ])('after Biome with %s', async (_, config) => {
    const written = new Map(
      withBiome(config).map((text, index) => [migrations[index]?.text, text] as const),
    );
    const { alarms, changed } = await falseAlarms((text) => written.get(text) ?? text);
    expect(alarms).toEqual([]);
    expect(changed).toBeGreaterThan(migrations.length / 2);
  });

  it('with CRLF line ends', async () => {
    const { alarms, changed } = await falseAlarms((text) => text.replaceAll('\n', '\r\n'));
    expect({ alarms, changed }).toEqual({ alarms: [], changed: migrations.length });
  });

  it('with split and sorted imports', async () => {
    const { alarms, changed } = await falseAlarms(rearrangedImports);
    expect(alarms).toEqual([]);
    expect(changed).toBeGreaterThan(migrations.length / 2);
  });
});
