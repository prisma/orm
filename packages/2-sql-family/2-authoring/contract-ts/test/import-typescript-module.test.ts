import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { dirname, join, resolve } from 'pathe';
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

async function linkedPackage(name: string, files: Record<string, string>): Promise<void> {
  const path = join(dir, 'packages', name);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(dirname(join(path, file)), { recursive: true });
    await writeFile(join(path, file), content, 'utf-8');
  }
  await mkdir(join(dir, 'node_modules'), { recursive: true });
  await symlink(path, join(dir, 'node_modules', name), 'dir');
}

const p = (path: string) => JSON.stringify(path);

describe('importTypeScriptModule', { timeout: timeouts.typeScriptCompilation }, () => {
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

  it('sees edits to a file imported with # and to the TypeScript of a workspace package', async () => {
    await writeFile(
      join(dir, 'package.json'),
      '{ "type": "module", "imports": { "#names": "./names.ts" } }\n',
    );
    await writeFile(join(dir, 'names.ts'), "export const name = 'first';\n");
    await linkedPackage('tables', {
      'package.json': '{ "name": "tables", "type": "module", "exports": "./index.ts" }\n',
      'index.ts': "export const table = 'first';\n",
    });
    await writeFile(
      join(dir, 'contract.ts'),
      "import { name } from '#names';\nimport { table } from 'tables';\nexport default { name, table };\n",
    );

    expect(
      inNode(`const { writeFile } = await import('node:fs/promises');
const load = async () => (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;
const loaded = [await load()];
await writeFile(${p(join(dir, 'names.ts'))}, "export const name = 'second';");
loaded.push(await load());
await writeFile(${p(join(dir, 'packages/tables/index.ts'))}, "export const table = 'second';");
loaded.push(await load());
return loaded;`),
    ).toEqual([
      { name: 'first', table: 'first' },
      { name: 'second', table: 'first' },
      { name: 'second', table: 'second' },
    ]);
  });

  it('shares every module with a plain import on the first load, and one with a CommonJS file', async () => {
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(dir, 'column.ts'), 'export const column = {};\n');
    await writeFile(join(dir, 'legacy.cts'), "exports.column = require('./column.ts').column;\n");
    await writeFile(
      join(dir, 'contract.ts'),
      "import { column } from './column.ts';\nimport legacy from './legacy.cts';\nexport default { sameColumn: legacy.column === column, url: import.meta.url };\n",
    );

    expect(
      inNode(`const loaded = await importTypeScriptModule(${p(join(dir, 'contract.ts'))});
const imported = await import(${p(pathToFileURL(join(dir, 'contract.ts')).href)});
return { ...loaded.default, sameModule: loaded === imported };`),
    ).toEqual({
      sameColumn: true,
      url: pathToFileURL(join(dir, 'contract.ts')).href,
      sameModule: true,
    });
  });

  it.each([
    { name: 'a .cjs file', broken: 'broken.cjs', specifier: './broken.cjs' },
    { name: 'a .cts file', broken: 'broken.cts', specifier: './broken.cts' },
    {
      name: 'a file that a .cjs file requires',
      broken: 'broken.cjs',
      specifier: './outer.cjs',
    },
    {
      name: 'an installed commonjs package',
      broken: 'node_modules/broken/index.js',
      specifier: 'broken',
    },
  ])('rejects while $name throws, and loads once it is repaired', async ({ broken, specifier }) => {
    await mkdir(join(dir, 'node_modules/broken'), { recursive: true });
    await writeFile(join(dir, 'node_modules/broken/package.json'), '{ "type": "commonjs" }\n');
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(dir, 'outer.cjs'), "module.exports = require('./broken.cjs');\n");
    await writeFile(join(dir, broken), "throw new Error('broken');\n");
    await writeFile(
      join(dir, 'contract.ts'),
      `import value from '${specifier}';\nexport default { value };\n`,
    );

    expect(
      inNode(`const { writeFile } = await import('node:fs/promises');
const load = async () => {
  const loaded = await importTypeScriptModule(${p(join(dir, 'contract.ts'))}).then((mod) => mod.default, (error) => error.message);
  await new Promise((done) => setTimeout(done, 20));
  return loaded;
};
const loaded = [await load(), await load()];
await writeFile(${p(join(dir, broken))}, "module.exports = 'repaired';");
return [...loaded, await load()];`),
    ).toEqual(['broken', 'broken', { value: 'repaired' }]);
  });

  it('rejects when two packages import a CommonJS package that throws, one after the other', async () => {
    for (const name of ['first', 'second']) {
      await mkdir(join(dir, 'node_modules', name), { recursive: true });
      await writeFile(
        join(dir, 'node_modules', name, 'package.json'),
        '{ "type": "module", "exports": "./index.js" }\n',
      );
      await writeFile(
        join(dir, 'node_modules', name, 'index.js'),
        "export { default } from 'broken';\n",
      );
      await writeFile(join(dir, `${name}.ts`), `export { default } from '${name}';\n`);
    }
    await mkdir(join(dir, 'node_modules/broken'));
    await writeFile(join(dir, 'node_modules/broken/package.json'), '{ "type": "commonjs" }\n');
    await writeFile(join(dir, 'node_modules/broken/index.js'), "throw new Error('broken');\n");

    expect(
      inNode(`const load = async (path) => {
  const loaded = await importTypeScriptModule(path).then(() => 'loaded', (error) => error.message);
  await new Promise((done) => setTimeout(done, 20));
  return loaded;
};
return [await load(${p(join(dir, 'first.ts'))}), await load(${p(join(dir, 'second.ts'))})];`),
    ).toEqual(['broken', 'broken']);
  });

  it('keeps one copy of a CommonJS file, so an edit to it needs a new process', async () => {
    await writeFile(join(dir, 'names.cts'), "module.exports = { name: 'first' };\n");
    await writeFile(
      join(dir, 'contract.ts'),
      "import names from './names.cts';\nexport default { names };\n",
    );

    expect(
      inNode(`const { writeFile } = await import('node:fs/promises');
const load = async () => (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;
const first = await load();
await writeFile(${p(join(dir, 'names.cts'))}, "module.exports = { name: 'second' };");
const second = await load();
return { names: second.names, same: first.names === second.names };`),
    ).toEqual({ names: { name: 'first' }, same: true });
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

  it('loads an ES module package without a type once', async () => {
    const path = join(dir, 'node_modules/typeless');
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'package.json'), '{}\n');
    await writeFile(
      join(path, 'index.js'),
      'globalThis.evaluated = (globalThis.evaluated ?? 0) + 1;\nexport class Shared {}\n',
    );
    await writeFile(
      join(dir, 'contract.ts'),
      "import { Shared } from 'typeless';\nexport default { Shared };\n",
    );

    expect(
      inNode(`const load = async () => (await importTypeScriptModule(${p(join(dir, 'contract.ts'))})).default;
const [first, second] = [await load(), await load()];
return { evaluated: globalThis.evaluated, reloaded: first !== second, same: first.Shared === second.Shared };`),
    ).toEqual({ evaluated: 1, reloaded: true, same: true });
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

  it('names the real file in the stack of an error a contract throws, of its cause and of the errors it collects', async () => {
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    const thrower = join(dir, 'thrower.ts');
    await writeFile(
      thrower,
      "const cause = new Error('cause');\nconst collected = new Error('collected');\nthrow new AggregateError([collected], 'broken contract', { cause });\n",
    );
    await writeFile(join(dir, 'contract.ts'), "import './thrower.ts';\nexport default {};\n");

    expect(
      inNode(`const load = () => importTypeScriptModule(${p(join(dir, 'contract.ts'))}).catch((error) => error);
await load();
const error = await load();
return [error, error.cause, ...error.errors].map(({ message, stack }) => ({ message, at: stack.split('\\n')[1].trim() }));`),
    ).toEqual([
      { message: 'broken contract', at: `at ${pathToFileURL(thrower).href}:3:7` },
      { message: 'cause', at: `at ${pathToFileURL(thrower).href}:1:15` },
      { message: 'collected', at: `at ${pathToFileURL(thrower).href}:2:19` },
    ]);
  });

  it('names the real file when the contract has a syntax error', async () => {
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    const contract = join(dir, 'contract.ts');
    await writeFile(contract, 'export const = 1;\n');

    expect(
      inNode(
        `const load = () => importTypeScriptModule(${p(contract)}).catch((error) => error.stack.split('\\n')[0]);
await load();
return load();`,
      ),
    ).toBe(`${pathToFileURL(contract).href}:1`);
  });

  it('gives the contract its own path in import.meta', async () => {
    const contract = join(dir, 'contract.ts');
    await writeFile(
      contract,
      "import { fileURLToPath } from 'node:url';\nexport default [import.meta.filename, fileURLToPath(import.meta.url)];\n",
    );

    expect(
      inNode(`await importTypeScriptModule(${p(contract)});
return (await importTypeScriptModule(${p(contract)})).default;`),
    ).toEqual([contract, contract]);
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

  it('loads a TypeScript file of a commonjs package that a package cached by an earlier load imports', async () => {
    await linkedPackage('late', {
      'package.json': '{ "name": "late", "type": "commonjs", "exports": "./index.mjs" }\n',
      'index.mjs':
        "export async function get() {\n  return (await import('./late.ts')).value;\n}\n",
      'late.ts': 'export const value: number = 1;\n',
    });
    await commonjsPackage(dir, {
      'contract-a.ts': "import { get } from 'late';\nexport default { get: typeof get };\n",
      'contract-b.ts': "import { get } from 'late';\nexport default { late: await get() };\n",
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

  it('sees an edit to the contract file on Node without registerHooks, which only stands in for Bun', async () => {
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
