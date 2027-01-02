/**
 * `vite` is not a peer of the published toolchain: pnpm resolves an optional peer once per workspace package, so a peer that differs between packages installs a separate copy of the toolchain for each. The plugin's declarations must therefore not import `vite`.
 */
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { dirname, join } from 'pathe';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');

function emittedDeclarations(): ReadonlyMap<string, string> {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    join(packageDir, 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (parsed === undefined) throw new Error('could not read tsconfig.json');
  const program = ts.createProgram({
    rootNames: [join(packageDir, 'src/exports/index.ts')],
    options: { ...parsed.options, noEmit: false, emitDeclarationOnly: true, declarationMap: false },
  });
  const declarations = new Map<string, string>();
  const result = program.emit(undefined, (fileName, text) => {
    declarations.set(fileName, text);
  });
  expect(result.diagnostics).toEqual([]);
  return declarations;
}

describe('plugin declarations', () => {
  it('import nothing from vite', { timeout: timeouts.typeScriptCompilation }, () => {
    const declarations = emittedDeclarations();
    const viteImports = [...declarations].flatMap(([fileName, text]) =>
      ts
        .preProcessFile(text, true, true)
        .importedFiles.map((file) => file.fileName)
        .filter((specifier) => specifier === 'vite' || specifier.startsWith('vite/'))
        .map((specifier) => `${fileName}: ${specifier}`),
    );

    expect(declarations.size).toBeGreaterThan(0);
    expect(viteImports).toEqual([]);
  });
});
