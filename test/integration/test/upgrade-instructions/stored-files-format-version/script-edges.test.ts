import { spawnSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type Audience,
  copyFixture,
  emptyProject,
  readTree,
  removeWorkDirs,
  repoRoot,
  runScript,
  SCRIPT_PATHS,
  writeFile,
} from './test-helpers';

afterAll(removeWorkDirs);

const SNAPSHOT =
  'app/migrations/snapshots/269d0430c7c70fa502e75feb52d9219c0339daa041c6cc9fb4ecb5ad8d0373b6/contract.json';

describe('a stored file the script cannot vouch for', () => {
  it('is reported when its formatVersion is not 1', () => {
    const root = copyFixture('after');
    const text = readFileSync(join(root, SNAPSHOT), 'utf8');
    const edited = text.replace('"formatVersion":1', '"formatVersion":null');
    expect(edited).not.toBe(text);
    writeFile(root, SNAPSHOT, edited);
    const run = runScript(root);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`${SNAPSHOT}: its "formatVersion" is null`);
  });

  it('leaves a formatVersion alone in a JSON file that is not stored by Prisma', () => {
    const root = emptyProject();
    writeFile(root, 'settings.json', '{ "formatVersion": "draft" }\n');
    expect(runScript(root).status).toBe(0);
  });

  it('is reported when a snapshot holds a JSON value that is not an object', () => {
    const root = copyFixture('after');
    writeFile(root, SNAPSHOT, '[]\n');
    const run = runScript(root);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`${SNAPSHOT}: a contract snapshot is a JSON object`);
  });

  it('is reported when a link inside the project leads to a folder the walk skips', () => {
    const root = copyFixture('before');
    writeFile(
      root,
      '.contracts/contract.json',
      readFileSync(join(root, 'app/src/prisma/contract.json'), 'utf8'),
    );
    symlinkSync(join(root, '.contracts/contract.json'), join(root, 'linked-contract.json'));
    const run = runScript(root);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      'linked-contract.json: is a symbolic link to .contracts/contract.json',
    );
  });
});

describe('a rewritten stored file', () => {
  it('keeps its file mode and leaves no temporary file behind', () => {
    const root = copyFixture('before');
    const path = join(root, 'app/migrations/app/refs/db.json');
    const mode = statSync(path).mode;
    expect(runScript(root).status).toBe(0);
    expect(statSync(path).mode).toBe(mode);
    expect(Object.keys(readTree(root)).filter((file) => file.endsWith('.tmp'))).toEqual([]);
    expect(readdirSync(join(root, 'app/migrations/app/refs'))).toContain('db.json');
  });
});

describe.each<Audience>(['app', 'extension'])('the %s script', (audience) => {
  it('reports a link inside the project to a file whose name the walk does not read', () => {
    const root = copyFixture('before');
    writeFile(
      root,
      'contract.data',
      readFileSync(join(root, 'app/src/prisma/contract.json'), 'utf8'),
    );
    symlinkSync(join(root, 'contract.data'), join(root, 'linked-contract.json'));
    const run = runScript(root, audience);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('linked-contract.json: is a symbolic link to contract.data');
  });

  it('keeps a rewritten file readable by others under a restrictive umask', () => {
    const root = copyFixture('before');
    const path = join(root, 'app/migrations/app/refs/db.json');
    chmodSync(path, 0o644);
    const result = spawnSync(
      '/bin/sh',
      [
        '-c',
        'umask 077 && exec "$0" "$1" "$2"',
        process.execPath,
        join(repoRoot, SCRIPT_PATHS[audience]),
        root,
      ],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(statSync(path).mode & 0o777).toBe(0o644);
  });
});
