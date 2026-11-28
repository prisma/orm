import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/facade-paths-an-application-uses/app/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
  extension:
    'upgrade-instructions/pending/facade-paths-an-application-uses/extension/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts',
} as const;

type Audience = keyof typeof SCRIPT_PATHS;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');
const removedPaths: readonly string[] = JSON.parse(
  readFileSync(join(here, 'fixtures/removed-paths.json'), 'utf8'),
);
const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function publishedPaths(packageName: string): ReadonlySet<string> {
  const manifest: { exports?: Record<string, unknown> } = JSON.parse(
    readFileSync(join(repoRoot, 'packages/9-public', packageName, 'package.json'), 'utf8'),
  );
  return new Set(
    Object.keys(manifest.exports ?? {}).map((subpath) =>
      subpath === '.' ? packageName : `${packageName}/${subpath.slice(2)}`,
    ),
  );
}

function isPublished(specifier: string): boolean {
  const [scope = '', name = ''] = specifier.split('/');
  return publishedPaths(`${scope}/${name}`).has(specifier);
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

describe.each(Object.keys(SCRIPT_PATHS) as Audience[])('the %s script', (audience) => {
  it('changes every removed facade path to a path that is published', () => {
    const root = project({ 'src/imports.ts': importsOf(removedPaths) });

    expect(run(audience, root)).toBe('src/imports.ts\n');

    const rewritten = specifiersIn(readFileSync(join(root, 'src/imports.ts'), 'utf8'));
    expect(rewritten).toHaveLength(removedPaths.length);
    expect(rewritten.filter((specifier) => !isPublished(specifier))).toEqual([]);
  });

  it('leaves every path a facade still publishes, and a second run changes nothing', () => {
    const kept = ['postgres', 'sqlite', 'mysql', 'mariadb', 'mongo'].flatMap((facade) => [
      ...publishedPaths(`@prisma/orm-${facade}`),
    ]);
    const source = importsOf(kept.filter((specifier) => !specifier.endsWith('/package.json')));
    const root = project({
      'src/kept.ts': source,
      'node_modules/x/index.ts': importsOf(removedPaths),
    });

    expect(run(audience, root)).toBe('');
    expect(readFileSync(join(root, 'src/kept.ts'), 'utf8')).toBe(source);
    expect(readFileSync(join(root, 'node_modules/x/index.ts'), 'utf8')).toBe(
      importsOf(removedPaths),
    );
  });
});

describe('where a pack import goes', () => {
  const source = [
    "import postgresPack from '@prisma/orm-postgres/target/pack';",
    'import sqlFamily from "@prisma/orm-postgres/family/pack";',
    "import mongoPack from '@prisma/orm-mongo/target/pack';",
    '',
  ].join('\n');

  it('is the facade’s own pack in an application', () => {
    const root = project({ 'prisma.config.ts': source });
    run('app', root);

    expect(readFileSync(join(root, 'prisma.config.ts'), 'utf8')).toBe(
      [
        "import postgresPack from '@prisma/orm-postgres/target';",
        'import sqlFamily from "@prisma/orm-postgres/family";',
        "import mongoPack from '@prisma/orm-mongo/target';",
        '',
      ].join('\n'),
    );
  });

  it('is the platform package’s pack in an extension', () => {
    const root = project({ 'src/pack.ts': source });
    run('extension', root);

    expect(readFileSync(join(root, 'src/pack.ts'), 'utf8')).toBe(
      [
        "import postgresPack from '@prisma/orm-target-postgres/target/pack';",
        'import sqlFamily from "@prisma/orm-family-sql/family/pack";',
        "import mongoPack from '@prisma/orm-target-mongo/target/pack';",
        '',
      ].join('\n'),
    );
  });
});

describe('an import of a name a facade’s runtime re-exports', () => {
  const source = [
    "import { param } from '@prisma/orm-mysql/relational-core/expression';",
    "import { isStructuredError } from '@prisma/orm-postgres/utils/structured-error';",
    "import { param as p, createRawSql } from '@prisma/orm-sqlite/relational-core/expression';",
    '',
  ].join('\n');

  it('goes to the facade’s runtime in an application when it imports only that name', () => {
    const root = project({ 'src/raw.ts': source });
    run('app', root);

    expect(readFileSync(join(root, 'src/raw.ts'), 'utf8')).toBe(
      [
        "import { param } from '@prisma/orm-mysql/runtime';",
        "import { isStructuredError } from '@prisma/orm-postgres/runtime';",
        "import { param as p, createRawSql } from '@prisma/orm-family-sql/relational-core/expression';",
        '',
      ].join('\n'),
    );
  });

  it('goes to the platform package in an extension', () => {
    const root = project({ 'src/raw.ts': source });
    run('extension', root);

    expect(readFileSync(join(root, 'src/raw.ts'), 'utf8')).toBe(
      [
        "import { param } from '@prisma/orm-family-sql/relational-core/expression';",
        "import { isStructuredError } from '@prisma/orm-framework/utils/structured-error';",
        "import { param as p, createRawSql } from '@prisma/orm-family-sql/relational-core/expression';",
        '',
      ].join('\n'),
    );
  });
});
