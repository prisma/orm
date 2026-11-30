import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/platform-paths-an-extension-uses/app/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts',
  extension:
    'upgrade-instructions/pending/platform-paths-an-extension-uses/extension/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts',
} as const;

const GUIDE_PATHS = {
  app: 'upgrade-instructions/pending/platform-paths-an-extension-uses/app/instructions.md',
  extension:
    'upgrade-instructions/pending/platform-paths-an-extension-uses/extension/instructions.md',
} as const;

/** The script of the step before, whose output this step's script takes in. */
const FACADE_SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/facade-paths-an-application-uses/app/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
  extension:
    'upgrade-instructions/pending/facade-paths-an-application-uses/extension/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
} as const;

type Audience = keyof typeof SCRIPT_PATHS;
const AUDIENCES: readonly Audience[] = ['app', 'extension'];
const PLATFORM = [
  '@prisma/orm-framework',
  '@prisma/orm-family-sql',
  '@prisma/orm-target-postgres',
  '@prisma/orm-toolchain',
] as const;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');

/**
 * Each path this change removes or renames, with the names it exported, read from the platform
 * packages' `api.txt` at the commit before the change.
 */
const removedPaths: ReadonlyArray<{ readonly path: string; readonly names: readonly string[] }> =
  JSON.parse(readFileSync(join(here, 'fixtures/removed-paths.json'), 'utf8'));
const removedNames = new Map(removedPaths.map(({ path, names }) => [path, names]));

/** The facade paths the step before removed, and the module each forwarded. */
const forwardedPaths: ReadonlyArray<{ readonly path: string; readonly forwarded: string }> =
  JSON.parse(
    readFileSync(
      join(here, '../facade-paths-an-application-uses/fixtures/forwarded-paths.json'),
      'utf8',
    ),
  );

/**
 * The names no published path exports any more, by the path that exported them. A name counts as
 * published only where a path exports the same declaration, so this is the list the script leaves.
 */
const NAMES_WITHOUT_A_HOME: Readonly<Record<string, readonly string[]>> = JSON.parse(
  readFileSync(join(here, 'fixtures/names-without-a-home.json'), 'utf8'),
);

/** Paths of these packages that other changes in the same release removed, each with its own guide. */
const REMOVED_BY_OTHER_CHANGES: ReadonlySet<string> = new Set([
  // postgres-client-parts-early-access-names
  '@prisma/orm-family-sql/runtime/internal/prepared-query',
  // contract-hash-inputs renamed it to contract/normal-form
  '@prisma/orm-family-sql/contract/canonicalization-hooks',
]);

/** The text of `fixtures/<path>`, where the test keeps the code it feeds the script and expects back. */
function fixture(path: string): string {
  return readFileSync(join(here, 'fixtures', path), 'utf8');
}

const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function packageOf(specifier: string): string {
  const [scope = '', name = ''] = specifier.split('/');
  return `${scope}/${name}`;
}

function subpathOf(specifier: string): string {
  const tail = specifier.slice(packageOf(specifier).length);
  return tail === '' ? '.' : `.${tail}`;
}

function publishedPaths(packageName: string): ReadonlySet<string> {
  const manifest: { exports?: Record<string, unknown> } = JSON.parse(
    readFileSync(join(repoRoot, 'packages/9-public', packageName, 'package.json'), 'utf8'),
  );
  return new Set(
    Object.keys(manifest.exports ?? {})
      .filter((subpath) => subpath !== './package.json')
      .map((subpath) => (subpath === '.' ? packageName : `${packageName}/${subpath.slice(2)}`)),
  );
}

const isPublished = (specifier: string) => publishedPaths(packageOf(specifier)).has(specifier);

const DECLARED_NAME =
  /^(?:export\s+)?(?:type\s+)?(?:abstract\s+)?(?:class|function|const|let|type|interface|enum|namespace)\s+([\w$]+)/;

/** The names `specifier` exports in the build, read from its package's `api.txt`. */
function exportedNames(specifier: string): ReadonlySet<string> {
  const apiFile = join(repoRoot, 'packages/9-public', packageOf(specifier), 'api.txt');
  const prefix = `${subpathOf(specifier)}: `;
  const names = new Set<string>();
  for (const line of readFileSync(apiFile, 'utf8').split('\n')) {
    if (!line.startsWith(prefix)) continue;
    const rest = line.slice(prefix.length);
    const everything = /^everything from (\S+)$/.exec(rest)?.[1];
    if (everything !== undefined) {
      for (const name of exportedNames(everything)) names.add(name);
      continue;
    }
    const reexported = /^export\s+(?:type\s+)?(?:class\s+)?([\w$]+)\s+from\s/.exec(rest)?.[1];
    const name = reexported ?? DECLARED_NAME.exec(rest)?.[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/** Each import in `source`, with the names it takes and the module it names. */
function importsIn(source: string): Array<{ readonly names: string[]; readonly from: string }> {
  return [...source.matchAll(/import\s+(?:type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g)].map(
    (match) => {
      const named = /\{([^}]*)\}/.exec(match[1] ?? '')?.[1] ?? '';
      return {
        names: [...named.matchAll(/(?:type\s+)?([\w$]+)(?:\s+as\s+[\w$]+)?/g)].map(
          (name) => name[1] ?? '',
        ),
        from: match[2] ?? '',
      };
    },
  );
}

/** What the imports in `source` take that no published path exports: an unpublished path, or a name its path does not export. */
function unpublishedImports(source: string): string[] {
  return importsIn(source).flatMap(({ names, from }) => {
    if (!isPublished(from)) return names.map((name) => `${from}: ${name}`);
    const exported = exportedNames(from);
    return names.filter((name) => !exported.has(name)).map((name) => `${from}: ${name}`);
  });
}

function namedImports(
  entries: ReadonlyArray<{ readonly from: string; readonly names: readonly string[] }>,
) {
  return entries
    .filter(({ names }) => names.length > 0)
    .map(({ from, names }) => `import { ${names.join(', ')} } from '${from}';\n`)
    .join('');
}

const expectedLeftovers = (paths: readonly string[]) =>
  paths
    .flatMap((path) => (NAMES_WITHOUT_A_HOME[path] ?? []).map((name) => `${path}: ${name}`))
    .sort();

function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'platform-paths-an-extension-uses-'));
  workDirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function run(script: string, root: string): string {
  const result = spawnSync(process.execPath, [join(repoRoot, script), root], {
    encoding: 'utf8',
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout;
}

describe.each(AUDIENCES)('the %s script', (audience) => {
  it('sends every name of a removed path to a published path that exports it, and a second run changes nothing', () => {
    const source = namedImports(removedPaths.map(({ path, names }) => ({ from: path, names })));
    const root = project({ 'src/imports.ts': source });

    expect(run(SCRIPT_PATHS[audience], root)).toMatch(/^src\/imports\.ts\n/);
    const rewritten = readFileSync(join(root, 'src/imports.ts'), 'utf8');

    expect(unpublishedImports(rewritten).sort()).toEqual(
      expectedLeftovers(removedPaths.map(({ path }) => path)),
    );
    run(SCRIPT_PATHS[audience], root);
    expect(readFileSync(join(root, 'src/imports.ts'), 'utf8')).toBe(rewritten);
  });

  it('takes in what the step before wrote, and ends with imports that are all published', () => {
    const source = namedImports(
      forwardedPaths.map(({ path, forwarded }) => ({
        from: path,
        names: [...(removedNames.get(forwarded) ?? exportedNames(forwarded))],
      })),
    );
    const root = project({ 'src/imports.ts': source });

    run(FACADE_SCRIPT_PATHS[audience], root);
    const afterFacadeStep = readFileSync(join(root, 'src/imports.ts'), 'utf8');
    const reachingThisStep = importsIn(afterFacadeStep)
      .map(({ from }) => from)
      .filter((from) => removedNames.has(from));
    // The step before sends imports to 35 paths this step removes or narrows, such as
    // @prisma/orm-toolchain/migration-tools/contract-snapshot-store and @prisma/orm-framework/utils.
    expect(new Set(reachingThisStep).size).toBe(35);

    run(SCRIPT_PATHS[audience], root);
    const rewritten = readFileSync(join(root, 'src/imports.ts'), 'utf8');

    expect(unpublishedImports(rewritten).sort()).toEqual(expectedLeftovers(reachingThisStep));
  });

  it('lists each import it leaves', () => {
    const root = project({
      'src/a.ts': "import { Tokenizer } from '@prisma/orm-framework/psl-parser/tokenizer';\n",
    });

    expect(run(SCRIPT_PATHS[audience], root)).toBe(
      'Not changed: the guide says what to do with each of these.\n  src/a.ts: @prisma/orm-framework/psl-parser/tokenizer: Tokenizer, which no published path exports\n',
    );
  });

  it('renames the names that contained "internal" in a file that imports them, and nothing in a file that does not', () => {
    const root = project({
      'src/renamed.ts': readFileSync(join(here, 'fixtures/renamed/input.ts'), 'utf8'),
      'src/own.ts': readFileSync(join(here, 'fixtures/renamed/own.ts'), 'utf8'),
    });

    expect(run(SCRIPT_PATHS[audience], root)).toBe('src/renamed.ts\n');
    expect(readFileSync(join(root, 'src/renamed.ts'), 'utf8')).toBe(
      readFileSync(join(here, 'fixtures/renamed/output.ts'), 'utf8'),
    );
  });
});

describe.each(AUDIENCES)('the %s script, given every form of import', (audience) => {
  it('rewrites what it can follow, renames through Prisma bindings, and lists every form it cannot rewrite', () => {
    const root = project({
      'src/forms.ts': fixture('forms/input.ts'),
      'src/require.cjs': fixture('forms/require.cjs'),
    });

    expect(run(SCRIPT_PATHS[audience], root)).toBe(fixture('forms/listing.txt'));
    expect(readFileSync(join(root, 'src/forms.ts'), 'utf8')).toBe(fixture('forms/output.ts'));
    expect(readFileSync(join(root, 'src/require.cjs'), 'utf8')).toBe(
      fixture('forms/require.output.cjs'),
    );
  });

  it('keeps the names a re-export file exports, so the files that import from it still compile, and lists it', () => {
    const root = project({
      'src/errors.ts': fixture('reexport/errors.ts'),
      'src/app.ts': fixture('reexport/app.ts'),
      'src/both.ts': fixture('reexport/both.ts'),
      'src/local.ts': fixture('reexport/local.ts'),
    });

    const output = run(SCRIPT_PATHS[audience], root);
    expect(output).toContain(
      'src/errors.ts: @prisma/orm-framework/utils/internal-error: this file re-exports InternalError under its old name',
    );
    expect(output).toContain(
      'src/both.ts: @prisma/orm-framework/utils/internal-error: this file re-exports InternalError under its old name',
    );
    expect(readFileSync(join(root, 'src/errors.ts'), 'utf8')).toBe(
      fixture('reexport/errors.output.ts'),
    );
    expect(readFileSync(join(root, 'src/both.ts'), 'utf8')).toBe(
      fixture('reexport/both.output.ts'),
    );
    expect(output).toContain(
      'src/local.ts: InternalError: this file exports it under its old name; it is now InvariantError',
    );
    expect(readFileSync(join(root, 'src/local.ts'), 'utf8')).toBe(
      fixture('reexport/local.output.ts'),
    );
    expect(readFileSync(join(root, 'src/app.ts'), 'utf8')).toBe(fixture('reexport/app.ts'));
  });

  it('names the control client of the database package the project depends on', () => {
    const root = project({
      'package.json': JSON.stringify({ devDependencies: { '@prisma/orm-sqlite': '8.0.0' } }),
      'src/emit.ts': "import { emit } from '@prisma/orm-toolchain/emitter';\n",
    });

    const output = run(SCRIPT_PATHS[audience], root);
    expect(output).toContain('`createSqliteControlClient()` from `@prisma/orm-sqlite/control`');
    expect(output).not.toContain('createPostgresControlClient');
  });

  it('renames a check of the old class name written in backticks', () => {
    const before = [
      "import { isInternalError } from '@prisma/orm-framework/utils/internal-error';",
      'export const isBug = (error: Error) =>',
      '  isInternalError(error) || error.name === `InternalError`;',
      'export function kind(error: Error) {',
      '  switch (error.name) {',
      '    case `InternalError`:',
      "      return 'bug';",
      '  }',
      '}',
      '',
    ].join('\n');
    const root = project({ 'src/backtick.ts': before });

    expect(run(SCRIPT_PATHS[audience], root)).toBe('src/backtick.ts\n');
    expect(readFileSync(join(root, 'src/backtick.ts'), 'utf8')).toBe(
      before
        .replace('utils/internal-error', 'utils/invariant-error')
        .replaceAll('isInternalError', 'isInvariantError')
        .replaceAll('`InternalError`', '`InvariantError`'),
    );
  });

  it('lists no re-export that already gives a renamed name a name of its own', () => {
    const root = project({
      'src/alias.ts':
        "export { isInternalError as isBug } from '@prisma/orm-framework/utils/internal-error';\n",
      'src/local-alias.ts':
        "import { isInternalError } from '@prisma/orm-framework/utils/internal-error';\n\nexport { isInternalError as isBug };\n",
    });

    expect(run(SCRIPT_PATHS[audience], root)).toBe('src/alias.ts\nsrc/local-alias.ts\n');
    expect(readFileSync(join(root, 'src/alias.ts'), 'utf8')).toBe(
      "export { isInvariantError as isBug } from '@prisma/orm-framework/utils/invariant-error';\n",
    );
    expect(readFileSync(join(root, 'src/local-alias.ts'), 'utf8')).toBe(
      "import { isInvariantError } from '@prisma/orm-framework/utils/invariant-error';\n\nexport { isInvariantError as isBug };\n",
    );
  });

  it('renames the marker field and a check of the old class name in a file that imports from Prisma', () => {
    const root = project({ 'src/renamed.ts': fixture('renamed/input.ts') });

    expect(run(SCRIPT_PATHS[audience], root)).toBe('src/renamed.ts\n');
    expect(readFileSync(join(root, 'src/renamed.ts'), 'utf8')).toBe(fixture('renamed/output.ts'));
  });

  it('leaves a check of the name of an error in a file with no Prisma import of InternalError, and the marker field in a file with no Prisma import, and lists them', () => {
    const root = project({
      'src/own.ts': fixture('renamed/own-name-check.ts'),
      'src/marker.ts': fixture('renamed/marker.ts'),
      'src/with-prisma.ts': fixture('renamed/own-with-prisma.ts'),
    });

    expect(run(SCRIPT_PATHS[audience], root)).toBe(
      [
        'Not changed: the guide says what to do with each of these.',
        "  src/marker.ts: a check of an error's name against 'InternalError', in a file with no Prisma import of InternalError; if it means Prisma's error, use isInvariantError",
        "  src/marker.ts: isPrismaInternalError, in a file that imports nothing from Prisma; Prisma's error now carries isPrismaInvariantError",
        "  src/own.ts: a check of an error's name against 'InternalError', in a file with no Prisma import of InternalError; if it means Prisma's error, use isInvariantError",
        "  src/with-prisma.ts: a check of an error's name against 'InternalError', in a file with no Prisma import of InternalError; if it means Prisma's error, use isInvariantError",
        '',
      ].join('\n'),
    );
    expect(readFileSync(join(root, 'src/own.ts'), 'utf8')).toBe(
      fixture('renamed/own-name-check.ts'),
    );
    expect(readFileSync(join(root, 'src/with-prisma.ts'), 'utf8')).toBe(
      fixture('renamed/own-with-prisma.ts'),
    );
  });

  it('finishes at once on an import with many comments, from any module', () => {
    const root = project({ 'src/comments.ts': fixture('forms/comments.ts') });
    const started = performance.now();

    expect(run(SCRIPT_PATHS[audience], root)).toBe('');
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe.each(AUDIENCES)('the %s script’s list of removed paths', (audience) => {
  it('is exactly the paths the last release published that the platform packages no longer publish', async () => {
    const { PATHS }: { PATHS: Readonly<Record<string, { readonly removed: boolean }>> } =
      await import(join(repoRoot, SCRIPT_PATHS[audience]));
    const listed = Object.entries(PATHS)
      .filter(([, destination]) => destination.removed)
      .map(([path]) => path);
    const lastRelease = (name: string) => {
      const result = spawnSync(
        'git',
        ['show', `v8.0.0-rc.25:packages/9-public/${name}/package.json`],
        { cwd: repoRoot, encoding: 'utf8' },
      );
      const manifest: { exports?: Record<string, unknown> } = JSON.parse(result.stdout);
      return Object.keys(manifest.exports ?? {})
        .filter((subpath) => subpath !== './package.json')
        .map((subpath) => (subpath === '.' ? name : `${name}/${subpath.slice(2)}`));
    };
    const gone = PLATFORM.flatMap((name) =>
      lastRelease(name).filter((path) => !publishedPaths(name).has(path)),
    ).filter((path) => !REMOVED_BY_OTHER_CHANGES.has(path));

    expect(listed.sort()).toEqual(gone.sort());
  });
});

describe.each(AUDIENCES)('the %s guide’s detection', (audience) => {
  const patterns = detectionPatterns(GUIDE_PATHS[audience], 'platform-paths-an-extension-uses');
  const detects = (text: string) => patterns.some((pattern) => pattern.test(text));
  const keptPaths = PLATFORM.flatMap((name) => [...publishedPaths(name)]);

  const everyForm = (path: string) => [
    `import * as m from '${path}';`,
    `await import(\`${path}\`);`,
    `const m = await import("${path}");`,
    `const m = require('${path}');`,
    `type T = import('${path}').Name;`,
    `const m = await vi.importActual<object>('${path}');`,
  ];

  it('matches every removed path in every form that names it', () => {
    expect(
      removedPaths
        .map(({ path }) => path)
        .filter((path) => !isPublished(path))
        .filter((path) => !everyForm(path).every(detects)),
    ).toEqual([]);
  });

  // The two package-level paths that lost names are detected in every form, since any of them may use a lost name.
  const narrowed = Object.keys(NAMES_WITHOUT_A_HOME).filter((path) => isPublished(path));

  it('matches no path the platform packages still publish with all its names', () => {
    expect(narrowed.sort()).toEqual([
      '@prisma/orm-family-sql/contract',
      '@prisma/orm-toolchain/migration-tools',
    ]);
    expect(
      keptPaths
        .filter((path) => !narrowed.includes(path))
        .filter((path) => detects(`import * as m from '${path}';`)),
    ).toEqual([]);
  });

  it('matches a path that lost names in every form that names it', () => {
    for (const path of narrowed) {
      for (const form of [
        ...everyForm(path),
        `export * from '${path}';`,
        `vi.mock('${path}', () => ({}));`,
        `import { planIssues } from '${path}';`,
      ])
        expect(detects(form), form).toBe(true);
    }
  });

  it('matches a `case` on the old class name', () => {
    expect(detects("switch (error.name) { case 'InternalError': break; }")).toBe(true);
    expect(detects('switch (error.name) { case `InternalError`: break; }')).toBe(true);
  });

  it('matches an import of a name a kept path no longer exports', () => {
    for (const [path, names] of Object.entries(NAMES_WITHOUT_A_HOME).filter(([path]) =>
      isPublished(path),
    ))
      for (const name of names)
        expect(detects(`import { ${name} } from '${path}';`), `${path}: ${name}`).toBe(true);
  });

  it('matches the marker field and a check of the old class name', () => {
    expect(detects("if ('isPrismaInternalError' in error) report(error);")).toBe(true);
    expect(detects("if (error.name === 'InternalError') report(error);")).toBe(true);
  });

  it('matches an import of each renamed name', () => {
    for (const name of [
      'InternalError',
      'isInternalError',
      'PreparedStatementInternals',
      'SqlParamRefMutatorInternal',
      'MongoParamRefMutatorInternal',
      'SupabaseInternalDb',
      'SupabaseExtensionContract',
    ]) {
      expect(detects(`import { ${name} } from '@prisma/orm-example/runtime';`)).toBe(true);
    }
  });
});
