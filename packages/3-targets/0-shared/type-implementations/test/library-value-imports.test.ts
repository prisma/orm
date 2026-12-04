import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../../../../../', import.meta.url));
const sharedPackage = 'packages/3-targets/0-shared/type-implementations/';

const VALUE_IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^;'"]*?\sfrom\s+)?['"]@formatjs\/bigdecimal['"]|\bimport\(\s*['"]@formatjs\/bigdecimal['"]\s*\)|\brequire\(\s*['"]@formatjs\/bigdecimal['"]\s*\)/;

function importsTheLibraryAsAValue(source: string): boolean {
  return VALUE_IMPORT.test(source);
}

function trackedTypeScriptFilesNamingTheLibrary(): readonly string[] {
  return execFileSync(
    'git',
    ['grep', '-l', '--fixed-strings', '@formatjs/bigdecimal', '--', '*.ts', '*.mts', '*.tsx'],
    { cwd: repositoryRoot, encoding: 'utf-8' },
  )
    .split('\n')
    .filter((file) => file !== '' && !file.endsWith('.d.ts') && !file.includes('/generated/'));
}

describe('the BigDecimal class every package writes and reads', () => {
  it.each([
    ["import { BigDecimal } from '@formatjs/bigdecimal';", true],
    ["export { BigDecimal } from '@formatjs/bigdecimal';", true],
    ["import * as library from '@formatjs/bigdecimal';", true],
    ["const library = await import('@formatjs/bigdecimal');", true],
    ["import type { BigDecimal } from '@formatjs/bigdecimal';", false],
    ["export type { BigDecimal } from '@formatjs/bigdecimal';", false],
    ["import { BigDecimal } from '@internal/type-implementations/big-decimal';", false],
  ])('reads %s as an import of the library as a value: %s', (source, expected) => {
    expect(importsTheLibraryAsAValue(source)).toBe(expected);
  });

  it(
    'comes only from this package: no other source imports @formatjs/bigdecimal as a value',
    () => {
      const files = trackedTypeScriptFilesNamingTheLibrary();
      const importers = files.filter(
        (file) =>
          !file.startsWith(sharedPackage) &&
          importsTheLibraryAsAValue(readFileSync(`${repositoryRoot}${file}`, 'utf-8')),
      );
      expect({
        checksTheSharedPackage: files.some((file) => file.startsWith(sharedPackage)),
        importers,
      }).toEqual({ checksTheSharedPackage: true, importers: [] });
    },
    timeouts.repositorySearch,
  );
});
