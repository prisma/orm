import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const HELPER = pathToFileURL(
  resolve(import.meta.dirname, '../src/import-typescript-module.ts'),
).href;

/**
 * Runs the import in a plain Node process: Vitest loads modules itself, so in this process an
 * import would not show how Node treats the package's `type`.
 */
function importedByNode(path: string): unknown {
  const script = `const { importTypeScriptModule } = await import(${JSON.stringify(HELPER)});
const mod = await importTypeScriptModule(${JSON.stringify(path)});
process.stdout.write(JSON.stringify(mod.default));`;
  return JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf-8' }),
  );
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sql-contract-ts-import-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('importTypeScriptModule', () => {
  it('loads a module with import syntax from a package whose type is commonjs', async () => {
    await writeFile(join(dir, 'package.json'), '{ "type": "commonjs" }\n', 'utf-8');
    await writeFile(join(dir, 'storage.ts'), 'export const tables: number = 1;\n', 'utf-8');
    await writeFile(
      join(dir, 'contract.ts'),
      "import { tables } from './storage.ts';\nexport default { target: 'postgres', tables };\n",
      'utf-8',
    );

    expect(importedByNode(join(dir, 'contract.ts'))).toEqual({ target: 'postgres', tables: 1 });
  });
});
