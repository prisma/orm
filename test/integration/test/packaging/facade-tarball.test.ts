import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { publicShells, type ShellName } from '@internal/publish-surface/shells';
import { createDevDatabase, startRecordingProxy, timeouts, withClient } from '@repo/test-utils';
import {
  bundledSources,
  findInternalImportSpecifiers,
  findInternalNames,
  importSubpaths,
  installShells,
  type PackedShell,
  packShell,
  runInScratch,
} from '@repo/tsdown/shell-testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const facade = '@prisma/orm-postgres';
const platform: ShellName[] = [
  '@prisma/orm-framework',
  '@prisma/orm-toolchain',
  '@prisma/orm-family-sql',
  '@prisma/orm-target-postgres',
];

function pack(scratch: string, names: readonly ShellName[]): PackedShell[] {
  return names.map((name) => {
    const shell = publicShells.get(name);
    if (shell === undefined) throw new Error(`unknown shell ${name}`);
    return packShell(join(repoRoot, shell.dir), scratch);
  });
}

describe('an application that lists the Postgres facade and its platform shells', () => {
  let scratch: string;
  let installedDir: string;

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'orm-postgres-facade-'));
    installShells(scratch, pack(scratch, [facade, ...platform]), { direct: [facade, ...platform] });
    installedDir = join(scratch, 'node_modules', '@prisma', 'orm-postgres');
  });

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('resolves and imports every facade entrypoint', () => {
    const subpaths = importSubpaths(installedDir);
    // The surfaces an application reaches for by hand, as opposed to the ones
    // only generated files name. An application imports these from the
    // facade, so a missing name here is one it has to reach into a platform
    // shell for (ADR 242).
    expect(subpaths).toEqual(
      expect.arrayContaining([
        './orm-client',
        './builder/runtime',
        './family-runtime',
        './family/control',
        './contract-types',
        './vite-plugin-contract-emit',
      ]),
    );
    const script = [
      `const subpaths = ${JSON.stringify(subpaths)};`,
      'for (const subpath of subpaths) {',
      `  await import('${facade}' + subpath.slice(1));`,
      '}',
      `console.log('resolved ' + subpaths.length);`,
    ].join('\n');
    expect(runInScratch(scratch, script)).toContain(`resolved ${subpaths.length}`);
  });

  it('names its own published modules in the config its defineConfig returns', () => {
    const script = [
      `const { defineConfig, postgres18, postgresDriver } = await import('${facade}/config');`,
      "const config = defineConfig({ contract: { path: './prisma/contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] } });",
      'console.log(JSON.stringify([config.contract.typesModule, config.migrations.module]));',
    ].join('\n');
    expect(JSON.parse(runInScratch(scratch, script))).toEqual([
      '@prisma/orm-postgres/contract-types',
      '@prisma/orm-postgres/migration',
    ]);
  });

  it('resolves each platform shell it names as a peer to the copy the application lists', () => {
    const script = [
      "import { strict as assert } from 'node:assert';",
      "import { createRequire } from 'node:module';",
      `const fromFacade = createRequire(import.meta.resolve('${facade}/package.json'));`,
      'const fromApplication = createRequire(import.meta.url);',
      `const shells = ${JSON.stringify(platform)};`,
      'for (const shell of shells) {',
      '  const manifest = shell + "/package.json";',
      '  assert.equal(fromFacade.resolve(manifest), fromApplication.resolve(manifest), shell);',
      '}',
      `console.log('platform ok');`,
    ].join('\n');
    expect(runInScratch(scratch, script)).toContain('platform ok');
  });

  it('puts no prisma-next command on PATH — the unified prisma CLI is the only binary', () => {
    // The published surface is bin-less (the facade forwards no launcher);
    // the unified `prisma` CLI imports the orm command family from
    // @prisma/orm-toolchain/cli instead.
    expect(existsSync(join(scratch, 'node_modules', '.bin', 'prisma-next'))).toBe(false);
  });

  it('installs the catalog-backed Node types required by pg declarations without a helper override', () => {
    const workspaceYaml = readFileSync(join(scratch, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspaceYaml).not.toContain('"@types/node"');
    const output = runInScratch(
      scratch,
      [
        "import { createRequire } from 'node:module';",
        `const require = createRequire(import.meta.resolve('${facade}/package.json'));`,
        "const manifest = require('@types/node/package.json');",
        "console.log(JSON.stringify({ version: manifest.version, undiciTypes: manifest.dependencies?.['undici-types'] }));",
      ].join('\n'),
    );
    expect(JSON.parse(output)).toEqual({ version: '26.1.2', undiciTypes: '~8.3.0' });
  });

  it(
    'sends the BEGIN of an ORM write together with its first statement, which three of the packages have to agree on',
    async () => {
      const database = await createDevDatabase();
      await withClient(database.connectionString, (client) =>
        client.query(
          'CREATE TABLE packed_order (id int PRIMARY KEY); CREATE TABLE packed_item (id int PRIMARY KEY, "orderId" int NOT NULL REFERENCES packed_order)',
        ),
      );
      const proxy = await startRecordingProxy(database.connectionString);
      const app = join(scratch, 'nested-create.mjs');
      writeFileSync(
        app,
        `
        import { defineContract, field, model, postgres18, postgresDriver, rel } from '${facade}/contract-builder';
        import postgres from '${facade}/runtime';
        const int = () => field.column({ codecId: 'pg/int4@1' });
        const ItemBase = model('Item', { fields: { id: int().id(), orderId: int() } });
        const Order = model('Order', { fields: { id: int().id() } })
          .relations({ items: rel.hasMany(ItemBase, { by: 'orderId' }) })
          .sql({ table: 'packed_order' });
        const Item = ItemBase.sql({ table: 'packed_item' });
        const contract = defineContract({
          requiredCapabilities: [...postgres18, ...postgresDriver],
          models: { Order, Item },
        });
        const db = postgres({ contract, url: process.argv[2], verifyContractSignature: false });
        for (const id of [1, 2]) {
          await db.orm.public.Order.create({ id, items: (items) => items.create([{ id }]) });
        }
        console.log(JSON.stringify(await db.orm.public.Item.select('id').all()));
        await db.close();
        `,
      );
      try {
        const { stdout } = await promisify(execFile)(process.execPath, [app, proxy.url], {
          cwd: scratch,
        });

        expect(JSON.parse(stdout)).toEqual([{ id: 1 }, { id: 2 }]);
        expect(proxy.sent()).toEqual([
          'BEGIN',
          'INSERT',
          'INSERT',
          'COMMIT',
          'BEGIN+INSERT',
          'INSERT',
          'COMMIT',
          'SELECT',
        ]);
      } finally {
        await proxy.close();
        await database.close();
      }
    },
    timeouts.spinUpPpgDev,
  );

  it('bundles only its own wiring code', () => {
    const sources = bundledSources(installedDir);
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source).toMatch(/^3-targets\/postgres\/9-facade\//);
    }
  });

  it('ships no unrecorded internal package name in dist', async () => {
    expect(await findInternalNames(installedDir)).toEqual([]);
  });

  it('ships no @internal import specifier in dist', async () => {
    expect(await findInternalImportSpecifiers(installedDir)).toEqual([]);
  });
});

describe('the Postgres facade alongside its platform shells', () => {
  let scratch: string;

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'orm-postgres-identity-'));
    installShells(scratch, pack(scratch, [facade, ...platform]));
  });

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('shares one module instance across every facade to shell boundary', () => {
    const script = `
      import { strict as assert } from 'node:assert';
      const facadeComponents = await import('${facade}/components/runtime');
      const frameworkComponents = await import('@prisma/orm-framework/components/runtime');
      assert.equal(facadeComponents.AsyncIterableResult, frameworkComponents.AsyncIterableResult);

      const facadeRuntime = await import('${facade}/family-runtime');
      const familyShell = await import('@prisma/orm-family-sql/runtime');
      assert.equal(facadeRuntime.delegatingRuntime, familyShell.delegatingRuntime);

      const facadeAdapter = await import('${facade}/adapter/column-types');
      const targetAdapter = await import('@prisma/orm-target-postgres/adapter/column-types');
      assert.equal(facadeAdapter.textColumn, targetAdapter.textColumn);

      const facadeTarget = await import('${facade}/target');
      const targetPack = await import('@prisma/orm-target-postgres/target/pack');
      assert.equal(facadeTarget.default, targetPack.default);
      console.log('identity ok');
    `;
    expect(runInScratch(scratch, script)).toContain('identity ok');
  });

  it('reaches the ORM client only through the SQL family shell', () => {
    const facadeSources = bundledSources(join(scratch, 'node_modules', '@prisma', 'orm-postgres'));
    expect(facadeSources.filter((s) => s.includes('sql-orm-client'))).toEqual([]);
    const script = `
      import { strict as assert } from 'node:assert';
      const { orm } = await import('@prisma/orm-family-sql/orm-client');
      assert.equal(typeof orm, 'function');
      console.log('orm-client ok');
    `;
    expect(runInScratch(scratch, script)).toContain('orm-client ok');
  });

  // The entrypoints an application reaches for by hand. Each has to be the
  // same module the platform shell publishes, not a second copy: the ORM
  // client's collection registry, the runtime's middleware chain and the
  // family's IR classes are all compared by reference.
  it('shares one module instance for every hand-reached surface', () => {
    const script = `
      import { strict as assert } from 'node:assert';
      const pairs = [
        ['orm-client', '@prisma/orm-family-sql/orm-client', 'orm'],
        ['builder/runtime', '@prisma/orm-family-sql/builder/runtime', 'sql'],
        ['family-runtime', '@prisma/orm-family-sql/runtime', 'withTransaction'],
        ['runtime', '@prisma/orm-family-sql/relational-core/expression', 'param'],
        ['runtime', '@prisma/orm-framework/utils/structured-error', 'isStructuredError'],
        ['family/control', '@prisma/orm-family-sql/family/control', 'default'],
        ['components/runtime', '@prisma/orm-framework/components/runtime', 'AsyncIterableResult'],
      ];
      for (const [subpath, platform, name] of pairs) {
        const viaFacade = await import('@prisma/orm-postgres/' + subpath);
        const viaPlatform = await import(platform);
        assert.equal(typeof viaFacade[name], typeof viaPlatform[name], subpath);
        assert.equal(viaFacade[name], viaPlatform[name], subpath);
      }
      console.log('forwarded identity ok');
    `;
    expect(runInScratch(scratch, script)).toContain('forwarded identity ok');
  });
});
