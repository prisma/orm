import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDirectory, 'undefined-filters-diagnostics.virtual.ts');

const calls = [
  'users.where({ name })',
  "users.where({ email: 'a@b.c', name })",
  'users.where(maybeFilter)',
  'users.where(count)',
  "users.where([{ name: 'a' }, { name: 'b' }])",
  'users.with((q) => loginCount && q.where({ loginCount }))',
  "users.with((q) => { q.where({ name: 'a' }); })",
] as const;

const fixture = `
import type { Contract } from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import type { MongoCollection } from '../src/collection';

declare const users: MongoCollection<Contract, 'User'>;
declare const name: string | undefined;
declare const loginCount: number | undefined;
declare const count: number;
declare const maybeFilter: { name: string } | undefined;
${calls.map((call) => `${call};`).join('\n')}
`;

/** The messages of the errors on the line of each call in `calls`. */
function messages(): ReadonlyMap<string, readonly string[]> {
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
  const lines = fixture.split('\n');
  const printed = new Map<string, string[]>();
  for (const diagnostic of program.getSemanticDiagnostics(source)) {
    const { line } = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    const call = lines[line]?.replace(/;$/, '') ?? '';
    printed.set(call, [
      ...(printed.get(call) ?? []),
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    ]);
  }
  return printed;
}

const valueHint =
  'this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more documents; to match documents that have no value, pass null';
const skipHint =
  'return the collection; for a number or an optional boolean, write value !== undefined && …, or value === true && …';

describe('the compile errors for a MongoDB filter that may be lost', () => {
  it(
    'say what to write',
    () => {
      const printed = messages();
      expect([...printed.keys()]).toEqual(calls);
      const contains: Record<(typeof calls)[number], string> = {
        'users.where({ name })': valueHint,
        "users.where({ email: 'a@b.c', name })": valueHint,
        'users.where(maybeFilter)':
          'the filter may be undefined; if it is required, check it before the query; if it is optional, use with(), which then matches more documents',
        'users.where(count)': 'pass a filter object or a filter expression',
        "users.where([{ name: 'a' }, { name: 'b' }])":
          'pass one object; for several conditions use MongoOrExpr.of([...]) or MongoAndExpr.of([...])',
        'users.with((q) => loginCount && q.where({ loginCount }))': skipHint,
        "users.with((q) => { q.where({ name: 'a' }); })": skipHint,
      };
      for (const call of calls) {
        for (const message of printed.get(call) ?? []) {
          expect(message).toContain(contains[call]);
        }
      }
    },
    timeouts.typeScriptCompilation,
  );
});
