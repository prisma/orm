import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { excludedSubpaths, publicShells } from '../src/shells';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

function manifestName(dir: string): string {
  const manifest: unknown = JSON.parse(readFileSync(join(repoRoot, dir, 'package.json'), 'utf8'));
  if (typeof manifest !== 'object' || manifest === null || !('name' in manifest)) {
    throw new Error(`${dir}/package.json has no name`);
  }
  const { name } = manifest;
  if (typeof name !== 'string') throw new Error(`${dir}/package.json name is not a string`);
  return name;
}

describe('publicShells', () => {
  it('declares the package name each mapped directory actually has', () => {
    const drifted = [...publicShells.values()]
      .flatMap((shell) => shell.packages)
      .filter((pkg) => manifestName(pkg.dir) !== pkg.name)
      .map((pkg) => `${pkg.dir}: declared ${pkg.name}, manifest ${manifestName(pkg.dir)}`);

    expect(drifted).toEqual([]);
  });

  it('maps each internal package into exactly one shell', () => {
    const owners = new Map<string, string[]>();
    for (const [shellName, shell] of publicShells) {
      for (const pkg of shell.packages) {
        owners.set(pkg.name, [...(owners.get(pkg.name) ?? []), shellName]);
      }
    }
    const duplicated = [...owners].filter(([, shells]) => shells.length > 1);

    expect(duplicated).toEqual([]);
  });

  it('re-exports only packages another shell publishes', () => {
    const published = new Set(
      [...publicShells.values()].flatMap((shell) => shell.packages.map((pkg) => pkg.name)),
    );
    const dangling = [...publicShells.values()]
      .flatMap((shell) => shell.reexports ?? [])
      .map((reexport) => reexport.package)
      .filter((name) => !published.has(name));

    expect(dangling).toEqual([]);
  });

  // `kind` decides which shells emitted code may name, so it has to track the
  // shells rather than record what they happened to be on the day it was
  // written. These two pin it to the naming rule and to the structure that
  // rule stands for.
  it('classifies each shell the way its name says', () => {
    const expectedKind = (name: string) => {
      if (name.startsWith('@prisma/orm-extension-') || name === '@prisma/orm-postgres-contrib') {
        return 'extension';
      }
      return /^@prisma\/orm-(framework|toolchain|family-|target-)/.test(name)
        ? 'platform'
        : 'facade';
    };

    for (const [name, shell] of publicShells) {
      expect(`${name}: ${shell.kind}`).toBe(`${name}: ${expectedKind(name)}`);
    }
  });

  it('declares only subpaths the mapped package actually exports', () => {
    const dangling = [...publicShells.values()]
      .flatMap((shell) => shell.packages)
      .filter((pkg) => pkg.subpaths !== undefined)
      .flatMap((pkg) => {
        const manifest: unknown = JSON.parse(
          readFileSync(join(repoRoot, pkg.dir, 'package.json'), 'utf8'),
        );
        const exported = new Set(
          Object.keys((manifest as { exports?: Record<string, unknown> }).exports ?? {}).map(
            (subpath) => subpath.replace(/^\.\//, ''),
          ),
        );
        // A package with no root export publishes its synthesized aggregate as '.'.
        if (pkg.entry !== '') exported.add('.');
        return (pkg.subpaths ?? [])
          .filter((subpath) => !exported.has(subpath))
          .map((subpath) => `${pkg.name}: ${subpath}`);
      });

    expect(dangling).toEqual([]);
  });

  it('decides for every subpath a framework, SQL family, PostgreSQL target or toolchain package exports whether it is published', () => {
    const shells = [
      '@prisma/orm-framework',
      '@prisma/orm-family-sql',
      '@prisma/orm-target-postgres',
      '@prisma/orm-toolchain',
    ] as const;
    const undecided = shells
      .flatMap((shell) => publicShells.get(shell)?.packages ?? [])
      .flatMap((pkg) => {
        const manifest: unknown = JSON.parse(
          readFileSync(join(repoRoot, pkg.dir, 'package.json'), 'utf8'),
        );
        const exported = Object.keys(
          (manifest as { exports?: Record<string, unknown> }).exports ?? {},
        ).filter(
          (subpath) =>
            subpath !== './package.json' &&
            !excludedSubpaths.some((pattern) => pattern.test(subpath)),
        );
        const decidable = exported.map((subpath) => (subpath === '.' ? '.' : subpath.slice(2)));
        if (pkg.subpaths === undefined) return [`${pkg.name}: lists no subpaths`];
        const unpublished = Object.keys(pkg.unpublished ?? {});
        return [
          ...decidable
            .filter((subpath) => !pkg.subpaths?.includes(subpath) && !unpublished.includes(subpath))
            .map(
              (subpath) =>
                `${pkg.name}: ${subpath} is neither published nor recorded as unpublished`,
            ),
          ...unpublished
            .filter((subpath) => pkg.subpaths?.includes(subpath) || !decidable.includes(subpath))
            .map(
              (subpath) =>
                `${pkg.name}: ${subpath} is recorded as unpublished but is published or not exported`,
            ),
          ...Object.entries(pkg.unpublished ?? {})
            .filter(([, reason]) => reason.trim() === '')
            .map(
              ([subpath]) => `${pkg.name}: ${subpath} is recorded as unpublished with no reason`,
            ),
        ];
      });

    expect(undecided).toEqual([]);
  });

  it('publishes each contrib module only through its per-plane entrypoints', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(
        join(repoRoot, 'packages/9-public/@prisma/orm-postgres-contrib', 'package.json'),
        'utf8',
      ),
    );

    expect(Object.keys((manifest as { exports?: Record<string, unknown> }).exports ?? {})).toEqual([
      './citext/codec-types',
      './citext/column-types',
      './citext/control',
      './citext/pack',
      './citext/runtime',
      './cube/codec-types',
      './cube/column-types',
      './cube/control',
      './cube/operation-types',
      './cube/pack',
      './cube/runtime',
      './fuzzystrmatch/control',
      './fuzzystrmatch/operation-types',
      './fuzzystrmatch/pack',
      './fuzzystrmatch/runtime',
      './hstore/codec-types',
      './hstore/column-types',
      './hstore/control',
      './hstore/operation-types',
      './hstore/pack',
      './hstore/runtime',
      './ltree/codec-types',
      './ltree/column-types',
      './ltree/control',
      './ltree/operation-types',
      './ltree/pack',
      './ltree/runtime',
      './pg_trgm/control',
      './pg_trgm/operation-types',
      './pg_trgm/pack',
      './pg_trgm/runtime',
      './pgcrypto/control',
      './pgcrypto/operation-types',
      './pgcrypto/pack',
      './pgcrypto/runtime',
      './unaccent/control',
      './unaccent/operation-types',
      './unaccent/pack',
      './unaccent/runtime',
      './package.json',
    ]);
  });

  it('publishes the Prisma schema sources only through the entrypoints applications import', () => {
    const published = (shellDir: string, pattern: RegExp): string[] => {
      const manifest: unknown = JSON.parse(
        readFileSync(join(repoRoot, shellDir, 'package.json'), 'utf8'),
      );
      return Object.keys((manifest as { exports?: Record<string, unknown> }).exports ?? {}).filter(
        (subpath) => pattern.test(subpath),
      );
    };

    expect(published('packages/9-public/@prisma/orm-family-sql', /contract-(psl|prisma7)/)).toEqual(
      ['./contract-prisma7/provider', './contract-psl/map-names', './contract-psl/provider'],
    );
    expect(published('packages/9-public/@prisma/orm-target-postgres', /prisma7/)).toEqual([
      './target/prisma7-binding',
    ]);
    expect(published('packages/9-public/@prisma/orm-postgres', /prisma7/)).toEqual([]);
    expect(published('packages/9-public/@prisma/orm-family-mongo', /contract-prisma6/)).toEqual([
      './contract-prisma6/provider',
    ]);
    expect(published('packages/9-public/@prisma/orm-target-mongo', /prisma6/)).toEqual([
      './target/prisma6-binding',
    ]);
    expect(published('packages/9-public/@prisma/orm-mongo', /prisma6/)).toEqual([]);
  });

  it('publishes from no facade a driver, a general helper or a path named internal', () => {
    const facadePaths = [...publicShells]
      .filter(([, shell]) => shell.kind === 'facade')
      .flatMap(([name, shell]) => {
        const manifest: unknown = JSON.parse(
          readFileSync(join(repoRoot, shell.dir, 'package.json'), 'utf8'),
        );
        return Object.keys((manifest as { exports?: Record<string, unknown> }).exports ?? {}).map(
          (subpath) => `${name}/${subpath.slice(2)}`,
        );
      });

    expect(facadePaths.filter((path) => /\/(driver|utils)(\/|$)|\binternal\b/.test(path))).toEqual(
      [],
    );
  });

  // Every path a facade publishes is promised for a major version, so a change to these lists is a
  // decision judged against the tests of ADR 345.
  it('publishes from each facade exactly the paths it lists', () => {
    const published = (shellDir: string): string[] => {
      const manifest: unknown = JSON.parse(
        readFileSync(join(repoRoot, shellDir, 'package.json'), 'utf8'),
      );
      return Object.keys((manifest as { exports?: Record<string, unknown> }).exports ?? {})
        .filter((subpath) => subpath !== './package.json')
        .map((subpath) => subpath.slice(2));
    };

    expect({
      '@prisma/orm-postgres': published('packages/9-public/@prisma/orm-postgres'),
      '@prisma/orm-sqlite': published('packages/9-public/@prisma/orm-sqlite'),
      '@prisma/orm-mysql': published('packages/9-public/@prisma/orm-mysql'),
      '@prisma/orm-mariadb': published('packages/9-public/@prisma/orm-mariadb'),
      '@prisma/orm-mongo': published('packages/9-public/@prisma/orm-mongo'),
    }).toEqual({
      '@prisma/orm-postgres': [
        'adapter/column-types',
        'builder/runtime',
        'builder/types',
        'components/runtime',
        'config',
        'contract/types',
        'contract-builder',
        'contract-types',
        'control',
        'family',
        'family/control',
        'family-contract/types',
        'family-runtime',
        'init',
        'migration',
        'migration-tools/aggregate',
        'migration-tools/hash',
        'migration-tools/io',
        'migration-tools/spaces',
        'orm-client',
        'relational-core/ast',
        'runtime',
        'serverless',
        'static',
        'target',
        'target/codec-ids',
        'target/codec-types',
        'target/full-text',
        'target/migration',
        'target/operation-types',
        'target/planner-target-details',
        'target/runtime',
        'vite-plugin-contract-emit',
      ],
      '@prisma/orm-sqlite': [
        'adapter/codec-types',
        'adapter/column-types',
        'builder/runtime',
        'builder/types',
        'components/runtime',
        'config',
        'contract/types',
        'contract-builder',
        'contract-types',
        'control',
        'family/control',
        'family-contract/types',
        'family-runtime',
        'init',
        'migration',
        'migration-tools/aggregate',
        'migration-tools/hash',
        'migration-tools/io',
        'migration-tools/spaces',
        'orm-client',
        'relational-core/ast',
        'runtime',
        'static',
        'target/codec-ids',
        'target/codec-types',
        'target/migration',
        'target/planner-target-details',
        'target/runtime',
        'vite-plugin-contract-emit',
      ],
      '@prisma/orm-mysql': [
        'adapter/codec-types',
        'builder/runtime',
        'builder/types',
        'components/runtime',
        'config',
        'contract/types',
        'contract-builder',
        'contract-types',
        'control',
        'define-contract',
        'family/control',
        'family-contract/types',
        'family-runtime',
        'init',
        'migration',
        'migration-tools/aggregate',
        'migration-tools/hash',
        'migration-tools/io',
        'migration-tools/spaces',
        'orm-client',
        'relational-core/ast',
        'runtime',
        'static',
        'target/codec-ids',
        'target/codec-types',
        'target/migration',
        'target/runtime',
        'vite-plugin-contract-emit',
      ],
      '@prisma/orm-mariadb': [
        'adapter/codec-types',
        'builder/runtime',
        'builder/types',
        'components/runtime',
        'config',
        'contract/types',
        'contract-builder',
        'contract-types',
        'control',
        'family/control',
        'family-contract/types',
        'family-runtime',
        'migration',
        'migration-tools/aggregate',
        'migration-tools/hash',
        'migration-tools/io',
        'migration-tools/spaces',
        'orm-client',
        'relational-core/ast',
        'runtime',
        'static',
        'target/migration',
        'target/runtime',
        'vite-plugin-contract-emit',
      ],
      '@prisma/orm-mongo': [
        'bson',
        'components/runtime',
        'config',
        'contract/types',
        'contract-builder',
        'contract-types',
        'control',
        'family',
        'family/control',
        'family-contract',
        'family-runtime',
        'init',
        'migration',
        'migration-tools/aggregate',
        'migration-tools/hash',
        'migration-tools/io',
        'migration-tools/spaces',
        'orm',
        'query-ast/execution',
        'query-builder',
        'runtime',
        'static',
        'target',
        'target/codec-ids',
        'target/codec-types',
        'target/migration',
        'target/runtime',
        'value',
        'vite-plugin-contract-emit',
      ],
    });
  });

  // Nothing outside its own package imports these paths, so the platform packages stop publishing them;
  // ADR 345 gives the tests a published path must pass.
  it('publishes from no GA platform package a path it stopped publishing before 8.0', () => {
    const removed: Record<string, readonly string[]> = {
      '@prisma/orm-framework': [
        'contract/resolve-domain-model',
        'psl-parser/tokenizer',
        'target-package-config',
        'type-implementations',
        'utils',
      ],
      '@prisma/orm-family-sql': [
        'builder',
        'contract-psl',
        'contract-ts',
        'family',
        'schema-ir',
        'contract-emitter',
        'contract-psl/attribute-specs',
        'contract-psl/default-table-name',
        'contract-psl/diagnostics',
        'contract/authored-check-naming',
        'contract/factories',
        'contract/index-type-validation',
        'contract/validators',
        'relational-core/functions',
        'relational-core/middleware',
      ],
      '@prisma/orm-target-postgres': [
        'adapter',
        'target',
        'adapter/capabilities',
        'adapter/sql-renderer',
        'adapter/types',
        'target/aggregates',
        'target/contract-free',
        'target/data-transform',
        'target/ddl',
        'target/default-normalizer',
        'target/diff-database-schema',
        'target/errors',
        'target/issue-planner',
        'target/refuse-views',
        'target/signature-lock',
        'target/native-type-normalizer',
        'target/op-factory-call',
        'target/planner',
        'target/planner-ddl-builders',
        'target/planner-identity-values',
        'target/planner-produced-postgres-migration',
        'target/planner-schema-lookup',
        'target/planner-sql-checks',
        'target/render-ops',
        'target/render-typescript',
        'target/schema-ir-annotations',
      ],
      '@prisma/orm-toolchain': [
        'cli-telemetry',
        'emitter',
        'cli/control-api/testing',
        'cli/init-output',
        'cli-telemetry/sender',
        'emitter/type-expression-safety',
        'migration-tools/constants',
        'migration-tools/contract-snapshot-store',
        'migration-tools/errors',
        'migration-tools/graph',
        'migration-tools/metadata',
        'migration-tools/migration-graph',
        'migration-tools/ref-resolution',
      ],
    };
    const stillPublished = [...publicShells].flatMap(([name, shell]) => {
      const paths = removed[name] ?? [];
      const manifest: unknown = JSON.parse(
        readFileSync(join(repoRoot, shell.dir, 'package.json'), 'utf8'),
      );
      const exported = Object.keys(
        (manifest as { exports?: Record<string, unknown> }).exports ?? {},
      );
      return paths
        .filter((path) => exported.includes(`./${path}`))
        .map((path) => `${name}/${path}`);
    });

    expect(stillPublished).toEqual([]);
  });

  // A package with no root module gets a package-level path that re-exports its published
  // entrypoints, so it promises nothing a single entrypoint does not, and a module the package
  // leaves unpublished promises none of its names.
  it('publishes on a package-level path only names its published entrypoints export', () => {
    const exportedNames = (lines: readonly string[], path: string) =>
      new Set(
        lines
          .filter((line) => line.startsWith(`${path}: `))
          .map(
            (line) =>
              /^(?:deprecated: )?(?:export (?:type )?)?(?:(?:abstract|declare) )*(?:class|interface|type|function|const|let|var|enum|namespace) ([\w$]+)/.exec(
                line.slice(path.length + 2),
              )?.[1],
          )
          .filter((name): name is string => name !== undefined),
      );
    const unpromised = [...publicShells]
      .filter(([, shell]) => shell.kind === 'platform')
      .flatMap(([name, shell]) => {
        const lines = readFileSync(join(repoRoot, shell.dir, 'api.txt'), 'utf8').split('\n');
        return shell.packages
          .filter((pkg) => pkg.entry !== '' && pkg.subpaths?.includes('.'))
          .filter((pkg) => {
            const manifest: unknown = JSON.parse(
              readFileSync(join(repoRoot, pkg.dir, 'package.json'), 'utf8'),
            );
            return !('.' in ((manifest as { exports?: Record<string, unknown> }).exports ?? {}));
          })
          .flatMap((pkg) => {
            const listed = new Set(
              (pkg.subpaths ?? [])
                .filter((subpath) => subpath !== '.' && !pkg.outsideAggregate?.includes(subpath))
                .flatMap((subpath) => [...exportedNames(lines, `./${pkg.entry}/${subpath}`)]),
            );
            if (listed.size === 0) return [];
            return [...exportedNames(lines, `./${pkg.entry}`)]
              .filter((exported) => !listed.has(exported))
              .map((exported) => `${name}/${pkg.entry}: ${exported}`);
          });
      });

    expect(unpromised).toEqual([]);
  });

  it('gives exactly the facades the re-exports that make one', () => {
    for (const [name, shell] of publicShells) {
      expect(`${name}: ${shell.reexports !== undefined}`).toBe(
        `${name}: ${shell.kind === 'facade'}`,
      );
    }
  });
});
