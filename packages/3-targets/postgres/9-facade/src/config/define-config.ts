import type { ContractConfig, FormatterConfig, PrismaConfig } from '@internal/config/config-types';
import {
  defineConfig as coreDefineConfig,
  defaultContractOutputPath,
} from '@internal/config/config-types';
import type { PostgresControlConnection } from '@internal/driver-postgres/control';
import { typescriptContractEntryWithCapabilities } from '@internal/family-sql/contract-entry';
import { sqlFamilyFor } from '@internal/family-sql/control';
import type { ControlExtensionDescriptor } from '@internal/framework-components/control';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import {
  capabilitiesBlockMissing,
  requiredCapabilitiesBesideSchemaFor,
} from '@internal/sql-contract/required-capabilities';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import {
  refuseOtherTargetOnLoad,
  typescriptContractFromPath,
} from '@internal/sql-contract-ts/config-types';
import { PG_INT_CODEC_ID, PG_TEXT_CODEC_ID } from '@internal/target-postgres/codec-ids';
import postgresPackRef from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { ifDefined } from '@internal/utils/defined';
import { extname, join } from 'pathe';
import { capabilityMixins } from '../contract/capability-mixins';
import { requiredCapabilityLists } from '../contract/required-capability-lists';
import { contractBuilderModule, contractTypesModule, controlComponents } from './components';
import { moduleBase } from './module-base';

/**
 * The contract entry of a PostgreSQL config: a Prisma schema (`.prisma` or a glob) lists the capabilities it requires in a `capabilities` block, or here, in `requiredCapabilities`, but not in both; a TypeScript contract (`.ts`) lists them in `defineContract`, so its entry takes none.
 */
export type PostgresContractEntry<Path extends string = string> = {
  readonly path: Path;
} & (Path extends `${string}.ts`
  ? { readonly requiredCapabilities?: never }
  : { readonly requiredCapabilities?: RequiredCapabilities });

/** The options of the PostgreSQL `defineConfig`. */
export interface PostgresConfigOptions<Path extends string = string> {
  /** The contract entry, a contract path, or a ready `ContractConfig` such as `prisma7Schema(...)`. A Prisma schema that lists its capabilities neither in a `capabilities` block nor in its entry is refused when the contract is loaded. A ready `ContractConfig` writes the capabilities it was given. */
  readonly contract: string | PostgresContractEntry<Path> | ContractConfig;
  readonly output?: string;
  readonly db?: {
    readonly connection?: PostgresControlConnection;
    /** Whether commands that change the database store each migration's contract in it. Unset, where the target can store them. */
    readonly ledgerContracts?: boolean;
  };
  readonly extensions?: readonly ControlExtensionDescriptor<'sql', 'postgres'>[];
  readonly migrations?: {
    readonly dir?: string;
  };
  readonly formatter?: FormatterConfig;
}

const postgresContractTarget = { target: postgresPackRef, contractBuilderModule };

interface UntypedEntry {
  readonly path: string;
  readonly requiredCapabilities?: RequiredCapabilities;
}

function isContractEntry(contract: object): contract is UntypedEntry {
  return Object.hasOwn(contract, 'path');
}

function contractConfigFromEntry(
  entry: UntypedEntry,
  output: string,
  extensions: readonly ControlExtensionDescriptor<'sql', 'postgres'>[],
): ContractConfig {
  if (extname(entry.path) === '.ts') {
    if (entry.requiredCapabilities !== undefined) {
      throw typescriptContractEntryWithCapabilities(entry.path);
    }
    return typescriptContractFromPath(entry.path, output, postgresContractTarget);
  }
  const listed = entry.requiredCapabilities;
  return prismaContract(entry.path, {
    output,
    target: postgresPackRef,
    createNamespace: postgresCreateNamespace,
    enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
    ...ifDefined(
      'requiredCapabilities',
      listed === undefined
        ? undefined
        : requiredCapabilitiesBesideSchemaFor(listed, entry.path, requiredCapabilityLists),
    ),
    composedExtensionPackRefs: extensions,
    capabilityMixins,
    missingRequiredCapabilities: {
      message: capabilitiesBlockMissing(requiredCapabilityLists),
    },
  });
}

function resolveContractConfig(
  options: {
    readonly contract: string | UntypedEntry | ContractConfig;
    readonly output?: string | undefined;
  },
  extensions: readonly ControlExtensionDescriptor<'sql', 'postgres'>[],
): ContractConfig {
  const explicitOutput =
    options.output !== undefined ? join(options.output, 'contract.json') : undefined;
  const contract = options.contract;
  if (typeof contract === 'string' || isContractEntry(contract)) {
    const entry: UntypedEntry = typeof contract === 'string' ? { path: contract } : contract;
    return contractConfigFromEntry(
      entry,
      explicitOutput ?? defaultContractOutputPath(entry.path),
      extensions,
    );
  }
  const firstInput = contract.source.inputs?.[0];
  const output =
    explicitOutput ??
    contract.output ??
    (firstInput !== undefined ? defaultContractOutputPath(firstInput) : undefined);
  return {
    ...refuseOtherTargetOnLoad(contract, postgresContractTarget),
    ...ifDefined('output', output),
  };
}

function dbOf(db: PostgresConfigOptions['db']): PostgresConfigOptions['db'] {
  if (db === undefined) return db;
  const { connection, ...rest } = db;
  return typeof connection === 'object' &&
    connection !== null &&
    (connection.url === undefined || connection.url === '')
    ? rest
    : db;
}

/** The PostgreSQL `defineConfig`. */
export function defineConfig<const Path extends string>(
  options: PostgresConfigOptions<Path>,
): PrismaConfig<'sql', 'postgres'> {
  const extensions = options.extensions ?? [];
  const contractConfig = resolveContractConfig(options, extensions);
  return coreDefineConfig({
    ...controlComponents,
    family: sqlFamilyFor(controlComponents.family, extensions),
    extensions,
    contract: { ...contractConfig, typesModule: contractTypesModule },
    migrations: { ...options.migrations, module: `${moduleBase}/migration` },
    ...ifDefined('db', dbOf(options.db)),
    ...ifDefined('formatter', options.formatter),
  });
}
