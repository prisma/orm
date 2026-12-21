import { fstatSync } from 'node:fs';
import process from 'node:process';
import { ifDefined } from '@internal/utils/defined';
import type { Cli, HostProcess, MountedTree, Runtime } from '@prisma/cli-engine';
import { createCli, telemetryCommandGroup } from '@prisma/cli-engine';
import { version as CLI_VERSION } from '../../package.json' with { type: 'json' };
import type { CreateControlClient } from '../control-api/types';
import { createOrmCommands, ormCommandFamily } from './family';
import { loadOrmConfig } from './load-config';
import { normalizeError } from './normalize-error';
import { runPackageManager } from './package-manager-runner';
import { resolveTelemetryHooks } from './telemetry/reporting';

/**
 * This repo's stand-in for the unified Prisma CLI: it mounts the ORM command
 * family exactly the way the real host does — every command at its family
 * key, which spells the unified CLI's mount path (`contract format`,
 * `db migrate`, `migration ref …`, `orm init`) — same command paths, same
 * `prisma.config.ts`, so examples and e2e tests exercise the commands as
 * users run them. The real host lives in the prisma-cli repo and consumes
 * {@link ormCommandFamily} from this package's exports.
 */
export const BIN_NAME = 'prisma';

export const TELEMETRY_DOCS_URL = 'https://www.prisma.io/docs/cli/telemetry';

/**
 * The engine's consent surface — `telemetry status|enable|disable` and the
 * group help that belongs to them. Mounted whole, mirroring the unified
 * `prisma` bin's mount points.
 */
const telemetry = telemetryCommandGroup({ docsUrl: TELEMETRY_DOCS_URL });

export const BIN_GROUPS = {
  orm: {
    brief: 'Initialize a Prisma ORM project',
    description:
      'Project initialization for the ORM. The other ORM commands mount under\n' +
      'their workflow groups (contract, db, migration); only init lives here.',
  },
  contract: {
    brief: 'Contract management commands',
    description:
      'Define and emit your application data contract. The contract describes your\n' +
      'schema as a declarative data structure that can be signed and verified\n' +
      'against your database.',
  },
  db: {
    brief: 'Live database commands',
    description:
      'Inspect, bootstrap, verify and sign the live database against the\n' +
      'emitted contract. Every command in this group needs a database connection.',
  },
  migration: {
    brief: 'On-disk migration management commands',
    description:
      'Plan, apply, and scaffold on-disk migration packages. Migrations are\n' +
      'contract-to-contract edges stored as versioned directories under migrations/.',
  },
  'migration ref': {
    brief: 'Named pointers at contracts',
    description:
      'Manage the named refs under migrations/app/refs/. A ref maps a logical\n' +
      'environment name — staging, production — to a contract hash, so a command\n' +
      'can name the environment instead of the hash.',
  },
  'migration ref invariant': {
    brief: 'The invariants a ref requires',
    description:
      'Add and delete ids in the invariants field of\n' +
      'migrations/app/refs/<ref>.json. Each id is the invariantId of a\n' +
      'dataTransform in a migration. A deploy to the ref takes a route that runs\n' +
      'each data change the database has not had.\n\n' +
      'These commands change only the ref file and never connect to a database.',
  },
  'migration ref policy': {
    brief: 'The policies a ref declares for its database',
    description:
      'Read and write the policies field of migrations/app/refs/<ref>.json. A ref\n' +
      'names an environment, such as staging or production, and its policies say\n' +
      "how that environment's database may change. The change policy says whether\n" +
      'it changes through migrations (migrate), through db update (reconcile), or\n' +
      'both. The data protection policy says whether a change may lose data, and\n' +
      'whether it may widen who can read or write data. These are not the control\n' +
      'policy of a database object.\n\n' +
      'These commands change only the ref file and never connect to a database.',
  },
  ...telemetry.groups,
} as const;

/**
 * The ORM's commands over `createClient`, plus the telemetry commands, so tests can mount the bin's tree over a
 * control-client double instead of mocking modules.
 */
export function createBinCommands(createClient: CreateControlClient): MountedTree {
  return { ...createOrmCommands(createClient), ...telemetry.commands };
}

/** The family's own command instances, which is how the engine finds a command's family and so its docs link. */
export const BIN_COMMANDS: MountedTree = { ...ormCommandFamily.commands, ...telemetry.commands };

export function createOrmCli(): Cli {
  return createCli({
    name: BIN_NAME,
    version: CLI_VERSION,
    commandFamilies: [ormCommandFamily],
    groups: BIN_GROUPS,
    commands: BIN_COMMANDS,
  });
}

/**
 * The file identity behind a stream's fd, or undefined where the host exposes
 * no fd (a harness stream) or the fd cannot be stat-ed.
 */
function streamFileIdentity(
  stream: HostProcess['stdout'] | HostProcess['stderr'],
): string | undefined {
  if (!('fd' in stream) || typeof stream.fd !== 'number') {
    return undefined;
  }
  try {
    const stat = fstatSync(stream.fd);
    return `${stat.dev}:${stat.ino}`;
  } catch {
    return undefined;
  }
}

/**
 * Everything environmental the engine is given, adapted from the host process
 * once. The engine owns signal policy; the bin is dumb wiring.
 */
export function runtimeFromProcess(proc: HostProcess): Runtime {
  const stdoutFile = streamFileIdentity(proc.stdout);
  const stderrFile = streamFileIdentity(proc.stderr);
  const outputStreamsShareDevice =
    stdoutFile !== undefined && stderrFile !== undefined ? stdoutFile === stderrFile : undefined;
  return {
    stdout: { write: (text) => void proc.stdout.write(text) },
    // The terminal width the drawings get to use, read once with everything
    // else the runtime carries.
    stderr: {
      write: (text) => void proc.stderr.write(text),
      // biome-ignore lint/plugin/no-family-vocabulary: the terminal's width in characters, not storage
      ...ifDefined('columns', proc.stderr.columns),
    },
    stdin: proc.stdin,
    cwd: proc.cwd(),
    env: proc.env,
    isTty: {
      stdin: proc.stdin.isTTY === true,
      stdout: proc.stdout.isTTY === true,
      stderr: proc.stderr.isTTY === true,
    },
    ...ifDefined('outputStreamsShareDevice', outputStreamsShareDevice),
    host: {
      runtime: { name: 'node', version: proc.version },
      platform: proc.platform,
      arch: proc.arch,
    },
    exit: (code) => proc.exit(code),
    onSignal: (callback) => {
      const onInterrupt = () => callback('SIGINT');
      const onTerminate = () => callback('SIGTERM');
      proc.on('SIGINT', onInterrupt);
      proc.on('SIGTERM', onTerminate);
      return () => {
        proc.off('SIGINT', onInterrupt);
        proc.off('SIGTERM', onTerminate);
      };
    },
    loadConfig: (configPath) =>
      loadOrmConfig({ cwd: proc.cwd(), ...ifDefined('configPath', configPath) }),
    managementApi: { baseUrl: 'https://api.prisma.io' },
    // No `packageManager`: a host's answer overrides the engine's detection
    // outright, and this bin knows nothing the engine's own walk from cwd —
    // lockfile, then the manager that invoked this process — does not.
    runPackageManager,
  };
}

/** What the engine itself exits with for a failure it cannot attribute to a command. */
const STARTUP_FAILURE_EXIT_CODE = 1;

/**
 * The engine settles everything that happens inside a run. What happens before one exists —
 * reading the config, resolving telemetry, building the CLI — has no invocation to attach a
 * diagnostic to, so a throw there would reach the user as a raw stack trace. This writes the
 * same single line the engine writes in that position instead.
 */
function reportStartupFailure(proc: HostProcess, error: unknown): number {
  const normalized = normalizeError(error);
  proc.stderr.write(`✘ [${normalized.code}] ${normalized.message}\n`);
  return STARTUP_FAILURE_EXIT_CODE;
}

/** Parses, executes and settles one invocation; returns the exit code. */
export async function runOrmCli(proc: HostProcess): Promise<number> {
  try {
    const hooks = resolveTelemetryHooks(proc);
    return await createOrmCli().run(proc.argv.slice(2), runtimeFromProcess(proc), hooks);
  } catch (error) {
    return reportStartupFailure(proc, error);
  }
}

/**
 * Runs the CLI as this process's `prisma` command: the exit code becomes `process.exitCode`, and
 * stdin is released so the process exits once the run settles. A command that read stdin leaves it
 * referenced — `lsp` reads it for its whole run — and with fd 0 closed Node substitutes a stream
 * that has no `unref`.
 */
export async function runOrmBin(): Promise<void> {
  process.exitCode = await runOrmCli(process);
  process.stdin.unref?.();
}
