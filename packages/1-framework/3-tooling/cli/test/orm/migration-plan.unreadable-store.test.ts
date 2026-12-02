import { chmod, mkdir } from 'node:fs/promises';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BIN_GROUPS } from '../../src/orm/cli';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import {
  createOfflineProject,
  OFFLINE_COMMANDS,
  offlineConfig,
  removeOfflineProjects,
  resetRenderContractDtsMock,
} from './fixtures/offline-project';

const HASH_TO = `c0ffee${'0'.repeat(58)}`;

beforeEach(resetRenderContractDtsMock);
afterEach(removeOfflineProjects);

describe('migration plan with a snapshot store it cannot read', () => {
  it('fails with the reason, since it cannot tell whether the destination snapshot is stored', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO, models: ['User'] });
    const snapshotsDir = join(project.migrationsDir, 'snapshots');
    await mkdir(snapshotsDir, { recursive: true });
    await chmod(snapshotsDir, 0o000);

    const run = await createOrmTestCli({
      commands: OFFLINE_COMMANDS,
      groups: BIN_GROUPS,
      orm: offlineConfig({ project, script: {} }),
    })
      .run(['migration', 'plan', '--json'], { cwd: project.dir })
      .finally(() => chmod(snapshotsDir, 0o755));

    expect(run.exitCode).not.toBe(0);
    expect(JSON.stringify(run.json.at(-1))).toMatch(/"ok":false.*EACCES/);
  });
});
