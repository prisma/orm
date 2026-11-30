import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { guideChange, patternsOf } from '../guide-detections';

const SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/contract-signature-names/app/scripts/contract-signature-names/contract-signature-names.ts',
  extension:
    'upgrade-instructions/pending/contract-signature-names/extension/scripts/contract-signature-names/contract-signature-names.ts',
} as const;

const GUIDE_PATHS = {
  app: 'upgrade-instructions/pending/contract-signature-names/app/instructions.md',
  extension: 'upgrade-instructions/pending/contract-signature-names/extension/instructions.md',
} as const;

type Audience = keyof typeof SCRIPT_PATHS;
const AUDIENCES: readonly Audience[] = ['app', 'extension'];

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');
const before = join(here, 'fixtures/before');
const after = join(here, 'fixtures/after');

/**
 * A fixture's `package.json` is kept as `package.fixture.json`, so the workspace does not take the
 * fixture for one of its packages; a copy of the fixture names it `package.json`.
 */
const FIXTURE_MANIFEST = 'package.fixture.json';
const asProjectPath = (path: string) => (path === FIXTURE_MANIFEST ? 'package.json' : path);

const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function filesUnder(root: string, dir = root): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(root, path) : [relative(root, path)];
  });
}

function tree(root: string): Record<string, string> {
  return Object.fromEntries(
    filesUnder(root)
      .sort()
      .map((path) => [asProjectPath(path), readFileSync(join(root, path), 'utf8')]),
  );
}

function copyOfBefore(): string {
  const root = mkdtempSync(join(tmpdir(), 'contract-signature-names-'));
  workDirs.push(root);
  cpSync(before, root, { recursive: true });
  renameSync(join(root, FIXTURE_MANIFEST), join(root, 'package.json'));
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

const changed = [
  '.github/workflows/deploy.yml',
  'docs/deploy.md',
  'package.json',
  'scripts/check.sh',
  'src/db.ts',
  'src/deploy.ts',
  'src/extension.ts',
  'src/handle-error.ts',
];

describe.each(AUDIENCES)('the %s script', (audience) => {
  it('renames the flag, the codes, the JSON fields and the published names, and a second run changes nothing', () => {
    const root = copyOfBefore();

    expect(run(audience, root).split('\n').filter(Boolean).sort()).toEqual(changed);
    expect(tree(root)).toEqual(tree(after));

    expect(run(audience, root)).toBe('');
    expect(tree(root)).toEqual(tree(after));
  });

  it('leaves a project’s own marker, a removed code and an unrelated flag as they were', () => {
    const root = copyOfBefore();
    run(audience, root);

    expect(readFileSync(join(root, 'src/map.ts'), 'utf8')).toBe(
      readFileSync(join(before, 'src/map.ts'), 'utf8'),
    );
    expect(readFileSync(join(root, 'docs/map.md'), 'utf8')).toBe(
      readFileSync(join(before, 'docs/map.md'), 'utf8'),
    );
    expect(readFileSync(join(root, 'src/handle-error.ts'), 'utf8')).toContain(
      "'CONTRACT.MARKER_REQUIRED'",
    );
  });
});

it('ships the same script to applications and extension authors', () => {
  expect(readFileSync(join(repoRoot, SCRIPT_PATHS.app), 'utf8')).toBe(
    readFileSync(join(repoRoot, SCRIPT_PATHS.extension), 'utf8'),
  );
});

describe('the renamed names', () => {
  it('are every renamed name a Prisma package publishes, and the signing outcome', async () => {
    const table: { identifiers: Record<string, string> } = JSON.parse(
      readFileSync(
        join(repoRoot, 'projects/prismas-own-tables/tools/rename-marker-to-signature.json'),
        'utf8',
      ),
    );
    const publicDir = join(repoRoot, 'packages/9-public/@prisma');
    const published = new Set(
      readdirSync(publicDir).flatMap(
        (name) =>
          readFileSync(join(publicDir, name, 'api.txt'), 'utf8').match(/[A-Za-z_$][\w$]*/g) ?? [],
      ),
    );
    const expected = Object.fromEntries(
      [
        ...Object.entries(table.identifiers).filter(([, now]) => published.has(now)),
        ['SpaceSignature', 'SpaceSignOutcome'],
      ].sort(([a], [b]) => (a === b ? 0 : (a ?? '') < (b ?? '') ? -1 : 1)),
    );
    const { NAMES } = await import(join(repoRoot, SCRIPT_PATHS.app));
    const sorted = (record: Record<string, string>) =>
      Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    expect(sorted(NAMES)).toEqual(sorted(expected));
  });
});

describe('the guides’ detection', () => {
  it.each(AUDIENCES)(
    'finds every file the %s script changes, and not the project’s own marker',
    (audience) => {
      const ids = [
        'contract-signature-flag',
        'contract-signature-error-codes',
        'contract-signature-json-fields',
        'contract-signature-published-names',
      ];
      const patterns = ids.flatMap((id) => patternsOf(guideChange(GUIDE_PATHS[audience], id)));
      const matches = (path: string) =>
        patterns.some((pattern) =>
          pattern.test(
            readFileSync(join(before, path === 'package.json' ? FIXTURE_MANIFEST : path), 'utf8'),
          ),
        );

      for (const path of changed) expect(matches(path), path).toBe(true);
      expect(matches('src/map.ts')).toBe(false);
      expect(matches('docs/map.md')).toBe(false);
    },
  );
});
