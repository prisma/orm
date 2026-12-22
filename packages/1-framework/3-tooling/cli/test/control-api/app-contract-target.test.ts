import { rm } from 'node:fs/promises';
import type { Contract } from '@internal/contract/types';
import type {
  ControlAdapterInstance,
  ControlDriverInstance,
  ControlFamilyInstance,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { blindCast } from '@internal/utils/casts';
import { createSqlContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { executeRun } from '../../src/control-api/operations/db-run';
import { executeDbSign } from '../../src/control-api/operations/db-sign';
import { executeMigrate } from '../../src/control-api/operations/migrate';
import { createTestProjectDir } from '../utils/test-project-dir';
import { stubContractSerializer } from './contract-serializer-stub';

const MYSQL_CONTRACT: Contract = createSqlContract({ target: 'mysql' });

const projectDirs: string[] = [];

afterEach(async () => {
  await Promise.all(projectDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function migrationsDir(): string {
  const dir = createTestProjectDir('app-contract-target');
  projectDirs.push(dir);
  return join(dir, 'migrations');
}

const familyInstance = blindCast<
  ControlFamilyInstance<'sql', unknown>,
  'the refusal comes before the family is used'
>({ familyId: 'sql', deserializeContract: (json: unknown) => json });
const driver = blindCast<
  ControlDriverInstance<'sql', 'mariadb'>,
  'the refusal comes before the driver is used'
>({ familyId: 'sql', targetId: 'mariadb' });
const migrations = blindCast<
  TargetMigrationsCapability<'sql', 'mariadb', ControlFamilyInstance<'sql', unknown>>,
  'the refusal comes before a planner or runner is created'
>({});
const invocation = { cwd: '/project', configPath: undefined, dbGiven: true };

const shared = () => ({
  driver,
  familyInstance,
  contract: MYSQL_CONTRACT,
  migrationsDir: migrationsDir(),
  extensions: [],
  frameworkComponents: [],
  contractSerializer: stubContractSerializer,
  targetId: 'mariadb' as const,
  invocation,
});

const refusal = {
  code: 'CONTRACT.TARGET_MISMATCH',
  meta: { expected: 'mariadb', actual: 'mysql' },
};

async function failureOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    const result = blindCast<
      { readonly ok: boolean; readonly failure?: { toEnvelope(): unknown } },
      'every operation here returns a Result or throws its failure'
    >(await run());
    return result.ok ? undefined : result.failure?.toEnvelope();
  } catch (error) {
    return blindCast<{ toEnvelope(): unknown }, 'a refused load throws its CLI error'>(
      error,
    ).toEnvelope();
  }
}

describe('a command given a contract emitted for another target than the config', () => {
  it('db sign refuses it', async () => {
    expect(await failureOf(() => executeDbSign(shared()))).toMatchObject(refusal);
  });

  it('db init refuses it', async () => {
    expect(
      await failureOf(() =>
        executeRun({
          ...shared(),
          adapter: blindCast<ControlAdapterInstance<'sql', 'mariadb'>, 'not reached'>({}),
          mode: 'apply',
          migrations,
          policy: { allowedOperationClasses: ['additive'] },
          action: 'dbInit',
        }),
      ),
    ).toMatchObject(refusal);
  });

  it('db migrate refuses it', async () => {
    expect(await failureOf(() => executeMigrate({ ...shared(), migrations }))).toMatchObject(
      refusal,
    );
  });
});
