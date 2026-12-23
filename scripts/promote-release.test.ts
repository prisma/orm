import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./promote-release.ts', import.meta.url));

// Checks the promotion of release 8.1.0, with one package, against a stand-in registry client whose
// answer is minutes old, with `latest` at 8.0.1, and a stand-in curl that answers with the current
// `latest`, or with `body`, or fails with the HTTP `status`.
function check({
  latest = '8.0.1',
  body = JSON.stringify({ latest }),
  status = 200,
  published = true,
}: {
  latest?: string;
  body?: string;
  status?: number;
  published?: boolean;
}) {
  const dir = mkdtempSync(join(tmpdir(), 'promote-release-'));
  try {
    const release = join(dir, 'release');
    const manifestDir = join(release, 'packages', '9-public', '@prisma', 'orm-a');
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(join(release, 'package.json'), '{"version":"8.1.0"}');
    writeFileSync(join(manifestDir, 'package.json'), '{"name":"@prisma/orm-a","version":"8.1.0"}');
    const view = JSON.stringify({
      versions: ['8.0.1', '8.1.0', '8.2.0'],
      'dist-tags': { latest: '8.0.1' },
      time: { '8.0.1': '2026-01-01', '8.1.0': '2026-02-01', '8.2.0': '2026-03-01' },
    });
    writeFileSync(
      join(dir, 'npm'),
      [
        '#!/usr/bin/env bash',
        published ? `echo '${view}'` : 'echo "npm error code E404" >&2; exit 1',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'curl'),
      [
        '#!/usr/bin/env bash',
        '[[ "$*" = *" https://registry.npmjs.org/-/package/@prisma%2form-a/dist-tags" ]] || exit 1',
        status === 200 ? `echo '${body}'` : `echo "curl: (22) HTTP ${status}" >&2; exit 22`,
        '',
      ].join('\n'),
    );
    for (const name of ['npm', 'curl']) chmodSync(join(dir, name), 0o755);
    const planOut = join(dir, 'plan.json');
    const result = spawnSync(
      process.execPath,
      [script, '8.1.0', '--release-root', release, '--plan-out', planOut],
      { encoding: 'utf-8', env: { PATH: `${dir}:${process.env['PATH']}` } },
    );
    return {
      status: result.status,
      log: `${result.stdout}${result.stderr}`,
      plan: existsSync(planOut) ? JSON.parse(readFileSync(planOut, 'utf-8')) : undefined,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('promote-release.ts', () => {
  it('writes the plan of a promotion', () => {
    const result = check({});
    assert.equal(result.status, 0, result.log);
    assert.match(result.log, /@prisma\/orm-a: latest moves 8\.0\.1 -> 8\.1\.0/);
    assert.deepEqual(result.plan, {
      version: '8.1.0',
      packages: [{ name: '@prisma/orm-a', version: '8.1.0' }],
    });
  });

  it('sees a latest that moved minutes ago', () => {
    const result = check({ latest: '8.2.0' });
    assert.equal(result.status, 1, result.log);
    assert.match(result.log, /@prisma\/orm-a: 8\.2\.0 -> 8\.1\.0/);
    assert.equal(result.plan, undefined);
  });

  it('stops, and says why, when reading the current latest fails', () => {
    const result = check({ status: 503 });
    assert.equal(result.status, 1, result.log);
    assert.match(result.log, /Reading the current latest of @prisma\/orm-a failed.*HTTP 503/);
    assert.equal(result.plan, undefined);
  });

  it('names the package when the answer is not JSON', () => {
    const result = check({ body: '<html>Bad gateway</html>' });
    assert.equal(result.status, 1, result.log);
    assert.match(
      result.log,
      /^Reading the current latest of @prisma\/orm-a failed: the registry's answer is not JSON/,
    );
    assert.equal(result.plan, undefined);
  });

  it('names a package the registry does not have, whose tags it cannot read', () => {
    const result = check({ published: false, status: 401 });
    assert.equal(result.status, 1, result.log);
    assert.match(
      result.log,
      /not on the registry at the release version[\s\S]*@prisma\/orm-a@8\.1\.0/,
    );
  });
});
