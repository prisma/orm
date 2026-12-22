import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { dirname, resolve } from 'pathe';
import ts from 'typescript';
import { expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const files = [
  'undefined-filters.types.test-d.ts',
  'with-unchanged.types.test-d.ts',
  'where-all.types.test-d.ts',
  'create-keys.types.test-d.ts',
  'create-keys-accepted.types.test-d.ts',
  'no-exact-optional/create-keys.types.test-d.ts',
].map((name) => resolve(testDirectory, name));

it(
  'filters and create() accept and refuse the same in an application that does not set exactOptionalPropertyTypes',
  () => {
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
    const program = ts.createProgram(files, {
      ...config.options,
      noEmit: true,
      exactOptionalPropertyTypes: false,
    });
    const errors = files.flatMap((file) =>
      program
        .getSemanticDiagnostics(program.getSourceFile(file))
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    );
    expect(errors).toEqual([]);
  },
  timeouts.typeScriptCompilation * 3,
);
