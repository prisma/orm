import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';
import { apiLines, exportKeys } from '../published-surface';

const SCRIPT_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts',
} as const;

const GUIDE_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
} as const;

/** The script of the step before, whose output this step's script takes in. */
/**
 * The script of the `contract-signature-names` change, which the release runs after this one: it
 * renames the names a path still exports under a new name, such as `ContractMarkerRecordLike`.
 */
const SIGNATURE_SCRIPT_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-signature-names/contract-signature-names.ts',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-signature-names/contract-signature-names.ts',
} as const;

const FACADE_SCRIPT_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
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

/** The `exports` keys each platform package published at 8.0.0-rc.25, read from its tagged `package.json`. */
const LAST_RELEASE_EXPORTS: Readonly<Record<(typeof PLATFORM)[number], readonly string[]>> =
  JSON.parse(readFileSync(join(here, 'fixtures/last-release-exports.json'), 'utf8'));

/**
 * Each path release 8.0.0-rc.25 published that this change removes or that no longer exports some of
 * its names, with the names it exported at that release. Frozen when 8.0.0-rc.26 shipped this change's script.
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
  return new Set(
    exportKeys(packageName)
      .filter((subpath) => subpath !== './package.json')
      .map((subpath) => (subpath === '.' ? packageName : `${packageName}/${subpath.slice(2)}`)),
  );
}

const isPublished = (specifier: string) => publishedPaths(packageOf(specifier)).has(specifier);

const DECLARED_NAME =
  /^(?:export\s+)?(?:type\s+)?(?:abstract\s+)?(?:class|function|const|let|type|interface|enum|namespace)\s+([\w$]+)/;

/** The names `specifier` exports in the build, read from its package's `api.txt` as 8.0.0-rc.26 published it. */
function exportedNames(specifier: string): ReadonlySet<string> {
  const prefix = `${subpathOf(specifier)}: `;
  const names = new Set<string>();
  for (const line of apiLines(packageOf(specifier))) {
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
  it('sends every name of a removed path to a published path that exports it, and a second run changes nothing', async () => {
    const source = namedImports(removedPaths.map(({ path, names }) => ({ from: path, names })));
    const root = project({ 'src/imports.ts': source });

    expect(run(SCRIPT_PATHS[audience], root)).toMatch(/^src\/imports\.ts\n/);
    run(SIGNATURE_SCRIPT_PATHS[audience], root);
    const rewritten = readFileSync(join(root, 'src/imports.ts'), 'utf8');
    const { EXPORTS, UNPUBLISHED } = await import(join(repoRoot, SIGNATURE_SCRIPT_PATHS[audience]));
    const leftNames = new Set(
      [...(UNPUBLISHED as ReadonlySet<string>)].flatMap((old) => [
        old,
        (EXPORTS as Record<string, string>)[old] ?? old,
      ]),
    );
    const leftByTheSignatureScript = (entry: string) =>
      leftNames.has(entry.slice(entry.lastIndexOf(': ') + 2));

    expect(
      unpublishedImports(rewritten)
        .filter((entry) => !leftByTheSignatureScript(entry))
        .sort(),
    ).toEqual(
      expectedLeftovers(removedPaths.map(({ path }) => path)).filter(
        (entry) => !leftByTheSignatureScript(entry),
      ),
    );
    run(SCRIPT_PATHS[audience], root);
    run(SIGNATURE_SCRIPT_PATHS[audience], root);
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
      'src/a.ts': fixture('leftover/input.ts'),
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
      'src/emit.ts': fixture('control-client/emit.ts'),
    });

    const output = run(SCRIPT_PATHS[audience], root);
    expect(output).toContain('`createSqliteControlClient()` from `@prisma/orm-sqlite/control`');
    expect(output).not.toContain('createPostgresControlClient');
  });

  it('renames a check of the old class name written in backticks', () => {
    const root = project({ 'src/backtick.ts': fixture('backtick/input.ts') });

    expect(run(SCRIPT_PATHS[audience], root)).toBe('src/backtick.ts\n');
    expect(readFileSync(join(root, 'src/backtick.ts'), 'utf8')).toBe(fixture('backtick/output.ts'));
  });

  it('lists no re-export that already gives a renamed name a name of its own', () => {
    const root = project({
      'src/alias.ts': fixture('alias/alias.ts'),
      'src/local-alias.ts': fixture('alias/local-alias.ts'),
    });

    expect(run(SCRIPT_PATHS[audience], root)).toBe('src/alias.ts\nsrc/local-alias.ts\n');
    expect(readFileSync(join(root, 'src/alias.ts'), 'utf8')).toBe(fixture('alias/alias.output.ts'));
    expect(readFileSync(join(root, 'src/local-alias.ts'), 'utf8')).toBe(
      fixture('alias/local-alias.output.ts'),
    );
  });

  it('keeps the type modifier of a local re-export it renames', () => {
    const root = project({ 'src/type-local-alias.ts': fixture('alias/type-local-alias.ts') });

    expect(run(SCRIPT_PATHS[audience], root)).toBe('src/type-local-alias.ts\n');
    expect(readFileSync(join(root, 'src/type-local-alias.ts'), 'utf8')).toBe(
      fixture('alias/type-local-alias.output.ts'),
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

// A copy of `examples/prisma-8-demo/prisma/control-client-example.ts`, which the example application type-checked, as 8.0.0-rc.26 shipped this guide.
const CONTROL_CLIENT_EXAMPLE = 'fixtures/control-client-example.ts.txt';

describe.each(AUDIENCES)('the %s guide’s control client example', (audience) => {
  it('is the file the example application type-checked when the guide shipped', () => {
    const guide = readFileSync(join(repoRoot, GUIDE_PATHS[audience]), 'utf8');
    const section = guide.slice(
      guide.indexOf('Code that called the emitter or the PSL interpreter directly'),
    );
    const block = /```ts\n([\s\S]*?)```/.exec(section)?.[1];

    expect(block).toBe(readFileSync(join(here, CONTROL_CLIENT_EXAMPLE), 'utf8'));
  });
});

describe.each(AUDIENCES)('the %s script’s list of removed paths', (audience) => {
  it('is exactly the paths the last release published that the platform packages no longer publish', async () => {
    const { PATHS }: { PATHS: Readonly<Record<string, { readonly removed: boolean }>> } =
      await import(join(repoRoot, SCRIPT_PATHS[audience]));
    const listed = Object.entries(PATHS)
      .filter(([, destination]) => destination.removed)
      .map(([path]) => path);
    const lastRelease = (name: (typeof PLATFORM)[number]) =>
      LAST_RELEASE_EXPORTS[name].map((subpath) =>
        subpath === '.' ? name : `${name}/${subpath.slice(2)}`,
      );
    const gone = PLATFORM.flatMap((name) =>
      lastRelease(name).filter((path) => !publishedPaths(name).has(path)),
    ).filter((path) => !REMOVED_BY_OTHER_CHANGES.has(path));

    expect(listed.sort()).toEqual(gone.sort());
  });
});

// A path no package publishes, so a sample import names only a renamed name.
const EXAMPLE_RUNTIME = '@prisma/orm-example/runtime';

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
      expect(detects(`import { ${name} } from '${EXAMPLE_RUNTIME}';`)).toBe(true);
    }
  });
});

describe.each(AUDIENCES)('the %s script, given a local binding of a renamed name', (audience) => {
  it('renames uses of the import and leaves the local binding and its uses alone', () => {
    const root = project({ 'src/shadow.ts': fixture('shadow/input.ts') });
    run(SCRIPT_PATHS[audience], root);
    expect(readFileSync(join(root, 'src/shadow.ts'), 'utf8')).toBe(fixture('shadow/output.ts'));
  });

  it('renames members read through a namespace import and leaves those read through a local binding of its name alone', () => {
    const root = project({ 'src/namespace.ts': fixture('shadow/namespace.ts') });
    run(SCRIPT_PATHS[audience], root);
    expect(readFileSync(join(root, 'src/namespace.ts'), 'utf8')).toBe(
      fixture('shadow/namespace.output.ts'),
    );
  });

  it.each(['C:\\project\\src\\shadow.ts', '/project/src/lib/../shadow.ts'])(
    'does the same for a file named %s',
    async (fileName) => {
      const {
        rewriteWith,
      }: {
        rewriteWith: (compiler: typeof ts, fileName: string, source: string) => { source: string };
      } = await import(join(repoRoot, SCRIPT_PATHS[audience]));
      expect(rewriteWith(ts, fileName, fixture('shadow/input.ts')).source).toBe(
        fixture('shadow/output.ts'),
      );
    },
  );
});

describe.each(AUDIENCES)('the %s script, when TypeScript fails', (audience) => {
  const files = {
    'src/a.ts': fixture('stops/a.ts.txt'),
    'src/shadow.ts': fixture('shadow/input.ts'),
  };

  function runFailing(script: string, root: string): string {
    const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    expect(result.stdout).toBe('');
    expect(result.status).toBe(1);
    return result.stderr;
  }

  it('changes no file when it finds no `typescript` package', () => {
    const scriptDir = mkdtempSync(join(tmpdir(), 'platform-paths-an-extension-uses-script-'));
    workDirs.push(scriptDir);
    const script = join(scriptDir, 'platform-paths-an-extension-uses.ts');
    cpSync(join(repoRoot, SCRIPT_PATHS[audience]), script);
    const root = project(files);

    const stderr = runFailing(script, root);

    expect(stderr).toContain('found no `typescript` package');
    expect(stderr).toContain('The script changed no file.');
    for (const [path, content] of Object.entries(files))
      expect(readFileSync(join(root, path), 'utf8'), path).toBe(content);
  });

  const TYPESCRIPT_7 = {
    'node_modules/typescript/package.json': '{"name":"typescript","main":"index.cjs"}',
    'node_modules/typescript/index.cjs': "module.exports = { version: '7.0.2' };\n",
  };
  const realTypeScript = createRequire(import.meta.url).resolve('typescript');

  function scriptCopy(): string {
    const scriptDir = mkdtempSync(join(tmpdir(), 'platform-paths-an-extension-uses-script-'));
    workDirs.push(scriptDir);
    const script = join(scriptDir, 'platform-paths-an-extension-uses.ts');
    cpSync(join(repoRoot, SCRIPT_PATHS[audience]), script);
    return script;
  }

  it('changes no file, and says it needs TypeScript 5 or 6, when the `typescript` it finds has no compiler, as in TypeScript 7', () => {
    const script = scriptCopy();
    const root = project({ ...files, ...TYPESCRIPT_7 });

    const stderr = runFailing(script, root);

    expect(stderr).toContain(
      'This script reads code with the TypeScript compiler, and the `typescript` package it found, version 7.0.2, has no compiler: the `typescript` package of TypeScript 7 exports only its version. The script needs TypeScript 5 or 6. There are two ways to give it one. The first changes nothing in the project: make an empty folder outside the project, write a `package.json` in it that holds `{"type": "module"}`, run `pnpm add typescript@5` in that folder, copy this script into it, and run the copy with the project folder as its argument: `node <folder>/platform-paths-an-extension-uses.ts <project folder>`. Without that `package.json`, Node prints a `MODULE_TYPELESS_PACKAGE_JSON` warning, which is harmless. The second installs TypeScript 5 in the project for the run: `pnpm add -D typescript@5`, with `-w` added at the root of a pnpm workspace. It changes `package.json` and the lockfile, so after the run put back the `typescript` version you had, with `pnpm add -D typescript@<your version>` (with `-w` again where you used it), or `pnpm remove typescript` if the project had none; do not use `git checkout` on those files, which would also undo the other uncommitted changes the upgrade made to them.',
    );
    expect(stderr).toContain('The script changed no file.');
    for (const [path, content] of Object.entries(files))
      expect(readFileSync(join(root, path), 'utf8'), path).toBe(content);
  });

  it('uses the TypeScript beside the script when the project’s has no compiler', () => {
    const script = scriptCopy();
    const besideScript = join(dirname(script), 'node_modules/typescript');
    mkdirSync(besideScript, { recursive: true });
    writeFileSync(join(besideScript, 'package.json'), '{"name":"typescript","main":"index.cjs"}');
    writeFileSync(
      join(besideScript, 'index.cjs'),
      `module.exports = require(${JSON.stringify(realTypeScript)});\n`,
    );
    const root = project({ ...files, ...TYPESCRIPT_7 });

    const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    expect(readFileSync(join(root, 'src/a.ts'), 'utf8')).not.toBe(files['src/a.ts']);
  });

  it('reports an unexpected error as a fault in the script, and changes no file', () => {
    const root = project({
      ...files,
      'node_modules/typescript/package.json': '{"name":"typescript","main":"index.cjs"}',
      'node_modules/typescript/index.cjs': `module.exports = { ...require(${JSON.stringify(realTypeScript)}), createProgram: () => { throw new TypeError('boom'); } };\n`,
    });

    const stderr = runFailing(join(repoRoot, SCRIPT_PATHS[audience]), root);

    expect(stderr).toMatch(
      /^The script failed on an unexpected error, before it changed any file\. This is a fault in the script; report it to Prisma with this output:\nTypeError: boom\n/,
    );
    for (const [path, content] of Object.entries(files))
      expect(readFileSync(join(root, path), 'utf8'), path).toBe(content);
  });

  it('changes no file when TypeScript does not take in one of them', () => {
    const root = project({
      ...files,
      'node_modules/typescript/package.json': '{"name":"typescript","main":"index.cjs"}',
      'node_modules/typescript/index.cjs': `module.exports = { ...require(${JSON.stringify(createRequire(import.meta.url).resolve('typescript'))}), createProgram: () => ({ getSourceFile: () => undefined }) };\n`,
    });

    const stderr = runFailing(join(repoRoot, SCRIPT_PATHS[audience]), root);

    expect(stderr).toContain('TypeScript did not take in');
    expect(stderr).toContain('The script changed no file.');
    for (const [path, content] of Object.entries(files))
      expect(readFileSync(join(root, path), 'utf8'), path).toBe(content);
  });
});

describe.each(AUDIENCES)('the %s script, when a write fails', (audience) => {
  it.skipIf(process.getuid?.() === 0)(
    'names the files it changed and the files it did not, and exits 1',
    () => {
      const files: Record<string, string> = {
        'a/x.ts': fixture('stops/a.ts.txt'),
        'b/y.ts': fixture('stops/a.ts.txt'),
        'c.ts': fixture('stops/a.ts.txt'),
      };
      const root = project(files);
      const readOnly = join(root, 'b/y.ts');
      chmodSync(readOnly, 0o444);
      try {
        const result = spawnSync(process.execPath, [join(repoRoot, SCRIPT_PATHS[audience]), root], {
          encoding: 'utf8',
        });
        const [, list = ''] = result.stderr.split(
          'The script changed the files listed above, and none of these:\n',
        );
        const notWritten = list
          .split('\n')
          .filter((line) => line.startsWith('  '))
          .map((line) => line.trim());
        const written = result.stdout.split('\n').filter(Boolean);
        const failed = /The write to (.+) failed, so that file may be partly written\./.exec(
          result.stderr,
        )?.[1];

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
          'Fix the cause and run the script again, or restore the changed files from version control.',
        );
        expect(failed).toBe('b/y.ts');
        expect([...written, failed, ...notWritten].sort()).toEqual(Object.keys(files).sort());
        for (const path of [...written, ...notWritten])
          expect(readFileSync(join(root, path), 'utf8') === files[path], path).toBe(
            notWritten.includes(path),
          );
      } finally {
        chmodSync(readOnly, 0o644);
      }
    },
  );
});
