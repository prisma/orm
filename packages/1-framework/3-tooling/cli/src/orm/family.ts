import { ormConfigSection } from '@internal/config-loader';
import { DOCS_BASE } from '@internal/utils/structured-error';
import type { AnyCommand, RedirectSpec } from '@prisma/cli-engine';
import { defineCommandFamily } from '@prisma/cli-engine';
import { createControlClient } from '../control-api/client';
import type { CreateControlClient } from '../control-api/types';
import { contractEmitCommand } from './contract/emit';
import { contractInferCommand } from './contract/infer';
import { contractPrintCommand } from './contract/print';
import { createDbInitCommand } from './db/init';
import { createDbSchemaCommand } from './db/schema';
import { createDbSignCommand } from './db/sign';
import { createDbUpdateCommand } from './db/update';
import { createDbVerifyCommand } from './db/verify';
import { formatCommand } from './format';
import { initCommand } from './init';
import { lspCommand } from './lsp';
import { createMigrateCommand } from './migrate';
import { migrationCheckCommand } from './migration/check';
import { migrationGraphCommand } from './migration/graph';
import { migrationListCommand } from './migration/list';
import { migrationLogCommand } from './migration/log';
import { createMigrationNewCommand } from './migration/new';
import { createMigrationPlanCommand } from './migration/plan';
import { migrationShowCommand } from './migration/show';
import { migrationStatusCommand } from './migration/status';
import { refDeleteCommand } from './ref/delete';
import { refInvariantAddCommand } from './ref/invariant/add';
import { refInvariantDeleteCommand } from './ref/invariant/delete';
import { refListCommand } from './ref/list';
import { refPolicyDeleteCommand } from './ref/policy/delete';
import { refPolicySetCommand } from './ref/policy/set';
import { refPolicyShowCommand } from './ref/policy/show';
import { refSetCommand } from './ref/set';

/**
 * The ORM's commands by name, with the control client factory the database commands use, so tests can mount the
 * same commands over a control-client double. The family holds them over the real client.
 */
export function createOrmCommands(
  createClient: CreateControlClient,
): Readonly<Record<string, AnyCommand>> {
  return {
    'contract print': contractPrintCommand,
    'contract emit': contractEmitCommand,
    'contract format': formatCommand,
    'contract infer': contractInferCommand,
    'db init': createDbInitCommand(createClient),
    'db migrate': createMigrateCommand(createClient),
    'db schema': createDbSchemaCommand(createClient),
    'db sign': createDbSignCommand(createClient),
    'db update': createDbUpdateCommand(createClient),
    'db verify': createDbVerifyCommand(createClient),
    lsp: lspCommand,
    'migration check': migrationCheckCommand,
    'migration graph': migrationGraphCommand,
    'migration list': migrationListCommand,
    'migration log': migrationLogCommand,
    'migration new': createMigrationNewCommand(createClient),
    'migration plan': createMigrationPlanCommand(createClient),
    'migration ref delete': refDeleteCommand,
    'migration ref invariant add': refInvariantAddCommand,
    'migration ref invariant delete': refInvariantDeleteCommand,
    'migration ref list': refListCommand,
    'migration ref policy delete': refPolicyDeleteCommand,
    'migration ref policy set': refPolicySetCommand,
    'migration ref policy show': refPolicyShowCommand,
    'migration ref set': refSetCommand,
    'migration show': migrationShowCommand,
    'migration status': migrationStatusCommand,
    'orm init': initCommand,
  };
}

const CLI_DOCS_URL = 'https://www.prisma.io/docs/cli';

const PRISMA_7_INSTALL = 'install its CLI with `npm install --save-dev @prisma/prisma7@7`';

function v7Command(
  from: string,
  entry: Omit<RedirectSpec, 'from' | 'flag' | 'code' | 'summary' | 'reason'> & {
    readonly reason: string;
    readonly whileMigrationsStayOnPrisma7?: boolean;
    readonly prisma7Invocation?: string;
  },
): RedirectSpec {
  const { whileMigrationsStayOnPrisma7, prisma7Invocation, reason, ...rest } = entry;
  const invocation = `prisma7 ${prisma7Invocation ?? from}`;
  const prisma7 = whileMigrationsStayOnPrisma7
    ? `While Prisma 7 still owns this project's migrations, ${PRISMA_7_INSTALL} and run \`${invocation}\` instead.`
    : `To keep using Prisma 7, ${PRISMA_7_INSTALL} and run \`${invocation}\`.`;
  return {
    from,
    code: 'CLI.V7_COMMAND',
    summary: `\`{bin} ${from}\` is a Prisma 7 command and is not available in Prisma 8`,
    reason: `${reason} ${prisma7}`,
    ...rest,
  };
}

/** The flags of a replacement that changes or signs a database. A redirect doesn't know the `--db` and `--config` that were given. The bare command could run against the database of the default config without anybody noticing, so the command holds a placeholder for each, which has to be filled in, and {@link flagsToLeaveOut} says when to leave one out. */
const DATABASE_FLAGS = '--db <url> --config <path>';

const CHANGES_DATABASE = {
  migrate: `{bin} db migrate ${DATABASE_FLAGS}`,
  update: `{bin} db update ${DATABASE_FLAGS}`,
} as const;

/** When to leave out the {@link DATABASE_FLAGS} of `command`. `db migrate` and `db update` advance the `db` ref only without `--db`; `db sign` advances it either way. */
function flagsToLeaveOut(command: 'db migrate' | 'db update' | 'db sign'): string {
  const leaveOut = `In \`${command}\`, leave out \`--db\` to use the connection in the config file, and \`--config\` to use the prisma.config.ts that the CLI finds.`;
  return command === 'db sign'
    ? `${leaveOut} With or without \`--db\`, it also moves the \`db\` ref, where a \`migration plan\` without \`--from\` starts, to that contract; for a database other than your development database, add \`--no-advance-ref\`.`
    : `${leaveOut} With \`--db\`, it leaves the \`db\` ref, where a \`migration plan\` without \`--from\` starts, as it is.`;
}

/**
 * The invocations the ORM retired, and the Prisma 7 commands, so an old command line gets the replacement or a link to the docs rather than a spelling suggestion. Replacements name the binary as `{bin}`; the engine substitutes the shell's own name.
 *
 * The flag redirects name `db migrate` and `migration status`, which the engine requires to be mounted commands.
 */
const redirects: readonly RedirectSpec[] = [
  {
    from: 'migration apply',
    replacement: `{bin} db migrate --to <contract> ${DATABASE_FLAGS}`,
    reason: `Applying a migration is a move to a target contract, not a verb of its own. ${flagsToLeaveOut('db migrate')}`,
  },
  {
    from: 'db migrate',
    flag: 'show',
    replacement: '{bin} db migrate --dry-run',
    reason: 'A read-only preview is --dry-run, as in db init and db update.',
  },
  {
    from: 'migration status',
    flag: 'graph',
    replacement: '{bin} migration graph',
    reason: 'Topology is its own command rather than a mode of the status report.',
  },
  {
    from: 'migration status',
    flag: 'all',
    replacement: '{bin} migration log --db <url>',
    reason: 'Execution history is read from the database ledger, which is what migration log does.',
  },
  {
    from: 'migration status',
    flag: 'limit',
    replacement: '{bin} migration log --db <url>',
    reason: 'Execution history is read from the database ledger, which is what migration log does.',
  },
  {
    from: 'migration status',
    flag: 'ref',
    replacement: '{bin} migration status --to <contract>',
    reason: 'One flag names the target contract, whether it is a ref, a hash or a migration.',
  },
  {
    from: 'db migrate',
    flag: 'from',
    replacement: '{bin} db migrate --dry-run [--to <contract>] --db <url>',
    reason:
      'A dry run previews the run db migrate would make, which always starts where the database is, so it reads the database it previews. Point --db at that database, and use --to for another target.',
  },
  {
    from: 'migration status',
    flag: 'from',
    replacement: '{bin} migration status [--to <contract>] --db <url>',
    reason:
      'migration status reports where a database stands, so it reads that database. Point --db at it, and use --to for another target. For the migration graph alone, run migration graph.',
  },
  v7Command('migrate dev', {
    replacement: ['{bin} contract emit', '{bin} migration status', CHANGES_DATABASE.migrate],
    reason: `Prisma 8 emits the contract, plans the migration and applies it in separate steps: run \`contract emit\`, then \`migration status\`, which prints the \`migration plan\` that plans it from where the database is, and run that plan, fill in any placeholders it leaves and run the \`node\` command it prints (for \`--create-only\`, stop here), then \`db migrate\`. When migrations on disk already lead to the new contract, \`migration status\` prints no plan, and \`db migrate\` applies them. For a database that is not empty and that Prisma 8 has not signed, \`migration status\` also says how to adopt it with \`db sign\`, which comes before \`db migrate\`. ${flagsToLeaveOut('db migrate')}`,
    whileMigrationsStayOnPrisma7: true,
    help: 'contract emit',
  }),
  v7Command('migrate deploy', {
    replacement: CHANGES_DATABASE.migrate,
    reason: `\`db migrate\` applies the planned migrations. ${flagsToLeaveOut('db migrate')}`,
    whileMigrationsStayOnPrisma7: true,
    help: 'db migrate',
  }),
  v7Command('migrate status', {
    replacement: '{bin} migration status',
    reason: '`migration status` reports which planned migrations the database has applied.',
    whileMigrationsStayOnPrisma7: true,
    help: 'migration status',
  }),
  v7Command('migrate diff', {
    replacement: '{bin} db update --dry-run',
    reason:
      '`db update --dry-run` prints the changes between the contract and a live database without applying them; to write the changes between two contracts as a migration package use `migration plan`, and to report drift use `db verify`.',
    prisma7Invocation: 'migrate diff --from-config-datasource --to-schema <path>',
    help: 'db update',
  }),
  v7Command('migrate reset', {
    replacement: CHANGES_DATABASE.update,
    reason: `Prisma 8 has no reset: \`db update\` moves the database to the contract without a reset, and asks before losing data unless the database permits it, on a database whose migration history does not need to be kept; a database that changes only through migrations is moved with \`db migrate\`. ${flagsToLeaveOut('db update')}`,
    whileMigrationsStayOnPrisma7: true,
    help: 'db update',
  }),
  v7Command('migrate resolve', {
    replacement: `{bin} db sign <migration> ${DATABASE_FLAGS}`,
    reason: `\`db sign <migration>\` checks that the database already has that migration's schema and moves the database's contract signature to that migration's contract, so \`db migrate\` continues after it; \`migration status\` does not list the migration as applied. Use it where you would run \`migrate resolve --applied\` after applying a migration's changes by hand. ${flagsToLeaveOut('db sign')}`,
    whileMigrationsStayOnPrisma7: true,
    prisma7Invocation: 'migrate resolve --applied <migration>',
    help: 'db sign',
  }),
  v7Command('generate', {
    replacement: '{bin} contract emit',
    help: 'contract emit',
    reason:
      'Prisma 8 has no client generation step. `contract emit` reads your schema and writes contract.json and contract.d.ts, the contract files the ORM reads to know your data model and its types.',
  }),
  v7Command('validate', {
    docsUrl: CLI_DOCS_URL,
    reason:
      'Prisma 8 has no separate validate command. `contract emit` reports an invalid schema when it runs, and writes the contract files when the schema is valid.',
  }),
  v7Command('format', {
    replacement: '{bin} contract format',
    help: 'contract format',
    reason:
      '`contract format` formats the PSL schema files your prisma.config.ts names as the contract source, in place. It leaves a schema written in TypeScript untouched.',
  }),
  v7Command('db pull', {
    replacement: '{bin} contract infer',
    help: 'contract infer',
    reason:
      '`contract infer` reads the live database, named with `--db <url>`, and writes its schema as a PSL contract file. Run `contract emit` afterwards to write the contract files the ORM reads, then `db sign` to record that the database matches the contract, so queries can run against it.',
  }),
  v7Command('db push', {
    replacement: CHANGES_DATABASE.update,
    help: 'db update',
    reason: `\`db update\` changes the database to match the contract directly, without migration files, and asks before any change that would lose data unless the database permits it. On a new database, \`db init\` creates what the contract declares and never removes or changes anything already there. Both read the contract files \`contract emit\` writes, so run \`contract emit\` after changing the schema. ${flagsToLeaveOut('db update')}`,
  }),
  v7Command('db seed', {
    docsUrl: CLI_DOCS_URL,
    reason: 'Prisma 8 has no seed command. Run your seed script directly, for example with node.',
  }),
  v7Command('db execute', {
    docsUrl: CLI_DOCS_URL,
    prisma7Invocation: 'db execute --file <path>',
    reason: 'Prisma 8 has no command that runs a script file of statements against the database.',
  }),
];

/**
 * The unit the ORM contributes to a CLI: its config section, its commands by
 * name, where its diagnostics are documented, and the invocations it retired.
 * The shell owns the command tree, so nothing here says where a command mounts.
 */
export const ormCommandFamily = defineCommandFamily({
  configSection: ormConfigSection,
  commands: createOrmCommands(createControlClient),
  docsBaseUrl: DOCS_BASE,
  redirects,
});
