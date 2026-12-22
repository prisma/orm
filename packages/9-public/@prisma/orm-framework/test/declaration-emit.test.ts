/**
 * An application that exports a contract written with `defineContract`, a row read through an emitted contract, or a value taken from an open set of values (ADR 341), and builds with `declaration: true` needs TypeScript to name every type the contract's inferred type mentions. TypeScript names a type only through a module specifier that works from the application, such as an entrypoint the file imports that re-exports the type. Under pnpm's isolated layout the platform packages a facade names as peers are reached from the facade through `.pnpm/…` paths, so a type only they export cannot be named (TS2742), although the application lists them. Each source here imports only facade and extension entrypoints, as an outside application does, and is compiled inside a project that installed the packed packages the way ADR 329 says an application lists them.
 *
 * An emit without errors can still lose a pack's query operations. So each file in `readers/` calls an operation of each pack through the declaration emitted for the source it is named after. An extension with operations adds itself to `sources/extension-packs.ts` and `readers/extension-packs.ts`.
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { publicShells, type ShellName } from '@internal/publish-surface/shells';
import { installShells, type PackedShell, packShell } from '@repo/tsdown/shell-testkit';
import { dirname, join } from 'pathe';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(testDir, '..', '..', '..', '..', '..');
const sourcesDir = join(testDir, 'fixtures', 'declaration-emit', 'sources');
const readersDir = join(testDir, 'fixtures', 'declaration-emit', 'readers');
const indexTypeExtensionDir = join(testDir, 'fixtures', 'declaration-emit', 'index-type-extension');
const emittedPostgisContractDir = join(repoRoot, 'examples/prisma-8-postgis-demo/src/prisma');
const sources = readdirSync(sourcesDir)
  .filter((name) => name.endsWith('.ts'))
  .sort();

const readers = readdirSync(readersDir)
  .filter((name) => name.endsWith('.ts'))
  .sort();

const applicationOptions: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  exactOptionalPropertyTypes: true,
  declaration: true,
  emitDeclarationOnly: true,
  skipLibCheck: true,
  resolveJsonModule: true,
  types: [],
};

interface PublishedManifest {
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>;
}

function shellNamed(name: string, importedBy: string): ShellName {
  const shell = publicShells.get(name as ShellName);
  if (shell === undefined) throw new Error(`${importedBy} imports ${name}, which is not published`);
  return name as ShellName;
}

/** The `@prisma/*` packages a file imports, in any form TypeScript reads: an import or export declaration, a side-effect import, an `import('…')` type or a dynamic import. */
function importedPackages(text: string): string[] {
  return ts
    .preProcessFile(text, true, true)
    .importedFiles.map((file) => file.fileName)
    .filter((specifier) => specifier.startsWith('@prisma/'))
    .map((specifier) => specifier.split('/').slice(0, 2).join('/'));
}

function platformImports(text: string): string[] {
  return importedPackages(text).filter(
    (name) => publicShells.get(name as ShellName)?.kind === 'platform',
  );
}

const applicationFiles: readonly { readonly name: string; readonly path: string }[] = [
  ...sources.map((name) => ({ name, path: join(sourcesDir, name) })),
  ...readers.map((name) => ({ name: `readers/${name}`, path: join(readersDir, name) })),
  { name: 'emitted/contract.d.ts', path: join(emittedPostgisContractDir, 'contract.d.ts') },
];

function publishedManifest(packed: PackedShell): PublishedManifest {
  return JSON.parse(
    execFileSync('tar', ['-xzOf', packed.tarball, 'package/package.json'], { encoding: 'utf8' }),
  );
}

/**
 * Packs the published packages the sources import and the `@prisma/orm-*` packages they name as peers, and collects the other peers an application lists. An optional peer is left out, as `init` leaves it out, and so is the engine, which the `prisma` package brings (ADR 329).
 */
function packApplicationDependencies(outDir: string): {
  readonly packed: readonly PackedShell[];
  readonly registry: Readonly<Record<string, string>>;
} {
  const packed = new Map<ShellName, PackedShell>();
  const registry: Record<string, string> = {};
  const pending: ShellName[] = [];
  for (const file of applicationFiles) {
    const text = readFileSync(file.path, 'utf8');
    const refused = platformImports(text);
    if (refused.length > 0) {
      throw new Error(
        `${file.name} imports the platform packages ${refused.join(', ')}; an application imports only facades and extensions (ADR 329)`,
      );
    }
    for (const imported of importedPackages(text)) {
      pending.push(shellNamed(imported, file.name));
    }
  }
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (packed.has(next)) continue;
    const shell = publicShells.get(next);
    if (shell === undefined) throw new Error(`unknown shell ${next}`);
    const tarball = packShell(join(repoRoot, shell.dir), outDir);
    packed.set(next, tarball);
    const manifest = publishedManifest(tarball);
    for (const [peer, range] of Object.entries(manifest.peerDependencies ?? {})) {
      if (peer.startsWith('@prisma/orm-')) pending.push(shellNamed(peer, next));
      else if (manifest.peerDependenciesMeta?.[peer]?.optional === true) continue;
      else if (peer !== '@prisma/cli-engine') registry[peer] = range;
    }
  }
  return {
    packed: [...packed.values()].sort((a, b) => a.name.localeCompare(b.name)),
    registry,
  };
}

/** Packs a stand-in for an extension published outside this repository whose packs contribute data types, codecs and index types, as ParadeDB's does. Its manifest is written here because a `package.json` under `packages/` would make it a workspace package. */
function packIndexTypeExtension(outDir: string): PackedShell {
  const packageDir = join(outDir, 'index-type-extension');
  mkdirSync(packageDir);
  for (const file of ['pack.mjs', 'pack.d.mts']) {
    copyFileSync(join(indexTypeExtensionDir, file), join(packageDir, file));
  }
  const manifest = {
    name: 'declaration-emit-index-type-extension',
    version: '0.0.0',
    type: 'module',
    exports: { './pack': { types: './pack.d.mts', default: './pack.mjs' } },
    peerDependencies: { '@prisma/orm-family-sql': '*', '@prisma/orm-framework': '*' },
  };
  writeFileSync(join(packageDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return packShell(packageDir, outDir);
}

function messagesOf(diagnostics: readonly ts.Diagnostic[]): readonly string[] {
  return [
    ...new Set(
      diagnostics.map(
        (diagnostic) =>
          `TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`,
      ),
    ),
  ];
}

function emitDeclaration(
  applicationSourcesDir: string,
  source: string,
): { readonly errors: readonly string[]; readonly declaration: string } {
  const fileName = join(applicationSourcesDir, source);
  const program = ts.createProgram([fileName], applicationOptions);
  const sourceFile = program.getSourceFile(fileName);
  let declaration = '';
  const result = program.emit(
    sourceFile,
    (_path, text) => {
      declaration = text;
    },
    undefined,
    true,
  );
  return {
    errors: messagesOf([...ts.getPreEmitDiagnostics(program, sourceFile), ...result.diagnostics]),
    declaration,
  };
}

function readerErrors(applicationSourcesDir: string, reader: string): readonly string[] {
  const fileName = join(applicationSourcesDir, 'readers', reader);
  const program = ts.createProgram([fileName], {
    ...applicationOptions,
    declaration: false,
    emitDeclarationOnly: false,
    noEmit: true,
  });
  return messagesOf(ts.getPreEmitDiagnostics(program, program.getSourceFile(fileName)));
}

describe('declaration emit of an exported contract, of rows read through one, or of values taken from an open set of values, in an application that installed the published packages', () => {
  let scratch: string;
  let applicationSourcesDir: string;
  let listed: { readonly packages: readonly string[]; readonly registry: Record<string, string> };

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'orm-declaration-emit-'));
    const { packed: shells, registry } = packApplicationDependencies(scratch);
    const packed = [...shells, packIndexTypeExtension(scratch)];
    installShells(scratch, packed, {
      registryDependencies: registry,
      npmrc: ['node-linker=isolated'],
    });
    listed = { packages: packed.map((shell) => shell.name), registry: { ...registry } };

    applicationSourcesDir = join(scratch, 'src');
    mkdirSync(join(applicationSourcesDir, 'emitted'), { recursive: true });
    for (const source of sources) {
      copyFileSync(join(sourcesDir, source), join(applicationSourcesDir, source));
    }
    mkdirSync(join(applicationSourcesDir, 'declared'));
    mkdirSync(join(applicationSourcesDir, 'readers'));
    for (const reader of readers) {
      copyFileSync(join(readersDir, reader), join(applicationSourcesDir, 'readers', reader));
    }
    for (const file of ['contract.d.ts', 'contract.json']) {
      copyFileSync(
        join(emittedPostgisContractDir, file),
        join(applicationSourcesDir, 'emitted', file),
      );
    }
  });

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('has a source per contract shape and database', () => {
    expect(sources).toEqual([
      'citext.ts',
      'decimal-rows.ts',
      'extension-packs.ts',
      'index-type-mariadb.ts',
      'index-type-mysql.ts',
      'index-type-postgres.ts',
      'index-type-sqlite.ts',
      'indexes.ts',
      'mariadb.ts',
      'mixed.ts',
      'mongo.ts',
      'mysql.ts',
      'open-set-column-default.ts',
      'open-set-geometry.ts',
      'open-set-inline-strings.ts',
      'open-set-through-runtime.ts',
      'pgvector.ts',
      'plain.ts',
      'postgis-emitted-row.ts',
      'postgis.ts',
      'sqlite.ts',
    ]);
  });

  it('lists the facades, the extensions, their platform packages and their other peers', () => {
    expect(listed).toEqual({
      packages: [
        '@prisma/orm-extension-pgvector',
        '@prisma/orm-extension-postgis',
        '@prisma/orm-family-mongo',
        '@prisma/orm-family-sql',
        '@prisma/orm-framework',
        '@prisma/orm-mariadb',
        '@prisma/orm-mongo',
        '@prisma/orm-mysql',
        '@prisma/orm-postgres',
        '@prisma/orm-postgres-contrib',
        '@prisma/orm-sqlite',
        '@prisma/orm-target-mariadb',
        '@prisma/orm-target-mongo',
        '@prisma/orm-target-mysql',
        '@prisma/orm-target-postgres',
        '@prisma/orm-target-sqlite',
        '@prisma/orm-toolchain',
        'declaration-emit-index-type-extension',
      ],
      registry: {
        '@types/pg': expect.any(String),
        mongodb: expect.any(String),
        pg: expect.any(String),
        'temporal-polyfill': expect.any(String),
      },
    });
  });

  it('refuses an application file that imports a platform package, in any import form', () => {
    const planted = [
      "import '@prisma/orm-target-postgres/target/pack';",
      'type C = import("@prisma/orm-framework/contract/types").Contract;',
      "export const types = () => import('@prisma/orm-family-sql/contract/types');",
      "import type { ContractInput } from '@prisma/orm-postgres/contract-builder';",
    ].join('\n');
    expect(platformImports(planted)).toEqual([
      '@prisma/orm-target-postgres',
      '@prisma/orm-framework',
      '@prisma/orm-family-sql',
    ]);
  });

  it("installs with pnpm's isolated layout", () => {
    expect(readFileSync(join(scratch, 'node_modules', '.modules.yaml'), 'utf8')).toMatch(
      /nodeLinker: isolated/,
    );
  });

  it.each(sources)('%s', (source) => {
    expect(emitDeclaration(applicationSourcesDir, source).errors).toEqual([]);
  });

  it('has a reader for each contract that composes several packs with operations', () => {
    expect(readers).toEqual(['extension-packs.ts', 'mixed.ts']);
  });

  it.each(readers)("reads each pack's operations back from the declaration of %s", (reader) => {
    writeFileSync(
      join(applicationSourcesDir, 'declared', reader.replace(/\.ts$/, '.d.ts')),
      emitDeclaration(applicationSourcesDir, reader).declaration,
    );
    expect(readerErrors(applicationSourcesDir, reader)).toEqual([]);
  });
});
