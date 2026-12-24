import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { examples, integrationPaths, leftOut, packages, pnpmArgumentsOf } from './test-mongodb.mjs';

const repoRoot = join(import.meta.dirname, '..');
const INTEGRATION = 'test/integration/';
const LOCAL_IMPORT = /(?:\bfrom|\bimport|\bimport\()\s*['"](\.{1,2}\/[^'"]+)['"]/g;

const files = new Set(
  execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '*.ts', '*.tsx', '*.mts'],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
    .split('\n')
    .filter((file) => file !== '' && existsSync(join(repoRoot, file))),
);

function importsOf(file, source) {
  return [...source.matchAll(LOCAL_IMPORT)].flatMap(([, specifier]) => {
    const path = join(dirname(file), specifier);
    const found = [path, `${path}.ts`, `${path}.tsx`, `${path}.mts`, `${path}/index.ts`].find(
      (candidate) => files.has(candidate),
    );
    return found === undefined ? [] : [found];
  });
}

const parsed = new Map();
function parse(file) {
  const known = parsed.get(file);
  if (known !== undefined) return known;
  const source = readFileSync(join(repoRoot, file), 'utf8');
  const result = {
    startsServer: /['"]mongodb-memory-server['"]/.test(source),
    imports: importsOf(file, source),
  };
  parsed.set(file, result);
  return result;
}

function reachesServer(file) {
  const seen = new Set([file]);
  for (const next of seen) {
    const { startsServer, imports } = parse(next);
    if (startsServer) return true;
    for (const imported of imports) seen.add(imported);
  }
  return false;
}

function packageNameOf(file) {
  let folder = dirname(file);
  while (!existsSync(join(repoRoot, folder, 'package.json'))) folder = dirname(folder);
  return JSON.parse(readFileSync(join(repoRoot, folder, 'package.json'), 'utf8')).name;
}

const selects = (path) => (file) => file.slice(INTEGRATION.length).includes(path);

function isSelected(file) {
  return file.startsWith(INTEGRATION)
    ? integrationPaths.some((path) => selects(path)(file))
    : [...packages, ...examples].includes(packageNameOf(file));
}

const mongoTests = [...files].filter(
  (file) => /\.test\.(?:ts|tsx|mts)$/.test(file) && reachesServer(file),
);

describe('the tests that run on every MongoDB version CI uses', () => {
  it('include every test file that starts a server, or name it as left out', () => {
    assert.ok(mongoTests.length > 100, `found only ${mongoTests.length} MongoDB test files`);
    const missed = mongoTests.filter((file) => !isSelected(file) && !Object.hasOwn(leftOut, file));
    assert.deepEqual(
      missed,
      [],
      'These files start MongoDB, and the job "MongoDB 9.0 Tests" does not run them. Select them in scripts/test-mongodb.mjs, or name them in its leftOut with the reason.',
    );
  });

  it('leave out only files that exist, import the server and are not selected', () => {
    for (const file of Object.keys(leftOut)) {
      assert.ok(mongoTests.includes(file), `${file} does not import the server: remove it`);
      assert.ok(!isSelected(file), `${file} is selected and left out`);
    }
  });

  it('have no entry that selects nothing', () => {
    const integration = mongoTests.filter((file) => file.startsWith(INTEGRATION));
    const owners = new Set(
      mongoTests.filter((file) => !file.startsWith(INTEGRATION)).map(packageNameOf),
    );
    assert.deepEqual(
      integrationPaths.filter((path) => !integration.some(selects(path))),
      [],
    );
    assert.deepEqual(
      [...packages, ...examples].filter((name) => !owners.has(name)),
      [],
    );
  });

  it('run in the three parts the job names', () => {
    const workflow = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    for (const part of ['packages', 'integration', 'examples']) {
      assert.ok(workflow.includes(`run: pnpm test:mongodb ${part}\n`), part);
      assert.ok(pnpmArgumentsOf(part).includes('test'));
    }
    assert.throws(() => pnpmArgumentsOf(undefined), /Expected one part/);
  });
});
