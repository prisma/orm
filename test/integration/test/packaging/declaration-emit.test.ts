/**
 * An application that exports a contract written with `defineContract`, or a row read through an emitted contract, and builds with `declaration: true` needs TypeScript to name every type the contract's inferred type mentions. TypeScript names a type only through a module specifier that works from the application, such as an entrypoint the file imports that re-exports the type. Under pnpm's isolated layout the platform packages a facade names as peers are reached from the facade through `.pnpm/…` paths, so a type only they export cannot be named (TS2742), although the application lists them. Each source here imports only facade and extension entrypoints, as an outside application does, and is compiled inside a project that installed the packed packages the way ADR 329 says an application lists them.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicShells, type ShellName } from '@internal/publish-surface/shells';
import { timeouts } from '@repo/test-utils';
import { installShells, type PackedShell, packShell } from '@repo/tsdown/shell-testkit';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const sourcesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'declaration-emit',
  'sources',
);
const emittedPostgisContractDir = join(
  repoRoot,
  'examples',
  'prisma-8-postgis-demo',
  'src',
  'prisma',
);
const sources = readdirSync(sourcesDir)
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

function isShellName(name: string): name is ShellName {
  return publicShells.has(name as ShellName);
}

function publishedManifest(name: ShellName): { peerDependencies?: Record<string, string> } {
  const shell = publicShells.get(name);
  if (shell === undefined) throw new Error(`unknown shell ${name}`);
  return JSON.parse(readFileSync(join(repoRoot, shell.dir, 'package.json'), 'utf8'));
}

/** The published packages the sources import, the `@prisma/orm-*` packages they name as peers, and every other peer with its range. */
function applicationDependencies(): {
  readonly shells: readonly ShellName[];
  readonly registry: Readonly<Record<string, string>>;
} {
  const shells = new Set<ShellName>();
  const registry: Record<string, string> = {};
  const pending: string[] = [];
  for (const source of sources) {
    for (const match of readFileSync(join(sourcesDir, source), 'utf8').matchAll(
      /from '(@prisma\/[^/']+)/g,
    )) {
      pending.push(match[1] ?? '');
    }
  }
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (!isShellName(next)) throw new Error(`a source imports ${next}, which is not published`);
    if (shells.has(next)) continue;
    shells.add(next);
    for (const [peer, range] of Object.entries(publishedManifest(next).peerDependencies ?? {})) {
      if (peer.startsWith('@prisma/orm-')) pending.push(peer);
      else if (peer !== 'typescript') registry[peer] = range;
    }
  }
  return { shells: [...shells].sort(), registry };
}

function declarationErrors(applicationSourcesDir: string, source: string): readonly string[] {
  const fileName = join(applicationSourcesDir, source);
  const program = ts.createProgram([fileName], applicationOptions);
  const sourceFile = program.getSourceFile(fileName);
  const result = program.emit(sourceFile, () => {}, undefined, true);
  const diagnostics = [...ts.getPreEmitDiagnostics(program, sourceFile), ...result.diagnostics];
  return [
    ...new Set(
      diagnostics.map(
        (diagnostic) =>
          `TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`,
      ),
    ),
  ];
}

describe('declaration emit of an exported contract, or of rows read through one, in an application that installed the published packages', () => {
  let scratch: string;
  let applicationSourcesDir: string;

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'orm-declaration-emit-'));
    const { shells, registry } = applicationDependencies();
    const packed: PackedShell[] = shells.map((name) => {
      const shell = publicShells.get(name);
      if (shell === undefined) throw new Error(`unknown shell ${name}`);
      return packShell(join(repoRoot, shell.dir), scratch);
    });
    installShells(scratch, packed, { direct: shells, registryDependencies: registry });

    applicationSourcesDir = join(scratch, 'src');
    mkdirSync(join(applicationSourcesDir, 'emitted'), { recursive: true });
    for (const source of sources) {
      copyFileSync(join(sourcesDir, source), join(applicationSourcesDir, source));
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
      'indexes.ts',
      'mariadb.ts',
      'mixed.ts',
      'mongo.ts',
      'mysql.ts',
      'pgvector.ts',
      'plain.ts',
      'postgis-emitted-row.ts',
      'postgis.ts',
      'sqlite.ts',
    ]);
  });

  it.each(sources)(
    '%s',
    (source) => {
      expect(declarationErrors(applicationSourcesDir, source)).toEqual([]);
    },
    timeouts.typeScriptCompilation,
  );
});
