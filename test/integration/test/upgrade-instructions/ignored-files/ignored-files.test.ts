import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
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
    content: "import { createPostgresAdapter } from '@prisma/orm-postgres/adapter';\n",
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
