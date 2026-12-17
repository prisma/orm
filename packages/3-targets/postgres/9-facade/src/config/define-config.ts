import type { ContractConfig, FormatterConfig, PrismaConfig } from '@internal/config/config-types';
import {
  defineConfig as coreDefineConfig,
  defaultContractOutputPath,
} from '@internal/config/config-types';
import type { PostgresControlConnection } from '@internal/driver-postgres/control';
import {
  type CapabilityListPlace,
  warnWhenNoConnectionCapability,
} from '@internal/family-sql/connection-capabilities';
import { typescriptContractEntryWithCapabilities } from '@internal/family-sql/contract-entry';
import type { ControlExtensionDescriptor } from '@internal/framework-components/control';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import { requiredCapabilitiesBesideSchemaFor } from '@internal/sql-contract/required-capabilities';
import {
  prismaContract,
  rebuildOfSourceGivenNoCapabilities,
  type SourceRebuild,
} from '@internal/sql-contract-psl/provider';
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
import { hasDefaultRequiredCapabilities } from '../contract/contract-capabilities';
import {
  capabilityLists,
  defaultRequiredCapabilityLists,
} from '../contract/default-required-capability-lists';
import { contractBuilderModule, contractTypesModule, controlComponents } from './components';
import { configModule, moduleBase } from './module-base';
import {
  defaultRequiredCapabilitiesOfReadySource,
  inDefineContract,
  prismaSchemaDefault,
  warnWhenPrismaSchemaDefaulted,
  warnWhenRequiredCapabilitiesDefaulted,
} from './required-capabilities-not-listed';

/**
 * The contract entry of a PostgreSQL config: a Prisma schema (`.prisma` or a glob) lists the capabilities it requires in a `capabilities` block, or here, in `requiredCapabilities`, but not in both; a TypeScript contract (`.ts`) lists them in `defineContract`, so its entry takes none.
 *
 * A Prisma schema that lists them in neither place requires the newest PostgreSQL version's list and the driver's, and `prisma contract emit` warns. That default is a stopgap for configs written before the list existed: Prisma 8.0 removes it and requires the list.
 */
export type PostgresContractEntry<Path extends string = string> = {
  readonly path: Path;
} & (Path extends `${string}.ts`
  ? { readonly requiredCapabilities?: never }
  : { readonly requiredCapabilities?: RequiredCapabilities });

/** The options of the PostgreSQL `defineConfig`. */
export interface PostgresConfigOptions<Path extends string = string> {
  /** The contract entry, a contract path, or a ready `ContractConfig` such as `prisma7Schema(...)`. A ready `ContractConfig` writes the capabilities it was given; one given none requires the newest PostgreSQL version's list and the driver's, and `prisma contract emit` warns, until Prisma 8.0 removes that default. */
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

const inTheBlock: CapabilityListPlace = { kind: 'block' };

const listInDefineContract: CapabilityListPlace = {
  kind: 'defineContract',
  module: contractBuilderModule,
};

/** A TypeScript contract writes its list in `defineContract`, and a Prisma 7 schema in the options of the call that built its source. A Prisma 8 schema built with no list or rule writes it in its `capabilities` block; any other writes it in its block or in those options, and the source does not say which. */
function placeOfReadySource(
  contract: ContractConfig,
  rebuild: SourceRebuild | undefined,
): CapabilityListPlace {
  const { source } = contract;
  if (source.format === 'typescript') return listInDefineContract;
  if (rebuild?.kind === 'schema') return inTheBlock;
  if (source.format === 'psl' && source.parserOptions?.grammar === 'prisma-7') {
    return {
      kind: 'sourceOptions',
      source: 'the contract source given to defineConfig',
      module: configModule,
    };
  }
  return { kind: 'blockOrSourceOptions', module: configModule };
}

function isContractEntry(contract: object): contract is UntypedEntry {
  return Object.hasOwn(contract, 'path');
}

/** A Prisma schema lists its capabilities in a `capabilities` block, or in `requiredCapabilities` here; with neither, Prisma 8.0 removes its default and the warning. */
function contractConfigFromEntry(
  entry: UntypedEntry,
  output: string,
  extensions: readonly ControlExtensionDescriptor<'sql', 'postgres'>[],
): ContractConfig {
  if (extname(entry.path) === '.ts') {
    if (entry.requiredCapabilities !== undefined) {
      throw typescriptContractEntryWithCapabilities(entry.path);
    }
    return warnWhenNoConnectionCapability(
      warnWhenRequiredCapabilitiesDefaulted(
        typescriptContractFromPath(entry.path, output, postgresContractTarget),
        inDefineContract(entry.path),
        hasDefaultRequiredCapabilities,
      ),
      capabilityLists.driver,
      listInDefineContract,
      entry.path,
    );
  }
  const listed = entry.requiredCapabilities;
  const config = prismaContract(entry.path, {
    output,
    target: postgresPackRef,
    createNamespace: postgresCreateNamespace,
    enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
    ...ifDefined(
      'requiredCapabilities',
      listed === undefined
        ? undefined
        : requiredCapabilitiesBesideSchemaFor(listed, entry.path, defaultRequiredCapabilityLists),
    ),
    composedExtensionPackRefs: extensions,
    capabilityMixins,
    missingRequiredCapabilities: prismaSchemaDefault,
  });
  return warnWhenNoConnectionCapability(
    warnWhenPrismaSchemaDefaulted(config, entry.path),
    capabilityLists.driver,
    listed === undefined
      ? inTheBlock
      : { kind: 'besideTheContractPath', path: entry.path, module: configModule },
    entry.path,
  );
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
  const rebuild = rebuildOfSourceGivenNoCapabilities(contract.source);
  return {
    ...warnWhenNoConnectionCapability(
      defaultRequiredCapabilitiesOfReadySource(contract, rebuild, (ready) =>
        refuseOtherTargetOnLoad(ready, postgresContractTarget),
      ),
      capabilityLists.driver,
      placeOfReadySource(contract, rebuild),
      firstInput ?? 'typescriptContract',
    ),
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
    extensions,
    contract: { ...contractConfig, typesModule: contractTypesModule },
    migrations: { ...options.migrations, module: `${moduleBase}/migration` },
    ...ifDefined('db', dbOf(options.db)),
    ...ifDefined('formatter', options.formatter),
  });
}
