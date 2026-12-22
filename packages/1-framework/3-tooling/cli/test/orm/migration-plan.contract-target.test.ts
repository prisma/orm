import { readFile, writeFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeMigrationPlanCommand } from '../../src/control-api/operations/migration-plan';
import { plannableProject, plannedDirs } from './fixtures/migration-plan-project';
import {
  offlineConfig,
  removeOfflineProjects,
  renderContractDtsMock,
  resetRenderContractDtsMock,
} from './fixtures/offline-project';

beforeEach(resetRenderContractDtsMock);
afterEach(removeOfflineProjects);

describe('migration plan with a contract emitted for another target than the config', () => {
  it('is refused before it writes anything', async () => {
    const project = await plannableProject();
    const contract = JSON.parse(await readFile(project.contractPath, 'utf-8'));
    await writeFile(project.contractPath, JSON.stringify({ ...contract, target: 'mysql' }));

    const result = await executeMigrationPlanCommand(
      {
        config: { ...offlineConfig({ project }), baseDir: project.dir } as unknown as PrismaConfig,
        cwd: project.dir,
        answerQuestions: async () => [],
        client: { renderContractDts: renderContractDtsMock },
      },
      Date.now(),
    );

    expect({
      failure: result.ok ? undefined : result.failure.toEnvelope(),
      planned: await plannedDirs(project),
    }).toMatchObject({
      failure: {
        code: 'CONTRACT.TARGET_MISMATCH',
        meta: { expected: 'postgres', actual: 'mysql' },
      },
      planned: ['20260101T0000_initial'],
    });
  });
});
