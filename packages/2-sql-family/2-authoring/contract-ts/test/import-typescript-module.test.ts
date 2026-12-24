import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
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
  dir = await realpath(await mkdtemp(join(tmpdir(), 'sql-contract-ts-import-')));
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

describe('importTypeScriptModule', () => {
  it('sees edits to the contract and to the TypeScript files it imports, on every load', async () => {
    await writeFile(join(dir, 'tables.ts'), "export { users } from './users.mts';\n");
    await writeFile(join(dir, 'users.mts'), "export const users: string = 'first';\n");
    await writeFile(
      join(dir, 'contract.ts'),
      "import { users } from './tables.ts';\nexport default { name: 'first', users };\n",
    );

    expect(
      inNode(`const { readFile, writeFile } = await import('node:fs/promises');
const edit = async (path, from, to) => writeFile(path, (await readFile(path, 'utf-8')).replace(from, to));
const load = async () => (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;
const loaded = [await load()];
await edit(${p(join(dir, 'contract.ts'))}, 'first', 'second');
loaded.push(await load());
await edit(${p(join(dir, 'users.mts'))}, 'first', 'second');
loaded.push(await load());
await edit(${p(join(dir, 'users.mts'))}, 'second', 'third');
loaded.push(await load());
return loaded;`),
    ).toEqual([
      { name: 'first', users: 'first' },
      { name: 'second', users: 'first' },
      { name: 'second', users: 'second' },
      { name: 'second', users: 'third' },
    ]);
  });

  it('sees edits to a JavaScript or JSON file of the project, and shares one copy of each file within a load', async () => {
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(dir, 'names.json'), '{ "users": "first" }\n');
    await writeFile(join(dir, 'column.ts'), 'export const column = {};\n');
    await writeFile(
      join(dir, 'tables.js'),
      "import names from './names.json' with { type: 'json' };\nimport { column } from './column.ts';\nexport const tables = { names, column };\n",
    );
    await writeFile(
      join(dir, 'contract.ts'),
      "import { column } from './column.ts';\nimport { tables } from './tables.js';\nexport default { users: tables.names.users, sameColumn: tables.column === column };\n",
    );

    expect(
      inNode(`const { writeFile } = await import('node:fs/promises');
const load = async () => (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;
const first = await load();
await writeFile(${p(join(dir, 'names.json'))}, '{ "users": "second" }');
return [first, await load()];`),
    ).toEqual([
      { users: 'first', sameColumn: true },
      { users: 'second', sameColumn: true },
    ]);
  });

  it('loads packages once, installed or linked from the workspace', async () => {
    const evaluated = (name: string) =>
      `globalThis.evaluated = [...(globalThis.evaluated ?? []), '${name}'];\nexport class Shared {}\n`;
    const packages = [
      [join(dir, 'node_modules/installed'), 'installed'],
      [join(dir, 'packages/linked/dist'), 'linked'],
    ] as const;
    for (const [path, name] of packages) {
      await mkdir(path, { recursive: true });
      await writeFile(
        join(path, 'package.json'),
        `{ "name": "${name}", "type": "module", "exports": "./index.mjs" }\n`,
      );
      await writeFile(join(path, 'index.mjs'), evaluated(name));
    }
    await symlink(join(dir, 'packages/linked/dist'), join(dir, 'node_modules/linked'), 'dir');
    await writeFile(
      join(dir, 'contract.ts'),
      "import { Shared as Installed } from 'installed';\nimport { Shared as Linked } from 'linked';\nexport default { Installed, Linked };\n",
    );

    expect(
      inNode(`const load = async () => (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;
const [first, second] = [await load(), await load()];
return {
  evaluated: globalThis.evaluated,
  reloaded: first !== second,
  same: first.Installed === second.Installed && first.Linked === second.Linked,
};`),
    ).toEqual({ evaluated: ['installed', 'linked'], reloaded: true, same: true });
  });

  it('names the real file in the stack of an error a contract throws, and of its cause', async () => {
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    const thrower = join(dir, 'thrower.ts');
    await writeFile(
      thrower,
      "const cause = new Error('cause');\nthrow new Error('broken contract', { cause });\n",
    );
    await writeFile(join(dir, 'contract.ts'), "import './thrower.ts';\nexport default {};\n");

    expect(
      inNode(`const load = () => importTypeScriptModule(${p(join(dir, 'contract.ts'))}).catch((error) => error);
await load();
const error = await load();
return [error, error.cause].map(({ message, stack }) => ({ message, at: stack.split('\\n')[1].trim() }));`),
    ).toEqual([
      { message: 'broken contract', at: `at ${pathToFileURL(thrower).href}:2:7` },
      { message: 'cause', at: `at ${pathToFileURL(thrower).href}:1:15` },
    ]);
  });

  it('names the real file when the contract has a syntax error', async () => {
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    const contract = join(dir, 'contract.ts');
    await writeFile(contract, 'export const = 1;\n');

    expect(
      inNode(
        `return importTypeScriptModule(${p(contract)}).catch((error) => error.stack.split('\\n')[0]);`,
      ),
    ).toBe(`${pathToFileURL(contract).href}:1`);
  });

  it('gives the contract its own path in import.meta', async () => {
    const contract = join(dir, 'contract.ts');
    await writeFile(
      contract,
      "import { fileURLToPath } from 'node:url';\nexport default [import.meta.filename, fileURLToPath(import.meta.url)];\n",
    );

    expect(inNode(`return (await importTypeScriptModule(${p(contract)})).default;`)).toEqual([
      contract,
      contract,
    ]);
  });

  it('loads a module with import syntax from a package whose type is commonjs', async () => {
    await commonjsPackage(dir, {
      'storage.ts': 'export const tables: number = 1;\n',
      'contract.ts':
        "import { tables } from './storage.ts';\nexport default { target: 'postgres', tables };\n",
    });

    expect(
      inNode(`return (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;`),
    ).toEqual({ target: 'postgres', tables: 1 });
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
    await writeFile(join(dir, 'esm', 'contract.ts'), "export default { target: 'postgres' };\n");

    expect(
      inNode(
        `return { hooks: typeof (await import('node:module')).default.registerHooks, contract: (await importTypeScriptModule(${p(join(dir, 'esm', 'contract.ts'))})).default };`,
        "delete (await import('node:module')).default.registerHooks;",
      ),
    ).toEqual({ hooks: 'undefined', contract: { target: 'postgres' } });
  });

  it('sees an edit to the contract file where node:module has no registerHooks', async () => {
    const contract = join(dir, 'contract.ts');
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    await writeFile(contract, "export default 'first';\n");

    expect(
      inNode(
        `const { writeFile } = await import('node:fs/promises');
const load = async () => (await importTypeScriptModule(${p(contract)})).default;
const first = await load();
await writeFile(${p(contract)}, "export default 'second';");
return [first, await load()];`,
        "delete (await import('node:module')).default.registerHooks;",
      ),
    ).toEqual(['first', 'second']);
  });

  it('leaves a CommonJS TypeScript file imported while a contract loads as CommonJS', async () => {
    await commonjsPackage(dir, {
      'unrelated.ts': 'module.exports = { unrelated: true };\n',
      'contract.ts':
        "await new Promise((done) => setTimeout(done, 100));\nexport default { target: 'postgres' };\n",
    });

    expect(
      inNode(`const loading = importTypeScriptModule(${p(join(dir, 'contract.ts'))});
const unrelated = await import(${p(pathToFileURL(join(dir, 'unrelated.ts')).href)});
return { unrelated: unrelated.default, contract: (await loading).default };`),
    ).toEqual({ unrelated: { unrelated: true }, contract: { target: 'postgres' } });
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
