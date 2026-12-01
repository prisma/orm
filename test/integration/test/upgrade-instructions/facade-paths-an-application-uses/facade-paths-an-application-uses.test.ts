import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const SCRIPT_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
} as const;

const GUIDE_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
} as const;

type Audience = keyof typeof SCRIPT_PATHS;
const AUDIENCES: readonly Audience[] = ['app', 'extension'];
const FACADES = ['postgres', 'sqlite', 'mysql', 'mariadb', 'mongo'] as const;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');

/**
 * Each removed facade path and the module it forwarded, read from the
 * `./<path>: everything from <module>` lines of the facades' `api.txt` at the
 * commit before the facades stopped forwarding them. The families have since
 * renamed `contract/canonicalization-hooks` to `contract/normal-form`, and MySQL
 * `target/marker-lock` to `target/signature-lock`, so those rows name the new path.
 */
const forwardedPaths: ReadonlyArray<{ readonly path: string; readonly forwarded: string }> =
  JSON.parse(readFileSync(join(here, 'fixtures/forwarded-paths.json'), 'utf8'));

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

function publishedPaths(packageName: string): readonly string[] {
  const manifest: { exports?: Record<string, unknown> } = JSON.parse(
    readFileSync(join(repoRoot, 'packages/9-public', packageName, 'package.json'), 'utf8'),
  );
  return Object.keys(manifest.exports ?? {})
    .filter((subpath) => subpath !== './package.json')
    .map((subpath) => (subpath === '.' ? packageName : `${packageName}/${subpath.slice(2)}`));
}

const keptPaths = FACADES.flatMap((facade) => publishedPaths(`@prisma/orm-${facade}`));

const DECLARED_NAME =
  /^(?:export\s+)?(?:type\s+)?(?:abstract\s+)?(?:class|function|const|let|type|interface|enum|namespace)\s+([\w$]+)/;

/** The names `specifier` exports, read from its package's `api.txt`. */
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
    if (rest.startsWith('export default')) names.add('default');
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
      const clause = match[1] ?? '';
      const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? '';
      return {
        names: [
          ...(/^[\w$]+/.test(clause) ? ['default'] : []),
          ...[...named.matchAll(/([\w$]+)(?:\s+as\s+[\w$]+)?/g)].map((name) => name[1] ?? ''),
        ],
        from: match[2] ?? '',
      };
    },
  );
}

const forwardedModule = new Map(forwardedPaths.map(({ path, forwarded }) => [path, forwarded]));

/** The names an import takes that its module does not export; a removed path exports what it forwarded. */
function namesNotExported(source: string): string[] {
  return importsIn(source).flatMap(({ names, from }) => {
    const exported = exportedNames(forwardedModule.get(from) ?? from);
    return names.filter((name) => !exported.has(name)).map((name) => `${from}: ${name}`);
  });
}

function importsOf(specifiers: readonly string[]): string {
  return specifiers.map((specifier, i) => `import * as m${i} from '${specifier}';\n`).join('');
}

function specifiersIn(source: string): string[] {
  return [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1] ?? '');
}

function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'facade-paths-an-application-uses-'));
  workDirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function run(audience: Audience, root: string): string {
  const result = spawnSync(process.execPath, [join(repoRoot, SCRIPT_PATHS[audience]), root], {
    encoding: 'utf8',
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout;
}

describe.each(AUDIENCES)('the %s script', (audience) => {
  it('changes every removed facade path to the module the facade forwarded, and a second run changes nothing', () => {
    const root = project({ 'src/imports.ts': importsOf(forwardedPaths.map(({ path }) => path)) });

    expect(run(audience, root)).toBe('src/imports.ts\n');
    const rewritten = readFileSync(join(root, 'src/imports.ts'), 'utf8');
    expect(specifiersIn(rewritten)).toEqual(forwardedPaths.map(({ forwarded }) => forwarded));

    expect(run(audience, root)).toBe('');
    expect(readFileSync(join(root, 'src/imports.ts'), 'utf8')).toBe(rewritten);
  });

  it('leaves every path a facade still publishes', () => {
    const removed = importsOf(forwardedPaths.map(({ path }) => path));
    const root = project({
      'src/kept.ts': importsOf(keptPaths),
      'node_modules/x/index.ts': removed,
    });

    expect(run(audience, root)).toBe('');
    expect(readFileSync(join(root, 'src/kept.ts'), 'utf8')).toBe(importsOf(keptPaths));
    expect(readFileSync(join(root, 'node_modules/x/index.ts'), 'utf8')).toBe(removed);
  });
});

describe('an import that takes only what a facade’s own module re-exports', () => {
  const source = fixture('own-module/input.ts');

  it('names only what each removed path exported', () => {
    expect(namesNotExported(source)).toEqual([]);
  });

  it('goes to that module in an application, and every other import to the platform package', () => {
    const root = project({ 'src/raw.ts': source });
    run('app', root);
    const rewritten = readFileSync(join(root, 'src/raw.ts'), 'utf8');

    expect(rewritten).toBe(fixture('own-module/app.ts'));
    expect(namesNotExported(rewritten)).toEqual([]);
  });

  it('goes to the platform package in an extension', () => {
    const root = project({ 'src/raw.ts': source });
    run('extension', root);
    const rewritten = readFileSync(join(root, 'src/raw.ts'), 'utf8');

    expect(rewritten).toBe(fixture('own-module/extension.ts'));
    expect(namesNotExported(rewritten)).toEqual([]);
  });
});

describe('an import after a comment that says "import"', () => {
  it.each(['commented-pack', 'commented-param'])(
    'still goes to the facade’s own module in an application: %s',
    (name) => {
      const root = project({ 'src/commented.ts': fixture(`${name}/input.ts`) });
      run('app', root);

      expect(readFileSync(join(root, 'src/commented.ts'), 'utf8')).toBe(fixture(`${name}/app.ts`));
    },
  );
});

describe.each(AUDIENCES)(
  'the %s script, given a template literal with no substitution',
  (audience) => {
    it('rewrites it as it rewrites a quoted specifier', () => {
      const root = project({ 'src/dynamic.ts': fixture('template-literal/input.txt') });

      expect(run(audience, root)).toBe('src/dynamic.ts\n');
      expect(readFileSync(join(root, 'src/dynamic.ts'), 'utf8')).toBe(
        fixture('template-literal/output.txt'),
      );
    });
  },
);

describe.each(AUDIENCES)('the %s script’s list of removed paths', (audience) => {
  it('is exactly the paths the last release published that each facade no longer publishes', async () => {
    const { REMOVED }: { REMOVED: Readonly<Record<string, ReadonlySet<string>>> } = await import(
      join(repoRoot, SCRIPT_PATHS[audience])
    );
    const listed = FACADES.flatMap((facade) =>
      [...(REMOVED[facade] ?? [])].map((subpath) => `@prisma/orm-${facade}/${subpath}`),
    );

    expect(listed.sort()).toEqual(forwardedPaths.map(({ path }) => path).sort());
    expect(listed.filter((path) => keptPaths.includes(path))).toEqual([]);
  });

  it('leaves a path the last release did not publish', () => {
    const absent = fixture('absent-from-last-release/input.ts');
    const root = project({ 'src/snapshot.ts': absent });

    expect(run(audience, root)).toBe('');
    expect(readFileSync(join(root, 'src/snapshot.ts'), 'utf8')).toBe(absent);
  });
});

describe.each(AUDIENCES)('the %s script, run through a symbolic link', (audience) => {
  it('still rewrites the project', () => {
    const script = join(repoRoot, SCRIPT_PATHS[audience]);
    const links = mkdtempSync(join(tmpdir(), 'facade-paths-link-'));
    workDirs.push(links);
    symlinkSync(dirname(script), join(links, 'scripts'));
    const [removed] = forwardedPaths;
    if (removed === undefined) throw new Error('the fixture lists no removed path');
    const root = project({ 'src/a.ts': importsOf([removed.path]) });

    const result = spawnSync(process.execPath, [join(links, 'scripts', basename(script)), root], {
      encoding: 'utf8',
    });

    expect(result.stdout).toBe('src/a.ts\n');
    expect(readFileSync(join(root, 'src/a.ts'), 'utf8')).toBe(importsOf([removed.forwarded]));
  });
});

describe.each(AUDIENCES)('the %s guide’s detection', (audience) => {
  const patterns = detectionPatterns(GUIDE_PATHS[audience], 'facade-paths-an-application-uses');
  const detectsQuoted = (specifier: string) =>
    patterns.some((pattern) => pattern.test(`import * as m from '${specifier}';`));
  const detectsTemplate = (specifier: string) =>
    patterns.some((pattern) => pattern.test(`await import(\`${specifier}\`);`));
  const detects = (specifier: string) => detectsQuoted(specifier) && detectsTemplate(specifier);
  const detectsEither = (specifier: string) =>
    detectsQuoted(specifier) || detectsTemplate(specifier);

  it('matches every removed facade path, quoted or in a template literal', () => {
    expect(forwardedPaths.map(({ path }) => path).filter((path) => !detects(path))).toEqual([]);
  });

  it('matches no path a facade still publishes, in either form', () => {
    expect(keptPaths.filter(detectsEither)).toEqual([]);
  });
});
