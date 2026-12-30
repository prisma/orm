import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '__virtual__',
  'param-ref-mutator-declaration.ts',
);

const fixture = `
import { PARAM_REF_MUTATOR_BRAND, type ParamRefMutator } from '../../src/exports/runtime';

void PARAM_REF_MUTATOR_BRAND;

export function cloneMutator(mutator: ParamRefMutator) {
  return { ...mutator };
}
`;

function emitDeclarationDiagnostics() {
  const options: ts.CompilerOptions = {
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts'],
    declaration: true,
    emitDeclarationOnly: true,
    skipLibCheck: true,
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile;
  const fileExists = host.fileExists;
  host.readFile = (file) => (file === fixturePath ? fixture : readFile(file));
  host.fileExists = (file) => file === fixturePath || fileExists(file);
  const program = ts.createProgram([fixturePath], options, host);
  const sourceFile = program.getSourceFile(fixturePath);
  if (sourceFile === undefined) throw new Error('fixture not in program');
  let declaration = '';
  const result = program.emit(
    sourceFile,
    (_path, text) => {
      declaration = text;
    },
    undefined,
    true,
  );
  const diagnostics = [...ts.getPreEmitDiagnostics(program, sourceFile), ...result.diagnostics].map(
    (d) => `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`,
  );
  return { diagnostics, declaration };
}

describe('ParamRefMutator declaration emit', () => {
  it('emits declarations without referencing an inaccessible unique symbol', () => {
    const { diagnostics, declaration } = emitDeclarationDiagnostics();
    expect(diagnostics).toEqual([]);
    expect(declaration).toContain('export declare function cloneMutator');
  });
});
