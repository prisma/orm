import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { dirname, resolve } from 'pathe';
import ts from 'typescript';
import { expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDirectory, 'relation-error-text.virtual.ts');

/** What the compile error of a call with a mistake has to say: the fields that exist, or the option that doesn't. */
const explanations = {
  "rel.hasMany(Post, { by: 'nope' })": '"id" | "userId"',
  "rel.hasMany(() => Post, { by: 'nope' })": '"id" | "userId"',
  "rel.hasMany(Post, { by: 'nope', localFields: 'id' })": '"id" | "userId"',
  "rel.hasMany(Post, { by: 'userId', localField: 'id' })": "'localField' does not exist",
  "rel.hasOne(Post, { by: 'nope' })": '"id" | "userId"',
  "rel.hasOne(Post, { by: ['userId', 'nope'] })": '"id" | "userId"',
  "rel.manyToMany(Post, { through: Link, from: 'nope', to: 'b' })": '"a" | "b"',
  "rel.manyToMany(Post, { through: Link, from: 'a', to: 'b', targetFields: 'nope' })":
    '"id" | "userId"',
  "rel.belongsTo(Post, { from: 'x', to: 'nope' })": '"id" | "userId"',
  "rel.belongsTo(Post, { from: 'x', to: 'nope', optional: true })": '"id" | "userId"',
} as const;

const fixture = `
import { field, model, rel } from '../src/contract-builder';

const int = { codecId: 'pg/int4@1' } as const;
const Post = model('Post', { fields: { id: field.column(int).id(), userId: field.column(int) } });
const Link = model('Link', { fields: { a: field.column(int), b: field.column(int) } });
${Object.keys(explanations)
  .map((call) => `${call};`)
  .join('\n')}
`;

function messages(): Readonly<Record<string, string>> {
  const configPath = resolve(testDirectory, '../tsconfig.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    { noEmit: true, composite: false, incremental: false, types: [] },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (parsed === undefined) throw new Error('tsconfig.json was not read');
  const host = ts.createCompilerHost(parsed.options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (file) => (file === fixturePath ? fixture : readFile(file));
  host.fileExists = (file) => file === fixturePath || fileExists(file);
  const program = ts.createProgram([fixturePath], parsed.options, host);
  const source = program.getSourceFile(fixturePath);
  if (source === undefined) throw new Error('fixture not in program');
  const lines = fixture.split('\n');
  return Object.fromEntries(
    program.getSemanticDiagnostics(source).map(({ start, messageText }) => {
      const { line } = source.getLineAndCharacterOfPosition(start ?? 0);
      return [
        lines[line]?.replace(/;$/, '') ?? '',
        ts.flattenDiagnosticMessageText(messageText, '\n'),
      ];
    }),
  );
}

it(
  'a mistake in a relation is explained by the fields that exist, not only by the last overload',
  () => {
    expect(messages()).toEqual(
      Object.fromEntries(
        Object.entries(explanations).map(([call, explanation]) => [
          call,
          expect.stringContaining(explanation),
        ]),
      ),
    );
  },
  timeouts.typeScriptCompilation,
);
