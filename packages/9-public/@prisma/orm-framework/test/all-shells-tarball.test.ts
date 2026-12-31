import { execFileSync, fork } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicShells } from '@internal/publish-surface/shells';
import {
  bundledSources,
  findInternalImportSpecifiers,
  findInternalNames,
  importSubpaths,
  installShells,
  packShell,
  runInScratch,
} from '@repo/tsdown/shell-testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
const allShells = [...publicShells.keys()];
const uncoveredElsewhere = [
  '@prisma/orm-family-mongo',
  '@prisma/orm-target-mongo',
  '@prisma/orm-target-sqlite',
  '@prisma/orm-sqlite',
  '@prisma/orm-target-mysql',
  '@prisma/orm-mysql',
  '@prisma/orm-target-mariadb',
  '@prisma/orm-mariadb',
  '@prisma/orm-mongo',
  '@prisma/orm-extension-postgis',
  '@prisma/orm-extension-supabase',
  '@prisma/orm-extension-arktype-json',
  '@prisma/orm-extension-middleware-cache',
  '@prisma/orm-postgres-contrib',
];
const targetPackages = [...publicShells]
  .filter(([, shell]) => shell.kind === 'facade')
  .map(([name]) => name);
const namingGeneratedModules: readonly string[] = [
  '@prisma/orm-postgres',
  '@prisma/orm-sqlite',
  '@prisma/orm-mysql',
  '@prisma/orm-mariadb',
  '@prisma/orm-mongo',
];
/** The lists each SQL facade's config exports for a Prisma schema's `requiredCapabilities`; a facade not named here takes a bare path. */
const capabilityListsByFacade: Readonly<Record<string, readonly string[]>> = {
  '@prisma/orm-postgres': ['postgres18', 'postgresDriver'],
  '@prisma/orm-sqlite': ['sqlite3_38', 'sqliteDriver'],
  '@prisma/orm-mysql': ['mysql8_4', 'mysqlDriver'],
  '@prisma/orm-mariadb': ['mariadb10_11', 'mariadbDriver'],
};
const targetPlatformPackages = [...publicShells.keys()].filter((name) =>
  name.startsWith('@prisma/orm-target-'),
);
const COLLECT_DECLARED_MODULES = [
  'const collect = (value, into, seen = new Set()) => {',
  "  if (value === null || typeof value !== 'object' || seen.has(value)) return into;",
  '  seen.add(value);',
  "  if (typeof value.package === 'string' && typeof value.named === 'string') into.push(value.package);",
  '  for (const child of Object.values(value)) collect(child, into, seen);',
  '  return into;',
  '};',
].join('\n');
const extensionPackages = [...publicShells]
  .filter(([, shell]) => shell.kind === 'extension')
  .map(([name]) => name);
const statingTypeModules: readonly string[] = [
  '@prisma/orm-extension-postgis',
  '@prisma/orm-extension-pgvector',
  '@prisma/orm-postgres-contrib',
  '@prisma/orm-extension-arktype-json',
];
const adrExampleNames = [
  '@prisma/orm-framework/contract',
  '@prisma/orm-framework/components',
  '@prisma/orm-framework/psl-parser',
  '@prisma/orm-family-sql/contract',
  '@prisma/orm-family-sql/runtime',
  '@prisma/orm-family-sql/orm-client',
  '@prisma/orm-target-postgres/target/runtime',
  '@prisma/orm-target-postgres/driver',
  '@prisma/orm-target-postgres/driver/runtime',
  '@prisma/orm-toolchain/cli',
  '@prisma/orm-postgres/runtime',
  '@prisma/orm-postgres/family-runtime',
  '@prisma/orm-postgres/components/runtime',
  '@prisma/orm-sqlite/runtime',
  '@prisma/orm-mongo/runtime',
];

describe('all publish shells packed and installed together', () => {
  let scratch: string;

  function installedExports(name: string): Record<string, unknown> {
    const manifest: { exports?: Record<string, unknown> } = JSON.parse(
      readFileSync(join(scratch, 'node_modules', name, 'package.json'), 'utf8'),
    );
    return manifest.exports ?? {};
  }

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'orm-all-shells-smoke-'));
    installShells(
      scratch,
      allShells.map((name) => {
        const shell = publicShells.get(name);
        if (shell === undefined) throw new Error(`unknown shell ${name}`);
        return packShell(join(repoRoot, shell.dir), scratch);
      }),
    );
  });

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('installs every shell', () => {
    for (const name of allShells) {
      expect(existsSync(join(scratch, 'node_modules', name, 'package.json'))).toBe(true);
    }
  });

  it('resolves and imports every entrypoint of the shells not covered by the chain test', () => {
    const imports: string[] = [];
    for (const name of uncoveredElsewhere) {
      const installedDir = join(scratch, 'node_modules', name);
      for (const subpath of importSubpaths(installedDir)) {
        imports.push(`${name}${subpath.slice(1)}`);
      }
    }
    const script = [
      `const specifiers = ${JSON.stringify(imports)};`,
      'for (const specifier of specifiers) {',
      '  await import(specifier);',
      '}',
      "console.log('resolved ' + specifiers.length);",
    ].join('\n');
    expect(runInScratch(scratch, script)).toContain(`resolved ${imports.length}`);
  });

  it('resolves the aggregate entrypoint names promised by ADR 242', () => {
    const script = [
      `const specifiers = ${JSON.stringify(adrExampleNames)};`,
      'for (const specifier of specifiers) {',
      '  const mod = await import(specifier);',
      '  if (Object.keys(mod).length === 0) throw new Error(specifier + " is empty");',
      '}',
      "console.log('adr names ok');",
    ].join('\n');
    expect(runInScratch(scratch, script)).toContain('adr names ok');
  });

  it('ships no unrecorded internal package name in any shell dist', async () => {
    for (const name of allShells) {
      const installedDir = join(scratch, 'node_modules', name);
      expect(await findInternalNames(installedDir)).toEqual([]);
    }
  });

  it('ships no @internal import specifier in any shell dist', async () => {
    for (const name of allShells) {
      const installedDir = join(scratch, 'node_modules', name);
      expect(await findInternalImportSpecifiers(installedDir)).toEqual([]);
    }
  });

  it('fills in the published module base wherever a shell bundles code that reads it', () => {
    const unfilled: string[] = [];
    for (const name of allShells) {
      const distDir = join(scratch, 'node_modules', name, 'dist');
      const builtFiles = readdirSync(distDir, { recursive: true, encoding: 'utf8' }).filter(
        (file) => file.endsWith('.mjs'),
      );
      expect(builtFiles.length, name).toBeGreaterThan(0);
      for (const file of builtFiles) {
        if (
          readFileSync(join(distDir, file), 'utf8').includes('__PRISMA_PUBLISHED_MODULE_BASE__')
        ) {
          unfilled.push(`${name}/dist/${file}`);
        }
      }
    }
    expect(unfilled).toEqual([]);
  });

  it('names only its own published exports as the modules generated files import from', () => {
    const configPackages = targetPackages.filter((name) =>
      Object.hasOwn(installedExports(name), './config'),
    );
    expect(configPackages).toEqual(expect.arrayContaining([...namingGeneratedModules]));
    const script = [
      `const names = ${JSON.stringify(configPackages)};`,
      'const named = {};',
      'for (const name of names) {',
      "  const facade = await import(name + '/config');",
      '  const { defineConfig } = facade;',
      `  const lists = ${JSON.stringify(capabilityListsByFacade)}[name];`,
      '  const entry = (path) => lists === undefined ? path : { path, requiredCapabilities: lists.flatMap((list) => facade[list]) };',
      "  const config = defineConfig({ contract: entry('./prisma/contract.prisma') });",
      '  named[name] = [config.contract?.typesModule ?? null, config.migrations?.module ?? null];',
      '}',
      'console.log(JSON.stringify(named));',
    ].join('\n');
    const named: Record<string, [string | null, string | null]> = JSON.parse(
      runInScratch(scratch, script),
    );

    const problems: string[] = [];
    for (const name of configPackages) {
      const modules = named[name] ?? [null, null];
      if (!namingGeneratedModules.includes(name)) {
        if (modules.some((module) => module !== null)) {
          problems.push(`${name} names ${modules.join(', ')} but is not listed as naming modules`);
        }
        continue;
      }
      const exports = installedExports(name);
      for (const module of modules) {
        if (module?.startsWith('@internal/')) {
          problems.push(`${name} names the private module ${module}`);
        } else if (module === null || !module.startsWith(`${name}/`)) {
          problems.push(`${name} names ${module}, which is not a subpath of ${name}`);
        } else if (!Object.hasOwn(exports, `.${module.slice(name.length)}`)) {
          problems.push(`${name} names ${module}, which ${name} does not export`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('states only its own published exports as the modules its target and adapter types come from', () => {
    const entrypoints = targetPlatformPackages.flatMap((name) =>
      ['./target/control', './adapter/control']
        .filter((subpath) => Object.hasOwn(installedExports(name), subpath))
        .map((subpath) => [name, `${name}${subpath.slice(1)}`]),
    );
    const script = [
      COLLECT_DECLARED_MODULES,
      `const entrypoints = ${JSON.stringify(entrypoints)};`,
      'const stated = {};',
      'for (const [name, specifier] of entrypoints) {',
      '  collect((await import(specifier)).default?.types, (stated[name] ??= []));',
      '}',
      'console.log(JSON.stringify(stated));',
    ].join('\n');
    const stated: Record<string, string[]> = JSON.parse(runInScratch(scratch, script));

    const problems: string[] = [];
    for (const name of targetPlatformPackages) {
      const modules = stated[name] ?? [];
      if (modules.length === 0) problems.push(`${name} states no module for its types`);
      const exports = installedExports(name);
      for (const module of modules) {
        if (!module.startsWith(`${name}/`)) {
          problems.push(`${name} states ${module}, which is not a subpath of ${name}`);
        } else if (!Object.hasOwn(exports, `.${module.slice(name.length)}`)) {
          problems.push(`${name} states ${module}, which ${name} does not export`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('names its own contract-types export in every type declaration of the config its defineConfig returns', () => {
    const script = [
      COLLECT_DECLARED_MODULES,
      `const names = ${JSON.stringify(namingGeneratedModules)};`,
      'const stated = {};',
      'for (const name of names) {',
      "  const facade = await import(name + '/config');",
      '  const { defineConfig } = facade;',
      `  const lists = ${JSON.stringify(capabilityListsByFacade)}[name];`,
      '  const entry = (path) => lists === undefined ? path : { path, requiredCapabilities: lists.flatMap((list) => facade[list]) };',
      "  const config = defineConfig({ contract: entry('./prisma/contract.prisma') });",
      '  stated[name] = collect([config.target.types, config.adapter.types], []);',
      '}',
      'console.log(JSON.stringify(stated));',
    ].join('\n');
    const stated: Record<string, string[]> = JSON.parse(runInScratch(scratch, script));

    const problems: string[] = [];
    for (const name of namingGeneratedModules) {
      const modules = stated[name] ?? [];
      if (modules.length === 0) problems.push(`${name} states no module for its types`);
      for (const module of modules) {
        if (module !== `${name}/contract-types`) problems.push(`${name} states ${module}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('imports its target and adapter types only from its own exports when its control client emits', () => {
    const controlPackages = namingGeneratedModules.filter((name) =>
      Object.hasOwn(installedExports(name), './control'),
    );
    expect(controlPackages.length).toBeGreaterThan(0);
    const script = [
      "import { mkdirSync, writeFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      COLLECT_DECLARED_MODULES,
      `const names = ${JSON.stringify(controlPackages)};`,
      "const model = { '@prisma/orm-mongo': 'model User {\\n  id ObjectId @id @map(\"_id\")\\n}\\n' };",
      'const imported = {};',
      'for (const name of names) {',
      "  const dir = join(process.cwd(), 'emit-' + name.replace(/[@/]/g, '-'));",
      '  mkdirSync(dir, { recursive: true });',
      "  const contract = join(dir, 'contract.prisma');",
      "  writeFileSync(contract, '// use prisma-8\\n\\n' + (model[name] ?? 'model User {\\n  id Int @id\\n}\\n'));",
      "  const facade = await import(name + '/config');",
      '  const { defineConfig } = facade;',
      `  const lists = ${JSON.stringify(capabilityListsByFacade)}[name];`,
      '  const entry = (path) => lists === undefined ? path : { path, requiredCapabilities: lists.flatMap((list) => facade[list]) };',
      '  const config = defineConfig({ contract: entry(contract) });',
      '  const aliases = new Set();',
      '  const walk = (value) => {',
      "    if (value === null || typeof value !== 'object') return;",
      "    if (typeof value.package === 'string' && typeof value.alias === 'string') aliases.add(value.alias);",
      '    for (const child of Object.values(value)) walk(child);',
      '  };',
      '  walk([config.target.types, config.adapter.types]);',
      "  const { createControlClient } = await import(name + '/control').then((control) => ({",
      "    createControlClient: Object.values(control).find((value) => typeof value === 'function'),",
      '  }));',
      '  const emitted = await createControlClient().emit({ contractConfig: config.contract });',
      '  if (!emitted.ok) throw new Error(JSON.stringify(emitted.failure));',
      "  imported[name] = [...emitted.value.contractDts.matchAll(/import type \\{([^}]*)\\} from '([^']+)';/g)]",
      "    .filter(([, names]) => names.split(',').some((each) => aliases.has(each.trim().split(/\\s+as\\s+/).at(-1))))",
      '    .map(([, , module]) => module);',
      '}',
      'console.log(JSON.stringify(imported));',
    ].join('\n');
    const imported: Record<string, string[]> = JSON.parse(runInScratch(scratch, script));

    const problems: string[] = [];
    for (const name of controlPackages) {
      const modules = imported[name] ?? [];
      if (modules.length === 0)
        problems.push(`${name} emitted no import of its target and adapter types`);
      for (const module of modules) {
        if (module !== `${name}/contract-types`)
          problems.push(`${name} emitted an import from ${module}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('emits public imports for a Mongo contract when the project has no package.json', () => {
    const manifest = join(scratch, 'package.json');
    const savedManifest = `${manifest}.saved-for-no-package-json-test`;
    renameSync(manifest, savedManifest);
    try {
      expect(existsSync(manifest)).toBe(false);
      const script = [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "import { join } from 'node:path';",
        "const dir = join(process.cwd(), 'emit-mongo-no-package-json');",
        'mkdirSync(dir, { recursive: true });',
        "const contract = join(dir, 'contract.prisma');",
        'writeFileSync(contract, \'// use prisma-8\\n\\nmodel User {\\n  id ObjectId @id @map("_id")\\n}\\n\');',
        "const { defineConfig } = await import('@prisma/orm-mongo/config');",
        'const config = defineConfig({ contract });',
        "const { createMongoControlClient } = await import('@prisma/orm-mongo/control');",
        'const emitted = await createMongoControlClient().emit({ contractConfig: config.contract });',
        'if (!emitted.ok) throw new Error(JSON.stringify(emitted.failure));',
        "console.log(JSON.stringify([...new Set([...emitted.value.contractDts.matchAll(/from '([^']+)'/g)].map(([, module]) => module))]));",
      ].join('\n');
      const modules: string[] = JSON.parse(runInScratch(scratch, script));
      expect(modules).toEqual(['@prisma/orm-mongo/contract-types']);
    } finally {
      renameSync(savedManifest, manifest);
    }
  });

  it('ships no type declaration naming an @internal module in any built or declaration file', () => {
    const offenders: string[] = [];
    for (const name of allShells) {
      const distDir = join(scratch, 'node_modules', name, 'dist');
      const files = readdirSync(distDir, { recursive: true, encoding: 'utf8' }).filter(
        (file) => file.endsWith('.mjs') || file.endsWith('.d.mts'),
      );
      expect(files.length, name).toBeGreaterThan(0);
      for (const file of files) {
        for (const match of readFileSync(join(distDir, file), 'utf8').matchAll(
          /\bpackage:\s*["'`](@internal\/[^"'`]+)["'`][,;]?\s*(?:readonly\s+)?named:/g,
        )) {
          offenders.push(`${name}/dist/${file}: ${match[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('declares a star export as a value exactly where its built module makes the same star export', () => {
    const starExports = (source: string) =>
      Array.from(
        source.matchAll(/^export (type )?\* (?:as \S+ )?from (["'])([^"']+)\2;?$/gm),
        (match) => ({ typeOnly: match[1] !== undefined, source: match[3] }),
      );
    const offenders: string[] = [];
    let valueStars = 0;
    let typeStars = 0;
    for (const name of allShells) {
      const distDir = join(scratch, 'node_modules', name, 'dist');
      const declarationFiles = readdirSync(distDir, { recursive: true, encoding: 'utf8' }).filter(
        (file) =>
          file.endsWith('.d.mts') && existsSync(join(distDir, file.replace(/\.d\.mts$/, '.mjs'))),
      );
      expect(declarationFiles.length, name).toBeGreaterThan(0);
      for (const file of declarationFiles) {
        const built = new Set(
          starExports(readFileSync(join(distDir, file.replace(/\.d\.mts$/, '.mjs')), 'utf8')).map(
            (star) => star.source,
          ),
        );
        for (const star of starExports(readFileSync(join(distDir, file), 'utf8'))) {
          if (star.typeOnly) typeStars++;
          else valueStars++;
          if (star.typeOnly === built.has(star.source)) {
            offenders.push(`${name}/dist/${file}: ${star.typeOnly ? 'type ' : ''}${star.source}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
    expect(valueStars).toBeGreaterThan(0);
    expect(typeStars).toBeGreaterThan(0);
  });

  it('imports no # module in any built or declaration file that its own package does not declare', () => {
    const offenders: string[] = [];
    for (const name of allShells) {
      const installedDir = join(scratch, 'node_modules', name);
      const manifest: { imports?: Record<string, unknown> } = JSON.parse(
        readFileSync(join(installedDir, 'package.json'), 'utf8'),
      );
      const declared = new Set(Object.keys(manifest.imports ?? {}));
      const distDir = join(installedDir, 'dist');
      const files = readdirSync(distDir, { recursive: true, encoding: 'utf8' }).filter(
        (file) => file.endsWith('.mjs') || file.endsWith('.d.mts'),
      );
      expect(files.length, name).toBeGreaterThan(0);
      for (const file of files) {
        for (const match of readFileSync(join(distDir, file), 'utf8').matchAll(
          /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s*)(["'])(#[^"']+)\1/gm,
        )) {
          if (!declared.has(match[2] ?? '')) offenders.push(`${name}/dist/${file}: ${match[2]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('sends a telemetry event from the sender of the installed toolchain, which it finds through its own import', async () => {
    const installedDir = join(scratch, 'node_modules', '@prisma/orm-toolchain');
    // The specifier the installed commands resolve the sender with, read from their own built code, so a
    // wrong one fails here instead of silently inside the commands' `try`.
    const specifiers = [
      ...readFileSync(join(installedDir, 'dist', 'cli.mjs'), 'utf8').matchAll(
        /import\.meta\.resolve\(\s*(["'])([^"']+)\1\s*\)/g,
      ),
    ].map((match) => match[2]);
    expect(specifiers).toHaveLength(1);
    const probe = join(installedDir, 'dist', 'resolve-telemetry-sender.mjs');
    writeFileSync(probe, `console.log(import.meta.resolve(${JSON.stringify(specifiers[0])}));\n`);
    const senderPath = fileURLToPath(
      execFileSync(process.execPath, [probe], { encoding: 'utf8' }).trim(),
    );
    expect(Object.keys(installedExports('@prisma/orm-toolchain'))).not.toContain(
      './cli-telemetry/sender',
    );

    const received: unknown[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      request.on('end', () => {
        received.push(JSON.parse(body));
        response.end();
      });
    });
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    try {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('no server port');
      await new Promise<void>((resolveSender, reject) => {
        const child = fork(senderPath, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        child.on('error', reject);
        child.on('exit', () => resolveSender());
        child.send({
          installationId: '00000000-0000-4000-8000-000000000001',
          version: '8.0.0',
          command: 'migration new',
          flags: [],
          projectRoot: scratch,
          endpoint: `http://127.0.0.1:${address.port}/events`,
        });
      });
    } finally {
      server.close();
    }

    expect(received).toEqual([expect.objectContaining({ command: 'migration new' })]);
  });

  it('states only its own published exports as the modules extension types come from', () => {
    expect(extensionPackages).toEqual(expect.arrayContaining([...statingTypeModules]));
    const controlEntrypoints = extensionPackages.flatMap((name) =>
      Object.keys(installedExports(name))
        .filter((subpath) => subpath === './control' || subpath.endsWith('/control'))
        .map((subpath) => [name, `${name}${subpath.slice(1)}`]),
    );
    const script = [
      `const entrypoints = ${JSON.stringify(controlEntrypoints)};`,
      'const stated = {};',
      COLLECT_DECLARED_MODULES,
      'for (const [name, specifier] of entrypoints) {',
      '  const descriptor = (await import(specifier)).default;',
      '  collect(descriptor?.types, (stated[name] ??= []));',
      '}',
      'console.log(JSON.stringify(stated));',
    ].join('\n');
    const stated: Record<string, string[]> = JSON.parse(runInScratch(scratch, script));

    const problems: string[] = [];
    for (const name of extensionPackages) {
      const modules = stated[name] ?? [];
      if (!statingTypeModules.includes(name)) {
        if (modules.length > 0) {
          problems.push(
            `${name} states ${modules.join(', ')} but is not listed as stating modules`,
          );
        }
        continue;
      }
      if (modules.length === 0) problems.push(`${name} states no module for its types`);
      const exports = installedExports(name);
      for (const module of modules) {
        if (module.startsWith('@internal/')) {
          problems.push(`${name} states the private module ${module}`);
        } else if (!module.startsWith(`${name}/`)) {
          problems.push(`${name} states ${module}, which is not a subpath of ${name}`);
        } else if (!Object.hasOwn(exports, `.${module.slice(name.length)}`)) {
          problems.push(`${name} states ${module}, which ${name} does not export`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  // The identity rule of ADR 242: an internal module is published from
  // exactly one package. A shell that bundled a module mapped to another
  // shell would ship a second copy of it, and anyone who installs both would
  // have values one copy made that the other does not recognise.
  it('bundles only the internal packages mapped to it', () => {
    const strays: string[] = [];
    for (const name of allShells) {
      const shell = publicShells.get(name);
      if (shell === undefined) throw new Error(`unknown shell ${name}`);
      const owned = shell.packages.map((pkg) => `${pkg.dir}/`);
      const sources = bundledSources(join(scratch, 'node_modules', name));
      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) {
        const path = `packages/${source}`;
        if (!owned.some((dir) => path.startsWith(dir))) strays.push(`${name}: ${path}`);
      }
    }
    expect(strays).toEqual([]);
  });
});
