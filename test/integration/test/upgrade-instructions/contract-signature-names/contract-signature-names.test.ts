import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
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
import {
  importedNamesPattern,
  jsonReadersSearch,
  leftoverNamesSearch,
  membersPattern,
} from './guide-searches';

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
  return runScript(SCRIPT_PATHS[audience], root);
}

function runScript(script: string, root: string): string {
  const result = spawnSync(process.execPath, [join(repoRoot, script), root], {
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
  'src/overlay.ts',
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

    for (const path of ['src/map.ts', 'src/pins.ts'])
      expect(readFileSync(join(root, path), 'utf8'), path).toBe(
        readFileSync(join(before, path), 'utf8'),
      );
    expect(readFileSync(join(root, 'docs/map.md'), 'utf8')).toBe(
      readFileSync(join(before, 'docs/map.md'), 'utf8'),
    );
    expect(readFileSync(join(root, 'src/handle-error.ts'), 'utf8')).toContain(
      "'CONTRACT.MARKER_REQUIRED'",
    );
  });
});

it('leaves every name a file imports from another file of the project exported by that file', () => {
  const sources = Object.entries(tree(after)).filter(([path]) => /\.ts$/.test(path));
  const files = new Map(sources);
  const imports = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*'\.\/([\w-]+)'/g;
  let checked = 0;
  for (const [path, source] of sources)
    for (const match of source.matchAll(imports)) {
      const target = files.get(join(dirname(path), `${match[2]}.ts`));
      if (target === undefined) continue;
      for (const name of (match[1] ?? '')
        .split(',')
        .map((entry) => entry.replace(/^\s*type\s+/, '').trim())) {
        expect(target, `${path} imports ${name}`).toMatch(
          new RegExp(`export (?:async )?(?:function|const|let|class|interface|type) ${name}\\b`),
        );
        checked++;
      }
    }
  expect(checked).toBeGreaterThan(0);
});

describe('beside platform-paths-an-extension-uses', () => {
  const PLATFORM_PATHS =
    'upgrade-instructions/pending/platform-paths-an-extension-uses/extension/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts';

  function project(): string {
    const root = mkdtempSync(join(tmpdir(), 'contract-signature-order-'));
    workDirs.push(root);
    cpSync(join(here, 'fixtures/order/before'), root, { recursive: true });
    return root;
  }

  it('gives the same result whichever runs first', () => {
    const signatureFirst = project();
    runScript(SCRIPT_PATHS.extension, signatureFirst);
    runScript(PLATFORM_PATHS, signatureFirst);
    const pathsFirst = project();
    runScript(PLATFORM_PATHS, pathsFirst);
    runScript(SCRIPT_PATHS.extension, pathsFirst);

    expect(tree(signatureFirst)).toEqual(tree(pathsFirst));
    expect(tree(pathsFirst)).toEqual(tree(join(here, 'fixtures/order/after')));
  });
});

it('ships the same script to applications and extension authors', () => {
  expect(readFileSync(join(repoRoot, SCRIPT_PATHS.app), 'utf8')).toBe(
    readFileSync(join(repoRoot, SCRIPT_PATHS.extension), 'utf8'),
  );
});

describe('the renamed names', () => {
  it('are every name the last release published that is renamed, from every section of the rename table', async () => {
    const table: {
      identifiers: Record<string, string>;
      renamedAgain: Record<string, string>;
    } = JSON.parse(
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
    const recordedExports = new Set(
      readdirSync(publicDir)
        .filter((name) => existsSync(join(publicDir, name, 'api-breaks.json')))
        .flatMap((name) =>
          (
            JSON.parse(readFileSync(join(publicDir, name, 'api-breaks.json'), 'utf8')) as {
              export: string;
            }[]
          ).map((record) => record.export),
        ),
    );
    const final = (name: string) => table.renamedAgain[name] ?? name;
    const { EXPORTS, MEMBERS, VALUES } = await import(join(repoRoot, SCRIPT_PATHS.app));
    const expected = Object.fromEntries([
      ...Object.entries(table.identifiers)
        .map(([old, now]) => [old, final(now)] as const)
        .filter(([old, now]) => published.has(now) && !Object.hasOwn(VALUES, old)),
      ...Object.entries(table.renamedAgain).filter(([old]) => recordedExports.has(old)),
      ['SpaceSignature', 'SpaceSignOutcome'],
    ]);
    const sorted = (record: Record<string, string>) =>
      Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    expect(Object.keys(expected)).toEqual(
      expect.arrayContaining(['errorHashMismatch', 'VERIFY_CODE_HASH_MISMATCH']),
    );
    expect(sorted({ ...EXPORTS, ...MEMBERS })).toEqual(sorted(expected));
    expect(Object.keys(EXPORTS).filter((name) => Object.hasOwn(MEMBERS, name))).toEqual([]);
  });

  it('are exports where a package declares them, and members where an interface or options object holds them', async () => {
    const publicDir = join(repoRoot, 'packages/9-public/@prisma');
    const lines = readdirSync(publicDir).flatMap((name) =>
      readFileSync(join(publicDir, name, 'api.txt'), 'utf8').split('\n'),
    );
    const declared = new Set(
      lines.flatMap(
        (line) =>
          /^[^ ]+: (?:function|interface|type|const|class|enum) ([\w$]+)/.exec(line)?.slice(1) ??
          [],
      ),
    );
    const { EXPORTS, MEMBERS } = await import(join(repoRoot, SCRIPT_PATHS.app));
    const exported = Object.entries(EXPORTS as Record<string, string>).filter(
      ([old]) => old !== 'SpaceSignature',
    );

    expect(exported.filter(([, now]) => !declared.has(now))).toEqual([]);
    expect(
      Object.values(MEMBERS as Record<string, string>).filter(
        (now) =>
          declared.has(now) ||
          !lines.some((line) => new RegExp(`(?:property|method|readonly) ${now}\\b`).test(line)),
      ),
    ).toEqual([]);
  });
});

describe('the guides’ searches', () => {
  it.each(AUDIENCES)('in the %s guide are built from the script’s names', (audience) => {
    const guide = readFileSync(join(repoRoot, GUIDE_PATHS[audience]), 'utf8');
    const matches = guideChange(GUIDE_PATHS[audience], 'contract-signature-published-names')
      .detection?.matches;

    expect(matches).toEqual([
      importedNamesPattern(),
      membersPattern(),
      '@prisma/orm-target-mysql/target/marker-lock',
    ]);
    expect(guide).toContain(leftoverNamesSearch());
    expect(guide).toContain(jsonReadersSearch());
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
