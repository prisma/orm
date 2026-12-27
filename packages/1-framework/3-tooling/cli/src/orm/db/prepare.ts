import { readFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import { convertContractDocument } from '@internal/contract/format-version';
import { ifDefined } from '@internal/utils/defined';
import type { CliStructuredError, Result } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import {
  errorFromCaught,
  readFailureReportedAsItself,
} from '../../control-api/operations/caught-errors';
import type { ControlClient, CreateControlClient } from '../../control-api/types';
import {
  errorConfigValidation,
  errorContractValidationFailed,
  errorDatabaseConnectionRequired,
  errorDriverRequired,
  errorFileNotFound,
  errorTargetMigrationNotSupported,
} from '../../utils/cli-errors';
import { maskConnectionUrl, targetSupportsMigrations } from '../../utils/command-helpers';
import { editFileAction, runCommandAction } from '../../utils/next-actions';
import { appRefsDirFor, contractPathFor, displayPath, migrationsDirFor } from '../migration/paths';
import { normalizeError } from '../normalize-error';

/**
 * Everything a database-writing migration command needs before it connects:
 * the emitted contract, where migrations and refs live, a resolved connection,
 * and a client built from the config's descriptors.
 */
export interface PreparedMigrationRun {
  readonly client: ControlClient;
  readonly contractJson: Record<string, unknown>;
  readonly contractPath: string;
  readonly contractDisplayPath: string;
  readonly dbConnection: unknown;
  readonly database: string | undefined;
  readonly migrationsDir: string;
  readonly refsDir: string;
}

/** Reads the emitted contract as the raw document the control API validates, after reading its format version. */
export async function readContractDocument(
  contractPath: string,
): Promise<Result<Record<string, unknown>, CliStructuredError>> {
  let content: string;
  try {
    content = await readFile(contractPath, 'utf-8');
  } catch (error) {
    const missing = Reflect.get(Object(error), 'code') === 'ENOENT';
    return notOk(
      normalizeError(
        missing
          ? errorFileNotFound(contractPath, {
              why: `Contract file not found at ${contractPath}`,
              nextActions: [
                runCommandAction('Generate contract.json', '{bin} contract emit'),
                editFileAction('Or update `contract.output` in prisma.config.ts'),
              ],
            })
          : errorFromCaught(error, (message) => `Failed to read contract file: ${message}`),
      ),
    );
  }
  try {
    const document = convertContractDocument(JSON.parse(content), { path: contractPath });
    return ok({ ...document });
  } catch (error) {
    const asItself = readFailureReportedAsItself(error, contractPath);
    if (asItself !== undefined) return notOk(normalizeError(asItself));
    return notOk(
      normalizeError(
        errorContractValidationFailed(
          `Contract at ${contractPath} failed to deserialize: ${error instanceof Error ? error.message : String(error)}`,
          { where: { path: contractPath } },
        ),
      ),
    );
  }
}

/** The emitted contract a migration run reads, refused when the config names none or it cannot be read. */
export async function readRunContract(
  config: PrismaConfig,
  commandName: string,
): Promise<
  Result<
    { readonly contractPath: string; readonly contractJson: Record<string, unknown> },
    CliStructuredError
  >
> {
  const contractPath = contractPathFor(config);
  if (contractPath === undefined) {
    return notOk(
      normalizeError(
        errorConfigValidation('contract.output', {
          why: `${commandName} reads the emitted contract from config.contract.output; the config has no value to read.`,
          section: 'contract',
        }),
      ),
    );
  }
  const contract = await readContractDocument(contractPath);
  if (!contract.ok) {
    return contract;
  }
  return ok({ contractPath, contractJson: contract.value });
}

/** Refuses a target that cannot run migrations. */
export function refuseTargetWithoutMigrations(
  config: PrismaConfig,
): CliStructuredError | undefined {
  if (targetSupportsMigrations(config.target)) return undefined;
  return normalizeError(
    errorTargetMigrationNotSupported({
      why: `Target "${config.target.id}" does not support migrations`,
    }),
  );
}

export async function prepareMigrationRun(inputs: {
  readonly config: PrismaConfig;
  readonly cwd: string;
  readonly db: string | undefined;
  readonly commandName: string;
  readonly createClient: CreateControlClient;
  /**
   * The command the missing-connection error suggests; defaults to `{bin} <commandName> --db <url>`.
   * A function is called only when the error is raised.
   */
  readonly retryCommand?: string | (() => string);
}): Promise<Result<PreparedMigrationRun, CliStructuredError>> {
  const { config, cwd, commandName } = inputs;
  const contract = await readRunContract(config, commandName);
  if (!contract.ok) {
    return contract;
  }
  const { contractPath, contractJson } = contract.value;

  const dbConnection = inputs.db ?? config.db?.connection;
  if (dbConnection === undefined) {
    return notOk(
      normalizeError(
        errorDatabaseConnectionRequired({
          why: `Database connection is required for ${commandName} (set db.connection in prisma.config.ts, or pass --db <url>)`,
          commandName,
          missingFlags: ['--db'],
          ...ifDefined(
            'retryCommand',
            typeof inputs.retryCommand === 'function' ? inputs.retryCommand() : inputs.retryCommand,
          ),
        }),
      ),
    );
  }
  if (config.driver === undefined) {
    return notOk(
      normalizeError(errorDriverRequired({ why: `Config.driver is required for ${commandName}` })),
    );
  }
  const unsupported = refuseTargetWithoutMigrations(config);
  if (unsupported !== undefined) {
    return notOk(unsupported);
  }

  return ok({
    client: inputs.createClient({
      family: config.family,
      target: config.target,
      adapter: config.adapter,
      driver: config.driver,
      extensions: config.extensions ?? [],
    }),
    contractJson,
    contractPath,
    contractDisplayPath: displayPath(contractPath, cwd),
    dbConnection,
    database: typeof dbConnection === 'string' ? maskConnectionUrl(dbConnection) : undefined,
    migrationsDir: migrationsDirFor(config),
    refsDir: appRefsDirFor(config),
  });
}

/** The storage hash a contract's JSON names, when it names one. */
export function storageHashOf(contractJson: Record<string, unknown>): string | undefined {
  const storage = contractJson['storage'];
  if (typeof storage !== 'object' || storage === null) return undefined;
  const hash = 'storageHash' in storage ? storage.storageHash : undefined;
  return typeof hash === 'string' ? hash : undefined;
}
