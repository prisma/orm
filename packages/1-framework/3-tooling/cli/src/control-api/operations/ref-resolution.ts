/**
 * Client-free contract/migration reference resolution for commands, wrapping migration-tools' parsers with the CLI error mapping.
 */

import type { MigrationGraph } from '@internal/migration-tools/graph';
import type {
  ContractRef,
  MigrationDirResolution,
  MigrationRef,
} from '@internal/migration-tools/ref-resolution';
import {
  isLiveSignatureRef,
  LIVE_SIGNATURE_REF,
  parseContractRef,
  parseMigrationRef,
} from '@internal/migration-tools/ref-resolution';
import type { Refs } from '@internal/migration-tools/refs';
import { notOk, ok, type Result } from '@internal/utils/result';
import {
  type CliStructuredError,
  mapRefResolutionError,
  requireLiveDatabase,
} from '../../utils/cli-errors';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';

export interface RefResolutionContext {
  readonly graph: MigrationGraph;
  readonly refs: Refs;
  readonly contractHash?: string;
  /** What a path to a migration directory is resolved against. */
  readonly migrationDirResolution: MigrationDirResolution;
}

export function resolveContractRef(
  input: string,
  context: RefResolutionContext,
): Result<ContractRef, CliStructuredError> {
  const result = parseContractRef(input, context);
  return result.ok ? ok(result.value) : notOk(mapRefResolutionError(result.failure));
}

export function resolveMigrationRef(
  input: string,
  context: { readonly graph: MigrationGraph; readonly refs: Refs },
): Result<MigrationRef, CliStructuredError> {
  const result = parseMigrationRef(input, context);
  return result.ok ? ok(result.value) : notOk(mapRefResolutionError(result.failure));
}

/** The command a missing-connection error suggests: the user's flags as given, the `--config` of the run, and `--db`. */
export function retryCommandFor(args: {
  readonly invocation: Pick<CliInvocation, 'cwd' | 'configPath'>;
  readonly commandName: string;
  readonly to?: string | undefined;
  /** The other flags the user gave, which the retry repeats after `--to`. */
  readonly rerunArgs?: readonly string[] | undefined;
}): string {
  const command = cliCommand({ ...args.invocation, dbGiven: false }, args.commandName, [
    ...(args.to === undefined ? [] : [`--to ${args.to}`]),
    ...(args.rerunArgs ?? []),
  ]);
  return `${command} --db <url>`;
}

/** The missing-connection error for a command that reads where the database is, or `null` when it can connect. */
export function requireDatabaseToRead(args: {
  readonly invocation: Pick<CliInvocation, 'cwd' | 'configPath'>;
  readonly to: string | undefined;
  readonly dbConnection: unknown;
  readonly hasDriver: boolean;
  readonly commandName: string;
  /** Why the command reads the database; a `--to @db` adds its own reason before it. */
  readonly why: string;
  /** The flags the retry repeats, `--to` included; without them it repeats only `to`. */
  readonly rerunArgs?: readonly string[] | undefined;
}): CliStructuredError | null {
  return requireLiveDatabase({
    dbConnection: args.dbConnection,
    hasDriver: args.hasDriver,
    why: isLiveSignatureRef(args.to)
      ? `--to ${LIVE_SIGNATURE_REF} names the contract the database is at. ${args.why}`
      : args.why,
    commandName: args.commandName,
    retryCommand: retryCommandFor(
      args.rerunArgs === undefined
        ? { invocation: args.invocation, commandName: args.commandName, to: args.to }
        : {
            invocation: args.invocation,
            commandName: args.commandName,
            rerunArgs: args.rerunArgs,
          },
    ),
  });
}
