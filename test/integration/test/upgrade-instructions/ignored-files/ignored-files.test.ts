import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');

const AUDIENCES = ['app', 'extension'] as const;
type Audience = (typeof AUDIENCES)[number];

const scriptPath = (audience: Audience, name: string) =>
  `skills/prisma-8/upgrading/${audience}/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/${name}/${name}.ts`;

/** For each script, a file it changes. */
const CHANGED_FILES = {
  'facade-paths-an-application-uses': {
    name: 'db.ts',
    content: readFileSync(join(here, 'fixtures/db.ts'), 'utf8'),
  },
  'platform-paths-an-extension-uses': {
    name: 'errors.ts',
    content: readFileSync(
      join(here, '../platform-paths-an-extension-uses/fixtures/backtick/input.ts'),
      'utf8',
    ),
  },
  'contract-signature-names': {
    name: 'errors.ts',
    content: "if (error.code === 'CONTRACT.MARKER_MISSING') {}\n",
  },
  'stored-files-format-version': {
    name: 'contract.json',
    content: '{"schemaVersion":"1","targetFamily":"sql","storage":{}}\n',
  },
} as const;

type Script = keyof typeof CHANGED_FILES;
const SCRIPTS = Object.keys(CHANGED_FILES) as Script[];

const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'upgrade-scripts-ignored-files-'));
  workDirs.push(root);
  return root;
}

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function git(root: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}

/** A git repository whose `.gitignore` ignores `wip/`, `vendor/` and every name starting with `ignored-`, with `vendor/kept/` tracked anyway. */
function repository(files: Readonly<Record<string, string>>): string {
  const root = workDir();
  git(root, 'init', '--quiet');
  write(root, { '.gitignore': 'wip/\nvendor/\nignored-*\n', ...files });
  git(root, 'add', '--force', 'vendor/kept');
  return root;
}

function run(script: string, root: string) {
  return spawnSync(process.execPath, [join(repoRoot, script), root], { encoding: 'utf8' });
}

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');

describe.each(
  SCRIPTS.flatMap((script) => AUDIENCES.map((audience) => [script, audience] as const)),
)('the %s script for the %s audience', (script, audience) => {
  const { name, content } = CHANGED_FILES[script];
  const ignored = [`wip/copy/${name}`, `src/ignored-${name}`];
  const walked = [`src/${name}`, `vendor/kept/${name}`];
  const files = Object.fromEntries([...ignored, ...walked].map((path) => [path, content]));

  it('leaves the files and folders git ignores, and changes a tracked file in an ignored folder', () => {
    const root = repository(files);

    const result = run(scriptPath(audience, script), root);

    expect(result.status, result.stderr).toBe(0);
    for (const path of ignored) expect(read(root, path), path).toBe(content);
    for (const path of walked) expect(read(root, path), path).not.toBe(content);
  });

  it('changes the folder it is given even when git ignores it', () => {
    const root = repository(files);

    const result = run(scriptPath(audience, script), join(root, 'wip/copy'));

    expect(result.status, result.stderr).toBe(0);
    expect(read(root, `wip/copy/${name}`)).not.toBe(content);
  });

  it('changes every folder outside a git repository', () => {
    const root = workDir();
    write(root, { '.gitignore': 'wip/\n', [`wip/copy/${name}`]: content });

    const result = run(scriptPath(audience, script), root);

    expect(result.status, result.stderr).toBe(0);
    expect(read(root, `wip/copy/${name}`)).not.toBe(content);
  });
});

describe.each(AUDIENCES)('the contract-hash-inputs script for the %s audience', (audience) => {
  const fixtures = join(here, '../contract-hash-inputs/fixtures');
  const script = scriptPath(audience, 'contract-hash-inputs');
  const handWritten = {
    'vendor/kept/README.md': '',
    'wip/customer-repo/migrations/app/20260826T1200_init/migration.json':
      '{"version":1,"name":"init","timestamp":"2026-08-26T12:00:00.000Z"}\n',
    'wip/customer-repo/migrations/app/20260826T1200_init/ops.json': '[]\n',
  };

  it('upgrades the project and leaves a hand-written migration in a folder git ignores', () => {
    const root = repository(handWritten);
    cpSync(join(fixtures, 'before/postgres-app'), join(root, 'app'), { recursive: true });

    const result = run(script, root);

    expect(result.status, result.stderr).toBe(0);
    expect(read(root, 'app/src/prisma/contract.json')).toBe(
      readFileSync(join(fixtures, 'after/postgres-app/src/prisma/contract.json'), 'utf8'),
    );
    for (const [path, content] of Object.entries(handWritten))
      expect(read(root, path), path).toBe(content);
  });
});

function tree(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry): [string, string] => {
        const path = join(entry.parentPath, entry.name);
        return [relative(dir, path), readFileSync(path, 'utf8')];
      })
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

const STORED_FILE_FIXTURES = {
  'stored-files-format-version': {
    fixtures: join(here, '../stored-files-format-version/fixtures'),
    project: 'app',
  },
  'contract-hash-inputs': {
    fixtures: join(here, '../contract-hash-inputs/fixtures'),
    project: 'postgres-app',
  },
} as const;

describe.each(
  (['stored-files-format-version', 'contract-hash-inputs'] as const).flatMap((script) =>
    AUDIENCES.map((audience) => [script, audience] as const),
  ),
)('the %s script for the %s audience', (script, audience) => {
  const { fixtures, project } = STORED_FILE_FIXTURES[script];
  const before = join(fixtures, 'before', project);

  it('upgrades a migrations folder git ignores, and leaves a copy of it in an ignored folder', () => {
    const root = workDir();
    cpSync(before, root, { recursive: true });
    cpSync(join(before, 'migrations'), join(root, 'wip/copy/migrations'), { recursive: true });
    git(root, 'init', '--quiet');
    write(root, { '.gitignore': 'migrations/\nwip/\n' });

    const result = run(scriptPath(audience, script), root);

    expect(result.status, result.stderr).toBe(0);
    expect(tree(join(root, 'migrations'))).toEqual(
      tree(join(fixtures, 'after', project, 'migrations')),
    );
    expect(tree(join(root, 'wip/copy/migrations'))).toEqual(tree(join(before, 'migrations')));
  });

  it('leaves an ignored folder that holds a copy of a migrations folder directly', () => {
    const root = workDir();
    cpSync(before, root, { recursive: true });
    cpSync(join(before, 'migrations'), join(root, 'wip/migrations'), { recursive: true });
    const stray = '{"schemaVersion":"1","targetFamily":"sql","storage":{}}\n';
    write(root, { '.gitignore': 'migrations/\nwip/\n', 'wip/stray/contract.json': stray });
    git(root, 'init', '--quiet');

    const result = run(scriptPath(audience, script), root);

    expect(result.status, result.stderr).toBe(0);
    expect(tree(join(root, 'wip/migrations'))).toEqual(tree(join(before, 'migrations')));
    expect(read(root, 'wip/stray/contract.json')).toBe(stray);
  });
});

const OLD_REF = '{"hash":"empty","invariants":[]}\n';
const NEW_REF = '{"formatVersion":1,"hash":"empty","invariants":[]}\n';

describe.each(AUDIENCES)('the refs of a migrations folder, for the %s audience', (audience) => {
  const script = scriptPath(audience, 'stored-files-format-version');

  it('are upgraded when git ignores the folder and it holds nothing else', () => {
    const root = repository({
      'vendor/kept/README.md': '',
      '.gitignore': 'migrations/\n',
      'migrations/app/refs/db.json': OLD_REF,
    });

    const result = run(script, root);

    expect(result.status, result.stderr).toBe(0);
    expect(read(root, 'migrations/app/refs/db.json')).toBe(NEW_REF);
  });

  it('are upgraded when git ignores a ref file', () => {
    const root = repository({
      'vendor/kept/README.md': '',
      '.gitignore': 'local.json\n',
      'migrations/app/refs/db.json': OLD_REF,
      'migrations/app/refs/local.json': OLD_REF,
    });

    const result = run(script, root);

    expect(result.status, result.stderr).toBe(0);
    expect(read(root, 'migrations/app/refs/local.json')).toBe(NEW_REF);
  });
});
