import { deepEqual } from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(new URL('./lint-deps-focused.mjs', import.meta.url));

it('passes the pattern for the staged package folders to depcruise unchanged', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'lint-deps-focused-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const bin = join(repo, 'bin');
  const log = join(repo, 'pnpm-args.jsonl');
  const packageRoots = ['packages/café', 'packages/cost-in-$usd'].map((root) => join(repo, root));
  for (const folder of [bin, join(repo, 'scripts'), ...packageRoots]) {
    mkdirSync(folder, { recursive: true });
  }
  writeFileSync(
    join(bin, 'pnpm'),
    `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`,
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  copyFileSync(SCRIPT_PATH, join(repo, 'scripts/lint-deps-focused.mjs'));
  for (const packageRoot of packageRoots) {
    writeFileSync(join(packageRoot, 'package.json'), '{}');
    writeFileSync(join(packageRoot, 'index.ts'), 'export {};\n');
  }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', 'packages'], { cwd: repo });

  execFileSync(process.execPath, ['scripts/lint-deps-focused.mjs'], {
    cwd: repo,
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
  });

  deepEqual(readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse), [
    [
      'depcruise',
      '--config',
      'dependency-cruiser.config.mjs',
      '--include-only',
      '^(packages/café|packages/cost-in-\\$usd)(/|$)',
      'packages',
    ],
  ]);
});
