import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { forbiddenReexports, main, reexportsOf } from './lint-only-facades-re-export.mjs';

let root;

function api(dir, lines) {
  mkdirSync(join(root, 'packages/9-public/@prisma', dir), { recursive: true });
  writeFileSync(join(root, 'packages/9-public/@prisma', dir, 'api.txt'), `${lines.join('\n')}\n`);
}

function exceptions(list) {
  writeFileSync(
    join(root, 'packages/9-public/re-export-exceptions.json'),
    JSON.stringify({ exceptions: list }),
  );
}

function quietly(run) {
  const { error, log } = console;
  const output = [];
  console.error = (text) => output.push(text);
  console.log = (text) => output.push(text);
  try {
    return { code: run(), output: output.join('\n') };
  } finally {
    console.error = error;
    console.log = log;
  }
}

describe('reexportsOf', () => {
  test('lists the names a package re-exports from another package', () => {
    assert.deepEqual(
      reexportsOf('@prisma/orm-family-sql', [
        './runtime: interface Runtime',
        './runtime: export type Activity from @prisma/orm-framework/components/runtime',
        './runtime: export type Log = RuntimeLog from @prisma/orm-framework/components/runtime',
        './runtime: export param from @prisma/orm-family-sql/relational-core/expression',
        './runtime: everything from @prisma/orm-framework/components/runtime',
      ]),
      [
        { path: './runtime', name: 'Activity', from: '@prisma/orm-framework/components/runtime' },
        { path: './runtime', name: 'Log', from: '@prisma/orm-framework/components/runtime' },
        { path: './runtime', name: '*', from: '@prisma/orm-framework/components/runtime' },
      ],
    );
  });
});

describe('forbiddenReexports', () => {
  const reexports = [
    { path: './target/migration', name: 'col', from: '@prisma/orm-family-sql/migration' },
    { path: './runtime', name: 'FutureCase', from: '@prisma/orm-framework/utils/types' },
  ];

  test('allows a listed re-export', () => {
    assert.deepEqual(
      forbiddenReexports('@prisma/orm-target-postgres', 'platform', reexports.slice(0, 1), [
        { package: '@prisma/orm-target-postgres', path: './target/migration', names: ['col'] },
      ]),
      [],
    );
  });

  test('allows the entry type re-exports the build adds to an extension', () => {
    assert.deepEqual(forbiddenReexports('@prisma/orm-extension-x', 'extension', reexports, []), [
      reexports[0],
    ]);
  });

  test('forbids the entry type re-exports on a platform package', () => {
    assert.deepEqual(
      forbiddenReexports('@prisma/orm-target-postgres', 'platform', reexports, []),
      reexports,
    );
  });
});

describe('main', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lint-only-facades-re-export-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test('passes when only a facade re-exports', () => {
    api('orm-family-sql', ['./runtime: interface Runtime']);
    api('orm-postgres', ['./runtime: export param from @prisma/orm-family-sql/relational-core']);
    exceptions([]);
    assert.equal(quietly(() => main(root)).code, 0);
  });

  test('fails on an unlisted re-export by a platform package', () => {
    api('orm-family-sql', [
      './runtime: export type Activity from @prisma/orm-framework/components/runtime',
    ]);
    exceptions([]);
    const { code, output } = quietly(() => main(root));
    assert.equal(code, 1);
    assert.match(
      output,
      /@prisma\/orm-family-sql \.\/runtime re-exports Activity from @prisma\/orm-framework\/components\/runtime/,
    );
  });

  test('fails on a whole path re-exported by a platform package', () => {
    api('orm-family-sql', [
      './runtime: everything from @prisma/orm-framework/components/runtime, as types',
    ]);
    exceptions([]);
    const { code, output } = quietly(() => main(root));
    assert.equal(code, 1);
    assert.match(
      output,
      /@prisma\/orm-family-sql \.\/runtime re-exports \* from @prisma\/orm-framework\/components\/runtime/,
    );
  });

  test('fails on a published package without an api.txt', () => {
    mkdirSync(join(root, 'packages/9-public/@prisma/orm-family-sql'), { recursive: true });
    exceptions([]);
    const { code, output } = quietly(() => main(root));
    assert.equal(code, 1);
    assert.match(output, /@prisma\/orm-family-sql has no api\.txt/);
  });

  test('fails on a package whose kind is unknown', () => {
    api('orm-unknown', ['./runtime: interface Runtime']);
    exceptions([]);
    const { code, output } = quietly(() => main(root));
    assert.equal(code, 1);
    assert.match(output, /@prisma\/orm-unknown has no kind/);
  });

  test('fails on an exception the package no longer needs', () => {
    api('orm-family-sql', ['./runtime: interface Runtime']);
    exceptions([
      { package: '@prisma/orm-family-sql', path: './runtime', names: ['Activity'], reason: 'r' },
    ]);
    const { code, output } = quietly(() => main(root));
    assert.equal(code, 1);
    assert.match(output, /lists Activity on @prisma\/orm-family-sql \.\/runtime/);
  });
});
