import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { dirname, resolve } from 'pathe';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDirectory, 'undefined-filters-diagnostics.virtual.ts');

const calls = [
  'Post.where({ title })',
  'Post.first({ title })',
  'User.where((user) => user.posts.some({ title }))',
  'User.where({ id: 1 }).updateFirst({ posts: (posts) => posts.where({ title }).deleteAll() })',
  'Post.orderBy((post) => post.title.asc()).cursor({ title })',
  'Post.with((posts) => { posts.where({ id: 1 }); })',
  'Post.with((posts) => views && posts.where({ views }))',
  'Post.with((posts) => onlyMine && posts.where({ userId: 1 }))',
  'Post.deleteAll()',
  'Post.where({ id: 1 }).everyRow()',
  'Post.first({ title }, () => {})',
  'Post.firstOrThrow({ title })',
  'Post.prepared.first({ title })',
  "Post.where([{ title: 'a' }, { title: 'b' }])",
] as const;

const fixture = `
import { createChainingOrm } from './collection-chaining-fixture';

const { Post, User } = createChainingOrm().plain;
declare const title: string | undefined;
declare const views: number | undefined;
declare const onlyMine: boolean | undefined;
${calls.map((call) => `${call};`).join('\n')}
`;

/** The whole message of each call in `calls`. */
function messages(): ReadonlyMap<string, string> {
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
  return new Map(
    program.getSemanticDiagnostics(source).map((diagnostic) => {
      const { line } = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
      return [
        lines[line]?.replace(/;$/, '') ?? '',
        ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      ];
    }),
  );
}

const skipHint =
  'return the collection; for a number or an optional boolean, write value !== undefined && …, or value === true && …';

describe('the compile errors for a filter that may be lost', () => {
  it(
    'say what to write',
    () => {
      const printed = messages();
      expect([...printed.keys()]).toEqual(calls);
      const contains: Record<(typeof calls)[number], string> = {
        'Post.where({ title })':
          'this value may be undefined; check it first, use with() if the filter is optional, or pass null for no value',
        'Post.first({ title })':
          'this value may be undefined; check it first, or pass null for no value',
        'User.where((user) => user.posts.some({ title }))':
          'this value may be undefined; check it first, put the whole relation condition inside with() if it is optional, or pass null for no value',
        'User.where({ id: 1 }).updateFirst({ posts: (posts) => posts.where({ title }).deleteAll() })':
          'this value may be undefined; check it first, call where() only when there is a value, or pass null for no value',
        'Post.orderBy((post) => post.title.asc()).cursor({ title })':
          'this value may be undefined; check it first, or use with() if the cursor is optional',
        'Post.with((posts) => { posts.where({ id: 1 }); })': skipHint,
        'Post.with((posts) => views && posts.where({ views }))': skipHint,
        'Post.with((posts) => onlyMine && posts.where({ userId: 1 }))': skipHint,
        'Post.deleteAll()': "'this' of type 'CallWhereOrEveryRowFirst & HasNoUniqueFilter'",
        'Post.where({ id: 1 }).everyRow()':
          'this collection already has a filter; remove everyRow()',
        'Post.first({ title }, () => {})':
          'this value may be undefined; check it first, or pass null for no value',
        'Post.firstOrThrow({ title })':
          'this value may be undefined; check it first, or pass null for no value',
        'Post.prepared.first({ title })':
          'this value may be undefined; check it first, or pass null for no value',
        "Post.where([{ title: 'a' }, { title: 'b' }])":
          'pass one object; for several conditions use or(…) in a callback',
      };
      for (const call of calls) {
        expect(printed.get(call)).toContain(contains[call]);
      }
    },
    timeouts.typeScriptCompilation,
  );
});
