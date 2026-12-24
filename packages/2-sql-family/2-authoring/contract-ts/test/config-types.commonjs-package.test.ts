import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { join, resolve } from 'pathe';
import { afterEach, beforeEach, expect, it } from 'vitest';

const CONFIG_TYPES = pathToFileURL(resolve(import.meta.dirname, '../dist/config-types.mjs')).href;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sql-contract-ts-commonjs-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/**
 * Loads the contract through the built package in a plain Node process, as `contract emit`
 * does: Vitest loads modules itself, so in this process it would not show how Node treats the
 * package's `type`.
 */
it('loads a TypeScript contract from a package whose type is commonjs', {
  timeout: timeouts.typeScriptCompilation,
}, async () => {
  await writeFile(join(dir, 'package.json'), '{ "type": "commonjs" }\n', 'utf-8');
  await writeFile(
    join(dir, 'storage.ts'),
    'export const storage: { namespaces: object } = { namespaces: {} };\n',
    'utf-8',
  );
  await writeFile(
    join(dir, 'contract.ts'),
    "import { storage } from './storage.ts';\nexport default { targetFamily: 'sql', target: 'postgres', storage };\n",
    'utf-8',
  );
  const script = `const { typescriptContractFromPath } = await import(${JSON.stringify(CONFIG_TYPES)});
const config = typescriptContractFromPath('./contract.ts', undefined, {
  target: { kind: 'target', id: 'postgres', familyId: 'sql', targetId: 'postgres', version: '0.0.1', defaultNamespaceId: 'public' },
  contractBuilderModule: '@prisma/orm-postgres/contract-builder',
});
const result = await config.source.load({ resolvedInputs: [${JSON.stringify(join(dir, 'contract.ts'))}] });
process.stdout.write(JSON.stringify(result.ok ? { ok: true, value: result.value } : result));`;

  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf-8',
  });

  expect(JSON.parse(output)).toMatchObject({
    ok: true,
    value: { targetFamily: 'sql', target: 'postgres', storage: { namespaces: {} } },
  });
});
