import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { join, resolve } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importTypeScriptModule, type ModuleHooksHost } from '../src/import-typescript-module';

const HELPER = pathToFileURL(
  resolve(import.meta.dirname, '../src/import-typescript-module.ts'),
).href;

/**
 * Runs `body` in a plain Node process with `importTypeScriptModule` in scope: Vitest loads
 * modules itself, so in this process an import would not show how Node treats a package's `type`.
 */
function inNode(body: string, before = ''): unknown {
  const script = `${before}
const { importTypeScriptModule } = await import(${JSON.stringify(HELPER)});
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
  return JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf-8' }),
  );
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongo-contract-ts-import-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function commonjsPackage(path: string, files: Record<string, string>): Promise<void> {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'package.json'), '{ "type": "commonjs" }\n', 'utf-8');
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(path, name), content, 'utf-8');
  }
}

const p = (path: string) => JSON.stringify(path);

describe('importTypeScriptModule', { timeout: timeouts.typeScriptCompilation }, () => {
  it('loads a module with import syntax from a package whose type is commonjs', async () => {
    await commonjsPackage(dir, {
      'storage.ts': 'export const tables: number = 1;\n',
      'contract.ts':
        "import { tables } from './storage.ts';\nexport default { target: 'mongo', tables };\n",
    });

    expect(
      inNode(`return (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;`),
    ).toEqual({ target: 'mongo', tables: 1 });
  });

  it('loads a module a second contract reaches through a module the first one cached', async () => {
    await commonjsPackage(dir, {
      'late.ts': 'export const value: number = 1;\n',
      'nested.ts':
        "export async function get() {\n  return (await import('./late.ts')).value;\n}\n",
      'shared.ts': "export { get } from './nested.ts';\n",
      'contract-a.ts': "import { get } from './shared.ts';\nexport default { get: typeof get };\n",
      'contract-b.ts':
        "import { get } from './shared.ts';\nexport default { late: await get() };\n",
    });

    expect(
      inNode(`await importTypeScriptModule(${p(join(dir, 'contract-a.ts'))});
return (await importTypeScriptModule(${p(join(dir, 'contract-b.ts'))})).default;`),
    ).toEqual({ late: 1 });
  });

  it('leaves a .cts file the contract imports as CommonJS', async () => {
    await commonjsPackage(dir, {
      'legacy.cts': 'module.exports = { legacy: true };\n',
      'contract.ts': "import legacy from './legacy.cts';\nexport default { legacy };\n",
    });

    expect(
      inNode(`return (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;`),
    ).toEqual({ legacy: { legacy: true } });
  });

  it('imports the module as it is where node:module has no registerHooks, as on Bun', async () => {
    await mkdir(join(dir, 'esm'));
    await writeFile(join(dir, 'esm', 'package.json'), '{ "type": "module" }\n', 'utf-8');
    await writeFile(join(dir, 'esm', 'contract.ts'), "export default { target: 'mongo' };\n");

    expect(
      inNode(
        `return { hooks: typeof (await import('node:module')).default.registerHooks, contract: (await importTypeScriptModule(${p(join(dir, 'esm', 'contract.ts'))})).default };`,
        "delete (await import('node:module')).default.registerHooks;",
      ),
    ).toEqual({ hooks: 'undefined', contract: { target: 'mongo' } });
  });

  it('leaves a CommonJS TypeScript file imported while a contract loads as CommonJS', async () => {
    await commonjsPackage(dir, {
      'unrelated.ts': 'module.exports = { unrelated: true };\n',
      'contract.ts':
        "await new Promise((done) => setTimeout(done, 100));\nexport default { target: 'mongo' };\n",
    });

    expect(
      inNode(`const loading = importTypeScriptModule(${p(join(dir, 'contract.ts'))});
const unrelated = await import(${p(pathToFileURL(join(dir, 'unrelated.ts')).href)});
return { unrelated: unrelated.default, contract: (await loading).default };`),
    ).toEqual({ unrelated: { unrelated: true }, contract: { target: 'mongo' } });
  });

  it('loads two contracts at once', async () => {
    for (const name of ['a', 'b']) {
      await commonjsPackage(join(dir, name), {
        'name.ts': `export const name: string = '${name}';\n`,
        'contract.ts':
          "import { name } from './name.ts';\nawait new Promise((done) => setTimeout(done, 50));\nexport default { name };\n",
      });
    }

    expect(
      inNode(`const loaded = await Promise.all([
  importTypeScriptModule(${p(join(dir, 'a', 'contract.ts'))}),
  importTypeScriptModule(${p(join(dir, 'b', 'contract.ts'))}),
]);
return loaded.map((mod) => mod.default);`),
    ).toEqual([{ name: 'a' }, { name: 'b' }]);
  });

  it('removes its hook when the contract throws', async () => {
    await writeFile(join(dir, 'contract.ts'), "throw new Error('broken contract');\n", 'utf-8');
    const deregister = vi.fn();
    const host = { registerHooks: () => ({ deregister }) } as unknown as ModuleHooksHost;

    await expect(importTypeScriptModule(join(dir, 'contract.ts'), host)).rejects.toThrow(
      'broken contract',
    );
    expect(deregister).toHaveBeenCalledOnce();
  });
});
