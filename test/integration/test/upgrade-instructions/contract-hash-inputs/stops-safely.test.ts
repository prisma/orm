import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import {
  copyFixture,
  copyInto,
  editFile,
  emptyWorkDir,
  fixturesDir,
  fixtureTree,
  readTree,
  removeWorkDirs,
  runScript,
  runScriptStoppedBefore,
} from './test-helpers';

afterAll(removeWorkDirs);

const STOPPED = 70;
const HEAD_HASH = '6c26c85a74b9429d6bb929df0c3e5035352fdb4cc2ee0e711a7a215e490041b1';
const NAMED_HASH = '4ae263c38bb0abf30b3daf57d2b002997c15260b0e5528bd924969c25f3d00bb';
const HEAD_SNAPSHOT = `postgres-app/migrations/snapshots/${HEAD_HASH}`;

describe('a snapshot whose profile hash an earlier release wrote by other rules', () => {
  it('is finished by the next run when a run stops between its contract.json and its contract.d.ts', () => {
    const root = copyFixture('before');
    const stopped = runScriptStoppedBefore(
      root,
      String.raw`^rename .*/snapshots/${HEAD_HASH}/contract\.(json|d\.ts)$`,
      1,
    );
    expect(stopped.status).toBe(STOPPED);
    const rerun = runScript(root);
    expect({ status: rerun.status, stderr: rerun.stderr, tree: readTree(root) }).toEqual({
      status: 0,
      stderr: '',
      tree: fixtureTree('after'),
    });
  });
});

describe('a snapshot the script cannot rewrite while a ref and migrations name it', () => {
  it('leaves every ref and migration naming a snapshot directory that exists', () => {
    const root = copyFixture('before');
    editFile(root, `${HEAD_SNAPSHOT}/contract.json`, (text) =>
      text.replace(`"storageHash":"${HEAD_HASH}"`, `"storageHash":"\\u0036${HEAD_HASH.slice(1)}"`),
    );
    const run = runScript(root);
    const snapshots = join(root, 'postgres-app/migrations/snapshots');
    const named = (path: string, fields: readonly string[]) => {
      const value = JSON.parse(readFileSync(join(root, path), 'utf8'));
      return fields
        .map((field) => value[field])
        .filter((hash) => typeof hash === 'string' && hash !== 'empty');
    };
    const missing = [
      ...named('postgres-app/migrations/app/refs/prod.json', ['hash']),
      ...named('postgres-app/migrations/app/20260302T1000_add_phone/migration.json', ['to']),
      ...named('postgres-app/migrations/app/20260303T1000_add_bio/migration.json', ['from']),
    ].filter((hash) => !existsSync(join(snapshots, hash)));
    expect({ status: run.status, missing }).toEqual({ status: 1, missing: [] });
    expect(run.stderr).toContain(
      `Changed no file, because:\n  ${HEAD_SNAPSHOT}/contract.json: could not be rewritten without changing other content`,
    );
  });
});

describe('two folders that link to each other', () => {
  it('are checked once each, without following the link back', () => {
    const project = copyFixture('before', 'postgres-app');
    const sibling = emptyWorkDir();
    symlinkSync(sibling, join(project, 'shared'));
    symlinkSync(project, join(sibling, 'back'));
    const run = runScript(project);
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
  });
});

describe('a link inside the project to a file the walk skips', () => {
  it('is reported, and nothing changes', () => {
    const root = copyFixture('before', 'postgres-app');
    mkdirSync(join(root, '.contracts'));
    copyInto(root, 'before', 'postgres-app/src/prisma/contract.json', '.contracts/contract.json');
    symlinkSync(join(root, '.contracts/contract.json'), join(root, 'linked-contract.json'));
    const run = runScript(root);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('linked-contract.json: is a symbolic link to');
  });
});

describe('a ref in a refs folder that links to a file elsewhere in the project', () => {
  it('is reported, because the walk does not read the target as a ref, and nothing changes', () => {
    const root = copyFixture('before', 'postgres-app');
    mkdirSync(join(root, 'shared'));
    renameSync(join(root, 'migrations/app/refs/prod.json'), join(root, 'shared/prod.json'));
    symlinkSync(join(root, 'shared/prod.json'), join(root, 'migrations/app/refs/prod.json'));
    const run = runScript(root);
    expect({
      status: run.status,
      stderr: run.stderr,
      ref: readFileSync(join(root, 'shared/prod.json'), 'utf8'),
    }).toEqual({
      status: 1,
      stderr:
        'Changed no file, because:\n  migrations/app/refs/prod.json: is a symbolic link to shared/prod.json, where the script does not read what it holds as it would at the link, such as a ref file it finds only in a refs folder; the script does not follow links. Replace the link with what it points to\n',
      ref: readFileSync(
        join(fixturesDir, 'before/postgres-app/migrations/app/refs/prod.json'),
        'utf8',
      ),
    });
  });
});

function withProfileAndExecutionHashesItsContentGives(root: string, path: string): void {
  editFile(root, path, (text) =>
    text
      .replace(
        '9c8aa3114e84ed3b7ea2bd57526d9c2e1bf7c5292be694e9d3801f566fda7ccb',
        '3916f444a8a17ad749191acf9e08dad97d1a327b88c2f1d45d12f240296aa8b2',
      )
      .replace(
        '5230f959b26fc69f483bc89f66df7c95e0e93400e0f4cb14311e4cbf963cd545',
        '6032f393525d1f858eea61ef4343823a2325d0ab33aa628b2eb9d064ba85104e',
      ),
  );
}

function snapshotLinkStop(link: string, target: string): string {
  return `Changed no file, because:\n  ${link}: is a symbolic link to ${target}, and holds a migration snapshot at the link; the script renames each snapshot directory to its new storage hash, and through a link the snapshot would keep its old name. Replace the link with what it points to\n`;
}

describe('a snapshot contract that links to a file outside its snapshot directory', () => {
  it('is reported, and nothing changes', () => {
    const root = copyFixture('before', 'postgres-app');
    const snapshot = `migrations/snapshots/${NAMED_HASH}`;
    mkdirSync(join(root, 'shared'));
    renameSync(join(root, snapshot, 'contract.json'), join(root, 'shared/contract.json'));
    symlinkSync(join(root, 'shared/contract.json'), join(root, snapshot, 'contract.json'));
    withProfileAndExecutionHashesItsContentGives(root, 'shared/contract.json');
    const before = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr, tree: readTree(root) }).toEqual({
      status: 1,
      stderr: snapshotLinkStop(`${snapshot}/contract.json`, 'shared/contract.json'),
      tree: before,
    });
  });
});

describe('a snapshot directory that links to a directory with another name', () => {
  it('is reported, and nothing changes', () => {
    const root = copyFixture('before', 'postgres-app');
    const snapshot = `migrations/snapshots/${NAMED_HASH}`;
    mkdirSync(join(root, 'shared'));
    renameSync(join(root, snapshot), join(root, 'shared/head'));
    symlinkSync(join(root, 'shared/head'), join(root, snapshot));
    withProfileAndExecutionHashesItsContentGives(root, 'shared/head/contract.json');
    const before = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr, tree: readTree(root) }).toEqual({
      status: 1,
      stderr: snapshotLinkStop(snapshot, 'shared/head'),
      tree: before,
    });
  });
});

describe('a snapshots folder that links to a folder with another name', () => {
  it('is reported, and nothing changes', () => {
    const root = copyFixture('before', 'postgres-app');
    mkdirSync(join(root, 'shared'));
    renameSync(join(root, 'migrations/snapshots'), join(root, 'shared/snaps'));
    symlinkSync(join(root, 'shared/snaps'), join(root, 'migrations/snapshots'));
    for (const hash of readdirSync(join(root, 'shared/snaps')))
      for (const file of ['contract.json', 'contract.d.ts'])
        withProfileAndExecutionHashesItsContentGives(root, `shared/snaps/${hash}/${file}`);
    const before = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr, tree: readTree(root) }).toEqual({
      status: 1,
      stderr: snapshotLinkStop('migrations/snapshots', 'shared/snaps'),
      tree: before,
    });
  });
});

describe('a migrations folder that links to a folder with another name in the project', () => {
  it('is upgraded where it is', () => {
    const root = copyFixture('before', 'postgres-app');
    mkdirSync(join(root, 'db'));
    renameSync(join(root, 'migrations'), join(root, 'db/history'));
    symlinkSync(join(root, 'db/history'), join(root, 'migrations'));
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(existsSync(join(root, 'db/history/snapshots', HEAD_HASH))).toBe(false);
  });
});

describe('a snapshots folder that links to a snapshots folder elsewhere in the project', () => {
  it('is upgraded where it is, in an application and in an extension', () => {
    const app = copyFixture('before', 'postgres-app');
    mkdirSync(join(app, 'db'));
    renameSync(join(app, 'migrations/snapshots'), join(app, 'db/snapshots'));
    symlinkSync(join(app, 'db/snapshots'), join(app, 'migrations/snapshots'));
    const extension = copyFixture('before', 'extension');
    mkdirSync(join(extension, 'db'));
    renameSync(join(extension, 'migrations/snapshots'), join(extension, 'db/snapshots'));
    symlinkSync(join(extension, 'db/snapshots'), join(extension, 'migrations/snapshots'));
    const appRun = runScript(app);
    const extensionRun = runScript(extension, 'extension');
    expect(
      [appRun, extensionRun].map((run) => ({ status: run.status, stderr: run.stderr })),
    ).toEqual([
      { status: 0, stderr: '' },
      { status: 0, stderr: '' },
    ]);
    expect(existsSync(join(app, 'db/snapshots', HEAD_HASH))).toBe(false);
  });
});

function intoSnapshotStop(link: string, target: string): string {
  return `Changed no file, because:\n  ${link}: is a symbolic link into the snapshot directory of ${target}; the script renames each snapshot directory to its new storage hash, so the link would point at nothing. Replace the link with a copy of what it points to, or point it somewhere else\n`;
}

describe('a link from outside a snapshot directory into one', () => {
  it('is reported when it links to the snapshot directory, and nothing changes', () => {
    const root = copyFixture('before', 'postgres-app');
    const snapshot = `migrations/snapshots/${HEAD_HASH}`;
    symlinkSync(join(root, snapshot), join(root, 'current'));
    const before = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr, tree: readTree(root) }).toEqual({
      status: 1,
      stderr: intoSnapshotStop('current', snapshot),
      tree: before,
    });
  });

  it("is reported when the emitted contract links to a snapshot's contract.json, and nothing changes", () => {
    const root = copyFixture('before', 'postgres-app');
    const snapshotContract = `migrations/snapshots/${HEAD_HASH}/contract.json`;
    rmSync(join(root, 'src/prisma/contract.json'));
    symlinkSync(join(root, snapshotContract), join(root, 'src/prisma/contract.json'));
    const before = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr, tree: readTree(root) }).toEqual({
      status: 1,
      stderr: intoSnapshotStop('src/prisma/contract.json', snapshotContract),
      tree: before,
    });
  });
});

describe('a link to the snapshots folder itself', () => {
  it('is upgraded, and the link still resolves', () => {
    const root = copyFixture('before', 'postgres-app');
    symlinkSync(join(root, 'migrations/snapshots'), join(root, 'snaps'));
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(readdirSync(join(root, 'snaps'))).toEqual(
      readdirSync(join(root, 'migrations/snapshots')),
    );
  });
});

describe('a snapshot directory that links to the project root', () => {
  it('is reported when the root holds its contract, and nothing changes', () => {
    const root = copyFixture('before', 'postgres-app');
    const snapshot = `migrations/snapshots/${NAMED_HASH}`;
    for (const file of ['contract.json', 'contract.d.ts']) {
      renameSync(join(root, snapshot, file), join(root, file));
      withProfileAndExecutionHashesItsContentGives(root, file);
    }
    rmSync(join(root, snapshot), { recursive: true });
    symlinkSync(root, join(root, snapshot));
    const before = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr, tree: readTree(root) }).toEqual({
      status: 1,
      stderr: snapshotLinkStop(snapshot, '.'),
      tree: before,
    });
  });

  it('is not reported when the link is not a snapshot directory', () => {
    const root = copyFixture('before', 'postgres-app');
    symlinkSync(root, join(root, 'migrations/back'));
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
  });
});
