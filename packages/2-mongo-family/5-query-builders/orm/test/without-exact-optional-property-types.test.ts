import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import ts from 'typescript';
import { expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const files = [resolve(testDirectory, 'undefined-filters.types.test-d.ts')];

it(
  'where and with refuse undefined in an application that does not set exactOptionalPropertyTypes',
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
  timeouts.typeScriptCompilation * 2,
);
