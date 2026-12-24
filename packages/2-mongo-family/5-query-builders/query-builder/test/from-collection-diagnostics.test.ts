import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDirectory, 'from-collection-diagnostics.virtual.ts');

const fixture = `
import type { QueryRoot } from '../src/query';
import type { SharedCollectionContract } from './fixtures/shared-collection-contract';

declare const query: QueryRoot<SharedCollectionContract>;
query.from('animals');
query.from('Owner');
query.from('owner');
query.from('owners').lookup((from) => from('Owner').on((local, foreign) => ({ local: local._id, foreign: foreign._id })).as('owners'));
query.from('owners').lookup((from) => from('animals').on((local, foreign) => ({ local: local._id, foreign: foreign._id })).as('pets'));
`;

function firstMessageOfEachLine(): readonly string[] {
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
  const messages = new Map<number, string>();
  for (const { start = 0, messageText } of program.getSemanticDiagnostics(source)) {
    const { line } = source.getLineAndCharacterOfPosition(start);
    if (!messages.has(line)) {
      messages.set(line, ts.flattenDiagnosticMessageText(messageText, '\n').split('\n')[0] ?? '');
    }
  }
  return [...messages.values()];
}

const sharedCollection =
  'Argument of type \'"animals"\' is not assignable to parameter of type \'"animals" & CollectionStoresSeveralModelsUseTheOrmOrARawCommand<"Cat" | "Dog">\'.';
const noCollection = (name: string) =>
  `Argument of type '"${name}"' is not assignable to parameter of type '"animals" | "owners" | "tasks"'.`;
/** The compiler lists the names of a union in no fixed order. */
const withSortedUnion = (message: string) =>
  message.replace(/"\w+"(?: \| "\w+")+/g, (union) => union.split(' | ').sort().join(' | '));

describe('the first line of the compile error, in from() and inside lookup()', () => {
  it(
    'names the models of a shared collection, and the collections for any other name',
    () => {
      expect(firstMessageOfEachLine().map(withSortedUnion)).toEqual([
        sharedCollection,
        noCollection('Owner'),
        noCollection('owner'),
        noCollection('Owner'),
        sharedCollection,
      ]);
    },
    timeouts.typeScriptCompilation,
  );
});
