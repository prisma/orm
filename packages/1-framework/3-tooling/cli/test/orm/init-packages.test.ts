import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { PackageOperations } from '@prisma/cli-engine';
import { CliStructuredError, notOk, okVoid } from '@prisma/cli-engine/protocol';
import { timeouts } from '@repo/test-utils';
import { dirname, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  KNOWN_TARGET_PACKAGES,
  listedTargetPackage,
} from '../../src/commands/init/target-packages';
import { installProjectDependencies } from '../../src/orm/init-packages';
import { createTargetPackagePreparation } from '../../src/orm/init-target-package';
import { declareAddedPackages } from '../utils/fake-package-manager';
import { fixtureContribution } from '../utils/fixture-contribution';
import { noRegistryLookup } from '../utils/registry-keywords';
import { createTestProjectDir } from '../utils/test-project-dir';

type InstallRequest = Parameters<PackageOperations['install']>[0];

function fakePackages(fails: (request: InstallRequest) => boolean = () => false) {
  const calls: InstallRequest[] = [];
  const packages: PackageOperations = {
    install: async (request) => {
      calls.push({ ...request });
      if (fails(request)) {
        return notOk(new CliStructuredError('CLI.INSTALL_FAILED', 'install failed'));
      }
      if (request.cwd !== undefined) {
        declareAddedPackages({
          args: ['add', ...(request.dev ? ['-D'] : []), ...request.packages],
          cwd: request.cwd,
        });
      }
      return okVoid();
    },
    run: async () => okVoid(),
  };
  return { packages, calls };
}

const RC = '8.0.0-rc.28';

let projectDir: string;

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-packages');
  writeProjectFile('package.json', JSON.stringify({ name: 'app', private: true }));
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

function writeProjectFile(relative: string, content: string): void {
  mkdirSync(join(projectDir, dirname(relative)), { recursive: true });
  writeFileSync(join(projectDir, relative), content, 'utf-8');
}

function installed(name: string, version: string, peerDependencies: Record<string, string> = {}) {
  writeProjectFile(
    `node_modules/${name}/package.json`,
    JSON.stringify({ name, version, peerDependencies }),
  );
}

describe('init installs a release candidate', () => {
  it(
    'saves the facade and its exact platform peers exactly, and the driver, dotenv and a third-party range as given',
    async () => {
      installed('@prisma/orm-postgres', RC, {
        '@prisma/orm-framework': RC,
        pg: '^8.22.0',
        'temporal-polyfill': '^1.0.8',
      });
      installed('@prisma/orm-framework', RC);
      const { packages, calls } = fakePackages();

      await preparePostgres({ packages, install: true });

      expect(calls).toEqual([
        { packages: ['@prisma/orm-postgres', 'dotenv', 'pg'], cwd: projectDir },
        {
          packages: [`@prisma/orm-postgres@${RC}`, `@prisma/orm-framework@${RC}`],
          cwd: projectDir,
          exact: true,
        },
        { packages: ['temporal-polyfill@^1.0.8'], cwd: projectDir },
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'under --skip-install, names a command that saves the missing platform peer exactly and the third-party range as given',
    async () => {
      installed('@prisma/orm-postgres', RC, {
        '@prisma/orm-alpha': RC,
        'temporal-polyfill': '^1.0.8',
      });
      writeProjectFile(
        'package.json',
        JSON.stringify({
          name: 'app',
          dependencies: { '@prisma/orm-postgres': RC },
        }),
      );

      const refusal = await preparePostgres({
        packages: fakePackages().packages,
        install: false,
      })
        .then(() => undefined)
        .catch((error: unknown) => error);

      expect(refusal).toMatchObject({
        code: 'CLI.INIT_REQUIRED_PEERS_NOT_INSTALLED',
        meta: {
          installCommand: `npm add --save-exact @prisma/orm-alpha@${RC} && npm add "temporal-polyfill@^1.0.8"`,
        },
      });
    },
    timeouts.coldTransformImport,
  );
});

async function preparePostgres(options: {
  readonly packages: PackageOperations;
  readonly install: boolean;
}) {
  const contribution = await fixtureContribution('@prisma/orm-postgres');
  const postgres = KNOWN_TARGET_PACKAGES.find((entry) => entry.shortName === 'postgres');
  if (postgres === undefined) throw new Error('postgres is not a known target');
  return createTargetPackagePreparation({
    cwd: projectDir,
    env: {},
    packages: options.packages,
    packageManager: 'npm',
    install: options.install,
    importFromProject: async () => ({
      kind: 'loaded',
      module: { default: contribution },
    }),
    lookUpRegistryKeywords: noRegistryLookup,
    signal: new AbortController().signal,
  })(listedTargetPackage(postgres));
}

describe('installProjectDependencies', () => {
  it('installs exact versions in a call that saves them exactly, and the rest in a call that saves them as given', async () => {
    const { packages, calls } = fakePackages();

    const failure = await installProjectDependencies({
      packages,
      cwd: projectDir,
      deps: [
        `@prisma/orm-postgres@${RC}`,
        `@prisma/orm-framework@${RC}`,
        'dotenv',
        'pg',
        'temporal-polyfill@^1.0.8',
      ],
      devDeps: ['prisma@latest', '@types/node'],
    });

    expect({ failure, calls }).toEqual({
      failure: undefined,
      calls: [
        {
          packages: [`@prisma/orm-postgres@${RC}`, `@prisma/orm-framework@${RC}`],
          cwd: projectDir,
          exact: true,
        },
        {
          packages: ['dotenv', 'pg', 'temporal-polyfill@^1.0.8'],
          cwd: projectDir,
        },
        {
          packages: ['prisma@latest', '@types/node'],
          cwd: projectDir,
          dev: true,
        },
      ],
    });
  });

  it('saves exact development dependencies exactly', async () => {
    const { packages, calls } = fakePackages();

    await installProjectDependencies({
      packages,
      cwd: projectDir,
      deps: [],
      devDeps: [`@prisma/orm-toolchain@${RC}`, '@types/node'],
    });

    expect(calls).toEqual([
      {
        packages: [`@prisma/orm-toolchain@${RC}`],
        cwd: projectDir,
        dev: true,
        exact: true,
      },
      { packages: ['@types/node'], cwd: projectDir, dev: true },
    ]);
  });

  it('installs ranges, tags and bare names in one call without exact', async () => {
    const { packages, calls } = fakePackages();

    await installProjectDependencies({
      packages,
      cwd: projectDir,
      deps: ['@prisma/orm-postgres@~8.1.0', 'dotenv', '@prisma/client@7', 'pg@^8.22.0'],
      devDeps: [],
    });

    expect(calls).toEqual([
      {
        packages: ['@prisma/orm-postgres@~8.1.0', 'dotenv', '@prisma/client@7', 'pg@^8.22.0'],
        cwd: projectDir,
      },
    ]);
  });

  it('stops at the first failed call and returns its failure', async () => {
    const { packages, calls } = fakePackages((request) => request.packages.includes(`pg@${RC}`));

    const failure = await installProjectDependencies({
      packages,
      cwd: projectDir,
      deps: [`pg@${RC}`, 'dotenv'],
      devDeps: ['prisma@latest'],
    });

    expect({
      message: failure?.message,
      calls: calls.map((call) => call.packages),
    }).toEqual({
      message: 'install failed',
      calls: [[`pg@${RC}`]],
    });
  });
});
