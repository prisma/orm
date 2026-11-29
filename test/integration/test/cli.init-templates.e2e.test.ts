import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { InitContribution } from '@internal/cli/init-contribution';
import type { ContractSourceFormat } from '@internal/config/config-types';
import mongoContribution from '@internal/mongo/init';
import mysqlContribution from '@internal/mysql/init';
import postgresContribution from '@internal/postgres/init';
import sqliteContribution from '@internal/sqlite/init';
import { timeouts } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initConfigFile } from '../../../packages/1-framework/3-tooling/cli/src/commands/init/contract-entry';
import {
  defaultTsConfig,
  mergeTsConfig,
  REQUIRED_COMPILER_OPTIONS,
} from '../../../packages/1-framework/3-tooling/cli/src/commands/init/templates/tsconfig';
import { createIntegrationTestDir } from './utils/cli-test-helpers';

const __dirname = dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);

type TargetId = 'postgres' | 'mongo' | 'sqlite' | 'mysql';
type AuthoringId = ContractSourceFormat;

const CONTRIBUTIONS: Record<TargetId, InitContribution> = {
  postgres: postgresContribution,
  mongo: mongoContribution,
  sqlite: sqliteContribution,
  mysql: mysqlContribution,
};
const tscPath = resolve(__dirname, '../node_modules/.bin/tsc');

/**
 * Mirrors the file set `runInit` writes for a fresh project (no pre-existing
 * tsconfig). We exercise the templates directly rather than calling `runInit`
 * because the FR2.3 acceptance criterion is about the templates' composition
 * (`prisma.config.ts` + `prisma/db.ts` + `tsconfig.json` + emitted
 * contract artefacts) typechecking together; `runInit`'s surrounding I/O
 * (hygiene file merges, install spawn, prompts) is unit-tested elsewhere
 * (`init.test.ts`, `hygiene.test.ts`, `tsconfig-env.test.ts`) and is not what
 * `tsc --noEmit` exercises.
 */
function writeInitFiles(
  testDir: string,
  target: TargetId,
  authoring: AuthoringId,
  tsconfig: string,
): { schemaPath: string; configPath: string } {
  const ext = authoring === 'typescript' ? 'ts' : 'prisma';
  const schemaPath = `prisma/contract.${ext}`;
  const schemaDir = dirname(schemaPath);

  mkdirSync(join(testDir, schemaDir), { recursive: true });
  const contribution = CONTRIBUTIONS[target];
  writeFileSync(join(testDir, schemaPath), contribution.starterContract(authoring), 'utf-8');

  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(
    configPath,
    initConfigFile({
      contribution,
      input: { kind: 'starter', mode: authoring, path: `./${schemaPath}` },
      owner: { packageName: target, unlisted: false },
      output: undefined,
    }),
    'utf-8',
  );

  writeFileSync(join(testDir, schemaDir, 'db.ts'), contribution.databaseFile(), 'utf-8');
  writeFileSync(join(testDir, 'tsconfig.json'), tsconfig, 'utf-8');

  return { schemaPath, configPath };
}

async function emitContract(testDir: string, configPath: string): Promise<void> {
  const { executeContractEmit } = await import(
    '../../../packages/1-framework/3-tooling/cli/src/control-api/operations/contract-emit'
  );
  const { loadConfigForSections } = await import('@internal/config-loader');

  const originalCwd = process.cwd();
  try {
    process.chdir(testDir);
    const loaded = await loadConfigForSections(configPath, [
      'contract',
      'family',
      'target',
      'adapter',
      'extensions',
    ]);
    if (!loaded.ok) {
      throw loaded.failure;
    }
    await executeContractEmit({
      config: loaded.value,
      cwd: testDir,
    });
  } finally {
    process.chdir(originalCwd);
  }
}

async function typecheck(testDir: string): Promise<void> {
  if (!existsSync(tscPath)) {
    throw new Error(`tsc not found at ${tscPath}`);
  }
  try {
    await execFileAsync(tscPath, ['--noEmit', '--project', 'tsconfig.json'], {
      cwd: testDir,
    });
  } catch (error: unknown) {
    const execError = error as { stdout?: string; stderr?: string; message?: string };
    const details = [execError.stdout, execError.stderr, execError.message]
      .filter(Boolean)
      .join('\n');
    throw new Error(`tsc --noEmit failed in ${testDir}:\n${details}`);
  }
}

const TYPECHECK_TIMEOUT = timeouts.typeScriptCompilation;

interface ContractHashes {
  readonly storageHash: string;
  readonly executionHash?: string;
  readonly profileHash: string;
}

const POSTGRES_PROFILE_HASH = '8bf60124f2eff444303498058072094fc8493bc1cc217a5a75c45937e13b56c3';
const MONGO_PROFILE_HASH = 'be1da7152135ca4cbcc69f76a71813fab4e880555dd85a0c63abf2f74875ebef';
const SQLITE_PROFILE_HASH = 'dd2a155d58023e1cd3f8e5cf9294b69720753dc4cca4e583b9139e1af41a3d51';
const MYSQL_PROFILE_HASH = 'cac36eaa236ecaf6ef97f94f55dff4f961c92b9a6f3df109dc84798dedcd37c9';

/** The hashes of each starter's contract. A template change that changes a starter's contract changes them. */
const CELLS: ReadonlyArray<{
  readonly target: TargetId;
  readonly authoring: AuthoringId;
  readonly hashes: ContractHashes;
}> = [
  {
    target: 'postgres',
    authoring: 'psl',
    hashes: {
      storageHash: 'de0326a8209b6a1a2663b6c532079b8e86f21dae6728979fa9cb63826a867b5e',
      executionHash: '0088c17d621b020e0cc8901da283a90c4aafcd616a9f7a4974e3d38b2f989d91',
      profileHash: POSTGRES_PROFILE_HASH,
    },
  },
  {
    target: 'postgres',
    authoring: 'typescript',
    hashes: {
      storageHash: '4b0181fbecbb141487e7792f2e7847e74435b9572d8ece9baf90e66e6c8ff265',
      executionHash: '40a5d1f3d3730abcc94167584bbc880fde05d9d1401086dd30d8e779e644b0c7',
      profileHash: POSTGRES_PROFILE_HASH,
    },
  },
  {
    target: 'mongo',
    authoring: 'psl',
    hashes: {
      storageHash: '59a02aaa1b17af18da9827b9abd6e84e2f1ca0bae0056c8a9b1115d90d367ca9',
      profileHash: MONGO_PROFILE_HASH,
    },
  },
  {
    target: 'mongo',
    authoring: 'typescript',
    hashes: {
      storageHash: '4de0cc36761f793d1163bd29ba299cde56380cb4c02b4f943edf1796c877e903',
      profileHash: MONGO_PROFILE_HASH,
    },
  },
  {
    target: 'sqlite',
    authoring: 'psl',
    hashes: {
      storageHash: '5f01bdf8e242448a114e05c2fe2e5d7d39add19c8c0cfb9257d319f08a0b86c7',
      executionHash: 'e896a1b1e3c931b4091430b26fe7719bfe41520e8f1b3b1fa3e58ae9298d6b19',
      profileHash: SQLITE_PROFILE_HASH,
    },
  },
  {
    target: 'sqlite',
    authoring: 'typescript',
    hashes: {
      storageHash: '7edbc98c9bd34222d60fa4d3e50d57f9b593eb2fdf552ed960746662ad1c386f',
      executionHash: '2e6b2d12b2dc17d6a7311d5adb0d9749e46ca8dbc64b111c860a3b50db3e4490',
      profileHash: SQLITE_PROFILE_HASH,
    },
  },
  {
    target: 'mysql',
    authoring: 'psl',
    hashes: {
      storageHash: '69f96008cfede7ba79a753d8a54f534aa01d15c3a56daf7e763c895855cc9199',
      executionHash: 'e896a1b1e3c931b4091430b26fe7719bfe41520e8f1b3b1fa3e58ae9298d6b19',
      profileHash: MYSQL_PROFILE_HASH,
    },
  },
  {
    target: 'mysql',
    authoring: 'typescript',
    hashes: {
      storageHash: '80589494705fcc70ba98bf07d0decbe6faa06988ef8d452729586da4546d7dcf',
      executionHash: '2e6b2d12b2dc17d6a7311d5adb0d9749e46ca8dbc64b111c860a3b50db3e4490',
      profileHash: MYSQL_PROFILE_HASH,
    },
  },
];

function emittedHashes(testDir: string): ContractHashes {
  const contract = JSON.parse(readFileSync(join(testDir, 'prisma', 'contract.json'), 'utf-8')) as {
    readonly profileHash: string;
    readonly storage: { readonly storageHash: string };
    readonly execution?: { readonly executionHash: string };
  };
  return {
    storageHash: contract.storage.storageHash,
    ...(contract.execution === undefined
      ? {}
      : { executionHash: contract.execution.executionHash }),
    profileHash: contract.profileHash,
  };
}

describe('init generates a typecheckable project', () => {
  let testDir: string;

  beforeEach(() => {
    testDir = createIntegrationTestDir();
  });

  afterEach(() => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('generated tsconfig includes all required compiler options', () => {
    const config = JSON.parse(defaultTsConfig()) as Record<string, unknown>;
    const opts = config['compilerOptions'] as Record<string, unknown>;

    for (const [key, value] of Object.entries(REQUIRED_COMPILER_OPTIONS)) {
      expect(opts[key], `compilerOptions.${key}`).toBe(value);
    }
  });

  // FR2.3: a freshly-initialised project typechecks across every
  // (target × authoring) cells. Each cell is the full chain `init` users
  // see: scaffolded contract source + `prisma.config.ts` (with the
  // `import 'dotenv/config'` and `process.env['DATABASE_URL']!` shape that
  // requires `@types/node`) + `prisma/db.ts` (which imports `./contract.d.js`
  // and `./contract.json`) + emitted contract artefacts.
  for (const { target, authoring, hashes } of CELLS) {
    it(
      `${target} + ${authoring}: emits the starter contract's hashes and typechecks`,
      async () => {
        const { configPath } = writeInitFiles(testDir, target, authoring, defaultTsConfig());
        await emitContract(testDir, configPath);

        expect({
          contractJson: existsSync(join(testDir, 'prisma', 'contract.json')),
          contractDts: existsSync(join(testDir, 'prisma', 'contract.d.ts')),
        }).toMatchObject({ contractJson: true, contractDts: true });
        expect(emittedHashes(testDir)).toEqual(hashes);

        await typecheck(testDir);
      },
      TYPECHECK_TIMEOUT,
    );
  }

  const NODENEXT_TSCONFIG = JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      module: 'nodenext',
      moduleResolution: 'nodenext',
      strict: true,
      skipLibCheck: true,
    },
  });

  for (const { target, authoring } of CELLS) {
    it(
      `${target} + ${authoring}: an ES module project on nodenext keeps it and typechecks`,
      async () => {
        const tsconfig = mergeTsConfig(NODENEXT_TSCONFIG, 'module');
        expect(JSON.parse(tsconfig).compilerOptions).toMatchObject({
          module: 'nodenext',
          moduleResolution: 'nodenext',
        });
        const { configPath } = writeInitFiles(testDir, target, authoring, tsconfig);
        await emitContract(testDir, configPath);

        await typecheck(testDir);
      },
      TYPECHECK_TIMEOUT,
    );
  }
});
