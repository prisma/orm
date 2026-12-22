import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'pathe';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const testDir = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDir, 'writes-through-a-variant-diagnostics.virtual.ts');

const calls = [
  `tasks.create({ title: 'Export', type: 'feature' });`,
  `tasks.createAll([{ title: 'Export', type: 'feature' }]);`,
  `tasks.createAndCount([{ title: 'Export', type: 'feature' }]);`,
  `tasks.upsert({ create: { title: 'Export', type: 'feature' }, update: { title: 'Export' } });`,
  `projects.create({ name: 'Launch', tasks: (related) => related.create({ title: 'Export', type: 'feature' }) });`,
];

const fixture = `
import type { Collection } from '../src/collection';
import type { Contract } from './fixtures/polymorphism/generated/contract';

declare const tasks: Collection<Contract, 'Task'>;
declare const projects: Collection<Contract, 'Project'>;
${calls.join('\n')}
`;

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

describe('the compile error of a create on a polymorphic model without variant()', () => {
  it('says to call variant(value)', () => {
    const diagnostics = fixtureDiagnostics();
    expect(diagnostics).toHaveLength(calls.length);
    for (const message of diagnostics) {
      expect(message).toContain('so call variant(value) before the create');
      expect(message).not.toContain("Property 'type' is missing");
    }
  });
});
