import type { ContractConfig, FormatterConfig, PrismaConfig } from '@internal/config/config-types';
import {
  defineConfig as coreDefineConfig,
  defaultContractOutputPath,
} from '@internal/config/config-types';
import { warnWhenNoConnectionCapability } from '@internal/family-sql/connection-capabilities';
import {
  contractNeitherPathNorEntry,
  isOtherTypescriptExtension,
  typescriptContractEntryWithCapabilities,
  typescriptContractNotTs,
} from '@internal/family-sql/contract-entry';
import type { ControlExtensionDescriptor } from '@internal/framework-components/control';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import {
  capabilitiesBlockMissing,
  requiredCapabilitiesBesideSchemaFor,
} from '@internal/sql-contract/required-capabilities';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import { typescriptContractFromPath } from '@internal/sql-contract-ts/config-types';
import { SQLITE_INTEGER_CODEC_ID, SQLITE_TEXT_CODEC_ID } from '@internal/target-sqlite/codec-ids';
import sqlitePackRef from '@internal/target-sqlite/pack';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { extname, join } from 'pathe';
import { capabilityMixins } from '../contract/capability-mixins';
import { capabilityLists, requiredCapabilityLists } from '../contract/required-capability-lists';
import {
  configModule,
  contractBuilderModule,
  contractTypesModule,
  controlComponents,
} from './components';
import { moduleBase } from './module-base';

/**
 * A contract entry of a SQLite config: a Prisma schema (`.prisma` or a glob) lists the capabilities it requires in a `capabilities` block, or here, in `requiredCapabilities`, but not in both; a TypeScript contract (`.ts`) lists them in `defineContract`, so its entry takes none.
 */
export type SqliteContractEntry<Path extends string = string> = {
  readonly path: Path;
} & (Path extends `${string}.ts`
  ? { readonly requiredCapabilities?: never }
  : { readonly requiredCapabilities?: RequiredCapabilities });

/** The options of the SQLite `defineConfig`. */
export interface SqliteConfigOptions<Path extends string = string> {
  /** A contract's path, or a contract entry: a Prisma schema lists the capabilities the contract requires in a `capabilities` block, or in its entry. */
  readonly contract: string | SqliteContractEntry<Path>;
  readonly output?: string;
  readonly db?: {
    readonly connection?: string;
    /** Whether commands that change the database store each migration's contract in it. Unset, where the target can store them. */
    readonly ledgerContracts?: boolean;
  };
  readonly extensions?: readonly ControlExtensionDescriptor<'sql', 'sqlite'>[];
  readonly migrations?: {
    readonly dir?: string;
  };
  readonly formatter?: FormatterConfig;
}

interface UntypedEntry {
  readonly path: string;
  readonly requiredCapabilities?: unknown;
}

function contractEntryOf(contract: unknown): UntypedEntry {
  if (typeof contract === 'string') return { path: contract };
  if (typeof contract === 'object' && contract !== null && Object.hasOwn(contract, 'path')) {
    const entry = blindCast<UntypedEntry, 'an object with a path is a contract entry'>(contract);
    if (typeof entry.path === 'string') return entry;
  }
  throw contractNeitherPathNorEntry(contract, requiredCapabilityLists);
}

/** The SQLite `defineConfig`. The contract is a TypeScript contract in a `.ts` file, or a Prisma schema: a `.prisma` file or a glob. A schema that lists its capabilities neither in a `capabilities` block nor in its entry is refused when the contract is loaded. */
export function defineConfig<const Path extends string>(
  options: SqliteConfigOptions<Path>,
): PrismaConfig<'sql', 'sqlite'> {
  const extensions = options.extensions ?? [];
  const entry = contractEntryOf(options.contract);
  if (isOtherTypescriptExtension(extname(entry.path))) {
    throw typescriptContractNotTs(sqlitePackRef.targetId, entry.path);
  }
  const output =
    options.output !== undefined
      ? join(options.output, 'contract.json')
      : defaultContractOutputPath(entry.path);

  const contractConfig =
    extname(entry.path) === '.ts'
      ? typescriptContractOf(entry, output)
      : prismaSchemaContractOf(entry, output, extensions);

  return coreDefineConfig({
    ...controlComponents,
    extensions,
    contract: {
      ...contractConfig,
      typesModule: contractTypesModule,
    },
    migrations: { ...options.migrations, module: `${moduleBase}/migration` },
    ...ifDefined('db', options.db),
    ...ifDefined('formatter', options.formatter),
  });
}

function typescriptContractOf(entry: UntypedEntry, output: string): ContractConfig {
  if (entry.requiredCapabilities !== undefined) {
    throw typescriptContractEntryWithCapabilities(entry.path);
  }
  return warnWhenNoConnectionCapability(
    typescriptContractFromPath(entry.path, output, {
      target: sqlitePackRef,
      contractBuilderModule,
    }),
    capabilityLists.driver,
    { kind: 'defineContract', module: contractBuilderModule },
    entry.path,
  );
}

function prismaSchemaContractOf(
  entry: UntypedEntry,
  output: string,
  extensions: readonly ControlExtensionDescriptor<'sql', 'sqlite'>[],
): ContractConfig {
  return warnWhenNoConnectionCapability(
    prismaContract(entry.path, {
      output,
      target: sqlitePackRef,
      createNamespace: sqliteCreateNamespace,
      enumInferenceCodecs: { text: SQLITE_TEXT_CODEC_ID, int: SQLITE_INTEGER_CODEC_ID },
      composedExtensionPackRefs: extensions,
      ...ifDefined(
        'requiredCapabilities',
        entry.requiredCapabilities === undefined
          ? undefined
          : requiredCapabilitiesBesideSchemaFor(
              blindCast<
                RequiredCapabilities,
                'requiredCapabilitiesFor refuses a value that is not a list of capability keys'
              >(entry.requiredCapabilities),
              entry.path,
              requiredCapabilityLists,
            ),
      ),
      capabilityMixins,
      missingRequiredCapabilities: {
        kind: 'refuse',
        message: capabilitiesBlockMissing(requiredCapabilityLists),
      },
    }),
    capabilityLists.driver,
    entry.requiredCapabilities === undefined
      ? { kind: 'block' }
      : { kind: 'besideTheContractPath', path: entry.path, module: configModule },
    entry.path,
  );
}
