import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDirectory, 'undefined-filters-diagnostics.virtual.ts');

const calls = [
  'users.where({ name })',
  "users.where({ email: 'a@b.c', name })",
  'users.where({ name, loginCount })',
  'users.where(maybeFilter)',
  'users.where(count)',
  "users.where([{ name: 'a' }, { name: 'b' }])",
  'users.with((q) => loginCount && q.where({ loginCount }))',
  "users.with((q) => { q.where({ name: 'a' }); })",
] as const;

const contractPath = resolve(
  testDirectory,
  '../../../1-foundation/mongo-contract/test/fixtures/orm-contract',
);
const collectionPath = resolve(testDirectory, '../src/collection');

const fixture = `
import type { Contract } from ${JSON.stringify(contractPath)};
import type { MongoCollection } from ${JSON.stringify(collectionPath)};

declare const users: MongoCollection<Contract, 'User'>;
declare const name: string | undefined;
declare const loginCount: number | undefined;
declare const count: number;
declare const maybeFilter: { name: string } | undefined;
${calls.map((call) => `${call};`).join('\n')}
`;

function callOnLine(line: number): string {
  return fixture.split('\n')[line]?.replace(/;$/, '') ?? '';
}

/** The messages TypeScript 5.9 prints for the errors on the line of each call in `calls`. */
function messagesOnTypeScript5(): ReadonlyMap<string, readonly string[]> {
  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(testDirectory, '../tsconfig.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (!config) throw new Error('tsconfig.json could not be read');
  const options = { ...config.options, noEmit: true };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (file) => (file === fixturePath ? fixture : readFile(file));
  host.fileExists = (file) => file === fixturePath || fileExists(file);
  const program = ts.createProgram([fixturePath], options, host);
  const source = program.getSourceFile(fixturePath);
  if (source === undefined) throw new Error('fixture not in program');
  const printed = new Map<string, string[]>();
  for (const diagnostic of program.getSemanticDiagnostics(source)) {
    const { line } = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    const call = callOnLine(line);
    printed.set(call, [
      ...(printed.get(call) ?? []),
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    ]);
  }
  return printed;
}

/** The messages TypeScript 7 prints, from its `tsc`, which has no stable compiler API. */
function messagesOnTypeScript7(): ReadonlyMap<string, readonly string[]> {
  const tsc = join(
    dirname(createRequire(import.meta.url).resolve('typescript-7/package.json')),
    'bin',
    'tsc',
  );
  const project = mkdtempSync(join(tmpdir(), 'mongo-undefined-filters-'));
  try {
    const fixtureFile = join(project, 'fixture.ts');
    writeFileSync(fixtureFile, fixture);
    writeFileSync(
      join(project, 'tsconfig.json'),
      JSON.stringify({
        extends: resolve(testDirectory, '../tsconfig.json'),
        compilerOptions: { noEmit: true, rootDir: '/', types: [] },
        include: [],
        files: [fixtureFile],
      }),
    );
    const { stdout, stderr, status, error } = spawnSync(
      process.execPath,
      [tsc, '-p', project, '--pretty', 'false'],
      { encoding: 'utf8', timeout: timeouts.typeScriptCompilation },
    );
    // tsc exits with 1 or 2 when it reports errors, which every call in the fixture has.
    if (error !== undefined || (status !== 1 && status !== 2)) {
      throw new Error(
        `TypeScript 7 exited with ${status ?? 'no status'}${error ? ` (${error.message})` : ''}:\n${stderr}\n${stdout}`,
      );
    }
    const errors = new Map<string, string[][]>();
    let current: string[] = [];
    for (const line of stdout.split('\n')) {
      const start = /fixture\.ts\((\d+),\d+\): error TS\d+: (.*)$/.exec(line);
      if (start) {
        const call = callOnLine(Number(start[1]) - 1);
        current = [start[2] ?? ''];
        errors.set(call, [...(errors.get(call) ?? []), current]);
      } else if (line.startsWith(' ')) {
        current.push(line.trim());
      }
    }
    return new Map(
      [...errors].map(([call, lines]) => [call, lines.map((message) => message.join('\n'))]),
    );
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

const valueHint =
  'this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more documents; to match documents that have no value, pass null';
const skipHint =
  'return the collection; for a number or an optional boolean, write value !== undefined && …, or value === true && …';

const contains: Record<(typeof calls)[number], string> = {
  'users.where({ name })': valueHint,
  "users.where({ email: 'a@b.c', name })": valueHint,
  'users.where({ name, loginCount })': valueHint,
  'users.where(maybeFilter)':
    'the filter may be undefined; if it is required, check it before the query; if it is optional, use with(), which then matches more documents',
  'users.where(count)': 'pass a filter object or a filter expression',
  "users.where([{ name: 'a' }, { name: 'b' }])":
    'pass one object; for several conditions use MongoOrExpr.of([...]) or MongoAndExpr.of([...])',
  'users.with((q) => loginCount && q.where({ loginCount }))': skipHint,
  "users.with((q) => { q.where({ name: 'a' }); })": skipHint,
};

describe('the compile errors for a MongoDB filter that may be lost', () => {
  for (const [compiler, messages] of [
    ['5.9', messagesOnTypeScript5],
    ['7.0', messagesOnTypeScript7],
  ] as const) {
    it(
      `say what to write, on TypeScript ${compiler}`,
      () => {
        const printed = messages();
        expect([...printed.keys()]).toEqual(calls);
        for (const call of calls) {
          for (const message of printed.get(call) ?? []) {
            expect(message, call).toContain(contains[call]);
          }
        }
      },
      timeouts.typeScriptCompilation,
    );
  }
});
