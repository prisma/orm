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
  'Post.first({ title }, () => {})',
  'Post.firstOrThrow({ title })',
  'Post.prepared.first({ title })',
  "Post.where([{ title: 'a' }, { title: 'b' }])",
  'Post.where({ userId: 1, title, views })',
  'User.where((user) => user.posts.some({ title, views }))',
  'Post.where(maybeFilter)',
  'Post.first(maybeFilter)',
  'Post.firstOrThrow(maybeFilter, () => {})',
  'Post.where(count)',
  'Post.where((post) => title && post.title.eq(title))',
  'Post.first((post) => title && post.title.eq(title))',
  'Post.where((post) => post.views.gte(views))',
  'Post.where((post) => post.title.eq(title))',
  "Post.where((post) => post.views.eq('100'))",
  'Post.where((post) => post.title.like(title))',
  'Post.where((post) => post.title.in([title]))',
  'Post.where((post) => post.title.notIn([title]))',
  'Post.with(optionalFilters({ title, bogus: 1 }))',
  'Post.with(optionalFilters({ views: title }))',
  'Post.with(optionalFilters({ title })).deleteAll()',
  'Post.with(optionalFilters(query))',
  'Post.where(optionalFilters({ title }))',
] as const;

const fixture = `
import { optionalFilters } from '../src/optional-filters';
import { createChainingOrm } from './collection-chaining-fixture';

const { Post, User } = createChainingOrm().plain;
declare const title: string | undefined;
declare const views: number | undefined;
declare const onlyMine: boolean | undefined;
declare const count: number;
declare const maybeFilter: { title: string } | undefined;
declare const query: Record<string, string | undefined>;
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

const callbackHint =
  'the function must return a condition; if the filter is optional, move the test into with()';
const operandHint =
  'if this value may be undefined, check it before the query, or put the whole where inside with()';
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
          'this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more rows; to match rows that have no value, pass null',
        'Post.first({ title })':
          'this value may be undefined; check it before the query; to match rows that have no value, pass null',
        'User.where((user) => user.posts.some({ title }))':
          'this value may be undefined; if it is required, check it before the query; if the condition is optional, put the whole relation condition inside with(), which then matches more rows; to match rows that have no value, pass null',
        'User.where({ id: 1 }).updateFirst({ posts: (posts) => posts.where({ title }).deleteAll() })':
          'this value may be undefined; if it is required, check it before the query; if the filter is optional, call where() only when there is a value, which then writes every related row; to match rows that have no value, pass null',
        'Post.orderBy((post) => post.title.asc()).cursor({ title })':
          'this value may be undefined; if it is required, check it before the query; for the first page, which has no cursor, use with()',
        'Post.with((posts) => { posts.where({ id: 1 }); })': skipHint,
        'Post.with((posts) => views && posts.where({ views }))': skipHint,
        'Post.with((posts) => onlyMine && posts.where({ userId: 1 }))': skipHint,
        'Post.deleteAll()':
          "'this' of type 'CallWhereFirstOrPassAllToWhereForEveryRow & HasNoUniqueFilter & ModelNotReadFromAView'",
        'Post.first({ title }, () => {})':
          'this value may be undefined; check it before the query; to match rows that have no value, pass null',
        'Post.firstOrThrow({ title })':
          'this value may be undefined; check it before the query; to match rows that have no value, pass null',
        'Post.prepared.first({ title })':
          'this value may be undefined; check it before the query; to match rows that have no value, pass null',
        "Post.where([{ title: 'a' }, { title: 'b' }])":
          'pass one object; for several conditions use or(…) in a callback',
        'Post.where({ userId: 1, title, views })':
          'this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more rows; to match rows that have no value, pass null',
        'User.where((user) => user.posts.some({ title, views }))':
          'this value may be undefined; if it is required, check it before the query; if the condition is optional, put the whole relation condition inside with(), which then matches more rows; to match rows that have no value, pass null',
        'Post.where(maybeFilter)':
          'the filter may be undefined; if it is required, check it before the query; if it is optional, use with(), which then matches more rows',
        'Post.first(maybeFilter)':
          'the filter may be undefined; check it before the query, or call first() without an argument to read the first row',
        'Post.firstOrThrow(maybeFilter, () => {})':
          'the filter may be undefined; check it before the query, or call first() without an argument to read the first row',
        'Post.where(count)': 'pass an object or a function',
        'Post.where((post) => title && post.title.eq(title))': callbackHint,
        'Post.first((post) => title && post.title.eq(title))': callbackHint,
        'Post.where((post) => post.views.gte(views))': operandHint,
        'Post.where((post) => post.title.eq(title))': operandHint,
        "Post.where((post) => post.views.eq('100'))": operandHint,
        'Post.where((post) => post.title.like(title))': operandHint,
        'Post.where((post) => post.title.in([title]))': operandHint,
        'Post.where((post) => post.title.notIn([title]))': operandHint,
        'Post.with(optionalFilters({ title, bogus: 1 }))':
          'optionalFilters: bogus is not a field of Post',
        'Post.with(optionalFilters({ views: title }))':
          'optionalFilters: the value of views has the wrong type for Post.views',
        'Post.with(optionalFilters({ title })).deleteAll()':
          "'this' of type 'CallWhereFirstOrPassAllToWhereForEveryRow & HasNoUniqueFilter & ModelNotReadFromAView'",
        'Post.with(optionalFilters(query))':
          'optionalFilters: name the fields you allow, as in const { status, published } = input; optionalFilters({ status, published }); an object with any keys lets the caller filter on every field of the model',
        'Post.where(optionalFilters({ title }))': "is not assignable to type 'WhereCallbackResult<",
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
