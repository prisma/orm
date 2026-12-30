import { globSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { join, relative } from 'pathe';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { releases, samplesDir } from './stored-samples';

const compilerOptions: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.Preserve,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  exactOptionalPropertyTypes: true,
  noUncheckedIndexedAccess: true,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
  noEmit: true,
  // With it, TypeScript would report nothing in the saved `contract.d.ts` files.
  skipLibCheck: false,
  types: ['node'],
};

describe.each(releases)('the types and code %s wrote', (release) => {
  it('compile: contract.d.ts, migration.ts, and an application that uses them', {
    timeout: timeouts.typeScriptCompilation,
  }, () => {
    const files = globSync(join(samplesDir, release, '**/*.ts')).sort();
    const program = ts.createProgram(files, compilerOptions);
    const problems = files.flatMap((file) => {
      const source = program.getSourceFile(file);
      if (source === undefined) return [`${file} is not in the program`];
      return [
        ...program.getSyntacticDiagnostics(source),
        ...program.getSemanticDiagnostics(source),
      ].map(
        ({ start = 0, messageText }) =>
          `${relative(samplesDir, file)}:${source.getLineAndCharacterOfPosition(start).line + 1} ${ts.flattenDiagnosticMessageText(messageText, '\n')}`,
      );
    });

    expect(problems).toEqual([]);
    for (const kind of ['contract.d.ts', 'migration.ts', 'application.ts']) {
      expect(files.filter((file) => file.endsWith(`/${kind}`))).not.toEqual([]);
    }
  });
});
