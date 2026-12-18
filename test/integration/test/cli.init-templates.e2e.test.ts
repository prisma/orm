import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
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
const CONFIG_LOADER_ENTRY = resolve(
  __dirname,
  '../../../packages/1-framework/3-tooling/config-loader/dist/exports/index.mjs',
);

/**
 * Loads a config file through the CLI's own loader chain in a fresh process
 * and prints the resolved `db` section as JSON. Arguments: the config-loader
 * entry URL, then the config file path.
 */
const PROBE_SCRIPT = `\
const [, , loaderEntry, configPath] = process.argv;
const { loadConfigForSections } = await import(loaderEntry);
const loaded = await loadConfigForSections(configPath, [
  'contract',
  'family',
  'target',
  'adapter',
  'extensions',
]);
if (!loaded.ok) {
  console.error(\`probe failed: \${loaded.failure.code}\`);
  process.exit(1);
}
console.log(JSON.stringify(loaded.value.db ?? null));
`;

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

const POSTGRES_PROFILE_HASH = '6ef5a128834df3aa273a48731949517b6f132e7b44f545559a0c028b714ddb66';
const MONGO_PROFILE_HASH = '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589';
const SQLITE_PROFILE_HASH = '18f481f0f256e22f00c7ad49d5fc2e43859a46cbdcd532805eb8eb742ba9962d';
const MYSQL_PROFILE_HASH = 'fa02ff6fd37f48c633e2762275d6869d6e98b48f969c2f2fae582c8f170a7600';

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
      storageHash: 'b2932fc60989492888c761acf3f7732e0af4d58617fcc9f2e5cc93dc9b2d78ce',
      profileHash: MONGO_PROFILE_HASH,
    },
  },
  {
    target: 'mongo',
    authoring: 'typescript',
    hashes: {
      storageHash: 'c9e8a010e9db4777e76dd0e73eeb2abd9c80e2405566d2954ebf59a4417d806b',
      profileHash: MONGO_PROFILE_HASH,
    },
  },
  {
    target: 'sqlite',
    authoring: 'psl',
    hashes: {
      storageHash: 'c3e9cfb9c84d1dbe62a1e12f22eb835eacf9af4b5387fc6f7dc5741c1ba4a7ce',
      executionHash: 'eb869712d5efcf43375706d3f6c1c29cac3bc4844715400fc5ad5bb708fca160',
      profileHash: SQLITE_PROFILE_HASH,
    },
  },
  {
    target: 'sqlite',
    authoring: 'typescript',
    hashes: {
      storageHash: '9e1d67418e0258a7f8383b126fcac7cdc7636c45870443146f9877085128228b',
      executionHash: '1d945c3a1dda702e44b162add72f1cbe148de6daeb7695287ebf1f263fd691fa',
      profileHash: SQLITE_PROFILE_HASH,
    },
  },
  {
    target: 'mysql',
    authoring: 'psl',
    hashes: {
      storageHash: 'cf724f3807fcb3623dec25a6bfb594b2dcc88c5803665cf355e6d53aaafd8230',
      executionHash: 'eb869712d5efcf43375706d3f6c1c29cac3bc4844715400fc5ad5bb708fca160',
      profileHash: MYSQL_PROFILE_HASH,
    },
  },
  {
    target: 'mysql',
    authoring: 'typescript',
    hashes: {
      storageHash: '1a345269f6c02c07a291f90c244dfcccd9253a121e31e4b1c69427afe69f74a4',
      executionHash: '1d945c3a1dda702e44b162add72f1cbe148de6daeb7695287ebf1f263fd691fa',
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

  // prisma/orm#30116: the scaffolded config reads `DATABASE_URL` and the
  // CLI's config loader does not read `.env` itself, so the config file's
  // `import 'dotenv/config'` is what makes a `DATABASE_URL` that exists only
  // in `.env` resolve. Without it, every command that loads the config fails
  // on a missing environment variable.
  describe('config loads DATABASE_URL from .env', () => {
    for (const { target, authoring } of CELLS) {
      it(
        `${target} + ${authoring}: db.connection resolves from .env alone`,
        async () => {
          const { configPath } = writeInitFiles(testDir, target, authoring);
          const databaseUrl =
            target === 'postgres'
              ? 'postgresql://user:password@localhost:5432/mydb'
              : 'mongodb://user:password@localhost:27017/mydb';
          writeFileSync(join(testDir, '.env'), `DATABASE_URL="${databaseUrl}"\n`, 'utf-8');

          // The load runs in a subprocess: jiti caches `dotenv/config` for
          // the lifetime of a process, so only the first config evaluation
          // in the vitest worker would load `.env` and later cells would
          // see an unset `DATABASE_URL` regardless of the template.
          const probePath = join(testDir, 'probe-db-connection.mjs');
          writeFileSync(probePath, PROBE_SCRIPT, 'utf-8');
          const childEnv: Record<string, string> = {};
          for (const [key, value] of Object.entries(process.env)) {
            if (value !== undefined && key !== 'DATABASE_URL') {
              childEnv[key] = value;
            }
          }
          const { stdout } = await execFileAsync(
            process.execPath,
            [probePath, CONFIG_LOADER_ENTRY, configPath],
            { cwd: testDir, env: childEnv },
          );

          expect(JSON.parse(stdout)).toEqual({ connection: databaseUrl });
        },
        timeouts.coldTransformImport,
      );
    }
  });
});
