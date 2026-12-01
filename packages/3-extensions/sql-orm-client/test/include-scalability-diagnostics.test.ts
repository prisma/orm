import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { dirname, resolve } from 'pathe';
import ts from 'typescript';
import { expect, it } from 'vitest';

const testDir = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDir, 'include-wide-contract.virtual.ts');

function fixtureSource(modelCount: number): string {
  const children = Array.from({ length: modelCount }, (_, index) => `Child${index}`);
  return `
import { int4Column } from '@internal/adapter-postgres/column-types';
import { defineContract, field, model, rel } from './contract-builder';
import type { Collection } from '../src/collection';
import type { CollectionRowOf } from '../src/collection-types';
import { expectTypeOf } from 'vitest';
const ParentBase = model('Parent', { fields: { id: field.column(int4Column).id() } });
${children
  .map(
    (name) => `
const ${name} = model('${name}', {
  fields: { id: field.column(int4Column).id(), parentId: field.column(int4Column) },
  relations: { parent: rel.belongsTo(ParentBase, { from: 'parentId', to: 'id' }) },
});
`,
  )
  .join('\n')}
const Parent = ParentBase.relations({
${children.map((name) => `${name}: rel.hasMany(() => ${name}, { by: 'parentId' })`).join(',\n')}
});
const contract = defineContract({ models: { Parent, ${children.join(', ')} } });
declare const collection: Collection<typeof contract, 'Child0'>;
const query = collection.select('id').include('parent', (parent) =>
  parent.select('id').include('Child0', (child) => child.select('id'))
);
expectTypeOf<CollectionRowOf<typeof query>>().toEqualTypeOf<{
  id: number;
  parent: { id: number; Child0: { id: number }[] } | null;
}>();
const rows = await query.all();
expectTypeOf(rows).toEqualTypeOf<{
  id: number;
  parent: { id: number; Child0: { id: number }[] } | null;
}[]>();
const filteredRows = await collection.where({ id: 1 }).select('id').limit(1).all();
expectTypeOf(filteredRows).toEqualTypeOf<{ id: number }[]>();
declare const parents: Collection<typeof contract, 'Parent'>;
const parentRows = await parents.where({ id: 1 }).select('id').limit(1).all();
expectTypeOf(parentRows).toEqualTypeOf<{ id: number }[]>();
// @ts-expect-error a unique criterion exposes only single-row terminals
parents.whereUnique({ id: 1 }).all();
`;
}

function fixtureDiagnostics(): string[] {
  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(testDir, '../tsconfig.json'),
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
  const fixture = fixtureSource(512);
  host.readFile = (file) => (file === fixturePath ? fixture : readFile(file));
  host.fileExists = (file) => file === fixturePath || fileExists(file);
  const program = ts.createProgram([fixturePath], options, host);
  const source = program.getSourceFile(fixturePath);
  if (source === undefined) throw new Error('fixture not in program');
  return [
    ...program.getSyntacticDiagnostics(source),
    ...program.getSemanticDiagnostics(source),
  ].map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
}

it(
  'checks nested refinements and read terminals on a contract with hundreds of related models',
  () => {
    expect(fixtureDiagnostics()).toEqual([]);
  },
  timeouts.largeContractTypeScriptCompilation,
);
